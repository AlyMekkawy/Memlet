pub mod campaign;
pub mod commands;
pub mod error;
pub mod files;
pub mod settings;
pub mod store;

use std::sync::Mutex;

use commands::campaign::{self as cmd, AppState};
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let settings_file = app.path().app_data_dir()?.join("settings.json");
            app.manage(AppState {
                session: Mutex::new(None),
                settings_file,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Focused(true) = event {
                cmd::reconcile_on_focus(window, &window.state::<AppState>());
            }
        })
        .invoke_handler(tauri::generate_handler![
            cmd::campaign_check,
            cmd::campaign_open,
            cmd::campaign_create,
            cmd::campaign_close,
            cmd::campaign_recent,
            cmd::campaign_reveal_folder,
            cmd::settings_get,
            cmd::settings_set,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
