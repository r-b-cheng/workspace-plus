use block2::RcBlock;
use objc2_app_kit::NSApplicationDidBecomeActiveNotification;
use objc2_foundation::NSNotificationCenter;
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalPosition, Manager, Rect, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const SEARCH: &str = "menu-search";
const WIDTH: f64 = 420.0;

// The shell calls this after loading its initial workspace and installing the listener.
#[tauri::command]
pub fn enable_menu_search(window: WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle();
    if window.label() != "main" || app.tray_by_id(SEARCH).is_some() {
        return Ok(());
    }

    TrayIconBuilder::with_id(SEARCH)
        .icon(tauri::include_image!("icons/32x32.png"))
        .tooltip("搜索工作区和软件")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                if let Err(error) = open_search(tray.app_handle(), rect) {
                    tracing::warn!(%error, "could not open menu bar search");
                }
            }
        })
        .build(app)?;

    observe_activation(app.clone());

    // A hidden search webview must not keep the process alive after the main window closes.
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if let Some(search) = handle.get_webview_window(SEARCH) {
                let _ = search.destroy();
            }
        }
    });
    Ok(())
}

fn hidden_main_window(app: &AppHandle) -> tauri::Result<Option<WebviewWindow>> {
    let Some(main) = app.get_webview_window("main") else {
        return Ok(None);
    };
    if main.is_visible()? || main.is_minimized()? {
        return Ok(None);
    }
    Ok(Some(main))
}

// Command-Tab activates the app without the Dock's Reopen event. Search also
// activates it, but only after making the popup visible.
fn observe_activation(app: AppHandle) {
    let on_activate = RcBlock::new(move |_| {
        let Some(search) = app.get_webview_window(SEARCH) else {
            return;
        };
        if matches!(search.is_visible(), Ok(false)) {
            if let Err(error) = reopen(&app) {
                tracing::warn!(%error, "could not restore Workspace Hub on activation");
            }
        }
    });
    // SAFETY: AppKit posts on the main thread. The block captures only a
    // Send + Sync AppHandle. The center retains this single observer for
    // the lifetime of the app, just like the menu bar icon.
    unsafe {
        let _ = NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSApplicationDidBecomeActiveNotification),
            None,
            None,
            &on_activate,
        );
    }
}

pub fn reopen(app: &AppHandle) -> tauri::Result<()> {
    if let Some(main) = hidden_main_window(app)? {
        main.show()?;
        main.set_focus()?;
    }
    Ok(())
}

fn open_search(app: &AppHandle, rect: Rect) -> tauri::Result<()> {
    // On macOS Tao reports the cursor in primary-display pixels, but looks up
    // monitors in desktop points. Per-display pixel bounds can overlap.
    // Capture the click location before creating the webview.
    let monitor = match (app.cursor_position(), app.primary_monitor()?) {
        (Ok(cursor), Some(primary)) => {
            let point = cursor.to_logical::<f64>(primary.scale_factor());
            app.monitor_from_point(point.x, point.y)?
        }
        _ => None,
    };

    // Cmd-H hides the app, but AppKit restores its windows when Tao activates
    // it for search focus. Order out the hidden Hub before creating or showing
    // search so it stays hidden until the user explicitly reopens it.
    if let Some(main) = hidden_main_window(app)? {
        main.hide()?;
    }

    let window = match app.get_webview_window(SEARCH) {
        Some(window) => window,
        None => {
            let window =
                WebviewWindowBuilder::new(app, SEARCH, WebviewUrl::App("search.html".into()))
                    .title("搜索工作区和软件")
                    .inner_size(WIDTH, 360.0)
                    .resizable(false)
                    .decorations(false)
                    .always_on_top(true)
                    .visible_on_all_workspaces(true)
                    .visible(false)
                    .build()?;
            let search = window.clone();
            window.on_window_event(move |event| {
                if matches!(event, WindowEvent::Focused(false)) {
                    let _ = search.hide();
                }
            });
            window
        }
    };

    // The tray rectangle uses the clicked display's own scale.
    if let Some(display) = monitor {
        let scale = display.scale_factor();
        let position = rect.position.to_logical::<f64>(scale);
        let size = rect.size.to_logical::<f64>(scale);
        let area = display.work_area();
        let left = area.position.to_logical::<f64>(scale).x;
        let right = left + area.size.to_logical::<f64>(scale).width;
        let x = (position.x + (size.width - WIDTH) / 2.0)
            .min(right - WIDTH - 8.0)
            .max(left + 8.0);
        window.set_position(LogicalPosition::new(x, position.y + size.height + 6.0))?;
    } else {
        window.center()?;
    }
    window.show()?;
    window.set_focus()
}

#[tauri::command]
pub fn show_main_workspace(app: AppHandle, workspace_id: Option<String>) -> tauri::Result<()> {
    let main = app
        .get_webview_window("main")
        .ok_or(tauri::Error::WindowNotFound)?;
    app.show()?;
    main.show()?;
    main.unminimize()?;
    main.set_focus()?;
    if let Some(id) = workspace_id {
        app.emit_to("main", "menu-search:workspace", id)?;
    }
    Ok(())
}
