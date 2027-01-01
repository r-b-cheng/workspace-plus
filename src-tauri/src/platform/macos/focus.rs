//! Window identity and retry policy shared by native focus and simulated desktops.
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use super::logic::{
    closed_window_error, decode_macos_window_id, encode_macos_window_id,
    focus_denied_without_permission,
};
use crate::platform::{FocusWindowResult, PlatformError, PlatformWindow};

pub(super) struct DesktopWindow {
    pub window: PlatformWindow,
    pub onscreen: bool,
    // The owner name displayed for a redacted CG title is not a document title.
    pub redacted: bool,
}

pub(super) struct Target<'a> {
    pub title: Option<&'a str>,
    pub sole_window: bool,
}

#[derive(Debug)]
pub(super) enum FocusError {
    // Only a successful AXWindows read returning an actual empty array.
    EmptyWindows,
    Retry,
    Failed(PlatformError),
}

impl From<PlatformError> for FocusError {
    fn from(error: PlatformError) -> Self {
        Self::Failed(error)
    }
}

fn denied() -> PlatformError {
    PlatformError::focus_denied("系统未能切换目标窗口，请稍后重试。")
}

pub(super) fn ax_success(code: i32) -> Result<(), FocusError> {
    match code {
        0 => Ok(()),
        -25211 => Err(focus_denied_without_permission().into()),
        // Stale element, cannot complete, or no value during a transition.
        -25202 | -25204 | -25212 => Err(FocusError::Retry),
        _ => Err(denied().into()),
    }
}

pub(super) fn ax_raise_success(code: i32, sole_window: bool) -> Result<(), FocusError> {
    // Some apps (e.g. Calculator) only support AXFrontmost.
    match code {
        -25205 | -25206 if sole_window => Ok(()),
        _ => ax_success(code),
    }
}

pub(super) fn focus_selected(
    minimized: bool,
    restored: &mut bool,
    restore: impl FnOnce() -> i32,
    activate: impl FnOnce() -> Result<(), FocusError>,
) -> Result<(), FocusError> {
    if !minimized {
        return activate();
    }
    if !*restored {
        ax_success(restore())?;
        *restored = true;
    }
    // Wait for AXMinimized to clear and reacquire the element before
    // activating the application. The old AX reference may be stale.
    Err(FocusError::Retry)
}

pub(super) fn focus_bound_window(
    id: &str,
    mut desktop: impl FnMut(&HashSet<String>) -> Result<Vec<DesktopWindow>, PlatformError>,
    mut raise: impl FnMut(u32, Target<'_>, &mut bool) -> Result<(), FocusError>,
    record_closed: impl FnOnce(HashSet<String>),
) -> Result<FocusWindowResult, PlatformError> {
    let key = decode_macos_window_id(id).ok_or_else(closed_window_error)?;
    let id = encode_macos_window_id(key.process_id, key.window_number);
    let bound = HashSet::from([id.clone()]);
    let mut restored = false;
    let mut seen = false;
    let mut consistently_empty = true;
    let mut offscreen_ids = HashSet::new();

    // Re-read both APIs during the Dock animation. Never revalidate through
    // discovery, which deliberately filters unnamed offscreen windows.
    const RETRIES: usize = 10;
    for attempt in 0..=RETRIES {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(60));
        }
        let windows = desktop(&bound)?;
        let Some(found) = windows.iter().find(|w| w.window.native_window_id == id) else {
            consistently_empty = false;
            continue;
        };
        seen = true;
        let mut siblings = windows
            .iter()
            .filter(|other| {
                other.window.process_id == Some(key.process_id)
                    && other.window.native_window_id != id
            })
            .peekable();
        let sole_window = siblings.peek().is_none();
        // After A closes, AX may expose just B while CG still lists both.
        // A title must identify a unique window on both sides of the match.
        let unique_title = !found.redacted
            && !siblings.any(|other| !other.redacted && other.window.title == found.window.title);
        let target = Target {
            title: unique_title.then_some(found.window.title.as_str()),
            sole_window,
        };
        match raise(key.process_id, target, &mut restored) {
            Ok(()) => {
                return Ok(FocusWindowResult {
                    focused: true,
                    restored,
                })
            }
            Err(FocusError::Failed(err)) => return Err(err),
            Err(FocusError::Retry) => consistently_empty = false,
            Err(FocusError::EmptyWindows) => {
                // A closed Notes window can remain in CG alongside an old main
                // window. Require the same offscreen set for the entire retry
                // interval. A live sibling or any other AX result vetoes closure.
                let mut ids = HashSet::new();
                for entry in windows
                    .iter()
                    .filter(|w| w.window.process_id == Some(key.process_id))
                {
                    consistently_empty &= !entry.onscreen;
                    ids.insert(entry.window.native_window_id.clone());
                }
                if attempt == 0 {
                    offscreen_ids = ids;
                } else {
                    consistently_empty &= ids == offscreen_ids;
                }
            }
        }
    }
    if !seen {
        return Err(closed_window_error());
    }
    if consistently_empty && !restored && offscreen_ids.contains(&id) {
        record_closed(offscreen_ids);
        return Err(closed_window_error());
    }
    Err(denied())
}

/// Probe only bound processes whose entire known window set is offscreen.
/// A failed AX read, a live window, or a different set resets the observation.
pub(super) fn empty_offscreen_sets(
    windows: &[DesktopWindow],
    bound: &HashSet<String>,
    mut ax_empty: impl FnMut(u32) -> bool,
) -> HashMap<u32, HashSet<String>> {
    let mut candidates = HashMap::new();
    for entry in windows {
        if !entry.onscreen && bound.contains(&entry.window.native_window_id) {
            if let Some(pid) = entry.window.process_id {
                candidates.insert(pid, HashSet::new());
            }
        }
    }
    for entry in windows {
        let Some(pid) = entry.window.process_id else {
            continue;
        };
        if entry.onscreen {
            candidates.remove(&pid);
        } else if let Some(ids) = candidates.get_mut(&pid) {
            ids.insert(entry.window.native_window_id.clone());
        }
    }
    candidates.retain(|pid, _| ax_empty(*pid));
    candidates
}

#[derive(Default)]
pub(super) struct EmptySamples {
    previous: HashMap<u32, HashSet<String>>,
    sampled_at: Option<Instant>,
}

impl EmptySamples {
    pub fn observe(
        &mut self,
        current: HashMap<u32, HashSet<String>>,
        now: Instant,
    ) -> HashSet<String> {
        let mut closed = HashSet::new();
        if self
            .sampled_at
            .is_some_and(|last| now.duration_since(last) >= Duration::from_millis(600))
        {
            for (pid, ids) in &current {
                if self.previous.get(pid) == Some(ids) {
                    closed.extend(ids.iter().cloned());
                }
            }
        }
        self.previous = current;
        self.sampled_at = Some(now);
        closed
    }
}

/// Dock can reuse a window and minimize it between two watchdog snapshots.
/// Probe only processes with a confirmed remnant, once per process. A
/// redacted CG title is usable only for a one-to-one match.
pub(super) fn reopened_minimized_ids(
    windows: &[DesktopWindow],
    tracked: &HashSet<String>,
    mut sole_minimized_title: impl FnMut(u32) -> Option<String>,
) -> HashSet<String> {
    let mut checked = HashSet::new();
    let mut reopened = HashSet::new();
    for entry in windows {
        if entry.onscreen || !tracked.contains(&entry.window.native_window_id) {
            continue;
        }
        let Some(pid) = entry.window.process_id else {
            continue;
        };
        if !checked.insert(pid) {
            continue;
        }
        let Some(title) = sole_minimized_title(pid) else {
            continue;
        };
        let candidates = windows.iter().filter(|w| w.window.process_id == Some(pid));
        let sole = candidates.clone().count() == 1;
        // Unnamed backing surfaces (including the Notes title bars) cannot
        // identify a document. Use a redacted match only if it is the sole CG entry.
        let mut matches = candidates.filter(|w| {
            if w.redacted {
                sole
            } else {
                w.window.title == title
            }
        });
        let Some(found) = matches.next() else {
            continue;
        };
        if matches.next().is_none()
            && !found.onscreen
            && tracked.contains(&found.window.native_window_id)
        {
            reopened.insert(found.window.native_window_id.clone());
        }
    }
    reopened
}

/// Keep confirmed CG remnants out of discovery until they disappear or
/// reopen. `tracked` is the snapshot taken before the desktop query.
pub(super) fn filter_closed_windows(
    windows: &mut Vec<DesktopWindow>,
    tracked: &HashSet<String>,
    closed: &mut HashSet<String>,
) {
    closed.retain(|id| {
        !tracked.contains(id)
            || windows
                .iter()
                .any(|w| !w.onscreen && w.window.native_window_id == *id)
    });
    windows.retain(|w| !closed.contains(&w.window.native_window_id));
}

// Notes includes the localized count in AXTitle but not in the main CG title.
pub(super) fn notes_window_title(title: String, app: &str) -> String {
    let count = title.strip_prefix(app).and_then(|s| s.strip_prefix(" – "));
    if count.is_some_and(|s| s.starts_with(char::is_numeric)) {
        app.to_owned()
    } else {
        title
    }
}

// Chrome appends " - Google Chrome" and sometimes " (Incognito)" to
// AXTitle, while Core Graphics reports just the document title.
fn has_app_suffix(ax_title: &str, title: &str, app_name: &str) -> bool {
    let Some(suffix) = ax_title
        .strip_prefix(title)
        .and_then(|rest| rest.strip_prefix(" - "))
        .and_then(|rest| rest.strip_prefix(app_name))
    else {
        return false;
    };
    suffix.is_empty() || (suffix.starts_with(" (") && suffix.ends_with(')'))
}

pub(super) fn select_ax_window(
    titles: &[Option<String>],
    target: &Target<'_>,
    app_name: Option<&str>,
) -> Option<usize> {
    if let [only] = titles {
        if target.sole_window
            && (target.title.is_none() || only.as_deref().is_none_or(|v| v.trim().is_empty()))
        {
            return Some(0);
        }
    }
    let title = target.title?;
    let mut exact = titles
        .iter()
        .enumerate()
        .filter(|(_, candidate)| candidate.as_deref() == Some(title));
    if let Some((index, _)) = exact.next() {
        return exact.next().is_none().then_some(index);
    }
    let app = app_name?;
    let mut decorated = titles.iter().enumerate().filter(|(_, candidate)| {
        candidate
            .as_deref()
            .is_some_and(|v| has_app_suffix(v, title, app))
    });
    let (index, _) = decorated.next()?;
    decorated.next().is_none().then_some(index)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notes(number: u32) -> DesktopWindow {
        DesktopWindow {
            onscreen: false,
            window: PlatformWindow {
                native_window_id: encode_macos_window_id(42, number),
                process_id: Some(42),
                title: "Notes".into(),
                process_path: None,
            },
            redacted: true,
        }
    }

    #[test]
    fn watchdog_requires_consecutive_empty_reads_for_the_same_bound_set() {
        let id = encode_macos_window_id(42, 99);
        let bound = HashSet::from([id.clone()]);
        let mut samples = EmptySamples::default();
        let start = Instant::now();
        let sample =
            |windows: &[DesktopWindow], empty| empty_offscreen_sets(windows, &bound, |_| empty);
        let mut visible = notes(115);
        visible.onscreen = true;
        assert!(empty_offscreen_sets(&[notes(99), visible], &bound, |_| panic!()).is_empty());
        assert!(empty_offscreen_sets(&[notes(88)], &bound, |_| panic!()).is_empty());
        for (tick, observation) in [
            sample(&[notes(99)], true),
            sample(&[notes(99)], false),
            sample(&[notes(99), notes(115)], true),
            sample(&[notes(99)], true),
        ]
        .into_iter()
        .enumerate()
        {
            assert!(samples
                .observe(observation, start + Duration::from_secs(tick as u64))
                .is_empty());
        }
        assert_eq!(
            samples.observe(sample(&[notes(99)], true), start + Duration::from_secs(4)),
            bound
        );
    }

    #[test]
    fn closed_notes_remnants_stay_out_of_discovery_until_reopened() {
        let id = encode_macos_window_id(42, 99);
        let main_id = encode_macos_window_id(42, 115);
        let remnants = || {
            let mut main = notes(115);
            main.redacted = false;
            vec![main, notes(99)]
        };
        let mut closed = HashSet::new();
        let mut reads = 0;
        let error = focus_bound_window(
            &id,
            |_| Ok(remnants()),
            |_, _, _| {
                reads += 1;
                Err(FocusError::EmptyWindows)
            },
            |ids| closed = ids,
        )
        .unwrap_err();
        assert_eq!(error.code.as_str(), "WindowClosed");
        assert_eq!(reads, 11);
        assert_eq!(closed, HashSet::from([id.clone(), main_id.clone()]));

        // Both watchdog ticks and the pre-launch snapshot must skip the old IDs.
        for _ in 0..3 {
            let mut windows = remnants();
            windows.push(notes(101));
            filter_closed_windows(&mut windows, &closed.clone(), &mut closed);
            assert_eq!(windows.len(), 1);
            assert_eq!(
                windows[0].window.native_window_id,
                encode_macos_window_id(42, 101)
            );
        }
        // Notes may reuse the main CG window when "open" reactivates the process.
        let mut reopened = remnants();
        reopened[0].onscreen = true;
        filter_closed_windows(&mut reopened, &closed.clone(), &mut closed);
        assert_eq!(reopened.len(), 1);
        assert_eq!(reopened[0].window.native_window_id, main_id);
        assert_eq!(closed, HashSet::from([id]));
        reopened[0].onscreen = false;
        filter_closed_windows(&mut reopened, &closed.clone(), &mut closed);
        assert_eq!(reopened.len(), 1, "reopened window can be minimized");
        assert!(closed.is_empty(), "forget IDs that disappeared");
    }

    #[test]
    fn reused_id_minimized_before_watchdog_is_recovered_only_with_unique_evidence() {
        let id = encode_macos_window_id(42, 99);
        let other_id = encode_macos_window_id(42, 100);
        let mut closed = HashSet::from([id.clone(), other_id.clone()]);
        let mut target = notes(99);
        target.redacted = false;
        let mut sibling = notes(100);
        sibling.redacted = false;
        let mut unrelated = notes(101);
        unrelated.window.process_id = Some(43);
        unrelated.window.native_window_id = encode_macos_window_id(43, 101);
        let mut windows = vec![target, sibling, unrelated];
        let mut probes = 0;
        let mut probe = |pid| {
            assert_eq!(pid, 42, "only probe the process with closed IDs");
            probes += 1;
            Some("Notes".to_owned())
        };
        assert!(reopened_minimized_ids(&windows, &closed, &mut probe).is_empty());
        assert_eq!(probes, 1, "probe once even with two remnants");
        windows[1].window.title = "Other".into();
        assert!(reopened_minimized_ids(&windows, &closed, |_| None).is_empty());
        assert!(reopened_minimized_ids(&windows, &closed, |_| Some("Different".into())).is_empty());
        let tracked = closed.clone();
        let reopened = reopened_minimized_ids(&windows, &tracked, |_| Some("Notes".into()));
        assert_eq!(reopened, HashSet::from([id.clone()]));
        closed.retain(|id| !reopened.contains(id));
        filter_closed_windows(&mut windows, &tracked, &mut closed);
        assert_eq!(closed, HashSet::from([other_id]));
        assert_eq!(windows[0].window.native_window_id, id);
        assert!(!windows[0].onscreen);
    }

    #[test]
    fn notes_count_matches_the_main_window_even_with_unnamed_backing_surfaces() {
        let title = notes_window_title("Notes – 2 notes".into(), "Notes");
        assert_eq!(title, "Notes");
        assert_eq!(
            notes_window_title("备忘录 – 3 条备忘录".into(), "备忘录"),
            "备忘录"
        );
        assert_eq!(
            notes_window_title("Notes – Draft".into(), "Notes"),
            "Notes – Draft"
        );
        let mut main = notes(184);
        main.redacted = false;
        let closed = HashSet::from([main.window.native_window_id.clone()]);
        let windows = [main, notes(185), notes(183)];
        assert_eq!(
            reopened_minimized_ids(&windows, &closed, |_| Some(title.clone())),
            closed
        );
        let target = Target {
            title: Some("Notes"),
            sole_window: true,
        };
        assert_eq!(
            select_ax_window(&[Some(title.clone())], &target, Some("Notes")),
            Some(0)
        );
        assert_eq!(
            select_ax_window(&[Some(title), Some("Notes".into())], &target, Some("Notes")),
            None
        );
    }

    #[test]
    fn minimized_redacted_reuse_requires_one_cg_candidate() {
        let id = encode_macos_window_id(42, 99);
        let closed = HashSet::from([id]);
        let probe = |_| Some("Paper draft".into());
        assert!(reopened_minimized_ids(&[notes(99), notes(100)], &closed, probe).is_empty());
        assert_eq!(reopened_minimized_ids(&[notes(99)], &closed, probe), closed);
        let mut visible = notes(99);
        visible.onscreen = true;
        assert!(
            reopened_minimized_ids(&[visible], &closed, |_| panic!("already visible")).is_empty()
        );
    }

    #[test]
    fn same_title_cg_sibling_is_ambiguous_even_when_ax_only_lists_the_survivor() {
        let error = focus_bound_window(
            &encode_macos_window_id(42, 99),
            |_| {
                let mut closed = notes(99);
                let mut survivor = notes(100);
                closed.redacted = false;
                survivor.redacted = false;
                survivor.onscreen = true;
                Ok(vec![closed, survivor])
            },
            |_, target, _| {
                assert_eq!(
                    select_ax_window(&[Some("Notes".into())], &target, None),
                    None
                );
                Err(FocusError::Retry)
            },
            |_| panic!("ambiguous selection must preserve bindings"),
        )
        .unwrap_err();
        assert_eq!(error.code.as_str(), "FocusDenied");
    }

    #[test]
    fn empty_ax_windows_with_an_onscreen_sibling_keeps_the_binding() {
        let error = focus_bound_window(
            &encode_macos_window_id(42, 99),
            |_| {
                let mut sibling = notes(100);
                sibling.onscreen = true;
                Ok(vec![notes(99), sibling])
            },
            |_, _, _| Err(FocusError::EmptyWindows),
            |_| panic!("visible sibling contradicts empty AXWindows"),
        )
        .unwrap_err();
        assert_eq!(error.code.as_str(), "FocusDenied");
    }

    #[test]
    fn ax_failure_or_restore_during_empty_reads_keeps_the_binding() {
        for first in [-25211, -25204, -25212, 0] {
            let mut reads = 0;
            let error = focus_bound_window(
                &encode_macos_window_id(42, 99),
                |_| Ok(vec![notes(99)]),
                |_, _, restored| {
                    reads += 1;
                    if reads == 1 {
                        ax_success(first)?;
                        return focus_selected(true, restored, || 0, || panic!("minimized"));
                    }
                    Err(FocusError::EmptyWindows)
                },
                |_| panic!("inconclusive evidence must not suppress a window"),
            )
            .unwrap_err();
            assert_eq!(error.code.as_str(), "FocusDenied");
            if first == -25211 {
                assert_eq!(reads, 1);
                assert!(error.message.contains("辅助功能"));
            }
        }
    }

    #[test]
    fn redacted_minimized_notes_keeps_binding_through_ax_retries() {
        let id = encode_macos_window_id(42, 99);
        let mut attempts = 0;
        let result = focus_bound_window(
            &id,
            |bound| {
                // Without the bound ID, discovery filters the unnamed offscreen window.
                Ok(bound.contains(&id).then(|| notes(99)).into_iter().collect())
            },
            |pid, target, restored| {
                attempts += 1;
                assert_eq!(pid, 42);
                assert_eq!(target.title, None);
                if attempts <= 2 {
                    return Err(FocusError::EmptyWindows);
                }
                assert_eq!(
                    select_ax_window(&[Some("Paper draft".into())], &target, Some("Notes")),
                    Some(0)
                );
                focus_selected(
                    attempts <= 6,
                    restored,
                    || {
                        assert_eq!(attempts, 3, "restore once during the animation");
                        0
                    },
                    || {
                        assert!(attempts > 6, "never activate while minimized");
                        match attempts {
                            7 => ax_success(-25204),
                            8 => ax_success(-25212),
                            _ => Ok(()),
                        }
                    },
                )
            },
            |_| panic!("a restored window is live"),
        )
        .unwrap();
        assert!(result.focused && result.restored);
        assert_eq!(attempts, 9);
    }

    #[test]
    fn ambiguous_live_window_is_denied_and_missing_id_is_closed() {
        let id = encode_macos_window_id(42, 99);
        let error = focus_bound_window(
            &id,
            |_| Ok(vec![notes(99), notes(100)]),
            |_, target, _| {
                assert_eq!(
                    select_ax_window(&[Some("Notes".into())], &target, None),
                    None
                );
                assert_eq!(
                    select_ax_window(
                        &[Some("Notes".into()), Some("Paper draft".into())],
                        &target,
                        None
                    ),
                    None
                );
                Err(FocusError::Retry)
            },
            |_| panic!("ambiguous windows are live"),
        )
        .unwrap_err();
        assert_eq!(error.code.as_str(), "FocusDenied");

        let error = focus_bound_window(
            &id,
            |_| Ok(vec![notes(100)]),
            |_, _, _| panic!("must not raise a surviving sibling"),
            |_| panic!("missing IDs have no CG remnants"),
        )
        .unwrap_err();
        assert_eq!(error.code.as_str(), "WindowClosed");
    }

    #[test]
    fn focus_does_not_raise_an_unrelated_or_ambiguous_ax_window() {
        let target = Target {
            title: Some("target"),
            sole_window: true,
        };
        assert_eq!(
            select_ax_window(&[Some("other".into())], &target, None),
            None
        );
        assert_eq!(select_ax_window(&[None], &target, None), Some(0));
        assert_eq!(
            select_ax_window(
                &[Some("target".into()), Some("target".into())],
                &target,
                None
            ),
            None
        );
        let redacted = Target {
            title: None,
            sole_window: true,
        };
        assert_eq!(select_ax_window(&[], &redacted, None), None);
        assert_eq!(
            select_ax_window(&[Some("Notes".into()), None], &redacted, Some("Notes")),
            None
        );
    }

    #[test]
    fn accessibility_errors_are_not_reported_as_focused() {
        assert!(ax_success(0).is_ok());
        for code in [-25200, -25205, -25211] {
            let Err(FocusError::Failed(error)) = ax_success(code) else {
                panic!("expected denial")
            };
            assert_eq!(error.code.as_str(), "FocusDenied");
            if code == -25211 {
                assert!(error.message.contains("辅助功能"));
            }
        }
    }

    #[test]
    fn unsupported_raise_action_keeps_successful_single_window_app_activation() {
        assert!(ax_raise_success(0, false).is_ok());
        for code in [-25205, -25206] {
            assert!(ax_raise_success(code, true).is_ok());
            assert!(ax_raise_success(code, false).is_err());
        }
        assert!(ax_raise_success(-25211, true).is_err());
        assert!(ax_raise_success(-25200, true).is_err());
    }

    #[test]
    fn accessibility_title_matches_browser_suffix_without_matching_longer_page_titles() {
        let matches = |ax_title| has_app_suffix(ax_title, "New Tab", "Google Chrome");
        assert!(matches("New Tab - Google Chrome"));
        assert!(matches("New Tab - Google Chrome (Incognito)"));
        assert!(!matches("New Tab - Docs - Google Chrome"));
        assert!(!matches("New Tab - Google Chrome Beta"));
        let target = Target {
            title: Some("New Tab"),
            sole_window: false,
        };
        let titles = [
            Some("New Tab - Google Chrome (Incognito)".into()),
            Some("Other".into()),
        ];
        assert_eq!(
            select_ax_window(&titles, &target, Some("Google Chrome")),
            Some(0)
        );
        assert_eq!(
            select_ax_window(&titles[..1], &target, Some("Google Chrome")),
            Some(0)
        );
    }
}
