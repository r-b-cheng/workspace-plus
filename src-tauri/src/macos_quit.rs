//! AppKit's Quit (including Cmd-Q and the Dock) precedes Tao's exit events.
use std::sync::OnceLock;

use objc2::runtime::{AnyObject, Imp, Sel};
use objc2::{class, ffi, msg_send, sel};
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &AnyObject) -> usize {
    let Some(main) = APP.get().and_then(|app| app.get_webview_window("main")) else {
        return 1; // NSTerminateNow
    };
    // Cancel AppKit termination and let the normal asynchronous close handler
    // destroy the last window after saving. A write failure keeps it open.
    if let Err(error) = main.close() {
        tracing::error!(%error, "could not request close before quitting");
    }
    0 // NSTerminateCancel
}

pub fn install(app: &AppHandle) -> Result<(), &'static str> {
    // Tauri setup runs on the main thread. Tao owns the delegate and does
    // not implement this optional method. Never replace an existing method.
    unsafe {
        let ns_app: &AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: Option<&AnyObject> = msg_send![ns_app, delegate];
        let class = delegate.ok_or("missing application delegate")?.class();
        let selector = sel!(applicationShouldTerminate:);
        if class.instance_method(selector).is_some() {
            return Err("application delegate already handles termination");
        }
        APP.set(app.clone())
            .map_err(|_| "quit handler already installed")?;
        // NSApplicationTerminateReply is NSUInteger (Q) on 64-bit macOS.
        let handler: extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> usize = should_terminate;
        let imp = std::mem::transmute::<_, Imp>(handler);
        if !ffi::class_addMethod(
            std::ptr::from_ref(class).cast_mut(),
            selector,
            imp,
            c"Q@:@".as_ptr(),
        )
        .as_bool()
        {
            return Err("could not install applicationShouldTerminate:");
        }
    }
    Ok(())
}
