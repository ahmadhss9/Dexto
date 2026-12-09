#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod builds;

use builds::Workspace;
use tauri::{Emitter, Manager};

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let root = app.path().app_local_data_dir()?.join("builds");
            app.manage(Workspace::new(root)?);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<Workspace>().is_building() {
                    api.prevent_close();
                    let _ = window.emit("build-in-progress", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            builds::list_builds,
            builds::start_build,
            builds::build_log,
            builds::open_output,
            builds::remove_output
        ])
        .run(tauri::generate_context!())
        .expect("Dexto could not start");
}
