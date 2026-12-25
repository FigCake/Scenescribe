use crate::engine::Engine;
use crate::jobs::{JobHandle, Progress};
use crate::tool::{run_tool_in, tail, threads};
use crate::transcript::{Segment, TranscribeRequest, Window};
use crate::wav::Wav;
use crate::winpath;
use std::fs;
use std::path::{Path, PathBuf};
use super::plan::{parse_detected, parse_vad_output, parse_whisper_json};
use super::VAD_CHUNK_MS;

pub(super) fn find_speech(job: &JobHandle, engine: &Engine, wav: &Wav, req: &TranscribeRequest, tmp: &Path, report: &mut dyn FnMut(f64)) -> Result<Vec<(u64, u64)>, String> {
    let mut all: Vec<(u64, u64)> = Vec::new();
    let mut start = 0;
    while start < wav.duration_ms {
        let end = (start + VAD_CHUNK_MS).min(wav.duration_ms);
        let piece = tmp.join("vad.wav");
        wav.write_slice(start, end, &piece)?;
        let args: Vec<String> = vec![
            "-f".into(),
            winpath::arg_in(tmp, &piece),
            "-vm".into(),
            winpath::arg_in(tmp, Path::new(&req.vad_model_path)),
            "-vt".into(),
            format!("{:.2}", req.vad_threshold),
            "-vspd".into(),
            "200".into(),
            "-vsd".into(),
            "250".into(),
            "-vp".into(),
            "60".into(),
            "-vmsd".into(),
            "25".into(),
            "-t".into(),
            threads().to_string(),
            "-np".into(),
        ];
        let (out, err, ok) = run_tool_in(job, &engine.vad(), &args, &[], Some(tmp), |_| {})?;
        if !ok {
            return Err(format!("Speech detection failed.\n\nDetails:\n{}", tail(&err, 4)));
        }
        let mut found = parse_vad_output(&out, start);
        if let (Some(last), Some(first)) = (all.last_mut(), found.first()) {
            if first.0 <= last.1 + 50 {
                last.1 = first.1;
                found.remove(0);
            }
        }
        all.extend(found);
        start = end;
        report(start as f64 / wav.duration_ms.max(1) as f64);
    }
    let _ = fs::remove_file(tmp.join("vad.wav"));
    Ok(all)
}

pub(super) fn accel_env(engine: &Engine, req: &TranscribeRequest, use_gpu: bool) -> Vec<(String, String)> {
    if use_gpu && req.cuda {
        crate::cuda::env(&engine.cuda_dll, &engine.cuda_runtime)
    } else {
        Vec::new()
    }
}

pub(super) fn step_down(cur: &mut TranscribeRequest, use_gpu: &mut bool, fallback: &mut String) {
    if cur.cuda {
        cur.cuda = false;
        if let Some(d) = cur.fallback_gpu {
            cur.gpu_device = d;
            *fallback = "vulkan".into();
            return;
        }
    }
    *use_gpu = false;
    *fallback = "cpu".into();
}

pub(super) fn gpu_args(req: &TranscribeRequest, use_gpu: bool) -> Vec<String> {
    if use_gpu {
        vec!["-dev".into(), req.gpu_device.to_string()]
    } else {
        vec!["-ng".into()]
    }
}

pub(super) fn detect_language(job: &JobHandle, engine: &Engine, wav: &Wav, windows: &[Window], req: &TranscribeRequest, tmp: &Path, use_gpu: bool) -> Result<(String, f32), String> {
    let mut idx: Vec<usize> = (0..windows.len()).filter(|&i| windows[i].speech >= 3_000).collect();
    if idx.is_empty() {
        idx = (0..windows.len()).collect();
    }
    let picks: Vec<usize> = if idx.len() <= 5 {
        idx
    } else {
        (0..5).map(|k| idx[(k * 2 + 1) * idx.len() / 10]).collect()
    };
    let mut votes: std::collections::HashMap<String, f32> = Default::default();
    for (n, &i) in picks.iter().enumerate() {
        let f = tmp.join(format!("lang{n}.wav"));
        wav.write_slice(windows[i].start, windows[i].end, &f)?;
        let mut args: Vec<String> = vec!["-m".into(), winpath::arg_in(tmp, Path::new(&req.model_path)), "-l".into(), "auto".into(), "-dl".into(), "-t".into(), threads().to_string(), "-f".into(), winpath::arg_in(tmp, &f)];
        args.extend(gpu_args(req, use_gpu));
        let (_, err, ok) = run_tool_in(job, &engine.cli(), &args, &accel_env(engine, req, use_gpu), Some(tmp), |_| {})?;
        let _ = fs::remove_file(&f);
        if !ok && !use_gpu {
            return Err(format!("Couldn't detect the language. Please choose it manually.\n\nDetails:\n{}", tail(&err, 4)));
        }
        if !ok {
            return Err("GPU_FAILED".into());
        }
        for (lang, p) in parse_detected(&err) {
            *votes.entry(lang).or_default() += p.max(0.05) * (windows[i].speech as f32 / 1000.0).min(28.0);
        }
    }
    let total: f32 = votes.values().sum();
    votes
        .into_iter()
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(l, s)| (l, if total > 0.0 { s / total } else { 0.0 }))
        .ok_or_else(|| "Couldn't detect the language. Please choose it manually.".into())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn detect_window_languages(job: &JobHandle, engine: &Engine, wav: &Wav, windows: &[Window], req: &TranscribeRequest, tmp: &Path, use_gpu: bool, prog: &mut Progress) -> Result<Vec<(String, f32)>, String> {
    const CHUNK: usize = 48;
    let mut out = vec![(String::new(), 0.0f32); windows.len()];
    for start in (0..windows.len()).step_by(CHUNK) {
        let end = (start + CHUNK).min(windows.len());
        let mut files = Vec::new();
        for (i, w) in windows.iter().enumerate().take(end).skip(start) {
            let f = tmp.join(format!("d{i:05}.wav"));
            wav.write_slice(w.start, w.end, &f)?;
            files.push(f);
        }
        let mut args: Vec<String> = vec!["-m".into(), winpath::arg_in(tmp, Path::new(&req.model_path)), "-l".into(), "auto".into(), "-dl".into(), "-t".into(), threads().to_string()];
        args.extend(gpu_args(req, use_gpu));
        for f in &files {
            args.extend(["-f".into(), f.file_name().unwrap().to_string_lossy().into_owned()]);
        }
        let mut cur: Option<usize> = None;
        let mut seen = 0usize;
        let total = windows.len();
        let (_, err, ok) = run_tool_in(job, &engine.cli(), &args, &accel_env(engine, req, use_gpu), Some(tmp), |line| {
            if line.contains("processing '") {
                cur = Some(start + seen);
                seen += 1;
                prog.send("language", (start + seen) as f64 / total as f64, false);
            } else if let (Some(i), Some(d)) = (cur, parse_detected(line).into_iter().next()) {
                out[i] = d;
            }
        })?;
        for f in &files {
            let _ = fs::remove_file(f);
        }
        if !ok {
            if use_gpu {
                return Err("GPU_FAILED".into());
            }
            return Err(format!("Per-segment language detection failed. Turn off Multiple Languages and try again.\n\nDetails:\n{}", tail(&err, 4)));
        }
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn run_batch(
    job: &JobHandle,
    engine: &Engine,
    wav: &Wav,
    windows: &[Window],
    idx: &[usize],
    req: &TranscribeRequest,
    language: &str,
    tmp: &Path,
    use_gpu: bool,
    done_before: u64,
    total_ms: u64,
    prog: &mut Progress,
) -> Result<Vec<Segment>, String> {
    let mut files = Vec::new();
    for &i in idx {
        let f = tmp.join(format!("w{i:05}.wav"));
        wav.write_slice(windows[i].start, windows[i].end, &f)?;
        files.push((i, f));
    }
    let mut args: Vec<String> = vec![
        "-m".into(),
        winpath::arg_in(tmp, Path::new(&req.model_path)),
        "-l".into(),
        language.into(),
        "-ojf".into(),
        "-pp".into(),
        "-mc".into(),
        "0".into(),
        "-bs".into(),
        req.beam_size.clamp(1, 8).to_string(),
        "-bo".into(),
        req.beam_size.clamp(1, 8).to_string(),
        "-t".into(),
        threads().to_string(),
    ];
    if !req.keep_sounds {
        args.push("-sns".into());
    }
    let prompt = req.prompt.split([',', '\n', ';']).map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    if !prompt.is_empty() {
        args.extend(["--prompt".into(), prompt]);
    }
    args.extend(gpu_args(req, use_gpu));
    for (_, f) in &files {
        args.extend(["-f".into(), f.file_name().unwrap().to_string_lossy().into_owned()]);
    }
    let durs: Vec<u64> = files.iter().map(|(i, _)| windows[*i].end - windows[*i].start).collect();
    let mut cur: usize = 0;
    let mut started = 0usize;
    let mut done_in_batch: u64 = 0;
    let (_, err, ok) = run_tool_in(job, &engine.cli(), &args, &accel_env(engine, req, use_gpu), Some(tmp), |line| {
        if line.contains("processing '") {
            if started > 0 {
                done_in_batch += durs.get(cur).copied().unwrap_or(0);
                cur += 1;
            }
            started += 1;
        } else if let Some(p) = line.split("progress =").nth(1) {
            if let Ok(pct) = p.trim().trim_end_matches('%').trim().parse::<f64>() {
                let part = durs.get(cur).copied().unwrap_or(0) as f64 * pct / 100.0;
                prog.send("transcribe", (done_before as f64 + done_in_batch as f64 + part) / total_ms as f64, false);
            }
        }
    })?;
    if !ok {
        if use_gpu {
            return Err("GPU_FAILED".into());
        }
        let lower = err.to_lowercase();
        let hint = if lower.contains("failed to load model") || lower.contains("invalid model") {
            "The speech model file is damaged. Delete and download it again."
        } else if lower.contains("out of memory") || lower.contains("bad_alloc") {
            "Out of memory. Try a smaller model."
        } else {
            "Transcription failed."
        };
        return Err(format!("{hint}\n\nDetails:\n{}", tail(&err, 5)));
    }
    let mut segs = Vec::new();
    for (i, f) in &files {
        let json = PathBuf::from(format!("{}.json", f.to_string_lossy()));
        let bytes = fs::read(&json).map_err(|e| format!("Transcription result file not found. ({e})\nWork folder: {}\n\nEngine output:\n{}", tmp.display(), tail(&err, 6)))?;
        segs.extend(parse_whisper_json(&bytes, *i, windows[*i].start)?);
        let _ = fs::remove_file(&json);
        let _ = fs::remove_file(f);
    }
    Ok(segs)
}
