use super::extract::short_hash;
use super::probe::probe;
use super::{run_ffmpeg, Reporter};
use crate::jobs::{Emit, Jobs};
use std::fs;
use std::path::Path;

pub fn extract_subtitle(work_root: &Path, emit: &Emit, jobs: &Jobs, job_id: &str, input: &str, track: u32) -> Result<String, String> {
    let info = probe(input, false)?;
    let Some(t) = info.subtitles.iter().find(|s| s.index == track) else {
        return Err(format!("Subtitle track {} not found in this file.", track + 1));
    };
    if !t.text {
        return Err(format!("Subtitle track {} is an image format ({}). Only text subtitles can be imported.", track + 1, t.codec));
    }
    let dir = work_root.join("subs");
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the work folder: {} ({e})", dir.display()))?;
    let out = dir.join(format!("{}-{track}.srt", short_hash(input)));
    let _ = fs::remove_file(&out);
    let args: Vec<String> = vec![
        "-y".into(),
        "-i".into(),
        input.into(),
        "-map".into(),
        format!("0:s:{track}"),
        "-c:s".into(),
        "srt".into(),
        "-f".into(),
        "srt".into(),
        out.to_string_lossy().into_owned(),
    ];
    let job = jobs.start(job_id);
    let mut rep = Reporter::new(emit, job_id, "subtitles");
    let r = run_ffmpeg(&job, &args, info.duration_ms, Some(&mut rep), None);
    jobs.finish(job_id);
    r?;
    let bytes = fs::read(&out).map_err(|e| format!("Couldn't read the extracted subtitles. ({e})"))?;
    let _ = fs::remove_file(&out);
    rep.send(1.0);
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
