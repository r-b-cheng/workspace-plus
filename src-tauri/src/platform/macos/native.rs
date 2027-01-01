//! macOS-only scan helpers: `open`, Core Graphics window list, Accessibility focus.

use std::collections::HashSet;
use std::ffi::{c_char, c_int, c_void, CStr};
use std::process::Command;
use std::ptr;
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSRunningApplication;

use crate::platform::macos::logic::{
    closed_window_error, decode_macos_window_id, encode_macos_window_id,
    focus_denied_without_permission, window_belongs_to_app, MacosWindowKey, ResolvedMacosTarget,
};
use crate::platform::rules::{launch_result_from_parts, split_launch_args};
use crate::platform::{FocusWindowResult, LaunchAppRequest, LaunchResult, PlatformError, PlatformWindow};

const WINDOW_MATCH_TIMEOUT: Duration = Duration::from_millis(2500);
const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CF_NUMBER_SINT32_TYPE: c_int = 3;
const K_CF_NUMBER_SINT64_TYPE: c_int = 4;
const K_CG_WINDOW_LIST_OPTION_ALL: u32 = 0;
const K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW: u32 = 1 << 3;
const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
const K_AX_ERROR_SUCCESS: i32 = 0;
const K_AX_ERROR_CANNOT_COMPLETE: i32 = -25204;
const K_AX_ERROR_API_DISABLED: i32 = -25211;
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

pub fn list_top_level_windows() -> Result<Vec<PlatformWindow>, PlatformError> {
    list_windows_including_bound(&HashSet::new())
}

pub fn list_windows_including_bound(bound: &HashSet<String>) -> Result<Vec<PlatformWindow>, PlatformError> {
    let self_pid = std::process::id();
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
        let Some(window) = describe_window(item, self_pid, bound, &mut path_cache, registered_executable)
        else {
            continue;
        };
        windows.push(window);
    }
    Ok(windows)
}

fn window_key(dict: CfTypeRef, self_pid: u32) -> Option<MacosWindowKey> {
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
    Some(MacosWindowKey {
        process_id: pid,
        window_number,
    })
}

fn window_title(dict: CfTypeRef) -> Option<String> {
    dict_string(dict, "kCGWindowName").filter(|title| !title.trim().is_empty())
}

fn on_screen(dict: CfTypeRef) -> bool {
    dict_value(dict, "kCGWindowIsOnscreen") == Some(unsafe { kCFBooleanTrue })
}

fn describe_window(
    dict: CfTypeRef,
    self_pid: u32,
    bound: &HashSet<String>,
    path_cache: &mut std::collections::HashMap<u32, Option<String>>,
    appkit_path: impl FnOnce(u32) -> Option<String>,
) -> Option<PlatformWindow> {
    let key = window_key(dict, self_pid)?;
    let pid = key.process_id;
    let native_window_id = encode_macos_window_id(pid, key.window_number);
    let title = window_title(dict).or_else(|| {
        // Keep unnamed backing windows out of discovery. The owner name is
        // for display only, never a substitute for a redacted title in AX.
        if !bound.contains(&native_window_id) && !on_screen(dict) {
            return None;
        }
        dict_string(dict, "kCGWindowOwnerName")
    })?;
    let process_path = path_cache
        .entry(pid)
        // After an in-place update proc_pidpath can point at a temporary
        // code_sign_clone .app.bundle while AppKit retains the launch URL.
        .or_insert_with(|| appkit_path(pid).or_else(|| process_path_for_pid(pid)))
        .clone();
    Some(PlatformWindow {
        native_window_id,
        process_id: Some(pid),
        title,
        process_path,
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
    let key = decode_macos_window_id(native_window_id).ok_or_else(closed_window_error)?;
    let target = focus_target(&key)?;

    if !is_process_trusted() {
        return Err(focus_denied_without_permission());
    }

    raise_window(&key, target.title.as_deref())
}

struct FocusTarget {
    title: Option<String>,
    on_screen: bool,
}

// Query the exact binding even when the window is minimized and its title
// is hidden. Discovery intentionally filters out such unbound windows.
fn focus_target(key: &MacosWindowKey) -> Result<FocusTarget, PlatformError> {
    let info = OwnedCf::from_create(unsafe {
        CGWindowListCopyWindowInfo(K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW, key.window_number)
    })
    .ok_or_else(|| PlatformError::internal("could not query target window"))?;
    let count = unsafe { CFArrayGetCount(info.as_ptr()) };
    for index in 0..count {
        let dict = unsafe { CFArrayGetValueAtIndex(info.as_ptr(), index) };
        if !dict.is_null() && window_key(dict, std::process::id()).as_ref() == Some(key) {
            return Ok(FocusTarget {
                title: window_title(dict),
                on_screen: on_screen(dict),
            });
        }
    }
    Err(closed_window_error())
}

// During a minimize/restore animation AX may temporarily be unable to
// complete a request. Never retry permission errors or an unresponsive app.
fn retry_ax(mut operation: impl FnMut() -> i32) -> i32 {
    let started = Instant::now();
    loop {
        let code = operation();
        if code != K_AX_ERROR_CANNOT_COMPLETE || started.elapsed() >= Duration::from_millis(350) {
            return code;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

fn ax_attribute(element: CfTypeRef, attribute: CfStringRef) -> (i32, Option<OwnedCf>) {
    let mut value = None;
    let code = retry_ax(|| {
        let mut raw = ptr::null();
        let code = unsafe { AXUIElementCopyAttributeValue(element, attribute, &mut raw) };
        value = OwnedCf::from_create(raw);
        code
    });
    (code, value)
}

fn ax_success(code: i32) -> Result<(), PlatformError> {
    match code {
        K_AX_ERROR_SUCCESS => Ok(()),
        K_AX_ERROR_API_DISABLED => Err(focus_denied_without_permission()),
        _ => Err(PlatformError::focus_denied("系统未能切换目标窗口，请稍后重试。")),
    }
}

fn ax_raise_success(code: i32) -> Result<(), PlatformError> {
    match code {
        K_AX_ERROR_SUCCESS | -25205 | -25206 => Ok(()),
        _ => ax_success(code),
    }
}

fn activate_app(app: CfTypeRef) -> Result<(), PlatformError> {
    let frontmost = cf_string("AXFrontmost").ok_or_else(|| {
        PlatformError::internal("failed to allocate accessibility attribute")
    })?;
    ax_success(retry_ax(|| unsafe {
        AXUIElementSetAttributeValue(app, frontmost.as_ptr(), kCFBooleanTrue)
    }))
}

fn raise_window(
    key: &MacosWindowKey,
    title: Option<&str>,
) -> Result<FocusWindowResult, PlatformError> {
    let app = OwnedCf::from_create(unsafe { AXUIElementCreateApplication(key.process_id as i32) })
        .ok_or_else(closed_window_error)?;
    let app_name = autoreleasepool(|_| {
        let running =
            NSRunningApplication::runningApplicationWithProcessIdentifier(key.process_id as i32)?;
        Some(running.localizedName()?.to_string())
    });
    let restored = raise_named_ax_window(app.as_ptr(), title, app_name.as_deref())?;
    if restored.is_none() {
        // App activation alone cannot restore a minimized window. Recheck
        // identity before falling back so a real close is still reported.
        if !focus_target(key)?.on_screen {
            return Err(PlatformError::focus_denied("系统未能切换目标窗口，请稍后重试。"));
        }
        activate_app(app.as_ptr())?;
    }
    Ok(FocusWindowResult {
        focused: true,
        restored: restored.unwrap_or(false),
    })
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

fn select_ax_window(
    titles: &[Option<String>],
    title: Option<&str>,
    app_name: Option<&str>,
) -> Option<usize> {
    let Some(title) = title else {
        return (titles.len() == 1).then_some(0);
    };
    let exact: Vec<_> = titles.iter().enumerate()
        .filter(|(_, candidate)| candidate.as_deref() == Some(title))
        .map(|(index, _)| index).collect();
    if let [index] = exact.as_slice() {
        return Some(*index);
    }
    if !exact.is_empty() {
        return None;
    }
    let decorated: Vec<_> = titles.iter().enumerate()
        .filter(|(_, candidate)| match (candidate.as_deref(), app_name) {
            (Some(candidate), Some(app)) => has_app_suffix(candidate, title, app),
            _ => false,
        })
        .map(|(index, _)| index).collect();
    match decorated.as_slice() {
        [index] => Some(*index),
        [] if titles.len() == 1 && titles[0].as_deref().is_none_or(|value| value.trim().is_empty()) => Some(0),
        _ => None,
    }
}

fn raise_named_ax_window(
    app: CfTypeRef,
    title: Option<&str>,
    app_name: Option<&str>,
) -> Result<Option<bool>, PlatformError> {
    let attribute = |name| cf_string(name).ok_or_else(|| {
        PlatformError::internal("failed to allocate accessibility attribute")
    });
    let windows_attr = attribute("AXWindows")?;
    let (err, windows) = ax_attribute(app, windows_attr.as_ptr());
    ax_success(err)?;
    let Some(windows) = windows else {
        return Ok(None);
    };

    let title_attr = attribute("AXTitle")?;
    let minimized_attr = attribute("AXMinimized")?;
    let raise_action = attribute("AXRaise")?;
    let count = unsafe { CFArrayGetCount(windows.as_ptr()) };
    let mut candidates = Vec::new();
    let mut titles = Vec::new();
    for index in 0..count {
        let element = unsafe { CFArrayGetValueAtIndex(windows.as_ptr(), index) };
        if element.is_null() {
            continue;
        }
        candidates.push(element);
        if title.is_none() {
            titles.push(None);
            continue;
        }
        let (title_err, owned) = ax_attribute(element, title_attr.as_ptr());
        let ax_title = match title_err {
            K_AX_ERROR_SUCCESS => owned.as_ref().and_then(|item| cf_string_to_rust(item.as_ptr())),
            -25205 | -25212 => None,
            error => { ax_success(error)?; None },
        };
        titles.push(ax_title);
    }
    let Some(chosen) = select_ax_window(&titles, title, app_name) else {
        return Ok(None);
    };
    let element = candidates[chosen];
    let (min_err, minimized) = ax_attribute(element, minimized_attr.as_ptr());
    let restored = match min_err {
        K_AX_ERROR_SUCCESS if minimized.as_ref().is_some_and(|value| value.as_ptr() == unsafe { kCFBooleanTrue }) => {
            ax_success(retry_ax(|| unsafe {
                AXUIElementSetAttributeValue(element, minimized_attr.as_ptr(), kCFBooleanFalse)
            }))?;
            true
        }
        K_AX_ERROR_SUCCESS | -25205 | -25212 => false,
        error => { ax_success(error)?; false },
    };
    activate_app(app)?;
    ax_raise_success(retry_ax(|| unsafe {
        AXUIElementPerformAction(element, raise_action.as_ptr())
    }))?;
    Ok(Some(restored))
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

    #[test]
    fn focus_does_not_raise_an_unrelated_or_ambiguous_ax_window() {
        let pick = |titles: &[Option<String>]| select_ax_window(titles, Some("target"), None);
        assert_eq!(pick(&[Some("other".into())]), None);
        assert_eq!(pick(&[None]), Some(0));
        assert_eq!(pick(&[Some("target".into()), Some("target".into())]), None);
        let pick_tab = |titles: &[Option<String>]| {
            select_ax_window(titles, Some("New Tab"), Some("Google Chrome"))
        };
        let tab = Some("New Tab - Google Chrome (Incognito)".into());
        assert_eq!(pick_tab(std::slice::from_ref(&tab)), Some(0));
        assert_eq!(pick_tab(&[tab, Some("Other".into())]), Some(0));
    }

    #[test]
    fn redacted_minimized_target_matches_only_a_unique_ax_window() {
        let info = window_info(90, 0, None, false);
        let title = window_title(info.as_CFTypeRef());
        let pick = |titles: &[Option<String>]| {
            select_ax_window(titles, title.as_deref(), Some("Browser"))
        };
        assert!(!on_screen(info.as_CFTypeRef()));
        assert_eq!(pick(&[Some("Shopping list".into())]), Some(0));
        assert_eq!(pick(&[Some("Shopping list".into()), Some("Browser".into())]), None);
        assert_eq!(pick(&[]), None);
    }

    #[test]
    fn retries_transient_ax_failure_but_stops_on_permission_error() {
        let mut transient = [K_AX_ERROR_CANNOT_COMPLETE, K_AX_ERROR_SUCCESS].into_iter();
        assert_eq!(retry_ax(|| transient.next().unwrap()), K_AX_ERROR_SUCCESS);
        let mut denied = [K_AX_ERROR_API_DISABLED].into_iter();
        assert_eq!(retry_ax(|| denied.next().unwrap()), K_AX_ERROR_API_DISABLED);
    }

    #[test]
    fn accessibility_errors_are_not_reported_as_focused() {
        assert!(ax_success(0).is_ok());
        for code in [-25200, -25205, -25211] {
            assert_eq!(ax_success(code).unwrap_err().code.as_str(), "FocusDenied");
        }
    }

    #[test]
    fn unsupported_raise_action_keeps_successful_app_activation() {
        assert!(ax_raise_success(0).is_ok());
        assert!(ax_raise_success(-25205).is_ok());
        assert!(ax_raise_success(-25206).is_ok());
        assert_eq!(ax_raise_success(-25211).unwrap_err().code.as_str(), "FocusDenied");
        assert_eq!(ax_raise_success(-25200).unwrap_err().code.as_str(), "FocusDenied");
    }

    #[test]
    fn accessibility_title_matches_browser_suffix_without_matching_longer_page_titles() {
        let matches = |ax_title| has_app_suffix(ax_title, "New Tab", "Google Chrome");
        assert!(matches("New Tab - Google Chrome"));
        assert!(matches("New Tab - Google Chrome (Incognito)"));
        assert!(!matches("New Tab - Docs - Google Chrome"));
        assert!(!matches("New Tab - Google Chrome Beta"));
    }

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
        let bound = HashSet::new();
        assert!(describe_window(info.as_CFTypeRef(), pid, &bound, &mut cache, |_| None).is_none());
        let window = describe_window(info.as_CFTypeRef(), 1, &bound, &mut cache, |_| None).unwrap();
        assert_eq!(window.title, "Minimized");
        assert_eq!(
            window.process_path.unwrap(),
            process_path_for_pid(pid).unwrap()
        );
    }

    #[test]
    fn redacted_offscreen_window_is_only_reported_for_an_existing_binding() {
        let info = window_info(90, 0, None, false);
        let id = encode_macos_window_id(std::process::id(), 90);
        let mut cache = HashMap::new();
        let bound = HashSet::from([id.clone()]);
        let window = describe_window(info.as_CFTypeRef(), 1, &bound, &mut cache, |_| None).unwrap();
        assert_eq!(window.native_window_id, id);
        assert_eq!(window.title, "Browser");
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
            describe_window(info.as_CFTypeRef(), 1, &HashSet::new(), &mut cache, |pid| {
                assert_eq!(pid, std::process::id());
                lookups += 1;
                Some(path.into())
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
