//! macOS-only scan helpers: `open`, Core Graphics window list, Accessibility focus.

use std::collections::HashSet;
use std::ffi::{c_char, c_int, c_void, CStr};
use std::process::Command;
use std::ptr;
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSRunningApplication;

use super::focus::{
    ax_raise_success, ax_success, filter_closed_windows, focus_bound_window, focus_selected,
    notes_window_title, reopened_minimized_ids, select_ax_window, DesktopWindow, FocusError,
    Target,
};
use crate::platform::macos::logic::{
    decode_macos_window_id, encode_macos_window_id, focus_denied_without_permission,
    window_belongs_to_app, ResolvedMacosTarget,
};
use crate::platform::rules::{launch_result_from_parts, split_launch_args};
use crate::platform::{
    FocusWindowResult, LaunchAppRequest, LaunchResult, PlatformError, PlatformWindow,
};

const WINDOW_MATCH_TIMEOUT: Duration = Duration::from_millis(2500);
const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CF_NUMBER_SINT32_TYPE: c_int = 3;
const K_CF_NUMBER_SINT64_TYPE: c_int = 4;
const K_CG_WINDOW_LIST_OPTION_ALL: u32 = 0;
const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
const K_AX_ERROR_SUCCESS: i32 = 0;
const PROC_ALL_PIDS: u32 = 1;
const PROC_PIDPATHINFO_MAXSIZE: usize = 4096;

type CfTypeRef = *const c_void;
type CfStringRef = *const c_void;
type CfArrayRef = *const c_void;
type CfDictionaryRef = *const c_void;
type CfNumberRef = *const c_void;
type CfBooleanRef = *const c_void;
type CfIndex = isize;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CfTypeRef);
    fn CFGetTypeID(cf: CfTypeRef) -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFStringCreateWithCString(
        alloc: CfTypeRef,
        c_str: *const c_char,
        encoding: u32,
    ) -> CfStringRef;
    fn CFStringGetLength(the_string: CfStringRef) -> CfIndex;
    fn CFStringGetCString(
        the_string: CfStringRef,
        buffer: *mut c_char,
        buffer_size: CfIndex,
        encoding: u32,
    ) -> u8;
    fn CFArrayGetCount(the_array: CfArrayRef) -> CfIndex;
    fn CFArrayGetValueAtIndex(the_array: CfArrayRef, idx: CfIndex) -> CfTypeRef;
    fn CFDictionaryGetValueIfPresent(
        the_dict: CfDictionaryRef,
        key: CfTypeRef,
        value: *mut CfTypeRef,
    ) -> u8;
    fn CFNumberGetValue(number: CfNumberRef, the_type: c_int, value_ptr: *mut c_void) -> u8;
    static kCFBooleanTrue: CfBooleanRef;
    static kCFBooleanFalse: CfBooleanRef;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CfArrayRef;
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> CfTypeRef;
    fn AXUIElementSetMessagingTimeout(element: CfTypeRef, seconds: f32) -> i32;
    fn AXUIElementCopyAttributeValue(
        element: CfTypeRef,
        attribute: CfStringRef,
        value: *mut CfTypeRef,
    ) -> i32;
    fn AXUIElementSetAttributeValue(
        element: CfTypeRef,
        attribute: CfStringRef,
        value: CfTypeRef,
    ) -> i32;
    fn AXUIElementPerformAction(element: CfTypeRef, action: CfStringRef) -> i32;
}

extern "C" {
    fn proc_pidpath(pid: c_int, buffer: *mut c_char, buffersize: u32) -> c_int;
    fn proc_listpids(kind: u32, typeinfo: u32, buffer: *mut c_int, buffersize: c_int) -> c_int;
}

struct OwnedCf(CfTypeRef);

impl OwnedCf {
    fn from_create(ptr: CfTypeRef) -> Option<Self> {
        if ptr.is_null() {
            None
        } else {
            Some(Self(ptr))
        }
    }

    fn as_ptr(&self) -> CfTypeRef {
        self.0
    }
}

impl Drop for OwnedCf {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) }
        }
    }
}

fn cf_string(value: &str) -> Option<OwnedCf> {
    let c_string = std::ffi::CString::new(value).ok()?;
    let created = unsafe {
        CFStringCreateWithCString(ptr::null(), c_string.as_ptr(), K_CF_STRING_ENCODING_UTF8)
    };
    OwnedCf::from_create(created)
}

fn cf_string_to_rust(value: CfStringRef) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let len = unsafe { CFStringGetLength(value) };
    if len < 0 {
        return None;
    }
    let buf_size = (len as usize).saturating_mul(4).saturating_add(8);
    let mut buf = vec![0u8; buf_size];
    let ok = unsafe {
        CFStringGetCString(
            value,
            buf.as_mut_ptr() as *mut c_char,
            buf_size as CfIndex,
            K_CF_STRING_ENCODING_UTF8,
        )
    };
    if ok == 0 {
        return None;
    }
    let cstr = unsafe { CStr::from_ptr(buf.as_ptr() as *const c_char) };
    Some(cstr.to_string_lossy().into_owned())
}

fn cf_number_i64(number: CfNumberRef) -> Option<i64> {
    if number.is_null() {
        return None;
    }
    let mut value64: i64 = 0;
    let ok = unsafe {
        CFNumberGetValue(
            number,
            K_CF_NUMBER_SINT64_TYPE,
            &mut value64 as *mut i64 as *mut c_void,
        )
    };
    if ok != 0 {
        return Some(value64);
    }
    let mut value32: i32 = 0;
    let ok = unsafe {
        CFNumberGetValue(
            number,
            K_CF_NUMBER_SINT32_TYPE,
            &mut value32 as *mut i32 as *mut c_void,
        )
    };
    if ok != 0 {
        Some(value32 as i64)
    } else {
        None
    }
}

fn dict_value(dict: CfDictionaryRef, key: &str) -> Option<CfTypeRef> {
    let key_cf = cf_string(key)?;
    let mut value: CfTypeRef = ptr::null();
    let present = unsafe { CFDictionaryGetValueIfPresent(dict, key_cf.as_ptr(), &mut value) };
    if present == 0 || value.is_null() {
        None
    } else {
        Some(value)
    }
}

fn dict_string(dict: CfDictionaryRef, key: &str) -> Option<String> {
    cf_string_to_rust(dict_value(dict, key)?)
}

fn dict_i64(dict: CfDictionaryRef, key: &str) -> Option<i64> {
    cf_number_i64(dict_value(dict, key)?)
}

pub fn is_process_trusted() -> bool {
    unsafe { AXIsProcessTrusted() != 0 }
}

fn registered_executable(pid: u32) -> Option<String> {
    // The watchdog runs on a long-lived Rust thread without a Cocoa run loop.
    autoreleasepool(|_| {
        let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)?;
        let url = app.executableURL()?;
        if !url.isFileURL() {
            return None;
        }
        Some(url.path()?.to_string())
    })
}

fn process_path_for_pid(pid: u32) -> Option<String> {
    let mut buf = vec![0u8; PROC_PIDPATHINFO_MAXSIZE];
    let written = unsafe {
        proc_pidpath(
            pid as c_int,
            buf.as_mut_ptr() as *mut c_char,
            buf.len() as u32,
        )
    };
    if written <= 0 {
        return None;
    }
    let cstr = unsafe { CStr::from_ptr(buf.as_ptr() as *const c_char) };
    let path = cstr.to_string_lossy().into_owned();
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

pub(super) fn list_workspace_windows(
    request: &crate::platform::ListWindowsRequest,
) -> Result<Vec<PlatformWindow>, PlatformError> {
    use super::focus::{confirmed_remnants, empty_offscreen_sets};

    if !request.closed_ids.is_empty() {
        closed_windows().extend(request.closed_ids.iter().cloned());
    }
    if !request.watchdog {
        return list_windows_including_bound(&request.bound_ids);
    }

    let mut windows = desktop_windows(&request.bound_ids, true)?;
    let sample = |windows: &[DesktopWindow]| {
        empty_offscreen_sets(windows, &request.bound_ids, |pid| {
            matches!(ax_windows(pid, true), Err(FocusError::EmptyWindows))
        })
    };
    let first = sample(&windows);
    if !first.is_empty() {
        // Finish confirmation on the watchdog thread before publishing a
        // replacement binding. Hold neither the database nor the remnant lock.
        thread::sleep(Duration::from_millis(600));
        windows = desktop_windows(&request.bound_ids, true)?;
        let closed = confirmed_remnants(&first, sample(&windows));
        windows.retain(|entry| !closed.contains(&entry.window.native_window_id));
        closed_windows().extend(closed);
    }
    Ok(windows.into_iter().map(|entry| entry.window).collect())
}

pub fn list_top_level_windows() -> Result<Vec<PlatformWindow>, PlatformError> {
    // Launch polls every 80 ms. Keep passive AX probes out of that loop.
    Ok(desktop_windows(&HashSet::new(), false)?
        .into_iter()
        .map(|w| w.window)
        .collect())
}

// Shared by focus, launch matching and the watchdog. Never hold the lock
// across a native query or while waiting for an animation.
fn closed_windows() -> MutexGuard<'static, HashSet<String>> {
    static CLOSED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
    CLOSED.lock().unwrap_or_else(|error| error.into_inner())
}

pub(super) fn window_is_open(id: &str) -> bool {
    !closed_windows().contains(id)
}

pub fn list_windows_including_bound(
    bound: &HashSet<String>,
) -> Result<Vec<PlatformWindow>, PlatformError> {
    Ok(desktop_windows(bound, true)?
        .into_iter()
        .map(|w| w.window)
        .collect())
}

fn desktop_windows(
    bound: &HashSet<String>,
    recheck_closed: bool,
) -> Result<Vec<DesktopWindow>, PlatformError> {
    let self_pid = std::process::id();
    // Observe even redacted remnants until CG actually drops their IDs.
    let tracked = closed_windows().clone();
    let probe_pids: HashSet<_> = tracked
        .iter()
        .filter(|_| recheck_closed)
        .filter_map(|id| decode_macos_window_id(id).map(|key| key.process_id))
        .collect();
    let info = unsafe {
        CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ALL | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            0,
        )
    };
    let Some(info) = OwnedCf::from_create(info) else {
        // A failed query is not an empty desktop. The watchdog skips errors.
        return Err(PlatformError::internal("could not query desktop windows"));
    };

    let count = unsafe { CFArrayGetCount(info.as_ptr()) };
    let mut windows = Vec::new();
    let mut path_cache: std::collections::HashMap<u32, Option<String>> =
        std::collections::HashMap::new();

    for index in 0..count {
        let item = unsafe { CFArrayGetValueAtIndex(info.as_ptr(), index) };
        if item.is_null() {
            continue;
        }
        let Some(window) = describe_window(
            item,
            self_pid,
            |pid, id| bound.contains(id) || tracked.contains(id) || probe_pids.contains(&pid),
            &mut path_cache,
            registered_executable,
        ) else {
            continue;
        };
        windows.push(window);
    }
    // Never hold the remnant lock while messaging another process.
    if !probe_pids.is_empty() {
        if is_process_trusted() {
            let reopened = reopened_minimized_ids(&windows, &tracked, sole_minimized_title);
            closed_windows().retain(|id| !reopened.contains(id));
        }
        // Unbound redacted siblings veto ambiguous reuse, but are not discoverable.
        windows.retain(|w| {
            w.onscreen
                || !w.redacted
                || bound.contains(&w.window.native_window_id)
                || tracked.contains(&w.window.native_window_id)
        });
    }
    filter_closed_windows(&mut windows, &tracked, &mut closed_windows());
    Ok(windows)
}

fn describe_window(
    dict: CfTypeRef,
    self_pid: u32,
    include_redacted: impl FnOnce(u32, &str) -> bool,
    path_cache: &mut std::collections::HashMap<u32, Option<String>>,
    appkit_path: impl FnOnce(u32) -> Option<String>,
) -> Option<DesktopWindow> {
    let layer = dict_i64(dict, "kCGWindowLayer").unwrap_or(-1);
    if layer != 0 {
        return None;
    }
    let pid = u32::try_from(dict_i64(dict, "kCGWindowOwnerPID")?).ok()?;
    if pid == 0 || pid == self_pid {
        return None;
    }
    let window_number = u32::try_from(dict_i64(dict, "kCGWindowNumber")?).ok()?;
    if window_number == 0 {
        return None;
    }
    let native_window_id = encode_macos_window_id(pid, window_number);
    let onscreen = dict_value(dict, "kCGWindowIsOnscreen") == Some(unsafe { kCFBooleanTrue });
    let title = dict_string(dict, "kCGWindowName").filter(|title| !title.trim().is_empty());
    let redacted = title.is_none();
    let title = match title {
        Some(title) => title,
        None if include_redacted(pid, &native_window_id) => {
            dict_string(dict, "kCGWindowOwnerName").unwrap_or_default()
        }
        // Avoid discovering offscreen, unnamed backing windows.
        None if onscreen => dict_string(dict, "kCGWindowOwnerName")?,
        None => return None,
    };
    let process_path = path_cache
        .entry(pid)
        // After an in-place update proc_pidpath can point at a temporary
        // code_sign_clone .app.bundle while AppKit retains the launch URL.
        .or_insert_with(|| appkit_path(pid).or_else(|| process_path_for_pid(pid)))
        .clone();
    Some(DesktopWindow {
        onscreen,
        redacted,
        window: PlatformWindow {
            native_window_id,
            process_id: Some(pid),
            title,
            process_path,
        },
    })
}

pub fn launch_app(
    target: &ResolvedMacosTarget,
    request: &LaunchAppRequest,
) -> Result<LaunchResult, PlatformError> {
    let existing: HashSet<String> = list_top_level_windows()
        .unwrap_or_default()
        .into_iter()
        .map(|window| window.native_window_id)
        .collect();

    let mut cmd = Command::new("open");
    cmd.arg(&target.bundle_path);
    let args = split_launch_args(request.launch_args.as_deref());
    if !args.is_empty() {
        cmd.arg("--args");
        cmd.args(args);
    }
    let status = cmd
        .status()
        .map_err(|err| PlatformError::launch_failed(err.to_string()))?;
    if !status.success() {
        return Err(PlatformError::launch_failed(
            "open failed to start the application",
        ));
    }

    let window = wait_for_matching_window(target, &existing);
    let process_id = window
        .as_ref()
        .and_then(|item| item.process_id)
        .or_else(|| find_pid_for_target(target));
    let process_path = window
        .as_ref()
        .and_then(|item| item.process_path.clone())
        .or_else(|| {
            target
                .executable_path
                .as_ref()
                .map(|path| path.to_string_lossy().replace('\\', "/"))
        });
    Ok(launch_result_from_parts(process_id, process_path, window))
}

fn wait_for_matching_window(
    target: &ResolvedMacosTarget,
    existing: &HashSet<String>,
) -> Option<PlatformWindow> {
    let started = Instant::now();
    loop {
        if let Ok(windows) = list_top_level_windows() {
            if let Some(window) = windows.into_iter().find(|window| {
                !existing.contains(&window.native_window_id)
                    && window_belongs_to_app(
                        window.process_path.as_deref(),
                        &target.bundle_path,
                        target.executable_path.as_deref(),
                    )
            }) {
                return Some(window);
            }
        }
        if started.elapsed() >= WINDOW_MATCH_TIMEOUT {
            return None;
        }
        thread::sleep(Duration::from_millis(80));
    }
}

fn find_pid_for_target(target: &ResolvedMacosTarget) -> Option<u32> {
    let needed = unsafe { proc_listpids(PROC_ALL_PIDS, 0, ptr::null_mut(), 0) };
    if needed <= 0 {
        return None;
    }
    let count = (needed as usize) / std::mem::size_of::<c_int>();
    let mut pids = vec![0 as c_int; count];
    let filled = unsafe { proc_listpids(PROC_ALL_PIDS, 0, pids.as_mut_ptr(), needed) };
    if filled <= 0 {
        return None;
    }
    let mut found = None;
    for pid in pids {
        if pid <= 0 {
            continue;
        }
        let pid = pid as u32;
        if window_belongs_to_app(
            process_path_for_pid(pid).as_deref(),
            &target.bundle_path,
            target.executable_path.as_deref(),
        ) {
            found = Some(pid);
        }
    }
    found
}

pub fn focus_window(native_window_id: &str) -> Result<FocusWindowResult, PlatformError> {
    focus_bound_window(
        native_window_id,
        |bound| desktop_windows(bound, false),
        raise_window,
        |ids| {
            closed_windows().extend(ids);
        },
    )
}

fn attribute(name: &str) -> Result<OwnedCf, PlatformError> {
    cf_string(name)
        .ok_or_else(|| PlatformError::internal("failed to allocate accessibility attribute"))
}

const PROBE_TIMEOUT_SECONDS: f32 = 0.1;

fn ax_windows(pid: u32, probe: bool) -> Result<(OwnedCf, OwnedCf, CfIndex), FocusError> {
    if !is_process_trusted() {
        return Err(focus_denied_without_permission().into());
    }

    let app = OwnedCf::from_create(unsafe { AXUIElementCreateApplication(pid as i32) })
        .ok_or(FocusError::Retry)?;
    if probe {
        ax_success(unsafe { AXUIElementSetMessagingTimeout(app.as_ptr(), PROBE_TIMEOUT_SECONDS) })?;
    }
    let windows_attr = attribute("AXWindows")?;
    let mut value: CfTypeRef = ptr::null();
    let err =
        unsafe { AXUIElementCopyAttributeValue(app.as_ptr(), windows_attr.as_ptr(), &mut value) };
    let windows = OwnedCf::from_create(value);
    ax_success(err)?;
    let windows = windows.ok_or(FocusError::Retry)?;
    if unsafe { CFGetTypeID(windows.as_ptr()) != CFArrayGetTypeID() } {
        return Err(FocusError::Retry);
    }
    let count = unsafe { CFArrayGetCount(windows.as_ptr()) };
    if count == 0 {
        return Err(FocusError::EmptyWindows);
    }
    Ok((app, windows, count))
}

fn app_identity(pid: u32) -> Option<(String, bool)> {
    autoreleasepool(|_| {
        let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)?;
        let notes = app
            .bundleIdentifier()
            .is_some_and(|id| id.to_string() == "com.apple.Notes");
        Some((app.localizedName()?.to_string(), notes))
    })
}

// Read-only evidence for a missed onscreen interval. A timeout, missing value
// or multiple AX windows leaves the ID suppressed until a later snapshot.
fn sole_minimized_title(pid: u32) -> Option<String> {
    let (_app, windows, count) = ax_windows(pid, true).ok()?;
    if count != 1 {
        return None;
    }
    let element = unsafe { CFArrayGetValueAtIndex(windows.as_ptr(), 0) };
    if element.is_null() {
        return None;
    }
    ax_success(unsafe { AXUIElementSetMessagingTimeout(element, PROBE_TIMEOUT_SECONDS) }).ok()?;
    let read = |name| {
        let key = attribute(name).ok()?;
        let mut value = ptr::null();
        let err = unsafe { AXUIElementCopyAttributeValue(element, key.as_ptr(), &mut value) };
        let owned = OwnedCf::from_create(value);
        ax_success(err).ok()?;
        owned
    };
    if read("AXMinimized")?.as_ptr() != unsafe { kCFBooleanTrue } {
        return None;
    }
    let title =
        cf_string_to_rust(read("AXTitle")?.as_ptr()).filter(|title| !title.trim().is_empty())?;
    match app_identity(pid) {
        Some((name, true)) => Some(notes_window_title(title, &name)),
        _ => Some(title),
    }
}

fn raise_window(pid: u32, target: Target<'_>, restored: &mut bool) -> Result<(), FocusError> {
    let (app, windows, count) = ax_windows(pid, false)?;
    let identity = app_identity(pid);

    let title_attr = attribute("AXTitle")?;
    let mut titles = Vec::new();
    for index in 0..count {
        let element = unsafe { CFArrayGetValueAtIndex(windows.as_ptr(), index) };
        if element.is_null() {
            return Err(FocusError::Retry);
        }
        let mut title_value: CfTypeRef = ptr::null();
        let title_err = unsafe {
            AXUIElementCopyAttributeValue(element, title_attr.as_ptr(), &mut title_value)
        };
        let owned = OwnedCf::from_create(title_value);
        let ax_title = match title_err {
            K_AX_ERROR_SUCCESS => owned
                .as_ref()
                .and_then(|item| cf_string_to_rust(item.as_ptr())),
            -25205 | -25212 => None,
            error => {
                ax_success(error)?;
                None
            }
        };
        titles.push(match &identity {
            Some((name, true)) if target.title == Some(name.as_str()) => {
                ax_title.map(|title| notes_window_title(title, name))
            }
            _ => ax_title,
        });
    }
    let app_name = identity.as_ref().map(|(name, _)| name.as_str());
    let chosen = select_ax_window(&titles, &target, app_name).ok_or(FocusError::Retry)?;
    let element = unsafe { CFArrayGetValueAtIndex(windows.as_ptr(), chosen as CfIndex) };
    let minimized_attr = attribute("AXMinimized")?;
    let mut minimized_value: CfTypeRef = ptr::null();
    let min_err = unsafe {
        AXUIElementCopyAttributeValue(element, minimized_attr.as_ptr(), &mut minimized_value)
    };
    let minimized = OwnedCf::from_create(minimized_value);
    // Unsupported is permanent. No value during an animation needs a fresh AX element.
    if min_err != -25205 {
        ax_success(min_err)?;
        if minimized.is_none() {
            return Err(FocusError::Retry);
        }
    }
    focus_selected(
        minimized
            .as_ref()
            .is_some_and(|v| v.as_ptr() == unsafe { kCFBooleanTrue }),
        restored,
        || unsafe {
            AXUIElementSetAttributeValue(element, minimized_attr.as_ptr(), kCFBooleanFalse)
        },
        || {
            let frontmost = attribute("AXFrontmost")?;
            ax_success(unsafe {
                AXUIElementSetAttributeValue(app.as_ptr(), frontmost.as_ptr(), kCFBooleanTrue)
            })?;
            let raise_action = attribute("AXRaise")?;
            ax_raise_success(
                unsafe { AXUIElementPerformAction(element, raise_action.as_ptr()) },
                target.sole_window && count == 1,
            )
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::rules::{list_matching_windows, pick_focus_window, WindowMatchHint};
    use core_foundation::base::TCFType;
    use core_foundation::boolean::CFBoolean;
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use std::collections::HashMap;

    fn window_info(number: i32, layer: i32, title: Option<&str>, visible: bool) -> CFDictionary {
        let mut fields = vec![
            // A real PID with a different proc_pidpath exercises lookup precedence.
            (
                "kCGWindowOwnerPID",
                CFNumber::from(std::process::id() as i32).as_CFType(),
            ),
            ("kCGWindowLayer", CFNumber::from(layer).as_CFType()),
            ("kCGWindowNumber", CFNumber::from(number).as_CFType()),
            ("kCGWindowOwnerName", CFString::new("Browser").as_CFType()),
        ];
        if visible {
            fields.push(("kCGWindowIsOnscreen", CFBoolean::true_value().as_CFType()));
        }
        if let Some(title) = title {
            fields.push(("kCGWindowName", CFString::new(title).as_CFType()));
        }
        let pairs: Vec<_> = fields
            .into_iter()
            .map(|(k, v)| (CFString::new(k), v))
            .collect();
        CFDictionary::from_CFType_pairs(&pairs).into_untyped()
    }

    #[test]
    fn named_offscreen_window_uses_process_path_when_appkit_has_no_url() {
        let info = window_info(74, 0, Some("Minimized"), false);
        let mut cache = HashMap::new();
        let pid = std::process::id();
        assert!(
            describe_window(info.as_CFTypeRef(), pid, |_, _| false, &mut cache, |_| None).is_none()
        );
        let window =
            describe_window(info.as_CFTypeRef(), 1, |_, _| false, &mut cache, |_| None).unwrap();
        assert!(!window.redacted);
        assert!(!window.onscreen);
        assert_eq!(window.window.title, "Minimized");
        assert_eq!(
            window.window.process_path.unwrap(),
            process_path_for_pid(pid).unwrap()
        );
    }

    #[test]
    fn redacted_offscreen_window_is_only_reported_for_an_existing_binding() {
        let info = window_info(90, 0, None, false);
        let id = encode_macos_window_id(std::process::id(), 90);
        let mut cache = HashMap::new();
        let bound = HashSet::from([id.clone()]);
        let window = describe_window(
            info.as_CFTypeRef(),
            1,
            |_, id| bound.contains(id),
            &mut cache,
            |_| None,
        )
        .unwrap();
        assert_eq!(window.window.native_window_id, id);
        assert_eq!(window.window.title, "Browser");
        assert!(window.redacted);
        let result = focus_bound_window(
            &id,
            |bound| {
                Ok(describe_window(
                    info.as_CFTypeRef(),
                    1,
                    |_, id| bound.contains(id),
                    &mut cache,
                    |_| None,
                )
                .into_iter()
                .collect())
            },
            |_, target, restored| {
                assert_eq!(
                    select_ax_window(&[Some("Paper draft".into())], &target, Some("Browser")),
                    Some(0)
                );
                if !*restored {
                    *restored = true;
                    return Err(FocusError::Retry);
                }
                Ok(())
            },
            |_| panic!("restored window should not be filtered"),
        )
        .unwrap();
        assert!(result.focused && result.restored);
    }

    #[test]
    fn shared_pid_keeps_distinct_windows_with_registered_executable_and_redacted_titles() {
        let path = "/Applications/Browser.app/Contents/MacOS/Browser";
        let mut cache = HashMap::new();
        let mut lookups = 0;
        let desktop: Vec<_> = [
            window_info(74, 0, None, true),
            window_info(88, 0, Some(" "), true),
            window_info(90, 0, None, false),
            window_info(91, 1, Some("Overlay"), true),
            window_info(0, 0, Some("Invalid"), true),
        ]
        .iter()
        .filter_map(|info| {
            describe_window(
                info.as_CFTypeRef(),
                1,
                |_, _| false,
                &mut cache,
                |pid| {
                    assert_eq!(pid, std::process::id());
                    lookups += 1;
                    Some(path.into())
                },
            )
            .map(|entry| {
                assert!(entry.onscreen);
                entry.window
            })
        })
        .collect();
        assert_eq!(lookups, 1);
        assert_eq!(desktop.len(), 2);
        assert!(desktop.iter().all(|window| window.title == "Browser"));
        let mut hint = WindowMatchHint {
            launch_target: Some("/Applications/Browser.app".into()),
            executable_path: Some(path.into()),
            ..Default::default()
        };
        assert_eq!(list_matching_windows(&desktop, &hint).len(), 2);
        assert!(pick_focus_window(&desktop, &hint).is_none());
        hint.stored_window_id = Some(encode_macos_window_id(std::process::id(), 88));
        let picked = pick_focus_window(&desktop, &hint).unwrap();
        assert_eq!(picked.native_window_id, desktop[1].native_window_id);
        hint.exclude_window_ids.push(picked.native_window_id);
        assert_eq!(list_matching_windows(&desktop, &hint).len(), 1);
    }
}
