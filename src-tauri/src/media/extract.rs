use crate::dvd::{self};
use crate::jobs::{Emit, JobHandle, Jobs};
use crate::wav::SAMPLE_RATE;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use super::probe::probe;
use super::{run_ffmpeg, Reporter, StdinFeed};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cleanup {
    pub denoise: String,
    pub bandpass: bool,
    pub normalize: bool,
}

impl Cleanup {
    pub fn filter(&self) -> Option<String> {
        let mut f: Vec<&str> = Vec::new();
        if self.bandpass {
            f.push("highpass=f=90,lowpass=f=7000");
        }
        match self.denoise.as_str() {
            "light" => f.push("afftdn=nr=10:nf=-40:tn=1"),
            "strong" => f.push("afftdn=nr=20:nf=-32:tn=1"),
            _ => {}
        }
        if self.normalize {
            f.push("loudnorm=I=-20:TP=-2:LRA=7");
        }
        if f.is_empty() {
            None
        } else {
            Some(f.join(","))
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractRequest {
    pub input: String,
    pub kind: String,
    pub dvd_title: Option<u32>,
    pub track: Option<u32>,
    pub channel: String,
    pub cleanup: Cleanup,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractResult {
    pub wav_path: String,
    pub base_path: String,
    pub duration_ms: u64,
    pub reused: bool,
}

pub(super) fn work_key(req: &ExtractRequest) -> String {
    let stamp = |m: &fs::Metadata| (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0));
    let (size, mtime) = fs::metadata(&req.input).map(|m| stamp(&m)).unwrap_or_default();
    let mut files: Vec<_> = fs::read_dir(&req.input)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| Some((e.file_name(), stamp(&e.metadata().ok()?))))
        .collect();
    files.sort();
    let s = format!("v3|{}|{size}|{mtime}|{files:?}|{:?}|{:?}|{}", req.input, req.dvd_title, req.track, req.channel);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub(super) fn wav_duration_ms(path: &Path) -> Option<u64> {
    let len = fs::metadata(path).ok()?.len();
    if len <= 44 {
        return None;
    }
    Some((len - 44) / 2 * 1000 / SAMPLE_RATE)
}

pub(super) fn complete(path: &Path) -> bool {
    wav_duration_ms(path).map(|d| d > 0).unwrap_or(false)
}

pub(super) fn rename_part(part: &Path, final_path: &Path) -> Result<(), String> {
    fs::rename(part, final_path).map_err(|e| format!("Couldn't save the output file. ({e})"))
}

pub(super) fn output_args(path: &Path) -> Vec<String> {
    vec![
        "-ac".into(),
        "1".into(),
        "-ar".into(),
        SAMPLE_RATE.to_string(),
        "-c:a".into(),
        "pcm_s16le".into(),
        "-f".into(),
        "wav".into(),
        "-y".into(),
        path.to_string_lossy().into_owned(),
    ]
}

pub(super) fn channel_filter(channel: &str, channels: u32) -> Option<&'static str> {
    (channel == "center" && channels >= 3).then_some("pan=mono|c0=FC")
}

pub(super) fn even_audio(map: String, pan: Option<&str>, rate: u64, channels: u32) -> Vec<String> {
    let mut args = vec!["-map".into(), map];
    args.extend(pan.into_iter().flat_map(|p| ["-af".into(), p.into()]));
    args.extend(["-ac".into(), channels.to_string(), "-ar".into(), rate.to_string()]);
    let rest = ["-c:a", "pcm_s16le", "-f", "null", "-", "-dec", "0:0", "-filter_complex", "[dec:0]aresample=async=1:first_pts=0[a]", "-map", "[a]"];
    args.extend(rest.map(String::from));
    args
}

pub(super) fn keep_clock<S: AsRef<str>>(streams: &[S]) -> Vec<String> {
    if streams.is_empty() {
        return Vec::new();
    }
    let maps = streams.iter().flat_map(|s| ["-map", s.as_ref()]);
    maps.chain(["-c", "copy", "-bsf", "noise=drop=1", "-f", "null", "-"]).map(String::from).collect()
}

pub fn extract(work_root: &Path, emit: &Emit, jobs: &Jobs, job_id: &str, req: &ExtractRequest) -> Result<ExtractResult, String> {
    let job = jobs.start(job_id);
    let r = extract_inner(work_root, emit, &job, job_id, req);
    jobs.finish(job_id);
    r
}

pub(super) fn extract_inner(work_root: &Path, emit: &Emit, job: &JobHandle, job_id: &str, req: &ExtractRequest) -> Result<ExtractResult, String> {
    let dir = work_root.join(work_key(req));
    crate::workcache::open_dir(&dir)?;
    let base = dir.join("base.wav");
    let mut reused = true;

    if !complete(&base) {
        reused = false;
        let part = dir.join("base.part");
        let _ = fs::remove_file(&part);
        let mut rep = Reporter::new(emit, job_id, "extract");
        if req.kind == "dvd" {
            extract_dvd(job, req, &part, &mut rep)?;
        } else {
            let info = probe(&req.input, false)?;
            let track = req.track.unwrap_or(0);
            let channels = info.audio.iter().find(|a| a.index == track).map(|a| a.channels).unwrap_or(2);
            let mut args: Vec<String> = vec!["-i".into(), req.input.clone()];
            args.extend(even_audio(format!("0:a:{track}"), channel_filter(&req.channel, channels), SAMPLE_RATE, 1));
            args.extend(output_args(&part));
            args.extend(keep_clock(&info.clock));
            run_ffmpeg(job, &args, info.duration_ms, Some(&mut rep), None)?;
        }
        if !complete(&part) {
            let _ = fs::remove_file(&part);
            return Err("The audio is empty. Check that the track has sound. Copy-protected DVDs aren't supported.".into());
        }
        rename_part(&part, &base)?;
        rep.send(1.0);
    }
    let duration_ms = wav_duration_ms(&base).unwrap_or(0);

    let wav = match req.cleanup.filter() {
        None => base.clone(),
        Some(filter) => {
            let name = format!("clean-{}.wav", short_hash(&filter));
            let clean = dir.join(&name);
            if !complete(&clean) {
                reused = false;
                let part = dir.join("clean.part");
                let mut rep = Reporter::new(emit, job_id, "cleanup");
                let mut args: Vec<String> = vec!["-i".into(), base.to_string_lossy().into_owned(), "-af".into(), filter];
                args.extend(output_args(&part));
                run_ffmpeg(job, &args, Some(duration_ms), Some(&mut rep), None)?;
                rename_part(&part, &clean)?;
                rep.send(1.0);
            }
            clean
        }
    };
    Ok(ExtractResult {
        wav_path: wav.to_string_lossy().into_owned(),
        base_path: base.to_string_lossy().into_owned(),
        duration_ms,
        reused,
    })
}

pub(super) fn short_hash(s: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for b in s.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    format!("{h:08x}")
}

pub(super) fn extract_dvd(job: &JobHandle, req: &ExtractRequest, part: &Path, rep: &mut Reporter) -> Result<(), String> {
    let (title, pieces) = dvd_title_pieces(&req.input, req.dvd_title)?;
    let channels = title.audio.iter().find(|a| Some(a.stream_id) == req.track).map(|a| a.channels).unwrap_or(2);
    let map = req.track.map_or("0:a:0".into(), |id| format!("0:i:{id:#x}"));
    let mut args = even_audio(map, channel_filter(&req.channel, channels), SAMPLE_RATE, 1);
    args.extend(output_args(part));
    args.extend(keep_clock(&["0:V:0"]));
    run_dvd_feed(job, pieces, args, rep)
}

pub(super) type Pieces = Vec<(PathBuf, u64, u64)>;

pub(super) fn dvd_title_pieces(input: &str, dvd_title: Option<u32>) -> Result<(dvd::DvdTitle, Pieces), String> {
    let root = PathBuf::from(input);
    let info = dvd::read_dvd(&root)?;
    let number = dvd_title.unwrap_or(info.main_title);
    let title = info
        .titles
        .iter()
        .find(|t| t.number == number)
        .cloned()
        .ok_or_else(|| format!("Title {number} not found on the DVD. Choose the title again."))?;
    let vobs = dvd::title_vobs(&root, title.vts);
    let pieces = dvd::cell_pieces(&vobs, &title.cells);
    Ok((title, pieces))
}

pub(super) fn run_dvd_feed(job: &JobHandle, pieces: Pieces, rest: Vec<String>, rep: &mut Reporter) -> Result<(), String> {
    let total: u64 = pieces.iter().map(|p| p.2).sum();
    let mut args: Vec<String> = vec![
        "-fflags".into(),
        "+discardcorrupt".into(),
        "-probesize".into(),
        "50M".into(),
        "-analyzeduration".into(),
        "60M".into(),
        "-f".into(),
        "mpeg".into(),
        "-i".into(),
        "pipe:0".into(),
    ];
    args.extend(rest);

    let sent = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let sent_feed = sent.clone();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let cancel_feed = cancel_flag.clone();
    let feed: StdinFeed = Box::new(move |w: &mut dyn Write| {
        let mut buf = vec![0u8; 1 << 20];
        for (path, offset, len) in pieces {
            let mut f = fs::File::open(&path)?;
            std::io::Seek::seek(&mut f, std::io::SeekFrom::Start(offset))?;
            let mut left = len;
            while left > 0 {
                if cancel_feed.load(Ordering::SeqCst) {
                    return Ok(());
                }
                let want = left.min(buf.len() as u64) as usize;
                let n = f.read(&mut buf[..want])?;
                if n == 0 {
                    break;
                }
                w.write_all(&buf[..n])?;
                left -= n as u64;
                sent_feed.fetch_add(n as u64, Ordering::Relaxed);
            }
        }
        w.flush()
    });

    let done = Arc::new(AtomicBool::new(false));
    let (done2, sent2) = (done.clone(), sent.clone());
    let emit = rep.emit.clone();
    let job_id = rep.job_id.clone();
    let stage = rep.stage.clone();
    let watcher = std::thread::spawn(move || {
        let r = Reporter::new(&emit, &job_id, &stage);
        while !done2.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(250));
            if total > 0 {
                r.send(sent2.load(Ordering::Relaxed) as f64 / total as f64);
            }
        }
    });
    let result = run_ffmpeg(job, &args, None, None, Some(feed));
    cancel_flag.store(true, Ordering::SeqCst);
    done.store(true, Ordering::SeqCst);
    let _ = watcher.join();
    result
}
