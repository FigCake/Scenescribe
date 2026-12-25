use crate::jobs::{Emit, Jobs, CANCELLED};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const WHISPER_REPO: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1";
const VAD_REPO: &str = "https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b";
const PARAKEET_REPO: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8/resolve/402e1190ce85b9793118ee223db21fb0d12f52db";
const VOICE_REPO: &str = "https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/0743f301363dec56491a490f6d6cbc9d67f9a3bf";

#[derive(Debug, Clone)]
pub struct Part {
    pub file: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: &'static str,
    pub file: &'static str,
    pub size: u64,
    #[serde(skip)]
    pub sha256: &'static str,
    #[serde(skip)]
    pub base_url: &'static str,
    pub asr: bool,
    pub kind: &'static str,
    pub engine: &'static str,
    #[serde(skip)]
    pub parts: &'static [Part],
    pub vram_mb: u32,
    pub speed: u8,
    pub cpu_speed: u8,
    pub accuracy: u8,
}

pub const VAD_MODEL_ID: &str = "silero-v6.2.0";
pub const VOICE_MODEL_ID: &str = "campplus-zh-en-advanced";

pub const PARAKEET_MODEL_ID: &str = "parakeet-ultra";
const PARAKEET_PARTS: &[Part] = &[
    Part { file: "encoder.int8.onnx", size: 652_282_345, sha256: "b43072e1b721f18a3df03fcfeb763ff7c4debdf29843598a3aba2f703e2780a3" },
    Part { file: "decoder.int8.onnx", size: 11_845_274, sha256: "1fab98fe6c12aded87d2da66272cc9e148d0a0044ce3850a12fe56302ec4a922" },
    Part { file: "joiner.int8.onnx", size: 6_355_277, sha256: "8a71aaccfdba3d451775507a889afd2257d2e754463fd81095a8c8f290f924c2" },
    Part { file: "tokens.txt", size: 93_939, sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d" },
];

pub const CATALOG: &[ModelInfo] = &[
    ModelInfo { id: "tiny", file: "ggml-tiny.bin", size: 77_691_713, sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 400, speed: 5, cpu_speed: 5, accuracy: 1 },
    ModelInfo { id: "base", file: "ggml-base.bin", size: 147_951_465, sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 500, speed: 5, cpu_speed: 5, accuracy: 2 },
    ModelInfo { id: "small", file: "ggml-small.bin", size: 487_601_967, sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 1000, speed: 4, cpu_speed: 4, accuracy: 3 },
    ModelInfo { id: "medium", file: "ggml-medium.bin", size: 1_533_763_059, sha256: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 2600, speed: 2, cpu_speed: 2, accuracy: 4 },
    ModelInfo { id: "large-v3-turbo-q5_0", file: "ggml-large-v3-turbo-q5_0.bin", size: 574_041_195, sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 1200, speed: 4, cpu_speed: 2, accuracy: 4 },
    ModelInfo { id: "large-v3-turbo", file: "ggml-large-v3-turbo.bin", size: 1_624_555_275, sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 2400, speed: 3, cpu_speed: 2, accuracy: 5 },
    ModelInfo { id: "large-v3-q5_0", file: "ggml-large-v3-q5_0.bin", size: 1_081_140_203, sha256: "d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 2200, speed: 2, cpu_speed: 1, accuracy: 5 },
    ModelInfo { id: "large-v3", file: "ggml-large-v3.bin", size: 3_095_033_483, sha256: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2", base_url: WHISPER_REPO, asr: true, kind: "asr", engine: "whisper", parts: &[], vram_mb: 4200, speed: 1, cpu_speed: 1, accuracy: 5 },
    ModelInfo { id: PARAKEET_MODEL_ID, file: "parakeet-ultra-int8", size: 652_282_345 + 11_845_274 + 6_355_277 + 93_939, sha256: "", base_url: PARAKEET_REPO, asr: true, kind: "asr", engine: "parakeet", parts: PARAKEET_PARTS, vram_mb: 0, speed: 4, cpu_speed: 4, accuracy: 4 },
    ModelInfo { id: VOICE_MODEL_ID, file: "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx", size: 28_281_164, sha256: "aa3cfc16963a10586a9393f5035d6d6b57e98d358b347f80c2a30bf4f00ceba2", base_url: VOICE_REPO, asr: false, kind: "voice", engine: "", parts: &[], vram_mb: 0, speed: 5, cpu_speed: 5, accuracy: 4 },
    ModelInfo { id: VAD_MODEL_ID, file: "ggml-silero-v6.2.0.bin", size: 885_098, sha256: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987", base_url: VAD_REPO, asr: false, kind: "vad", engine: "", parts: &[], vram_mb: 0, speed: 5, cpu_speed: 5, accuracy: 5 },
];

pub fn find(id: &str) -> Result<&'static ModelInfo, String> {
    CATALOG.iter().find(|m| m.id == id).ok_or_else(|| format!("Unknown model: {id}"))
}

pub fn model_path(dir: &Path, m: &ModelInfo) -> PathBuf {
    dir.join(m.file)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelState {
    #[serde(flatten)]
    pub info: ModelInfo,
    pub downloaded: bool,
    pub partial: u64,
    pub path: String,
}

pub fn list(dir: &Path) -> Vec<ModelState> {
    CATALOG
        .iter()
        .map(|m| {
            let p = model_path(dir, m);
            let (downloaded, partial) = if m.parts.is_empty() {
                let size = fs::metadata(&p).map(|x| x.len()).unwrap_or(0);
                (size == m.size, fs::metadata(part_path(&p)).map(|x| x.len()).unwrap_or(0))
            } else {
                let have = |f: &Path| fs::metadata(f).map(|x| x.len()).unwrap_or(0);
                let done = m.parts.iter().all(|pt| have(&p.join(pt.file)) == pt.size);
                let partial = m.parts.iter().map(|pt| have(&p.join(pt.file)).max(have(&part_path(&p.join(pt.file))))).sum::<u64>();
                (done, if done { 0 } else { partial })
            };
            ModelState { info: m.clone(), downloaded, partial, path: p.to_string_lossy().into_owned() }
        })
        .collect()
}

fn part_path(p: &Path) -> PathBuf {
    let mut s = p.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

pub fn http_agent() -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig};
    ureq::Agent::config_builder()
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .user_agent("scenescribe")
        .build()
        .new_agent()
}

fn sha256_file(path: &Path, cancel: &dyn Fn() -> bool, mut report: impl FnMut(u64)) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut n_total = 0u64;
    loop {
        if cancel() {
            return Err(CANCELLED.into());
        }
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        n_total += n as u64;
        report(n_total);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub fn download(dir: &Path, id: &str, emit: &Emit, jobs: &Jobs, job_id: &str) -> Result<String, String> {
    let m = find(id)?;
    let path = model_path(dir, m);
    let items: Vec<(PathBuf, String, u64, &str)> = if m.parts.is_empty() {
        vec![(path.clone(), format!("{}/{}", m.base_url, m.file), m.size, m.sha256)]
    } else {
        m.parts.iter().map(|p| (path.join(p.file), format!("{}/{}", m.base_url, p.file), p.size, p.sha256)).collect()
    };
    let todo: Vec<_> = items.into_iter().filter(|(p, _, size, _)| fs::metadata(p).map(|x| x.len()).ok() != Some(*size)).collect();
    if todo.is_empty() {
        return Ok(path.to_string_lossy().into_owned());
    }
    let folder = if m.parts.is_empty() { dir.to_path_buf() } else { path.clone() };
    fs::create_dir_all(&folder).map_err(|e| format!("Couldn't create the model folder: {} ({e})", folder.display()))?;
    let job = jobs.start(job_id);
    let total: u64 = todo.iter().map(|t| t.2).sum::<u64>().max(1);
    let mut before = 0u64;
    let mut r = Ok(());
    for (p, url, size, sha) in &todo {
        let base = before;
        let report = |stage: &str, f: f64| emit(job_id, stage, (base as f64 + f * *size as f64) / total as f64);
        r = download_inner(url, *size, sha, p, &report, &|| job.is_cancelled());
        if r.is_err() {
            break;
        }
        before += size;
    }
    jobs.finish(job_id);
    r.map(|_| path.to_string_lossy().into_owned())
}

pub(crate) fn download_inner(url: &str, size: u64, sha256: &str, path: &Path, report: &dyn Fn(&str, f64), cancel: &dyn Fn() -> bool) -> Result<(), String> {
    let part = part_path(path);
    let mut have = fs::metadata(&part).map(|x| x.len()).unwrap_or(0);
    if have > size {
        let _ = fs::remove_file(&part);
        have = 0;
    }
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut attempts = 0;
    while have < size {
        if cancel() {
            return Err(CANCELLED.into());
        }
        attempts += 1;
        let agent = http_agent();
        let mut req = agent.get(url);
        if have > 0 {
            req = req.header("Range", &format!("bytes={have}-"));
        }
        let resp = match req.call() {
            Ok(r) => r,
            Err(e) if attempts < 4 => {
                std::thread::sleep(Duration::from_secs(2 * attempts));
                let _ = e;
                continue;
            }
            Err(e) => return Err(net_error(&e)),
        };
        let status = resp.status().as_u16();
        let mut file = if status == 206 {
            fs::OpenOptions::new().append(true).open(&part)
        } else {
            have = 0;
            fs::File::create(&part)
        }
        .map_err(|e| format!("Couldn't write the model file. Check disk space. ({e})"))?;
        let before = have;
        let mut body = resp.into_body().into_reader();
        let mut buf = vec![0u8; 1 << 18];
        loop {
            if cancel() {
                return Err(CANCELLED.into());
            }
            let n = match body.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(_) => break,
            };
            file.write_all(&buf[..n]).map_err(|e| format!("Couldn't write the model file. Check disk space. ({e})"))?;
            have += n as u64;
            if last.elapsed() >= Duration::from_millis(250) {
                last = Instant::now();
                report("download", have as f64 / size as f64);
            }
        }
        drop(file);
        if have > before {
            attempts = 0;
        }
        if have < size && attempts >= 6 {
            return Err("Download incomplete. Check your connection and try again; it will resume.".into());
        }
    }
    report("verify", 0.0);
    let sum = sha256_file(&part, cancel, |n| {
        if last.elapsed() >= Duration::from_millis(250) {
            last = Instant::now();
            report("verify", n as f64 / size as f64);
        }
    })?;
    if sum != sha256 {
        let _ = fs::remove_file(&part);
        return Err("The downloaded model failed verification. Please download again.".into());
    }
    fs::rename(&part, path).map_err(|e| format!("Couldn't save the model file. ({e})"))?;
    report("verify", 1.0);
    Ok(())
}

fn net_error(e: &ureq::Error) -> String {
    format!("Model download failed. Check your internet connection and firewall or proxy settings.\n({e})")
}

pub fn delete(dir: &Path, id: &str) -> Result<(), String> {
    let m = find(id)?;
    let p = model_path(dir, m);
    if !m.parts.is_empty() {
        return match fs::remove_dir_all(&p) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Couldn't delete the model. Try again after transcription finishes. ({e})")),
        };
    }
    for f in [p.clone(), part_path(&p)] {
        match fs::remove_file(&f) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Couldn't delete the model. Try again after transcription finishes. ({e})")),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn catalog_is_consistent() {
        for m in CATALOG {
            if m.parts.is_empty() {
                assert_eq!(m.sha256.len(), 64, "{}", m.id);
                assert!(m.file.ends_with(".bin") || m.file.ends_with(".onnx"));
            } else {
                assert!(m.parts.iter().all(|p| p.sha256.len() == 64));
                assert_eq!(m.parts.iter().map(|p| p.size).sum::<u64>(), m.size);
            }
            assert_eq!(m.kind == "asr", !m.engine.is_empty());
            assert_eq!(m.asr, m.kind == "asr");
        }
        assert!(find("large-v3-turbo").is_ok());
        assert!(find(VAD_MODEL_ID).is_ok());
        assert!(find(VOICE_MODEL_ID).is_ok());
    }

    #[test]
    fn slow_download_keeps_going_past_dropped_connections() {
        use std::io::{BufRead, BufReader};
        let data: Vec<u8> = (0..90_000u32).map(|i| i as u8).collect();
        let sha: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/m.bin", server.local_addr().unwrap());
        let body = data.clone();
        std::thread::spawn(move || {
            for c in server.incoming() {
                let mut c = c.unwrap();
                let mut from = 0usize;
                for l in BufReader::new(c.try_clone().unwrap()).lines().map_while(Result::ok).take_while(|l| !l.is_empty()) {
                    if let Some(r) = l.to_lowercase().strip_prefix("range: bytes=") {
                        from = r.trim_end_matches('-').parse().unwrap();
                    }
                }
                let status = if from > 0 { "206 Partial Content" } else { "200 OK" };
                let _ = write!(c, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len() - from);
                let _ = c.write_all(&body[from..(from + 10_000).min(body.len())]);
            }
        });
        let dir = std::env::temp_dir().join(format!("scenescribe-slow-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("m.bin");
        download_inner(&url, data.len() as u64, &sha, &path, &|_, _| {}, &|| false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), data);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn downloads_and_verifies_small_file() {
        if std::env::var("SCENESCRIBE_TEST_DOWNLOAD").is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("scenescribe-dl-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let emit: Emit = Arc::new(|_: &str, _: &str, _: f64| {});
        let jobs = Jobs::default();
        fs::create_dir_all(&dir).unwrap();
        let m = find(VAD_MODEL_ID).unwrap();
        let resp = http_agent().get(&format!("{}/{}", m.base_url, m.file)).header("Range", "bytes=0-99999").call().unwrap();
        let mut first = Vec::new();
        resp.into_body().into_reader().read_to_end(&mut first).unwrap();
        assert_eq!(first.len(), 100_000);
        fs::write(part_path(&model_path(&dir, m)), &first).unwrap();
        let p = download(&dir, VAD_MODEL_ID, &emit, &jobs, "d").unwrap();
        assert_eq!(fs::metadata(&p).unwrap().len(), m.size);
        assert!(list(&dir).iter().find(|s| s.info.id == VAD_MODEL_ID).unwrap().downloaded);
        delete(&dir, VAD_MODEL_ID).unwrap();
        assert!(!Path::new(&p).exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn downloads_multi_part_model() {
        let (Ok(_), Ok(src)) = (std::env::var("SCENESCRIBE_TEST_DOWNLOAD"), std::env::var("SCENESCRIBE_TEST_PARAKEET")) else { return };
        let dir = std::env::temp_dir().join(format!("scenescribe-dl-multi-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let m = find(PARAKEET_MODEL_ID).unwrap();
        let folder = model_path(&dir, m);
        fs::create_dir_all(&folder).unwrap();
        for f in ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx"] {
            fs::copy(Path::new(&src).join(f), folder.join(f)).unwrap();
        }
        let st = list(&dir).into_iter().find(|s| s.info.id == PARAKEET_MODEL_ID).unwrap();
        assert!(!st.downloaded);
        let seen = Arc::new(std::sync::Mutex::new(Vec::<f64>::new()));
        let s2 = seen.clone();
        let emit: Emit = Arc::new(move |_: &str, _: &str, f: f64| s2.lock().unwrap().push(f));
        download(&dir, PARAKEET_MODEL_ID, &emit, &Jobs::default(), "d").unwrap();
        assert!(list(&dir).into_iter().find(|s| s.info.id == PARAKEET_MODEL_ID).unwrap().downloaded);
        assert!(seen.lock().unwrap().iter().all(|f| (0.0..=1.0).contains(f)));
        delete(&dir, PARAKEET_MODEL_ID).unwrap();
        assert!(!folder.exists());
        let _ = fs::remove_dir_all(dir);
    }
}
