use super::{blocking, emitter, local_dir};
use crate::{jobs, media, wav};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn probe_media(path: String, dvd: bool) -> Result<media::MediaInfo, String> {
    blocking(move || media::probe(&path, dvd)).await
}

#[tauri::command]
pub async fn extract_audio(app: AppHandle, job_id: String, req: media::ExtractRequest) -> Result<media::ExtractResult, String> {
    let work = app
        .path()
        .app_local_data_dir()
        .map(|d| d.join("work"))
        .map_err(|e| format!("Work folder not found. ({e})"))?;
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        media::extract(&work, &emit, &jobs, &job_id, &req)
    }).await
}

#[tauri::command]
pub async fn make_preview(app: AppHandle, job_id: String, req: media::PreviewRequest) -> Result<String, String> {
    let work = local_dir(&app, "work")?;
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        media::make_preview(&work, &emit, &jobs, &job_id, &req)
    }).await
}

#[tauri::command]
pub async fn waveform(wav_path: String, per_sec: u32) -> Result<Vec<u8>, String> {
    blocking(move || wav::waveform(std::path::Path::new(&wav_path), per_sec)).await
}

#[tauri::command]
pub async fn detect_shots(app: AppHandle, job_id: String, input: String) -> Result<Vec<u64>, String> {
    let work = local_dir(&app, "work")?;
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        media::detect_shots(&work, &emit, &jobs, &job_id, &input, 0.3)
    }).await
}

#[tauri::command]
pub async fn extract_subtitle(app: AppHandle, job_id: String, path: String, track: u32) -> Result<String, String> {
    let work = local_dir(&app, "work")?;
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        media::extract_subtitle(&work, &emit, &jobs, &job_id, &path, track)
    }).await
}

#[tauri::command]
pub async fn make_audio_sample(app: AppHandle, job_id: String, req: media::SampleRequest) -> Result<String, String> {
    let app2 = app.clone();
    let path = blocking(move || {
        let jobs = app2.state::<jobs::Jobs>();
        media::make_sample(&jobs, &job_id, &req)
    }).await?;
    let _ = app;
    Ok(path)
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, job_id: String) {
    app.state::<jobs::Jobs>().cancel(&job_id);
}

#[tauri::command]
pub fn allow_media_file(app: AppHandle, path: String) -> Result<(), String> {
    app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn work_cache_size(app: AppHandle) -> Result<u64, String> {
    let work = local_dir(&app, "work")?;
    blocking(move || Ok(crate::workcache::size(&work))).await
}

#[tauri::command]
pub async fn clear_work_cache(app: AppHandle) -> Result<(), String> {
    if !app.state::<jobs::Jobs>().is_idle() {
        return Err("Stop the running task first.".into());
    }
    let work = local_dir(&app, "work")?;
    blocking(move || crate::workcache::clear(&work)).await
}
