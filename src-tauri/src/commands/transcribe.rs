use super::{blocking, emitter, local_dir};
use crate::{asr, cloud_asr, cuda, engine, gpu, jobs, models, postprocess, transcript, voice};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub(super) fn engine(app: &AppHandle) -> engine::Engine {
    let bundled = app.path().resource_dir().map(|d| d.join("engine").join("whisper")).unwrap_or_default();
    if !bundled.exists() && cfg!(debug_assertions) {
        return engine::Engine { dir: std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("engine").join("whisper"), sherpa_dir: sherpa_dir(app), cuda_dll: cuda_dll(app), cuda_runtime: cuda_runtime(app) };
    }
    engine::Engine { dir: bundled, sherpa_dir: sherpa_dir(app), cuda_dll: cuda_dll(app), cuda_runtime: cuda_runtime(app) }
}

pub(super) fn cuda_dll(app: &AppHandle) -> PathBuf {
    let name = if cfg!(windows) { "ggml-cuda.dll" } else { "libggml-cuda.so" };
    let bundled = app.path().resource_dir().map(|d| d.join("engine").join("cuda")).unwrap_or_default();
    let dir = if !bundled.exists() && cfg!(debug_assertions) { std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("engine").join("cuda") } else { bundled };
    dir.join(name)
}

pub(super) fn cuda_runtime(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().map(|d| cuda::runtime_dir(&d)).unwrap_or_default()
}

#[tauri::command(async)]
pub fn cuda_status(app: AppHandle) -> cuda::CudaStatus {
    cuda::status(&cuda_dll(&app), &cuda_runtime(&app))
}

#[tauri::command]
pub async fn cuda_download(app: AppHandle, job_id: String) -> Result<(), String> {
    let dir = cuda_runtime(&app);
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        cuda::download(&dir, &emit, &jobs, &job_id)
    }).await
}

#[tauri::command(async)]
pub fn cuda_remove(app: AppHandle) -> Result<(), String> {
    cuda::remove(&cuda_runtime(&app))
}

#[tauri::command(async)]
pub fn list_models(app: AppHandle) -> Result<Vec<models::ModelState>, String> {
    Ok(models::list(&local_dir(&app, "models")?))
}

#[tauri::command]
pub async fn download_model(app: AppHandle, job_id: String, id: String) -> Result<String, String> {
    let dir = local_dir(&app, "models")?;
    let emit = emitter(&app);
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        models::download(&dir, &id, &emit, &jobs, &job_id)
    }).await
}

#[tauri::command(async)]
pub fn delete_model(app: AppHandle, id: String) -> Result<(), String> {
    models::delete(&local_dir(&app, "models")?, &id)
}

#[tauri::command]
pub async fn gpu_report(app: AppHandle) -> Result<gpu::GpuReport, String> {
    let eng = engine(&app);
    let models_dir = local_dir(&app, "models")?;
    let scratch = local_dir(&app, "work")?.join("probe");
    tauri::async_runtime::spawn_blocking(move || {
        let vad = models::find(models::VAD_MODEL_ID).map(|m| models::model_path(&models_dir, m)).ok();
        gpu::report(&eng, vad.as_deref(), &scratch)
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeArgs {
    wav_path: String,
    model_id: String,
    language: String,
    prompt: String,
    device: String,
    #[serde(default)]
    fallback_gpu: Option<u32>,
    beam_size: u32,
    vad_threshold: f32,
    #[serde(default)]
    multi_language: bool,
    #[serde(default)]
    keep_sounds: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeResult {
    cues: Vec<postprocess::OutCue>,
    stats: postprocess::Stats,
    language: String,
    language_prob: f32,
    detected: bool,
    fell_back_to_cpu: bool,
    fallback: String,
    resumed_batches: usize,
    total_batches: usize,
    speech_ms: u64,
    sent_audio_ms: u64,
}

pub(super) fn asr_request(app: &AppHandle, args: TranscribeArgs) -> Result<transcript::TranscribeRequest, String> {
    let models_dir = local_dir(app, "models")?;
    let vad = models::find(models::VAD_MODEL_ID)?;
    let cloud = args.model_id.strip_prefix("cloud:").and_then(|r| r.split_once(':')).filter(|(svc, _)| cloud_asr::is_cloud(svc));
    if args.model_id.starts_with("cloud:") && cloud.is_none() {
        return Err(format!("Unknown transcription service: {}", args.model_id));
    }
    let (model_path, engine_name) = match cloud {
        Some((svc, name)) => (name.to_string(), svc.to_string()),
        None => {
            let model = models::find(&args.model_id)?;
            (models::model_path(&models_dir, model).to_string_lossy().into_owned(), if model.engine == "parakeet" { "parakeet".to_string() } else { "whisper".to_string() })
        }
    };
    let (use_gpu, gpu_device, use_cuda) = match args.device.as_str() {
        "cpu" => (false, 0, false),
        d if d.starts_with("cuda:") => (true, d[5..].parse().unwrap_or(0), true),
        d => (true, d.strip_prefix("gpu:").and_then(|n| n.parse().ok()).unwrap_or(0), false),
    };
    Ok(transcript::TranscribeRequest {
        wav_path: args.wav_path,
        model_path,
        vad_model_path: models::model_path(&models_dir, vad).to_string_lossy().into_owned(),
        language: args.language,
        prompt: args.prompt,
        use_gpu,
        gpu_device,
        beam_size: args.beam_size,
        vad_threshold: args.vad_threshold,
        engine: engine_name,
        cuda: use_cuda,
        fallback_gpu: args.fallback_gpu,
        multi_language: args.multi_language,
        keep_sounds: args.keep_sounds,
    })
}

#[tauri::command]
pub async fn transcribe(app: AppHandle, job_id: String, args: TranscribeArgs) -> Result<TranscribeResult, String> {
    let eng = engine(&app);
    let work = local_dir(&app, "work")?.join("asr");
    let emit = emitter(&app);
    let req = asr_request(&app, args)?;
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        let out = asr::transcribe(&work, &eng, &emit, &jobs, &job_id, &req)?;
        let (mut cues, stats) = postprocess::build_cues(&out.segments, &out.speech);
        for c in &mut cues {
            if let Some(l) = out.window_languages.get(c.window) {
                c.lang = l.clone();
            }
        }
        Ok(TranscribeResult {
            cues,
            stats,
            language: out.language,
            language_prob: out.language_prob,
            detected: out.detected,
            fell_back_to_cpu: out.fell_back_to_cpu,
            fallback: out.fallback,
            resumed_batches: out.resumed_batches,
            total_batches: out.total_batches,
            speech_ms: out.speech.iter().map(|(a, b)| b - a).sum(),
            sent_audio_ms: out.sent_audio_ms,
        })
    }).await
}

#[tauri::command]
pub async fn transcribe_clip(app: AppHandle, job_id: String, args: TranscribeArgs, start: u64, end: u64) -> Result<asr::ClipOutput, String> {
    let eng = engine(&app);
    let work = local_dir(&app, "work")?.join("asr");
    let req = asr_request(&app, args)?;
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        asr::transcribe_clip(&work, &eng, &jobs, &job_id, &req, start, end)
    }).await
}

#[tauri::command]
pub async fn transcribe_clips(app: AppHandle, job_id: String, args: TranscribeArgs, spans: Vec<(u64, u64)>) -> Result<Vec<asr::ClipOutput>, String> {
    let eng = engine(&app);
    let work = local_dir(&app, "work")?.join("asr");
    let emit = emitter(&app);
    let req = asr_request(&app, args)?;
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        asr::transcribe_clips(&work, &eng, &emit, &jobs, &job_id, &req, &spans)
    }).await
}

pub(super) fn sherpa_dir(app: &AppHandle) -> PathBuf {
    let bundled = app.path().resource_dir().map(|d| d.join("engine").join("sherpa")).unwrap_or_default();
    if !bundled.exists() && cfg!(debug_assertions) {
        return voice::default_engine_dir();
    }
    bundled
}
