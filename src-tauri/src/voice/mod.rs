use crate::jobs;
use crate::tool;
use crate::wav::Wav;
use crate::jobs::{Emit, JobHandle, Jobs};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

mod cluster;
mod embed;
mod sherpa;
pub use cluster::{cluster, ClusterOptions, VoiceResult};
pub use embed::{CueEmbedding, Span};
use embed::{embed_span, read_cache, write_cache};
use sherpa::{Extractor, Sherpa};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceRequest {
    pub wav_path: String,
    pub model_path: String,
    pub cues: Vec<Span>,
    pub num_voices: Option<usize>,
    pub threshold: f32,
}

fn work_key(req: &VoiceRequest) -> String {
    let size = fs::metadata(&req.wav_path).map(|m| m.len()).unwrap_or(0);
    let model = Path::new(&req.model_path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let s = format!("voice-v1|{}|{size}|{model}", req.wav_path);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub fn run(work_root: &Path, engine_dir: &Path, emit: &Emit, jobs: &Jobs, job_id: &str, req: &VoiceRequest) -> Result<VoiceResult, String> {
    let job = jobs.start(job_id);
    let r = run_inner(work_root, engine_dir, emit, &job, job_id, req);
    jobs.finish(job_id);
    r
}

fn run_inner(work_root: &Path, engine_dir: &Path, emit: &Emit, job: &JobHandle, job_id: &str, req: &VoiceRequest) -> Result<VoiceResult, String> {
    if req.cues.is_empty() {
        return Err("No subtitle lines. Transcribe or import source subtitles first.".into());
    }
    if !Path::new(&req.model_path).exists() {
        return Err(format!("Voice model file not found: {}\nPlease download it again.", req.model_path));
    }
    let wav = Wav::open(Path::new(&req.wav_path))?;
    let dir = work_root.join(work_key(req));
    crate::workcache::open_dir(&dir)?;
    let cache_path = dir.join("embeddings.bin");

    let api = Sherpa::get(engine_dir)?;
    let ex = Extractor::new(api, Path::new(&req.model_path), tool::threads())?;
    let mut cache = read_cache(&cache_path, ex.dim);
    let total = req.cues.len();
    let mut reused = 0;
    let mut out: Vec<CueEmbedding> = Vec::with_capacity(total);
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut last_save = Instant::now();
    let mut fresh: Vec<(Span, CueEmbedding)> = cache.iter().map(|(k, v)| (*k, v.clone())).collect();
    emit(job_id, "voice", 0.0);
    for (i, span) in req.cues.iter().enumerate() {
        if job.is_cancelled() {
            let _ = write_cache(&cache_path, ex.dim, &fresh);
            return Err(jobs::CANCELLED.into());
        }
        let e = match cache.remove(span) {
            Some(e) => {
                reused += 1;
                e
            }
            None => {
                let e = embed_span(&ex, &wav, *span)?;
                fresh.push((*span, e.clone()));
                e
            }
        };
        out.push(e);
        if last.elapsed() >= Duration::from_millis(250) {
            last = Instant::now();
            emit(job_id, "voice", (i + 1) as f64 / total as f64);
        }
        if last_save.elapsed() >= Duration::from_secs(30) {
            last_save = Instant::now();
            write_cache(&cache_path, ex.dim, &fresh)?;
        }
    }
    let keep: Vec<(Span, CueEmbedding)> = req.cues.iter().copied().zip(out.iter().cloned()).collect();
    write_cache(&cache_path, ex.dim, &keep)?;
    emit(job_id, "cluster", 0.0);
    let (voices, cues) = cluster(&req.cues, &out, ClusterOptions { num_voices: req.num_voices, threshold: req.threshold });
    emit(job_id, "cluster", 1.0);
    Ok(VoiceResult { voices, cues, reused })
}

pub fn default_engine_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("engine").join("sherpa")
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::cluster::{agglomerate, dot, normalize};
    use super::embed::sub_windows;

    fn unit(seed: u32, dim: usize) -> Vec<f32> {
        let mut x = seed.wrapping_mul(2654435761);
        let mut v: Vec<f32> = (0..dim)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                (x % 1000) as f32 / 500.0 - 1.0
            })
            .collect();
        normalize(&mut v);
        v
    }

    fn near(base: &[f32], seed: u32, amount: f32) -> Vec<f32> {
        let noise = unit(seed, base.len());
        let mut v: Vec<f32> = base.iter().zip(&noise).map(|(a, b)| a + amount * b).collect();
        normalize(&mut v);
        v
    }

    #[test]
    fn groups_three_voices_automatically() {
        let centers: Vec<Vec<f32>> = (0..3).map(|i| unit(100 + i, 64)).collect();
        let mut embs = Vec::new();
        let mut truth = Vec::new();
        for k in 0..60u32 {
            let who = (k % 3) as usize;
            embs.push(near(&centers[who], 1000 + k, 0.5));
            truth.push(who);
        }
        let refs: Vec<&[f32]> = embs.iter().map(|v| v.as_slice()).collect();
        let labels = agglomerate(&refs, None, 0.6);
        assert_eq!(labels.iter().max().unwrap() + 1, 3);
        for i in 0..60 {
            for j in 0..60 {
                assert_eq!(labels[i] == labels[j], truth[i] == truth[j]);
            }
        }
        let two = agglomerate(&refs, Some(2), 0.0);
        assert_eq!(two.iter().max().unwrap() + 1, 2);
    }

    #[test]
    fn assigns_short_lines_and_finds_mixed_lines() {
        let a = unit(1, 64);
        let b = unit(2, 64);
        let mut spans = Vec::new();
        let mut embs = Vec::new();
        for k in 0..20u64 {
            let who = if k % 2 == 0 { &a } else { &b };
            spans.push(Span { start: k * 5000, end: k * 5000 + 2000 });
            embs.push(CueEmbedding { main: Some(near(who, k as u32, 0.3)), subs: Vec::new() });
        }
        spans.push(Span { start: 200_000, end: 200_600 });
        embs.push(CueEmbedding { main: Some(near(&b, 77, 0.3)), subs: Vec::new() });
        spans.push(Span { start: 210_000, end: 214_000 });
        let subs = vec![(0, near(&a, 81, 0.2)), (1, near(&a, 82, 0.2)), (2, near(&b, 83, 0.2)), (3, near(&b, 84, 0.2))];
        embs.push(CueEmbedding { main: Some(near(&a, 85, 0.3)), subs });
        spans.push(Span { start: 220_000, end: 220_100 });
        embs.push(CueEmbedding::default());

        let (voices, cues) = cluster(&spans, &embs, ClusterOptions { num_voices: None, threshold: 0.6 });
        assert_eq!(voices.len(), 2);
        let va = cues[0].voice.unwrap();
        let vb = cues[1].voice.unwrap();
        assert_ne!(va, vb);
        assert_eq!(cues[20].voice, Some(vb));
        assert_eq!(cues[21].mixed, vec![va, vb]);
        assert_eq!(cues[22].voice, None);
        assert!(cues[0].conf > 0.5);
        assert_eq!(voices.iter().map(|v| v.cue_count).sum::<usize>(), 22);
        assert!(voices.iter().all(|v| !v.samples.is_empty()));
    }

    #[test]
    fn small_voices_merge_into_nearest() {
        let a = unit(1, 64);
        let b = unit(2, 64);
        let mut spans = Vec::new();
        let mut embs = Vec::new();
        for k in 0..10u64 {
            spans.push(Span { start: k * 5000, end: k * 5000 + 2000 });
            embs.push(CueEmbedding { main: Some(near(&a, k as u32, 0.3)), subs: Vec::new() });
        }
        spans.push(Span { start: 100_000, end: 101_500 });
        embs.push(CueEmbedding { main: Some(b.clone()), subs: Vec::new() });
        let (auto, _) = cluster(&spans, &embs, ClusterOptions { num_voices: None, threshold: 0.6 });
        assert_eq!(auto.len(), 1);
        let (fixed, _) = cluster(&spans, &embs, ClusterOptions { num_voices: Some(2), threshold: 0.6 });
        assert_eq!(fixed.len(), 2);
    }

    #[test]
    fn sub_windows_cover_the_line() {
        assert!(sub_windows(Span { start: 0, end: 2000 }).is_empty());
        let w = sub_windows(Span { start: 1000, end: 5000 });
        assert_eq!(w.first().unwrap().0, 1000);
        assert_eq!(w.last().unwrap().1, 5000);
        assert!(w.windows(2).all(|p| p[1].0 > p[0].0));
    }

    #[test]
    fn loads_bundled_engine() {
        let dir = default_engine_dir();
        if !dir.join("BUILD.txt").exists() {
            eprintln!("sherpa-onnx not prepared, skipped");
            return;
        }
        let api = Sherpa::get(&dir).unwrap();
        let err = Extractor::new(api, &dir.join("없는-모델.onnx"), 1).err().unwrap();
        assert!(err.contains("model"), "{err}");
        if let Ok(m) = std::env::var("SCENESCRIBE_TEST_VOICE_MODEL") {
            let ex = Extractor::new(api, Path::new(&m), 2).unwrap();
            assert!(ex.dim >= 128);
            let tone: Vec<f32> = (0..16000).map(|i| (i as f32 * 0.07).sin() * 0.3).collect();
            let v = ex.embed(&tone).unwrap();
            assert!((dot(&v, &v) - 1.0).abs() < 1e-3);
            assert!(ex.embed(&[]).is_none());
        }
    }

    #[test]
    fn cache_round_trip() {
        let dir = std::env::temp_dir().join(format!("scenescribe-voice-cache-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("e.bin");
        let items = vec![
            (Span { start: 1, end: 2 }, CueEmbedding { main: Some(vec![0.5; 4]), subs: vec![(7, vec![0.25; 4])] }),
            (Span { start: 3, end: 4 }, CueEmbedding::default()),
        ];
        write_cache(&p, 4, &items).unwrap();
        let m = read_cache(&p, 4);
        assert_eq!(m.len(), 2);
        assert_eq!(m[&Span { start: 1, end: 2 }].subs[0].0, 7);
        assert!(read_cache(&p, 8).is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod e2e {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;

    #[derive(Deserialize)]
    struct TruthCue {
        start: u64,
        end: u64,
        truth: serde_json::Value,
    }
    #[derive(Deserialize)]
    struct Truth {
        cues: Vec<TruthCue>,
        mixed: Vec<TruthCue>,
    }

    fn purity(truth: &[String], got: &[Option<usize>]) -> f64 {
        let mut count: HashMap<(usize, &str), usize> = HashMap::new();
        for (t, g) in truth.iter().zip(got) {
            if let Some(g) = g {
                *count.entry((*g, t.as_str())).or_default() += 1;
            }
        }
        let mut best: HashMap<usize, usize> = HashMap::new();
        for ((g, _), n) in &count {
            let e = best.entry(*g).or_default();
            *e = (*e).max(*n);
        }
        best.values().sum::<usize>() as f64 / truth.len() as f64
    }

    #[test]
    fn separates_real_voices() {
        let (Ok(root), Ok(model)) = (std::env::var("SCENESCRIBE_TEST_VOICE"), std::env::var("SCENESCRIBE_TEST_VOICE_MODEL")) else {
            eprintln!("voice e2e: skipped, SCENESCRIBE_TEST_VOICE / SCENESCRIBE_TEST_VOICE_MODEL not set");
            return;
        };
        let thresholds: Vec<f32> = std::env::var("SCENESCRIBE_TEST_VOICE_TH").ok().map(|s| s.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or(vec![0.6]);
        let emit: Emit = Arc::new(|_: &str, _: &str, _: f64| {});
        let jobs = Jobs::default();
        let mut dirs: Vec<PathBuf> = fs::read_dir(&root).unwrap().flatten().map(|d| d.path()).filter(|p| p.join("cues.json").exists()).collect();
        dirs.sort();
        for d in dirs {
            let t: Truth = serde_json::from_slice(&fs::read(d.join("cues.json")).unwrap()).unwrap();
            let n_true = t.cues.iter().map(|c| c.truth.to_string()).collect::<std::collections::HashSet<_>>().len();
            let mut spans: Vec<Span> = t.cues.iter().map(|c| Span { start: c.start, end: c.end }).collect();
            let n_plain = spans.len();
            spans.extend(t.mixed.iter().map(|c| Span { start: c.start, end: c.end }));
            let truth: Vec<String> = t.cues.iter().map(|c| c.truth.to_string()).collect();
            let work = std::env::temp_dir().join("scenescribe-voice-e2e");
            for &th in &thresholds {
                for num in [None, Some(n_true)] {
                    let req = VoiceRequest { wav_path: d.join("film.wav").to_string_lossy().into(), model_path: model.clone(), cues: spans.clone(), num_voices: num, threshold: th };
                    let started = Instant::now();
                    let r = run(&work, &default_engine_dir(), &emit, &jobs, "v", &req).unwrap();
                    let got: Vec<Option<usize>> = r.cues[..n_plain].iter().map(|c| c.voice).collect();
                    let p = purity(&truth, &got);
                    let short_ok = {
                        let idx: Vec<usize> = (0..n_plain).filter(|&i| spans[i].end - spans[i].start < 1200).collect();
                        let sub: Vec<String> = idx.iter().map(|&i| truth[i].clone()).collect();
                        let g: Vec<Option<usize>> = idx.iter().map(|&i| got[i]).collect();
                        (purity(&sub, &g), idx.len())
                    };
                    let mixed_found = r.cues[n_plain..].iter().filter(|c| !c.mixed.is_empty()).count();
                    let false_mixed = r.cues[..n_plain].iter().filter(|c| !c.mixed.is_empty()).count();
                    let low = r.cues[..n_plain].iter().filter(|c| c.conf < 0.4).count();
                    eprintln!(
                        "{} th={th} num={num:?}: voices {}/{n_true}, purity {:.3}, short lines {:.3}({}), mixed lines {mixed_found}/{} (wrong {false_mixed}), uncertain {low}, reused {}, {:.1}s",
                        d.file_name().unwrap().to_string_lossy(),
                        r.voices.len(),
                        p,
                        short_ok.0,
                        short_ok.1,
                        t.mixed.len(),
                        r.reused,
                        started.elapsed().as_secs_f32()
                    );
                }
            }
        }
    }
}
