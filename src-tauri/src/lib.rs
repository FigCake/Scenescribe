mod applog;
mod asr;
mod cloud_asr;
mod commands;
mod cuda;
mod dvd;
mod engine;
mod gcp;
mod gpu;
mod http;
mod jobs;
mod keys;
mod launch;
mod llm;
mod media;
mod models;
mod parakeet;
mod postprocess;
mod spell;
mod tool;
mod transcript;
mod voice;
mod wav;
mod winpath;
mod workcache;

use tauri::{Emitter, Manager};
use tauri_plugin_window_state::StateFlags;

fn focus_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(p) = launch::pick(&args, &cwd) {
                *app.state::<launch::LaunchPath>().0.lock().unwrap() = Some(p);
                let _ = app.emit("open-path", ());
            }
            focus_main(app);
        }))
        .manage(jobs::Jobs::default())
        .manage(launch::LaunchPath(std::sync::Mutex::new(launch::pick(&std::env::args().collect::<Vec<_>>(), ""))))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .setup(|app| {
            if let Ok(dir) = app.path().app_log_dir() {
                applog::init(&dir);
            }
            if let Ok(work) = app.path().app_local_data_dir().map(|d| d.join("work")) {
                std::thread::spawn(move || workcache::prune(&work, std::time::SystemTime::now(), workcache::MAX_AGE, workcache::MAX_TOTAL));
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if let Some(w) = handle.get_webview_window("main") {
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::files::installer_language,
            commands::files::read_text_file,
            commands::backups::backup_project,
            commands::backups::list_backups,
            commands::files::write_text_file,
            commands::files::load_settings,
            commands::files::save_settings,
            commands::files::load_recovery,
            commands::files::save_recovery,
            commands::files::clear_recovery,
            commands::files::set_aside,
            commands::files::path_info,
            commands::media::probe_media,
            commands::media::extract_audio,
            commands::media::make_audio_sample,
            commands::media::make_preview,
            commands::media::cancel_job,
            commands::files::read_small_file,
            commands::media::allow_media_file,
            commands::transcribe::list_models,
            commands::transcribe::download_model,
            commands::transcribe::delete_model,
            commands::transcribe::gpu_report,
            commands::transcribe::transcribe,
            commands::voice::separate_voices,
            commands::transcribe::cuda_status,
            commands::transcribe::cuda_download,
            commands::transcribe::cuda_remove,
            commands::translate::llm_set_key,
            commands::translate::llm_key_status,
            commands::translate::llm_models,
            commands::translate::llm_complete,
            commands::translate::llm_set_vertex,
            commands::files::read_legal,
            commands::media::detect_shots,
            commands::media::extract_subtitle,
            commands::media::waveform,
            commands::transcribe::transcribe_clip,
            commands::transcribe::transcribe_clips,
            commands::translate::llm_vertex_info,
            commands::media::work_cache_size,
            commands::media::clear_work_cache,
            commands::files::log_message,
            commands::files::open_log_folder,
            commands::files::latest_version,
            commands::files::open_download_page,
            commands::files::take_launch_path,
            commands::translate::spell_check
        ])
        .run(tauri::generate_context!())
        .expect("Failed to start Scenescribe");
}

