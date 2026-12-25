use crate::tool;
use crate::engine::Engine;
use crate::jobs::Progress;
use crate::transcript::{Segment, Token, Window};
use crate::wav::Wav;
use crate::jobs::JobHandle;
use serde::Deserialize;
use std::fs;
use std::path::Path;

pub const BATCH_MAX_MS: u64 = 240_000;

pub const LANGUAGES: &[&str] = &[
    "bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk",
];

pub const MODEL_FILES: &[&str] = &["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];

pub fn supports(lang: &str) -> bool {
    LANGUAGES.contains(&lang)
}

#[derive(Deserialize)]
struct Out {
    #[serde(default)]
    timestamps: Vec<f64>,
    #[serde(default)]
    durations: Vec<f64>,
    #[serde(default)]
    tokens: Vec<String>,
    #[serde(default)]
    ys_log_probs: Vec<f32>,
}

fn ends_sentence(t: &str) -> bool {
    t.trim_end().ends_with(['.', '!', '?', '…'])
}

pub fn parse_line(line: &str, window: usize, offset: u64) -> Result<Vec<Segment>, String> {
    let o: Out = serde_json::from_str(line).map_err(|e| format!("Couldn't read the transcription result. ({e})"))?;
    let n = o.tokens.len().min(o.timestamps.len());
    let ms = |x: f64| offset + (x.max(0.0) * 1000.0).round() as u64;
    let mut tokens: Vec<Token> = (0..n)
        .map(|i| {
            let start = ms(o.timestamps[i]);
            let dur = o.durations.get(i).copied().unwrap_or(0.0);
            let next = o.timestamps.get(i + 1).map(|&t| ms(t));
            let end = if dur > 0.0 { ms(o.timestamps[i] + dur) } else { next.unwrap_or(start + 80).min(start + 400) };
            Token { text: o.tokens[i].clone(), start, end: end.max(start), p: o.ys_log_probs.get(i).map(|l| l.exp()).unwrap_or(1.0) }
        })
        .collect();
    for i in 1..tokens.len() {
        if tokens[i].text.trim().chars().all(|c| c.is_ascii_punctuation() || c == '…') && !tokens[i].text.starts_with(' ') {
            tokens[i].start = tokens[i - 1].end.max(tokens[i - 1].start);
            tokens[i].end = tokens[i].end.max(tokens[i].start);
        }
    }
    let mut segs = Vec::new();
    let mut cur: Vec<Token> = Vec::new();
    let flush = |cur: &mut Vec<Token>, segs: &mut Vec<Segment>| {
        if cur.is_empty() {
            return;
        }
        let text: String = cur.iter().map(|t| t.text.as_str()).collect::<String>().trim().to_string();
        if !text.is_empty() {
            segs.push(Segment { start: cur[0].start, end: cur.last().unwrap().end, text, tokens: std::mem::take(cur), window });
        }
        cur.clear();
    };
    for t in tokens {
        if let Some(last) = cur.last() {
            if t.text.starts_with(' ') && t.start > last.end + 1_000 {
                flush(&mut cur, &mut segs);
            }
        }
        let end_here = ends_sentence(&t.text);
        cur.push(t);
        if end_here {
            flush(&mut cur, &mut segs);
        }
    }
    flush(&mut cur, &mut segs);
    Ok(segs)
}

#[allow(clippy::too_many_arguments)]
pub fn run_batch(
    job: &JobHandle,
    engine: &Engine,
    wav: &Wav,
    windows: &[Window],
    range: std::ops::Range<usize>,
    model_dir: &str,
    tmp: &Path,
    done_before: u64,
    total_ms: u64,
    prog: &mut Progress,
) -> Result<Vec<Segment>, String> {
    let dir = Path::new(model_dir);
    let mut files = Vec::new();
    for i in range.clone() {
        let f = tmp.join(format!("p{i:05}.wav"));
        wav.write_slice(windows[i].start, windows[i].end, &f)?;
        files.push((i, f));
    }
    let p = |name: &str| crate::winpath::arg_in(tmp, &dir.join(name));
    let mut args: Vec<String> = vec![
        "--print-args=false".into(),
        format!("--tokens={}", p("tokens.txt")),
        format!("--encoder={}", p("encoder.int8.onnx")),
        format!("--decoder={}", p("decoder.int8.onnx")),
        format!("--joiner={}", p("joiner.int8.onnx")),
        "--model-type=nemo_transducer".into(),
        format!("--num-threads={}", tool::threads()),
    ];
    args.extend(files.iter().map(|(_, f)| crate::winpath::arg_in(tmp, f)));
    prog.send("transcribe", done_before as f64 / total_ms as f64, true);
    let (out, err, ok) = tool::run_tool_in(job, &engine.offline(), &args, &[], Some(tmp), |_| {})?;
    let lines: Vec<&str> = out.lines().map(str::trim).filter(|l| l.starts_with('{')).collect();
    if !ok || lines.len() != files.len() {
        let lower = err.to_lowercase();
        let hint = if lower.contains("load") && lower.contains("onnx") || lower.contains("protobuf") {
            "The Parakeet model is damaged. Delete and download it again."
        } else if lower.contains("bad_alloc") || lower.contains("memory") {
            "Out of memory. Close other programs and try again."
        } else {
            "Parakeet transcription failed."
        };
        return Err(format!("{hint}\n\nDetails:\n{}", tool::tail(&err, 5)));
    }
    let mut segs = Vec::new();
    for ((i, f), line) in files.iter().zip(lines) {
        segs.extend(parse_line(line, *i, windows[*i].start)?);
        let _ = fs::remove_file(f);
    }
    Ok(segs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{asr, jobs, transcript};

    const LINE: &str = r#"{"lang": "", "emotion": "", "event": "", "text": "Buenos días. Hoy vamos.", "timestamps": [0.00, 0.24, 0.48, 0.72, 0.96, 0.96, 2.40, 2.60, 2.90], "durations": [0.24, 0.24, 0.24, 0.24, 0.00, 0.24, 0.16, 0.24, 0.08], "tokens":[" Bu", "en", "os", " dí", "as", ".", " Ho", "y", " vamos."], "ys_log_probs": [-0.0004, 0, -0.35, -0.0018, 0, -0.038, 0, 0, -2.3], "words": []}"#;

    #[test]
    fn splits_sentences_and_offsets_times() {
        let segs = parse_line(LINE, 3, 10_000).unwrap();
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].text, "Buenos días.");
        assert_eq!(segs[0].start, 10_000);
        assert_eq!(segs[0].end, 11_200);
        assert_eq!(segs[0].window, 3);
        assert_eq!(segs[1].text, "Hoy vamos.");
        assert_eq!(segs[1].start, 12_400);
        assert!((segs[1].tokens[2].p - (-2.3f32).exp()).abs() < 1e-4);
    }

    #[test]
    fn splits_on_long_pause_and_handles_empty() {
        let line = r#"{"timestamps": [0.0, 0.3, 2.0], "durations": [0.3, 0.3, 0.3], "tokens": [" one", " two", " three"]}"#;
        let segs = parse_line(line, 0, 0).unwrap();
        assert_eq!(segs.iter().map(|s| s.text.as_str()).collect::<Vec<_>>(), vec!["one two", "three"]);
        assert!(parse_line(r#"{"text": "", "tokens": []}"#, 0, 0).unwrap().is_empty());
        assert!(supports("it") && supports("uk") && !supports("ko") && !supports("ja"));
    }

    #[test]
    fn transcribes_with_real_model() {
        let (Ok(model), Ok(models)) = (std::env::var("SCENESCRIBE_TEST_PARAKEET"), std::env::var("SCENESCRIBE_TEST_MODELS")) else {
            eprintln!("Parakeet e2e: skipped, SCENESCRIBE_TEST_PARAKEET / SCENESCRIBE_TEST_MODELS not set");
            return;
        };
        let engine = Engine { dir: Path::new(env!("CARGO_MANIFEST_DIR")).join("engine/whisper"), sherpa_dir: crate::voice::default_engine_dir(), cuda_dll: std::path::PathBuf::new(), cuda_runtime: std::path::PathBuf::new() };
        let dir = std::env::temp_dir().join(format!("scenescribe-pk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let s1 = dir.join("a.wav");
        let s2 = dir.join("b.wav");
        for (f, t) in [(&s1, "Buongiorno. Oggi andiamo alla stazione del treno."), (&s2, "Dove è la chiave? Non la trovo.")] {
            assert!(std::process::Command::new("espeak-ng").args(["-v", "it", "-s", "140", "-w", f.to_str().unwrap(), t]).status().unwrap().success());
        }
        let wav = dir.join("clip.wav");
        let st = tool::command(&crate::media::ffmpeg_path())
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=220:duration=6:sample_rate=22050,volume=0.3", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono:d=2"])
            .args(["-i", s1.to_str().unwrap(), "-i", s2.to_str().unwrap(), "-filter_complex", "[0][1][2][1][3]concat=n=5:v=0:a=1", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav.to_str().unwrap()])
            .status()
            .unwrap();
        assert!(st.success());
        let req = transcript::TranscribeRequest {
            wav_path: wav.to_string_lossy().into(),
            model_path: model,
            vad_model_path: Path::new(&models).join("ggml-silero-v6.2.0.bin").to_string_lossy().into(),
            language: "it".into(),
            prompt: String::new(),
            use_gpu: false,
            gpu_device: 0,
            beam_size: 5,
            vad_threshold: 0.5,
            engine: "parakeet".into(),
            cuda: false,
            fallback_gpu: None,
            multi_language: false,
            keep_sounds: false,
        };
        let emit: jobs::Emit = std::sync::Arc::new(|_: &str, _: &str, _: f64| {});
        let out = asr::transcribe(&dir.join("work"), &engine, &emit, &jobs::Jobs::default(), "pk", &req).unwrap();
        let (cues, _) = crate::postprocess::build_cues(&out.segments, &out.speech);
        for c in &cues {
            eprintln!("  {:>6}-{:<6} [{}] {}", c.start, c.end, c.flag, c.text);
        }
        let text = cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ").to_lowercase();
        assert!(text.contains("stazione") && text.contains("chiave"), "{text}");
        assert!(out.segments.iter().all(|s| s.start >= 7_000), "subtitles in the music section");
        let auto = transcript::TranscribeRequest { language: "auto".into(), ..req.clone() };
        assert!(asr::transcribe(&dir.join("work"), &engine, &emit, &jobs::Jobs::default(), "pk2", &auto).unwrap_err().contains("25 European languages"));
        let _ = fs::remove_dir_all(dir);
    }
}
