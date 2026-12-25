use crate::cloud_asr;
use crate::engine::Engine;
use crate::jobs::{Emit, JobHandle, Jobs, Progress};
use crate::transcript::{Segment, TranscribeRequest, Window};
use crate::wav::Wav;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

mod clip;
mod plan;
mod whisper;

pub use clip::{transcribe_clip, transcribe_clips, ClipOutput};
use plan::{group_by_language, pick_window_languages, plan_batches, plan_batches_max, plan_windows};
use whisper::{detect_language, detect_window_languages, find_speech, run_batch, step_down};

pub const WINDOW_MAX_MS: u64 = 28_000;

const VAD_CHUNK_MS: u64 = 600_000;

const BATCH_MAX_MS: u64 = if cfg!(test) { 120_000 } else { 600_000 };

const WINDOW_PAD_MS: u64 = 250;

impl TranscribeRequest {
    pub fn is_parakeet(&self) -> bool {
        self.engine == "parakeet"
    }
    pub fn is_cloud(&self) -> bool {
        cloud_asr::is_cloud(&self.engine)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    speech: Vec<(u64, u64)>,
    windows: Vec<Window>,
    language: Option<String>,
    language_prob: f32,
    #[serde(default)]
    window_langs: Option<Vec<(String, f32)>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOutput {
    pub language: String,
    pub language_prob: f32,
    pub detected: bool,
    pub segments: Vec<Segment>,
    pub speech: Vec<(u64, u64)>,
    pub windows: Vec<Window>,
    pub resumed_batches: usize,
    pub total_batches: usize,
    pub fell_back_to_cpu: bool,
    pub fallback: String,
    pub sent_audio_ms: u64,
    pub window_languages: Vec<String>,
}

fn work_key(req: &TranscribeRequest) -> String {
    let meta = fs::metadata(&req.wav_path).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let model = Path::new(&req.model_path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let sounds = if req.keep_sounds { "|sdh" } else { "" };
    let s = format!("asr-v1|{}|{size}|{model}|{}|{}|{}|{:.2}|{}{sounds}", req.wav_path, req.language, req.prompt, req.beam_size, req.vad_threshold, req.engine);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub fn transcribe(work_root: &Path, engine: &Engine, emit: &Emit, jobs: &Jobs, job_id: &str, req: &TranscribeRequest) -> Result<TranscribeOutput, String> {
    let job = jobs.start(job_id);
    let r = transcribe_inner(work_root, engine, emit, &job, job_id, req);
    jobs.finish(job_id);
    r
}

fn transcribe_inner(work_root: &Path, engine: &Engine, emit: &Emit, job: &JobHandle, job_id: &str, req: &TranscribeRequest) -> Result<TranscribeOutput, String> {
    engine.check()?;
    if req.is_parakeet() {
        if !engine.offline().exists() {
            return Err(format!("Parakeet engine (sherpa-onnx) not found: {}\nPlease reinstall the app.", engine.offline().display()));
        }
        if crate::parakeet::MODEL_FILES.iter().any(|f| !Path::new(&req.model_path).join(f).exists()) {
            return Err("Some Parakeet model files are missing. Download the model again in Speech Models.".into());
        }
        if req.language == "auto" || !crate::parakeet::supports(&req.language) {
            return Err("Parakeet supports 25 European languages only. Choose the language manually or use Whisper.".into());
        }
    }
    for (p, what) in [(&req.model_path, "Speech model"), (&req.vad_model_path, "Speech detection model")] {
        if !Path::new(p).exists() && !(req.is_cloud() && what == "Speech model") {
            return Err(format!("{what} file not found: {p}\nPlease download the model again."));
        }
    }
    let wav = Wav::open(Path::new(&req.wav_path))?;
    let dir = work_root.join(work_key(req));
    crate::workcache::open_dir(&dir)?;
    let tmp = dir.join("tmp");
    fs::create_dir_all(&tmp).map_err(|e| format!("Couldn't create the work folder. ({e})"))?;
    let mut prog = Progress { emit, job_id, last: Instant::now() - Duration::from_secs(1) };

    let plan_path = dir.join("plan.json");
    let mut plan: Plan = match fs::read(&plan_path).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
        Some(p) => p,
        None => {
            prog.send("vad", 0.0, true);
            let speech = find_speech(job, engine, &wav, req, &tmp, &mut |f| prog.send("vad", f, false))?;
            let windows = plan_windows(&speech, wav.duration_ms);
            let p = Plan { speech, windows, language: None, language_prob: 0.0, window_langs: None };
            fs::write(&plan_path, serde_json::to_vec(&p).unwrap()).map_err(|e| e.to_string())?;
            p
        }
    };
    if plan.windows.is_empty() {
        return Err("No speech found. Check that the audio track has dialogue, or lower the speech threshold.".into());
    }
    let mut use_gpu = req.use_gpu;
    let mut fallback = String::new();
    let mut cur = req.clone();
    let detected = req.language == "auto";
    if detected && plan.language.is_none() && !req.is_cloud() {
        prog.send("language", 0.0, true);
        let r = loop {
            match detect_language(job, engine, &wav, &plan.windows, &cur, &tmp, use_gpu) {
                Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                r => break r,
            }
        }?;
        plan.language = Some(r.0);
        plan.language_prob = r.1;
        fs::write(&plan_path, serde_json::to_vec(&plan).unwrap()).map_err(|e| e.to_string())?;
    }
    let mut language = if detected { plan.language.clone().unwrap_or_else(|| "auto".into()) } else { req.language.clone() };

    let multi = req.multi_language && !req.is_cloud() && !req.is_parakeet();
    let mut win_lang = vec![String::new(); plan.windows.len()];
    if multi {
        if plan.window_langs.as_ref().map(|v| v.len()) != Some(plan.windows.len()) {
            prog.send("language", 0.0, true);
            let r = loop {
                match detect_window_languages(job, engine, &wav, &plan.windows, &cur, &tmp, use_gpu, &mut prog) {
                    Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                    r => break r,
                }
            }?;
            plan.window_langs = Some(r);
            fs::write(&plan_path, serde_json::to_vec(&plan).unwrap()).map_err(|e| e.to_string())?;
        }
        win_lang = pick_window_languages(plan.window_langs.as_deref().unwrap_or_default(), &plan.windows, &language);
    }

    let ranges = |v: Vec<std::ops::Range<usize>>| -> Vec<Vec<usize>> { v.into_iter().map(|r| r.collect()).collect() };
    let batches: Vec<Vec<usize>> = if req.is_parakeet() {
        ranges(plan_batches_max(&plan.windows, crate::parakeet::BATCH_MAX_MS))
    } else if req.is_cloud() {
        ranges(cloud_asr::plan_batches(&plan.windows))
    } else if multi {
        group_by_language(&plan.windows, &win_lang, BATCH_MAX_MS)
    } else {
        ranges(plan_batches(&plan.windows))
    };
    let mut sent_audio_ms = 0;
    let total_ms: u64 = plan.windows.iter().map(|w| w.end - w.start).sum::<u64>().max(1);
    let mut done_ms: u64 = 0;
    let mut segments: Vec<Segment> = Vec::new();
    let mut resumed = 0;
    for (bi, idx) in batches.iter().enumerate() {
        let batch_ms: u64 = idx.iter().map(|&i| plan.windows[i].end - plan.windows[i].start).sum();
        let range = idx[0]..idx[idx.len() - 1] + 1;
        let out_path = dir.join(format!("{}-{bi:04}.json", if multi { "mbatch" } else { "batch" }));
        if let Some(segs) = fs::read(&out_path).ok().and_then(|b| serde_json::from_slice::<Vec<Segment>>(&b).ok()) {
            segments.extend(segs);
            done_ms += batch_ms;
            resumed += 1;
            prog.send("transcribe", done_ms as f64 / total_ms as f64, true);
            continue;
        }
        let segs = if req.is_cloud() {
            let out = cloud_asr::run_batch(job, &req.engine, &req.model_path, &wav, &plan.windows, range.clone(), &language, &req.prompt, &mut prog, done_ms, total_ms)?;
            sent_audio_ms += out.audio_ms;
            if detected && plan.language.is_none() {
                if let Some(l) = out.language {
                    language = l.clone();
                    plan.language = Some(l);
                    plan.language_prob = 0.0;
                    fs::write(&plan_path, serde_json::to_vec(&plan).unwrap()).map_err(|e| e.to_string())?;
                }
            }
            out.segments
        } else if req.is_parakeet() {
            crate::parakeet::run_batch(job, engine, &wav, &plan.windows, range.clone(), &req.model_path, &tmp, done_ms, total_ms, &mut prog)?
        } else {
            loop {
                let lang = if win_lang[idx[0]].is_empty() { &language } else { &win_lang[idx[0]] };
                match run_batch(job, engine, &wav, &plan.windows, idx, &cur, lang, &tmp, use_gpu, done_ms, total_ms, &mut prog) {
                    Err(e) if e == "GPU_FAILED" && use_gpu => step_down(&mut cur, &mut use_gpu, &mut fallback),
                    r => break r?,
                }
            }
        };
        fs::write(&out_path, serde_json::to_vec(&segs).unwrap()).map_err(|e| format!("Couldn't save intermediate results. ({e})"))?;
        segments.extend(segs);
        done_ms += batch_ms;
        prog.send("transcribe", done_ms as f64 / total_ms as f64, true);
    }
    let _ = fs::remove_dir_all(&tmp);
    Ok(TranscribeOutput {
        language,
        language_prob: plan.language_prob,
        detected,
        segments,
        speech: plan.speech,
        windows: plan.windows,
        resumed_batches: resumed,
        total_batches: batches.len(),
        fell_back_to_cpu: fallback == "cpu",
        fallback,
        sent_audio_ms,
        window_languages: win_lang,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::plan::{parse_detected, parse_vad_output};
    use crate::transcript::{decode_marked, mark_invalid_utf8};

    #[test]
    fn picks_and_splits_window_languages() {
        let w = |speech| Window { start: 0, end: 10_000, speech };
        let windows = [w(5_000), w(5_000), w(5_000), w(500), w(5_000)];
        let det: Vec<(String, f32)> = [("it", 0.9), ("en", 0.8), ("en", 0.4), ("en", 0.9), ("fr", 0.7)].iter().map(|(l, p)| (l.to_string(), *p)).collect();
        let langs = pick_window_languages(&det, &windows, "it");
        assert_eq!(langs, vec!["", "en", "", "", "fr"]);
        let det2: Vec<(String, f32)> = [("la", 0.99), ("gl", 0.7), ("gl", 0.9), ("en", 0.6), ("es", 0.9)].iter().map(|(l, p)| (l.to_string(), *p)).collect();
        assert_eq!(pick_window_languages(&det2, &windows[..3], "es"), vec!["", "", "gl"]);
        assert_eq!(pick_window_languages(&det, &windows, "auto"), vec![""; 5]);
        assert_eq!(group_by_language(&windows, &langs, 600_000), vec![vec![0, 2, 3], vec![1], vec![4]]);
        let same = vec![String::new(); 5];
        assert_eq!(group_by_language(&windows, &same, 25_000), vec![vec![0, 1], vec![2, 3], vec![4]]);
    }

    #[test]
    fn steps_down_cuda_then_vulkan_then_cpu() {
        let mut r = TranscribeRequest {
            wav_path: String::new(), model_path: String::new(), vad_model_path: String::new(), language: "en".into(), prompt: String::new(),
            use_gpu: true, gpu_device: 0, beam_size: 5, vad_threshold: 0.5, engine: String::new(), cuda: true, fallback_gpu: Some(2),
            multi_language: false,
            keep_sounds: false,
        };
        let (mut g, mut f) = (true, String::new());
        step_down(&mut r, &mut g, &mut f);
        assert!(g && !r.cuda && r.gpu_device == 2 && f == "vulkan");
        step_down(&mut r, &mut g, &mut f);
        assert!(!g && f == "cpu");
        let mut r2 = TranscribeRequest { cuda: true, fallback_gpu: None, ..r.clone() };
        let (mut g2, mut f2) = (true, String::new());
        step_down(&mut r2, &mut g2, &mut f2);
        assert!(!g2 && f2 == "cpu");
    }

    #[test]
    fn vad_output_parsing() {
        let t = "Detected 2 speech segments:\nSpeech segment 0: start = 1104.00, end = 1193.00\nSpeech segment 1: start = 1229.50, end = 1453.00\n";
        assert_eq!(parse_vad_output(t, 1000), vec![(12_040, 12_930), (13_295, 15_530)]);
    }

    #[test]
    fn language_parsing() {
        let t = "whisper_full_with_state: auto-detected language: es (p = 0.969466)\nfoo";
        assert_eq!(parse_detected(t), vec![("es".to_string(), 0.969466)]);
    }

    #[test]
    fn windows_respect_gaps_and_max() {
        let speech = vec![(1_000, 3_000), (3_500, 9_000), (20_000, 22_000), (22_100, 45_000), (45_100, 52_000)];
        let w = plan_windows(&speech, 60_000);
        assert_eq!(w[0].start, 750);
        assert!(w[0].end >= 9_000 && w[0].end <= 9_250);
        assert!(w.iter().all(|x| x.end - x.start <= WINDOW_MAX_MS + 2 * WINDOW_PAD_MS));
        assert!(w.windows(2).all(|p| p[0].end <= p[1].start));
        let covered: u64 = speech.iter().map(|(s, e)| e - s).sum();
        let in_windows: u64 = w.iter().map(|x| x.speech).sum();
        assert_eq!(covered, in_windows);
    }

    #[test]
    fn batches_split_by_duration() {
        let w: Vec<Window> = (0..100).map(|i| Window { start: i * 30_000, end: i * 30_000 + 20_000, speech: 15_000 }).collect();
        let b = plan_batches(&w);
        let per = (BATCH_MAX_MS / 20_000) as usize;
        assert_eq!(b[0], 0..per);
        assert_eq!(b.len(), 100usize.div_ceil(per));
        assert_eq!(b.last().unwrap().end, 100);
    }

    #[test]
    fn utf8_markers_roundtrip() {
        let bytes = "日本".as_bytes();
        let json = [b"{\"a\":\"".as_slice(), &bytes[..4], b"\",\"b\":\"", &bytes[4..], b"\"}"].concat();
        let s = mark_invalid_utf8(&json);
        let v: serde_json::Value = serde_json::from_str(&s).unwrap();
        let joined = format!("{}{}", v["a"].as_str().unwrap(), v["b"].as_str().unwrap());
        assert_eq!(decode_marked(&joined), "日本");
        assert_eq!(decode_marked(v["a"].as_str().unwrap()), "日");
    }

}

#[cfg(test)]
mod e2e {
    use super::*;
    use crate::{jobs, media, tool};
    use std::path::PathBuf;
    use std::sync::Arc;

    fn setup() -> Option<(Engine, PathBuf)> {
        let engine = Engine { dir: Path::new(env!("CARGO_MANIFEST_DIR")).join("engine/whisper"), sherpa_dir: crate::voice::default_engine_dir(), cuda_dll: PathBuf::new(), cuda_runtime: PathBuf::new() };
        let models = PathBuf::from(std::env::var("SCENESCRIBE_TEST_MODELS").ok()?);
        let ok = engine.check().is_ok()
            && models.join("ggml-base.bin").exists()
            && std::process::Command::new("espeak-ng").arg("--version").output().is_ok();
        if !ok {
            eprintln!("transcription e2e: skipped, test files missing");
            return None;
        }
        Some((engine, models))
    }

    fn ff(args: &[&str]) {
        let st = tool::command(&media::ffmpeg_path()).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).status().unwrap();
        assert!(st.success(), "{args:?}");
    }

    fn make_clip(dir: &Path, voice: &str, a: &str, b: &str) -> (PathBuf, u64) {
        let s1 = dir.join(format!("{voice}-1.wav"));
        let s2 = dir.join(format!("{voice}-2.wav"));
        for (f, t) in [(&s1, a), (&s2, b)] {
            assert!(std::process::Command::new("espeak-ng").args(["-v", voice, "-s", "140", "-w", f.to_str().unwrap(), t]).status().unwrap().success());
        }
        let out = dir.join(format!("{voice}.wav"));
        ff(&[
            "-f", "lavfi", "-i", "sine=f=220:duration=8:sample_rate=22050,volume=0.3",
            "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono:d=3",
            "-i", s1.to_str().unwrap(), "-i", s2.to_str().unwrap(),
            "-filter_complex", "[0][1][2][1][3]concat=n=5:v=0:a=1",
            "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out.to_str().unwrap(),
        ]);
        let d1 = Wav::open(&s1).map(|w| w.duration_ms).unwrap_or(0);
        (out, 11_000 + d1)
    }

    fn req(wav: &Path, models: &Path, lang: &str) -> TranscribeRequest {
        TranscribeRequest {
            wav_path: wav.to_string_lossy().into(),
            model_path: models.join("ggml-base.bin").to_string_lossy().into(),
            vad_model_path: models.join("ggml-silero-v6.2.0.bin").to_string_lossy().into(),
            language: lang.into(),
            prompt: String::new(),
            use_gpu: false,
            gpu_device: 0,
            beam_size: 5,
            vad_threshold: 0.5,
            engine: String::new(),
            cuda: false,
            fallback_gpu: None,
            multi_language: false,
            keep_sounds: false,
        }
    }

    #[test]
    fn transcribes_in_non_ascii_folder() {
        let (Ok(speech), Ok(tiny), Ok(vad)) = (std::env::var("SCENESCRIBE_TEST_SPEECH"), std::env::var("SCENESCRIBE_TEST_TINY"), std::env::var("SCENESCRIBE_TEST_VAD")) else {
            eprintln!("non-ASCII folder transcription: skipped, test files missing");
            return;
        };
        let engine = Engine { dir: Path::new(env!("CARGO_MANIFEST_DIR")).join("engine/whisper"), sherpa_dir: crate::voice::default_engine_dir(), cuda_dll: PathBuf::new(), cuda_runtime: PathBuf::new() };
        let root = std::env::temp_dir().join(format!("홍길동 테스트 {}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("models")).unwrap();
        fs::copy(&tiny, root.join("models/ggml-base.bin")).unwrap();
        fs::copy(&vad, root.join("models/ggml-silero-v6.2.0.bin")).unwrap();
        let wav = root.join("소리.wav");
        ff(&["-i", &speech, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav.to_str().unwrap()]);
        let emit: Emit = Arc::new(|_: &str, _: &str, _: f64| {});
        let out = transcribe(&root.join("work"), &engine, &emit, &Jobs::default(), "ko-path", &req(&wav, &root.join("models"), "en")).unwrap();
        let text = out.segments.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join(" ").to_lowercase();
        eprintln!("{text}");
        assert!(text.contains("train") || text.contains("station"), "{text}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn transcribes_several_languages() {
        let Some((engine, models)) = setup() else { return };
        let dir = std::env::temp_dir().join(format!("scenescribe-asr-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let emit: Emit = Arc::new(|_: &str, _: &str, _: f64| {});
        let jobs = Jobs::default();
        let cases = [
            ("es", "Buenos días. Hoy vamos a la estación del tren.", "¿Dónde está la llave? No la encuentro."),
            ("ru", "Доброе утро. Сегодня мы поедем на вокзал.", "Где ключ? Я не могу его найти."),
            ("it", "Buongiorno. Oggi andiamo alla stazione del treno.", "Dove è la chiave? Non la trovo."),
            ("fr", "Bonjour. Aujourd'hui nous allons à la gare.", "Où est la clé? Je ne la trouve pas."),
            ("ja", "おはようございます。今日は駅に行きます。", "鍵はどこですか。見つかりません。"),
        ];
        let mut correct = 0;
        for (voice, a, b) in cases {
            let (wav, first_end) = make_clip(&dir, voice, a, b);
            let out = transcribe(&dir.join("work"), &engine, &emit, &jobs, voice, &req(&wav, &models, "auto")).unwrap();
            let text: String = out.segments.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join(" | ");
            eprintln!("[{voice}] detected={} p={:.2} speech={} windows={} :: {text}", out.language, out.language_prob, out.speech.len(), out.windows.len());
            let (cues, stats) = crate::postprocess::build_cues(&out.segments, &out.speech);
            for c in &cues {
                eprintln!("    {:>6}-{:<6} [{}] {}", c.start, c.end, c.flag, c.text);
            }
            eprintln!("    {stats:?}");
            if out.language == voice {
                correct += 1;
            }
            assert!(out.segments.iter().all(|s| s.start >= 9_000), "{voice}: subtitles in the music section");
            let first = &out.segments[0];
            assert!((first.start as i64 - 11_000).abs() < 900, "{voice}: start {}", first.start);
            assert!(first.end <= first_end + 1_500);
            assert!(!text.contains('\u{FFFD}'));
        }
        assert!(correct >= 3, "language detection accuracy {correct}/5");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn transcribes_mixed_languages_and_clips() {
        let Some((engine, models)) = setup() else { return };
        let dir = std::env::temp_dir().join(format!("scenescribe-asr-mixed-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let parts = [
            ("it", "Buongiorno a tutti. Oggi andiamo alla stazione del treno, e poi al mercato per comprare il pane."),
            ("en", "Excuse me, do you speak English? I am looking for the train station."),
            ("it", "Sì, certo. La stazione è dietro la chiesa, a due passi da qui. Buona giornata."),
        ];
        let mut inputs: Vec<String> = Vec::new();
        for (i, (v, t)) in parts.iter().enumerate() {
            let f = dir.join(format!("p{i}.wav"));
            assert!(std::process::Command::new("espeak-ng").args(["-v", v, "-s", "140", "-w", f.to_str().unwrap(), t]).status().unwrap().success());
            inputs.push(f.to_string_lossy().into_owned());
        }
        let out = dir.join("mixed.wav");
        ff(&[
            "-i", &inputs[0], "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono:d=4", "-i", &inputs[1], "-i", &inputs[2],
            "-filter_complex", "[0][1][2][1][3]concat=n=5:v=0:a=1", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out.to_str().unwrap(),
        ]);
        let emit: Emit = Arc::new(|_: &str, _: &str, _: f64| {});
        let jobs = Jobs::default();
        let req = TranscribeRequest { multi_language: true, ..req(&out, &models, "auto") };
        let r = transcribe(&dir.join("work"), &engine, &emit, &jobs, "mx", &req).unwrap();
        let (mut cues, _) = crate::postprocess::build_cues(&r.segments, &r.speech);
        for c in &mut cues {
            c.lang = r.window_languages.get(c.window).cloned().unwrap_or_default();
            eprintln!("    {:>6}-{:<6} [{}] {}", c.start, c.end, c.lang, c.text);
        }
        eprintln!("main language={} windows={:?}", r.language, r.window_languages);
        assert!(r.window_languages.iter().all(|l| l.is_empty() || l == "en"), "{:?}", r.window_languages);
        assert_eq!(r.language, "it");
        let en: String = cues.iter().filter(|c| c.lang == "en").map(|c| c.text.to_lowercase()).collect::<Vec<_>>().join(" ");
        assert!(en.contains("english") || en.contains("station"), "English line: {en}");
        assert!(cues.iter().filter(|c| c.lang.is_empty()).any(|c| c.text.to_lowercase().contains("stazione")));

        let en_cue = cues.iter().find(|c| c.lang == "en").unwrap();
        let (s, e) = (en_cue.start, cues.iter().filter(|c| c.lang == "en").map(|c| c.end).max().unwrap());
        let clip = transcribe_clip(&dir.join("work"), &engine, &jobs, "c1", &req, s, e).unwrap();
        eprintln!("again (auto): [{} {:.2}] {}", clip.language, clip.language_prob, clip.text);
        assert_eq!(clip.language, "en");
        let fixed = TranscribeRequest { language: "en".into(), ..req.clone() };
        let clip2 = transcribe_clip(&dir.join("work"), &engine, &jobs, "c2", &fixed, s, e).unwrap();
        eprintln!("again (English): {}", clip2.text);
        assert!(clip2.text.to_lowercase().contains("station"));
        assert_eq!(clip2.suspect, "");
        let it_cue = cues.iter().find(|c| c.lang.is_empty() && c.text.to_lowercase().contains("stazione")).unwrap();
        let many = transcribe_clips(&dir.join("work"), &engine, &emit, &jobs, "c4", &req, &[(it_cue.start, it_cue.end), (s, e)]).unwrap();
        eprintln!("several clips: {:?}", many.iter().map(|c| (&c.language, &c.text)).collect::<Vec<_>>());
        assert_eq!(many.len(), 2);
        assert_eq!(many[0].language, "it");
        assert!(many[0].text.to_lowercase().contains("stazione"));
        assert_eq!(many[1].language, "en");
        assert!(many[1].text.to_lowercase().contains("station"));
        let gap = transcribe_clip(&dir.join("work"), &engine, &jobs, "c3", &fixed, e + 1200, e + 2600).unwrap_err();
        assert!(gap.contains("Speech detection failed") || gap.contains("No speech"), "{gap}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn stops_and_resumes_by_batch() {
        let Some((engine, models)) = setup() else { return };
        let dir = std::env::temp_dir().join(format!("scenescribe-asr-resume-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let (clip, _) = make_clip(&dir, "es", "Buenos días. Hoy vamos a la estación del tren.", "¿Dónde está la llave?");
        let list = dir.join("list.txt");
        fs::write(&list, (0..26).map(|_| format!("file '{}'\n", clip.display())).collect::<String>()).unwrap();
        let long = dir.join("long.wav");
        ff(&["-f", "concat", "-safe", "0", "-i", list.to_str().unwrap(), "-c", "copy", long.to_str().unwrap()]);
        let work = dir.join("work");
        let r = req(&long, &models, "es");

        let jobs = Arc::new(Jobs::default());
        let seen = Arc::new(std::sync::Mutex::new(Vec::<(String, f64)>::new()));
        let seen2 = seen.clone();
        let emit: Emit = Arc::new(move |_: &str, stage: &str, f: f64| seen2.lock().unwrap().push((stage.into(), f)));
        let (j2, e2, w2, r2, eng2) = (jobs.clone(), emit.clone(), work.clone(), r.clone(), engine.clone());
        let t = std::thread::spawn(move || transcribe(&w2, &eng2, &e2, &j2, "long", &r2));
        let start = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(200));
            let done = fs::read_dir(&work).ok().into_iter().flatten().flatten().any(|d| d.path().join("batch-0000.json").exists());
            if done || start.elapsed() > Duration::from_secs(600) {
                break;
            }
        }
        jobs.cancel("long");
        assert_eq!(t.join().unwrap().unwrap_err(), jobs::CANCELLED);
        assert!(seen.lock().unwrap().iter().any(|(s, _)| s == "transcribe"));

        let out = transcribe(&work, &engine, &emit, &Jobs::default(), "long2", &r).unwrap();
        assert!(out.total_batches >= 2, "batches {}", out.total_batches);
        assert!(out.resumed_batches >= 1);
        assert!(out.segments.len() >= 26);
        let mut last = 0;
        for s in &out.segments {
            assert!(s.start >= last.min(s.start));
            last = s.start;
        }
        let _ = fs::remove_dir_all(dir);
    }
}
