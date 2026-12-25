use crate::jobs::{Emit, Jobs};
use serde::Deserialize;
use std::fs;
use std::path::Path;
use super::extract::{complete, dvd_title_pieces, even_audio, keep_clock, output_args, rename_part, run_dvd_feed, short_hash, work_key, Cleanup, ExtractRequest};
use super::probe::probe;
use super::{run_ffmpeg, Reporter};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRequest {
    pub input: String,
    pub kind: String,
    pub dvd_title: Option<u32>,
    pub track: Option<u32>,
}

pub fn make_preview(work_root: &Path, emit: &Emit, jobs: &Jobs, job_id: &str, req: &PreviewRequest) -> Result<String, String> {
    let key_req = ExtractRequest {
        input: req.input.clone(),
        kind: req.kind.clone(),
        dvd_title: req.dvd_title,
        track: req.track,
        channel: "preview".into(),
        cleanup: Cleanup::default(),
    };
    let dir = work_root.join(work_key(&key_req));
    crate::workcache::open_dir(&dir)?;
    let out = dir.join("preview.webm");
    if fs::metadata(&out).map(|m| m.len() > 0).unwrap_or(false) {
        return Ok(out.to_string_lossy().into_owned());
    }
    let job = jobs.start(job_id);
    let part = dir.join("preview.part.webm");
    let _ = fs::remove_file(&part);
    let mut rep = Reporter::new(emit, job_id, "preview");
    let video_args = |deinterlace: bool| -> Vec<String> {
        let vf = if deinterlace { "yadif=deint=interlaced,scale=-2:360" } else { "scale=-2:360" };
        vec![
            "-vf".into(), vf.into(),
            "-c:v".into(), "libvpx-vp9".into(), "-deadline".into(), "realtime".into(), "-cpu-used".into(), "8".into(), "-row-mt".into(), "1".into(),
            "-crf".into(), "40".into(), "-b:v".into(), "0".into(),
            "-pix_fmt".into(), "yuv420p".into(),
            "-g".into(), "24".into(), "-keyint_min".into(), "24".into(),
            "-c:a".into(), "libopus".into(), "-b:a".into(), "96k".into(), "-ac".into(), "2".into(),
            "-sn".into(), "-dn".into(),
            "-f".into(), "webm".into(),
            "-y".into(), part.to_string_lossy().into_owned(),
        ]
    };
    let r = if req.kind == "dvd" {
        dvd_title_pieces(&req.input, req.dvd_title).and_then(|(_, pieces)| {
            let mut args = match req.track {
                Some(id) => even_audio(format!("0:i:{id:#x}"), None, 48000, 2),
                None => vec!["-map".into(), "0:a:0?".into()],
            };
            args.extend(["-map".into(), "0:v:0".into()]);
            args.extend(video_args(true));
            run_dvd_feed(&job, pieces, args, &mut rep)
        })
    } else {
        probe(&req.input, false).and_then(|info| {
            let track = req.track.unwrap_or(0);
            let mut args: Vec<String> = vec!["-i".into(), req.input.clone()];
            if req.kind == "audio" || info.video.is_none() {
                args = vec!["-f".into(), "lavfi".into(), "-i".into(), "color=c=black:s=640x360:r=24".into(), "-i".into(), req.input.clone()];
                args.extend(even_audio(format!("1:a:{track}"), None, 48000, 2));
                args.extend(["-map".into(), "0:v".into(), "-shortest".into()]);
            } else {
                if info.audio.iter().any(|a| a.index == track) {
                    args.extend(even_audio(format!("0:a:{track}"), None, 48000, 2));
                }
                args.extend(["-map".into(), "0:V:0".into()]);
            }
            args.extend(video_args(false));
            if info.video.is_some() && req.kind != "audio" {
                args.extend(keep_clock(&info.clock));
            }
            run_ffmpeg(&job, &args, info.duration_ms, Some(&mut rep), None)
        })
    };
    jobs.finish(job_id);
    r?;
    if !fs::metadata(&part).map(|m| m.len() > 0).unwrap_or(false) {
        return Err("Couldn't make the preview video.".into());
    }
    fs::rename(&part, &out).map_err(|e| format!("Couldn't save the preview video. ({e})"))?;
    rep.send(1.0);
    Ok(out.to_string_lossy().into_owned())
}

pub fn filter_path(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/").replace('\'', r"\'\''").replace(':', "\\:")
}

pub fn parse_scene_times(text: &str) -> Vec<u64> {
    let mut out: Vec<u64> = text
        .lines()
        .filter_map(|l| l.split("pts_time:").nth(1))
        .filter_map(|v| v.split_whitespace().next()?.parse::<f64>().ok())
        .filter(|t| t.is_finite() && *t >= 0.0)
        .map(|t| (t * 1000.0).round() as u64)
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

pub fn detect_shots(work_root: &Path, emit: &Emit, jobs: &Jobs, job_id: &str, input: &str, threshold: f32) -> Result<Vec<u64>, String> {
    let key_req = ExtractRequest { input: input.into(), kind: "video".into(), dvd_title: None, track: None, channel: format!("shots-{threshold:.2}"), cleanup: Cleanup::default() };
    let dir = work_root.join(work_key(&key_req));
    crate::workcache::open_dir(&dir)?;
    let cache = dir.join("shots.json");
    if let Some(v) = fs::read(&cache).ok().and_then(|b| serde_json::from_slice::<Vec<u64>>(&b).ok()) {
        return Ok(v);
    }
    let info = probe(input, false)?;
    if info.video.is_none() {
        return Err("This file has no video, so shot changes can't be detected.".into());
    }
    let job = jobs.start(job_id);
    let out = dir.join("shots.txt");
    let _ = fs::remove_file(&out);
    let file = filter_path(&out);
    let vf = format!("scale=160:-2,select='gt(scene,{threshold})',metadata=print:file='{file}'");
    let mut args: Vec<String> = vec!["-i".into(), input.into(), "-an".into(), "-sn".into(), "-dn".into(), "-vf".into(), vf, "-f".into(), "null".into(), "-".into()];
    args.extend(keep_clock(&info.clock));
    let mut rep = Reporter::new(emit, job_id, "shots");
    let r = run_ffmpeg(&job, &args, info.duration_ms, Some(&mut rep), None);
    jobs.finish(job_id);
    r?;
    let shots = parse_scene_times(&fs::read_to_string(&out).unwrap_or_default());
    let _ = fs::write(&cache, serde_json::to_vec(&shots).unwrap());
    let _ = fs::remove_file(&out);
    rep.send(1.0);
    Ok(shots)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleRequest {
    pub base_path: String,
    pub start_ms: u64,
    pub length_ms: u64,
    pub cleanup: Option<Cleanup>,
}

pub fn make_sample(jobs: &Jobs, job_id: &str, req: &SampleRequest) -> Result<String, String> {
    let base = Path::new(&req.base_path);
    if !complete(base) {
        return Err("Extract the audio first.".into());
    }
    let filter = req.cleanup.as_ref().and_then(|c| c.filter());
    let dir = base.parent().unwrap_or(Path::new(".")).join("samples");
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create a temporary folder. ({e})"))?;
    let tag = filter.as_deref().map(short_hash).unwrap_or_else(|| "orig".into());
    let out = dir.join(format!("s{}-{}-{tag}.wav", req.start_ms, req.length_ms));
    if !complete(&out) {
        let job = jobs.start(job_id);
        let part = dir.join(format!("{tag}.part"));
        let pre = 3000u64.min(req.start_ms);
        let mut args: Vec<String> = vec![
            "-ss".into(),
            format!("{:.3}", (req.start_ms - pre) as f64 / 1000.0),
            "-t".into(),
            format!("{:.3}", (req.length_ms + pre) as f64 / 1000.0),
            "-i".into(),
            req.base_path.clone(),
        ];
        let trim = format!("atrim=start={:.3},asetpts=PTS-STARTPTS", pre as f64 / 1000.0);
        let chain = match &filter {
            Some(f) => format!("{f},{trim}"),
            None => trim,
        };
        args.extend(["-af".into(), chain]);
        args.extend(output_args(&part));
        let r = run_ffmpeg(&job, &args, None, None, None);
        jobs.finish(job_id);
        r?;
        rename_part(&part, &out)?;
    }
    Ok(out.to_string_lossy().into_owned())
}
