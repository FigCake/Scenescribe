use crate::cloud_asr;
use crate::engine::Engine;
use crate::jobs::{Emit, JobHandle, Jobs, Progress};
use crate::transcript::{Segment, TranscribeRequest, Window};
use crate::wav::Wav;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};
use super::plan::group_by_language;
use super::whisper::{detect_window_languages, find_speech, run_batch, step_down};
use super::BATCH_MAX_MS;

#[derive(Debug, Clone, Serialize)]
pub struct ClipSegment {
    pub start: u64,
    pub end: u64,
    pub text: String,
}

fn clip_segments<'a>(segs: impl IntoIterator<Item = &'a Segment>) -> Vec<ClipSegment> {
    segs.into_iter()
        .filter(|s| !s.text.trim().is_empty())
        .map(|s| ClipSegment { start: s.start, end: s.end.max(s.start + 1), text: s.text.trim().to_string() })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipOutput {
    pub text: String,
    pub segments: Vec<ClipSegment>,
    pub language: String,
    pub language_prob: f32,
    pub suspect: String,
}

pub fn transcribe_clip(work_root: &Path, engine: &Engine, jobs: &Jobs, job_id: &str, req: &TranscribeRequest, start: u64, end: u64) -> Result<ClipOutput, String> {
    let job = jobs.start(job_id);
    let r = transcribe_clip_inner(work_root, engine, &job, req, start, end);
    jobs.finish(job_id);
    r
}

pub(super) fn transcribe_clip_inner(work_root: &Path, engine: &Engine, job: &JobHandle, req: &TranscribeRequest, start: u64, end: u64) -> Result<ClipOutput, String> {
    let wav = Wav::open(Path::new(&req.wav_path))?;
    let a = start.saturating_sub(300);
    let b = (end + 300).min(wav.duration_ms);
    if b <= a + 100 {
        return Err("The range is too short to re-transcribe.".into());
    }
    let win = [Window { start: a, end: b, speech: b - a }];
    let tmp = work_root.join(format!("clip-{}", std::process::id()));
    fs::create_dir_all(&tmp).map_err(|e| format!("Couldn't create the work folder. ({e})"))?;
    let noop: Emit = std::sync::Arc::new(|_: &str, _: &str, _: f64| {});
    let mut prog = Progress { emit: &noop, job_id: "", last: Instant::now() };
    let r = (|| -> Result<ClipOutput, String> {
        if Path::new(&req.vad_model_path).exists() {
            let piece = tmp.join("clip.wav");
            wav.write_slice(a, b, &piece)?;
            let speech = find_speech(job, engine, &Wav::open(&piece)?, req, &tmp, &mut |_| {})?;
            if speech.is_empty() {
                return Err("No speech in this range. Check the line timing or lower the speech threshold.".into());
            }
        }
        if req.is_cloud() {
            let out = cloud_asr::run_batch(job, &req.engine, &req.model_path, &wav, &win, 0..1, &req.language, &req.prompt, &mut prog, 0, 1)?;
            let text = out.segments.iter().map(|s| s.text.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
            let language = out.language.unwrap_or_else(|| req.language.clone());
            let suspect = if crate::postprocess::looks_like_stock(&text) { "stock" } else { "" }.to_string();
            return Ok(ClipOutput { text, segments: clip_segments(&out.segments), language, language_prob: 0.0, suspect });
        }
        let mut cur = req.clone();
        let mut use_gpu = req.use_gpu;
        let mut fallback = String::new();
        let (language, language_prob) = if req.language == "auto" {
            loop {
                match detect_window_languages(job, engine, &wav, &win, &cur, &tmp, use_gpu, &mut prog) {
                    Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                    r => break r,
                }
            }?
            .remove(0)
        } else {
            (req.language.clone(), 1.0)
        };
        let language = if language.is_empty() { "auto".to_string() } else { language };
        let segs = loop {
            match run_batch(job, engine, &wav, &win, &[0], &cur, &language, &tmp, use_gpu, 0, 1, &mut prog) {
                Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                r => break r?,
            }
        };
        let text = segs.iter().map(|s| s.text.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
        let suspect = clip_suspect(&text, &segs.iter().collect::<Vec<_>>());
        Ok(ClipOutput { text, segments: clip_segments(&segs), language, language_prob, suspect })
    })();
    let _ = fs::remove_dir_all(&tmp);
    let out = r?;
    if out.text.trim().is_empty() {
        return Err("Nothing recognized in this range. Widen the line slightly or choose the language manually.".into());
    }
    Ok(out)
}

pub fn transcribe_clips(work_root: &Path, engine: &Engine, emit: &Emit, jobs: &Jobs, job_id: &str, req: &TranscribeRequest, spans: &[(u64, u64)]) -> Result<Vec<ClipOutput>, String> {
    let job = jobs.start(job_id);
    let r = transcribe_clips_inner(work_root, engine, emit, &job, job_id, req, spans);
    jobs.finish(job_id);
    r
}

pub(super) fn clip_suspect(text: &str, segs: &[&Segment]) -> String {
    let probs: Vec<f32> = segs.iter().flat_map(|s| s.tokens.iter().map(|t| t.p)).collect();
    let conf = if probs.is_empty() { 1.0 } else { probs.iter().sum::<f32>() / probs.len() as f32 };
    if text.trim().is_empty() {
        "empty"
    } else if crate::postprocess::looks_like_stock(text) {
        "stock"
    } else if conf < 0.35 {
        "uncertain"
    } else {
        ""
    }
    .to_string()
}

pub(super) fn transcribe_clips_inner(work_root: &Path, engine: &Engine, emit: &Emit, job: &JobHandle, job_id: &str, req: &TranscribeRequest, spans: &[(u64, u64)]) -> Result<Vec<ClipOutput>, String> {
    engine.check()?;
    let wav = Wav::open(Path::new(&req.wav_path))?;
    let clips: Vec<Option<Window>> = spans
        .iter()
        .map(|&(s, e)| {
            let a = s.saturating_sub(300);
            let b = (e + 300).min(wav.duration_ms);
            (b > a + 100).then(|| Window { start: a, end: b, speech: b - a })
        })
        .collect();
    let windows: Vec<Window> = clips.iter().flatten().cloned().collect();
    let silent = || ClipOutput { text: String::new(), segments: Vec::new(), language: req.language.clone(), language_prob: 0.0, suspect: "empty".into() };
    if windows.is_empty() {
        return Ok(clips.iter().map(|_| silent()).collect());
    }
    let tmp = work_root.join(format!("clips-{}", std::process::id()));
    fs::create_dir_all(&tmp).map_err(|e| format!("Couldn't create the work folder. ({e})"))?;
    let mut prog = Progress { emit, job_id, last: Instant::now() - Duration::from_secs(1) };
    let total_ms: u64 = windows.iter().map(|w| w.end - w.start).sum::<u64>().max(1);
    let r = (|| -> Result<Vec<ClipOutput>, String> {
        let mut segments: Vec<Segment> = Vec::new();
        let mut langs: Vec<String> = vec![req.language.clone(); windows.len()];
        let mut probs: Vec<f32> = vec![0.0; windows.len()];
        if req.is_cloud() {
            let mut done = 0;
            for range in cloud_asr::plan_batches(&windows) {
                let ms: u64 = windows[range.clone()].iter().map(|w| w.end - w.start).sum();
                let out = cloud_asr::run_batch(job, &req.engine, &req.model_path, &wav, &windows, range.clone(), &req.language, &req.prompt, &mut prog, done, total_ms)?;
                if let Some(l) = out.language {
                    for i in range {
                        langs[i] = l.clone();
                    }
                }
                segments.extend(out.segments);
                done += ms;
            }
        } else {
            let mut cur = req.clone();
            let mut use_gpu = req.use_gpu;
            let mut fallback = String::new();
            if req.language == "auto" {
                prog.send("language", 0.0, true);
                let det = loop {
                    match detect_window_languages(job, engine, &wav, &windows, &cur, &tmp, use_gpu, &mut prog) {
                        Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                        r => break r,
                    }
                }?;
                for (i, (l, p)) in det.into_iter().enumerate() {
                    langs[i] = if l.is_empty() { "auto".into() } else { l };
                    probs[i] = p;
                }
            }
            let mut done = 0;
            for idx in group_by_language(&windows, &langs, BATCH_MAX_MS) {
                let ms: u64 = idx.iter().map(|&i| windows[i].end - windows[i].start).sum();
                let lang = langs[idx[0]].clone();
                let segs = loop {
                    match run_batch(job, engine, &wav, &windows, &idx, &cur, &lang, &tmp, use_gpu, done, total_ms, &mut prog) {
                        Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                        r => break r?,
                    }
                };
                segments.extend(segs);
                done += ms;
            }
        }
        segments.sort_by_key(|s| s.start);
        Ok((0..windows.len())
            .map(|i| {
                let segs: Vec<&Segment> = segments.iter().filter(|s| s.window == i).collect();
                let text = segs.iter().map(|s| s.text.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
                ClipOutput { suspect: clip_suspect(&text, &segs), segments: clip_segments(segs.iter().copied()), text, language: langs[i].clone(), language_prob: probs[i] }
            })
            .collect())
    })();
    let _ = fs::remove_dir_all(&tmp);
    let mut heard = r?.into_iter();
    Ok(clips.iter().map(|c| c.as_ref().and_then(|_| heard.next()).unwrap_or_else(silent)).collect())
}
