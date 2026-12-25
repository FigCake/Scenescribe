pub mod backups;
pub mod files;
pub mod media;
pub mod transcribe;
pub mod translate;
pub mod voice;

use crate::jobs;
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

pub(super) fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("Settings folder not found. ({e})"))
}

pub(super) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let r = tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string()).and_then(|r| r);
    if let Err(e) = &r {
        if e != jobs::CANCELLED {
            crate::applog::line("error", e);
        }
    }
    r
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct JobProgress {
    job_id: String,
    stage: String,
    fraction: f64,
}

pub(super) fn local_dir(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|d| d.join(name)).map_err(|e| format!("Data folder not found. ({e})"))
}

pub(super) fn emitter(app: &AppHandle) -> jobs::Emit {
    let emitter = app.clone();
    std::sync::Arc::new(move |job_id: &str, stage: &str, fraction: f64| {
        let _ = emitter.emit("job-progress", JobProgress { job_id: job_id.into(), stage: stage.into(), fraction });
    })
}
