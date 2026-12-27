pub mod ai;
pub mod campaign;
pub mod commands;
pub mod error;
pub mod files;
pub mod recordings;
pub mod settings;
pub mod store;

use commands::campaign::{self as cmd, AppState};
use commands::{ai as ai_cmd, entities, entries, images, import, recovery, search, windows};
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(images::SCHEME, |context, request, responder| {
            let app = context.app_handle().clone();
            std::thread::spawn(move || {
                let id = request.uri().path().trim_start_matches('/');
                responder.respond(images::serve(&app.state(), id));
            });
        })
        .setup(|app| {
            let settings_file = app.path().app_data_dir()?.join("settings.json");
            let ai = ai::Ai::new(ai_cmd::places(app.handle())?);
            ai_cmd::tell(app.handle(), &ai);
            let cleaner = ai.clone();
            std::thread::spawn(move || cleaner.clean());
            app.manage(AppState::with(settings_file, ai));
            windows::show_main(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) => cmd::reconcile_on_focus(window),
            WindowEvent::CloseRequested { api, .. } => {
                windows::remember_place(window);
                windows::close_after_saving(window, api);
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => windows::follow_place(window),
            WindowEvent::Destroyed => windows::closed(window),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            cmd::campaign_check,
            cmd::campaign_open,
            cmd::campaign_create,
            cmd::campaign_close,
            cmd::campaign_recent,
            cmd::campaign_reveal_folder,
            cmd::recordings_reveal_folder,
            cmd::recording_list,
            cmd::settings_get,
            cmd::settings_set,
            windows::close_heard,
            windows::close_refused,
            windows::close_ack,
            windows::popout_open,
            windows::popouts_close,
            windows::entry_show,
            windows::page_show,
            entries::entry_list,
            entries::entry_get,
            entries::entry_create,
            entries::entry_save,
            entries::version_list,
            entries::version_get,
            entries::version_save,
            entries::version_delete,
            entries::version_timing,
            entries::version_faces,
            entries::version_sound,
            entries::version_connect,
            entries::entry_convert,
            entries::entry_delete,
            entries::entry_restore,
            entities::entity_list,
            entities::entity_create,
            entities::entity_rename_key,
            entities::entity_mentions,
            entities::entity_type_list,
            entities::entity_type_save,
            entities::entity_type_delete,
            images::portrait_list,
            images::portrait_add,
            images::portrait_remove,
            images::portrait_set_primary,
            images::portrait_reorder,
            images::avatar_list,
            images::avatar_add,
            images::avatar_remove,
            images::map_list,
            images::map_import,
            images::map_rename,
            images::map_remove,
            images::map_overlay_get,
            images::map_overlay_set,
            images::map_region_link,
            images::map_document_get,
            images::map_document_set,
            images::map_create,
            images::map_picture_add,
            images::map_file_read,
            search::search_query,
            ai_cmd::part_list,
            ai_cmd::preset_list,
            ai_cmd::model_list,
            ai_cmd::part_download,
            ai_cmd::part_stop,
            ai_cmd::models_reveal_folder,
            ai_cmd::job_list,
            ai_cmd::job_needs,
            ai_cmd::job_start,
            ai_cmd::job_continue,
            ai_cmd::job_discard,
            ai_cmd::job_stop,
            ai_cmd::notes_start,
            ai_cmd::track_preview,
            import::import_preview,
            import::import_run,
            recovery::recovery_scan,
            recovery::recovery_repair,
            recovery::index_rebuild,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
