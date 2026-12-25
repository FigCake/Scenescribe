use super::transcribe::sherpa_dir;
use super::{blocking, emitter, local_dir};
use crate::{jobs, models, voice};
use tauri::{AppHandle, Manager};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceArgs {
    wav_path: String,
    cues: Vec<voice::Span>,
    num_voices: Option<usize>,
    threshold: f32,
}

#[tauri::command]
pub async fn separate_voices(app: AppHandle, job_id: String, args: VoiceArgs) -> Result<voice::VoiceResult, String> {
    let dir = sherpa_dir(&app);
    let models_dir = local_dir(&app, "models")?;
    let work = local_dir(&app, "work")?.join("voice");
    let emit = emitter(&app);
    let model = models::find(models::VOICE_MODEL_ID)?;
    let req = voice::VoiceRequest {
        wav_path: args.wav_path,
        model_path: models::model_path(&models_dir, model).to_string_lossy().into_owned(),
        cues: args.cues,
        num_voices: args.num_voices,
        threshold: args.threshold.clamp(0.3, 0.9),
    };
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        voice::run(&work, &dir, &emit, &jobs, &job_id, &req)
    }).await
}
