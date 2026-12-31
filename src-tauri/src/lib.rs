pub mod commands;
pub mod domain;
pub mod errors;
#[cfg(target_os = "macos")]
mod menu_search;
pub mod platform;
pub mod services;
pub mod storage;

pub use errors::AppError;
pub use platform::{MacOsPlatformAdapter, MockPlatformAdapter, PlatformAdapter};

#[cfg(windows)]
pub use platform::WindowsPlatformAdapter;
pub use services::{
    AppService, CapturingWindowChangeSink, WindowChangeSink, WorkspaceWindowsChanged,
    WORKSPACE_WINDOWS_CHANGED_EVENT,
};

use tauri::Manager;
use tauri_plugin_global_shortcut::ShortcutState;

pub fn run() {
    let _ = tracing_subscriber::fmt::try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        commands::settings::open_quick_switch(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let app_data = app.path().app_data_dir().map_err(|err| err.to_string())?;
            let service = AppService::open(app_data, crate::platform::default_adapter())
                .map_err(|err| err.to_string())?;
            commands::settings::apply_quick_switch_shortcut(app.handle(), &service, None);
            app.manage(service);
            crate::services::start_window_liveness(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::workspaces::list_workspaces,
            commands::workspaces::create_workspace,
            commands::workspaces::rename_workspace,
            commands::workspaces::delete_workspace,
            commands::workspaces::set_active_workspace,
            commands::apps::list_workspace_apps,
            commands::apps::list_installed_apps,
            commands::apps::search_installed_apps,
            commands::apps::refresh_installed_apps,
            commands::apps::add_manual_app,
            commands::apps::launch_workspace_app,
            commands::apps::focus_workspace_app,
            commands::apps::list_workspace_app_windows,
            commands::apps::focus_native_window,
            commands::apps::remove_workspace_app,
            commands::apps::set_workspace_app_embed,
            commands::apps::embed_workspace_app_window,
            commands::apps::release_embedded_window,
            commands::canvas::get_canvas,
            commands::canvas::save_canvas,
            commands::canvas::save_canvas_asset,
            commands::canvas::read_canvas_asset,
            commands::canvas::upsert_canvas_node,
            commands::canvas::delete_canvas_node,
            commands::settings::get_app_settings,
            commands::settings::update_app_settings,
            #[cfg(target_os = "macos")]
            menu_search::enable_menu_search,
            #[cfg(target_os = "macos")]
            menu_search::show_main_workspace,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Workspace Hub")
        .run(|_app, _event| {
            // Route macOS Quit through the same pending-save check as window close.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { code: None, ref api, .. } = _event {
                if let Some(main) = _app.get_webview_window("main") {
                    if main.close().is_ok() {
                        api.prevent_exit();
                    }
                }
            }
            #[cfg(target_os = "macos")]
            if matches!(_event, tauri::RunEvent::Reopen { .. }) {
                if let Err(error) = menu_search::reopen(_app) {
                    tracing::warn!(%error, "could not reopen Workspace Hub");
                }
            }
        });
}
