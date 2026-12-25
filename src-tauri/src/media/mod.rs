use crate::jobs::{Emit, JobHandle};
use crate::tool::command;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};

mod extract;
mod probe;
mod subs;
mod video;
pub use extract::{extract, ExtractRequest, ExtractResult};
pub use probe::{probe, MediaInfo};
pub use subs::extract_subtitle;
pub use video::{detect_shots, make_preview, make_sample, PreviewRequest, SampleRequest};

pub fn ffmpeg_path() -> PathBuf {
    let exe = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if let Ok(cur) = std::env::current_exe() {
        if let Some(dir) = cur.parent() {
            let p = dir.join(exe);
            if p.exists() {
                return p;
            }
        }
    }
    if let Ok(p) = std::env::var("SCENESCRIBE_FFMPEG") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from(exe)
}

fn ffmpeg_missing(e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        "Audio tool (ffmpeg) not found. Please reinstall the app.".into()
    } else {
        format!("Couldn't run the audio tool (ffmpeg). ({e})")
    }
}

struct Reporter {
    emit: Emit,
    job_id: String,
    stage: String,
    last: Instant,
}

impl Reporter {
    fn new(emit: &Emit, job_id: &str, stage: &str) -> Self {
        let r = Reporter { emit: emit.clone(), job_id: job_id.into(), stage: stage.into(), last: Instant::now() - Duration::from_secs(1) };
        r.send(0.0);
        r
    }
    fn send(&self, fraction: f64) {
        (self.emit)(&self.job_id, &self.stage, fraction.clamp(0.0, 1.0));
    }
    fn report(&mut self, fraction: f64) {
        if self.last.elapsed() >= Duration::from_millis(200) {
            self.last = Instant::now();
            self.send(fraction);
        }
    }
}

type StdinFeed = Box<dyn FnOnce(&mut dyn Write) -> std::io::Result<()> + Send>;

fn run_ffmpeg(
    job: &JobHandle,
    args: &[String],
    total_ms: Option<u64>,
    mut rep: Option<&mut Reporter>,
    stdin_feed: Option<StdinFeed>,
) -> Result<(), String> {
    job.check()?;
    let mut cmd = command(&ffmpeg_path());
    cmd.args(["-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1"])
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(if stdin_feed.is_some() { Stdio::piped() } else { Stdio::null() });
    let mut child = cmd.spawn().map_err(|e| ffmpeg_missing(&e))?;
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let stdin = child.stdin.take();
    job.set_child(child);

    let err_thread = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = stderr.read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    let feed_thread = match (stdin_feed, stdin) {
        (Some(feed), Some(mut w)) => Some(std::thread::spawn(move || {
            let r = feed(&mut w);
            drop(w);
            r
        })),
        _ => None,
    };

    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let (Some(total), Some(r), Some(v)) = (total_ms, rep.as_deref_mut(), line.strip_prefix("out_time_us=")) {
            if let Ok(us) = v.trim().parse::<f64>() {
                if total > 0 {
                    r.report(us / 1000.0 / total as f64);
                }
            }
        }
    }
    let status = job.wait_child();
    let feed_result = feed_thread.map(|t| t.join());
    let stderr_text = err_thread.join().unwrap_or_default();
    job.check()?;
    if let Some(Ok(Err(e))) = feed_result {
        if e.kind() != std::io::ErrorKind::BrokenPipe {
            return Err(format!("Couldn't read the DVD files. ({e})"));
        }
    }
    match status {
        Some(s) if s.success() => Ok(()),
        _ => Err(explain_ffmpeg_error(&stderr_text)),
    }
}

fn explain_ffmpeg_error(stderr: &str) -> String {
    let tail: Vec<&str> = stderr.lines().filter(|l| !l.trim().is_empty()).rev().take(4).collect();
    let tail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
    let lower = stderr.to_lowercase();
    let hint = if lower.contains("no space") {
        "Not enough disk space. Free up space and try again."
    } else if lower.contains("matches no streams") || lower.contains("stream map") {
        "The selected audio track isn't present here. Try another track."
    } else if lower.contains("invalid data") || lower.contains("could not find codec") {
        "The file is damaged, unsupported, or a copy-protected DVD."
    } else if lower.contains("permission denied") {
        "Permission denied reading or writing the file."
    } else {
        "Audio extraction failed."
    };
    if tail.is_empty() {
        hint.into()
    } else {
        format!("{hint}\n\nDetails:\n{tail}")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_scene_times() {
        let t = "frame:0    pts:3003    pts_time:3.003\nlavfi.scene_score=0.512\nframe:1    pts:9009    pts_time:9.009\nframe:2 pts:9009 pts_time:9.009\n";
        assert_eq!(parse_scene_times(t), vec![3003, 9009]);
        assert!(parse_scene_times("").is_empty());
        assert_eq!(filter_path(Path::new(r"C:\Users\a b\shots.txt")), r"C\:/Users/a b/shots.txt");
        assert_eq!(filter_path(Path::new("/home/o'neil/shots.txt")), r"/home/o\'\''neil/shots.txt");
    }

    use super::extract::Cleanup;
    use super::probe::{parse_probe, AudioTrack, SubtitleTrack};
    use super::video::{filter_path, parse_scene_times};
    use std::path::Path;

    const PROBE: &str = r#"Input #0, matroska,webm, from 'x.mkv':
  Metadata:
    title           : Some Movie
  Duration: 01:42:10.52, start: 0.000000, bitrate: 2000 kb/s
  Chapters:
    Chapter #0:0: start 0.000000, end 600.000000
      Metadata:
        title           : Chapter 1
  Stream #0:0(eng): Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 23.98 fps, 23.98 tbr, 1k tbn (default)
  Stream #0:1(xxa): Audio: ac3, 48000 Hz, 5.1(side), fltp, 384 kb/s
    Metadata:
      title           : Original
  Stream #0:2[0x2](und): Audio: aac (LC), 48000 Hz, stereo, fltp (default)
  Stream #0:3(eng): Subtitle: subrip
    Metadata:
      title           : Sub track
At least one output file must be specified
"#;

    #[test]
    fn parses_probe_output() {
        let i = parse_probe(PROBE);
        assert_eq!(i.duration_ms, Some(6_130_520));
        assert_eq!(i.video.as_deref(), Some("h264 1920x1080 23.98fps"));
        assert_eq!(i.audio.len(), 2);
        assert_eq!(
            i.audio[0],
            AudioTrack { index: 0, codec: "ac3".into(), channels: 6, language: Some("xxa".into()), title: Some("Original".into()), is_default: false }
        );
        assert_eq!(i.audio[1].language, None);
        assert_eq!(i.audio[1].channels, 2);
        assert!(i.audio[1].is_default);
        assert_eq!(i.audio[1].title, None);
        assert_eq!(
            i.subtitles,
            vec![SubtitleTrack { index: 0, codec: "subrip".into(), language: Some("eng".into()), title: Some("Sub track".into()), is_default: false, text: true }]
        );
    }

    #[test]
    fn keeps_tracks_with_unusual_language_tags() {
        let i = parse_probe("  Stream #0:0(pt-BR): Audio: aac (LC), 48000 Hz, stereo, fltp\n  Stream #0:1(Korean): Audio: ac3, 48000 Hz, 5.1(side), fltp\n");
        assert_eq!(i.audio.iter().map(|a| a.language.as_deref()).collect::<Vec<_>>(), [Some("pt"), None]);
        assert_eq!(i.audio[1].channels, 6);
    }

    #[test]
    fn tells_text_and_image_subtitles_apart() {
        let i = parse_probe("  Stream #0:0(eng): Subtitle: hdmv_pgs_subtitle (pgssub), 1920x1080 (default)\n  Stream #0:1(fre): Subtitle: ass (ssa)\n");
        assert_eq!(i.subtitles.len(), 2);
        assert!(!i.subtitles[0].text && i.subtitles[0].is_default);
        assert!(i.subtitles[1].text);
        assert_eq!(i.subtitles[1].language.as_deref(), Some("fre"));
        assert_eq!(i.subtitles[1].index, 1);
    }

    #[test]
    fn builds_filter_chain() {
        let c = Cleanup { denoise: "off".into(), bandpass: false, normalize: false };
        assert_eq!(c.filter(), None);
        let c = Cleanup { denoise: "light".into(), bandpass: true, normalize: true };
        assert_eq!(c.filter().unwrap(), "highpass=f=90,lowpass=f=7000,afftdn=nr=10:nf=-40:tn=1,loudnorm=I=-20:TP=-2:LRA=7");
    }
}

#[cfg(test)]
mod e2e {
    use super::*;
    use super::extract::{wav_duration_ms, Cleanup};
    use crate::dvd::{testdata, SECTOR};
    use crate::jobs::{Jobs, CANCELLED};
    use std::fs;
    use std::path::Path;
    use std::sync::atomic::Ordering;
    use std::sync::Arc;

    fn have_ffmpeg() -> bool {
        command(&ffmpeg_path()).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
    }

    fn ff(args: &[&str]) {
        let st = command(&ffmpeg_path()).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).status().unwrap();
        assert!(st.success(), "ffmpeg failed: {args:?}");
    }

    fn quiet_emit() -> Emit {
        Arc::new(|_: &str, _: &str, _: f64| {})
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("scenescribe-e2e-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn mean_level(path: &str) -> f64 {
        let b = fs::read(path).unwrap();
        let s: Vec<i16> = b[44..].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
        s.iter().map(|v| (*v as f64).abs()).sum::<f64>() / s.len().max(1) as f64
    }

    #[test]
    fn every_tool_counts_from_the_first_track() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("clock");
        let src = d.join("tracks.ts");
        ff(&[
            "-f", "lavfi", "-i", "color=c=black:s=160x120:r=25:d=8,drawbox=c=white:t=fill:enable='gte(t,5)'",
            "-f", "lavfi", "-i", "aevalsrc='if(gte(t,5),0.8*sin(2*PI*1000*t),0)':s=48000:d=8",
            "-filter_complex", "[0:v]trim=start=2[v];[1:a]asplit[a][b];[b]atrim=start=3[c]",
            "-map", "[v]", "-map", "[a]", "-map", "[c]", "-c:v", "mpeg2video", "-c:a", "ac3", src.to_str().unwrap(),
        ]);
        let (input, jobs, work) = (src.to_string_lossy().into_owned(), Jobs::default(), d.join("work"));
        for track in [0, 1] {
            let req = ExtractRequest { input: input.clone(), kind: "video".into(), dvd_title: None, track: Some(track), channel: "mix".into(), cleanup: Cleanup::default() };
            let b = fs::read(extract(&work, &quiet_emit(), &jobs, "c", &req).unwrap().wav_path).unwrap();
            let at = b[78..].chunks_exact(2).position(|c| i16::from_le_bytes([c[0], c[1]]).unsigned_abs() > 8000).unwrap() / 16;
            assert!((at as i64 - 5000).abs() < 60, "track {track}: tone at {at} ms");
        }
        let preview = make_preview(&work, &quiet_emit(), &jobs, "p", &PreviewRequest { input: input.clone(), kind: "video".into(), dvd_title: None, track: Some(1) }).unwrap();
        for file in [&input, &preview] {
            let shots = detect_shots(&work, &quiet_emit(), &jobs, "s", file, 0.3).unwrap();
            assert!(shots.len() == 1 && (shots[0] as i64 - 5000).abs() < 60, "{file}: {shots:?}");
        }
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn sound_stays_in_step_when_its_format_changes() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("format");
        let part = |name: &str, sound: &str, offset: &str| {
            let p = d.join(name);
            ff(&["-f", "lavfi", "-i", "color=c=black:s=160x120:r=25:d=6", "-f", "lavfi", "-i", sound, "-c:v", "mpeg2video", "-c:a", "mp2", "-output_ts_offset", offset, p.to_str().unwrap()]);
            fs::read(p).unwrap()
        };
        let mut both = part("a.ts", "anullsrc=r=44100:cl=stereo:d=6", "0");
        both.extend(part("b.ts", "aevalsrc='if(gte(t,2),0.8*sin(2*PI*1000*t),0)':s=48000:d=6", "6"));
        let src = d.join("both.ts");
        fs::write(&src, both).unwrap();
        let (input, jobs, work) = (src.to_string_lossy().into_owned(), Jobs::default(), d.join("work"));
        let req = |input: String| ExtractRequest { input, kind: "video".into(), dvd_title: None, track: Some(0), channel: "mix".into(), cleanup: Cleanup::default() };
        let preview = make_preview(&work, &quiet_emit(), &jobs, "p", &PreviewRequest { input: input.clone(), kind: "video".into(), dvd_title: None, track: Some(0) }).unwrap();
        for file in [input, preview] {
            let b = fs::read(extract(&work, &quiet_emit(), &jobs, "e", &req(file.clone())).unwrap().wav_path).unwrap();
            let at = b[78..].chunks_exact(2).position(|c| i16::from_le_bytes([c[0], c[1]]).unsigned_abs() > 8000).unwrap() / 16;
            assert!((at as i64 - 8000).abs() < 100, "{file}: tone at {at} ms");
        }
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn unreadable_tracks_are_left_out_of_the_clock() {
        let i = super::probe::parse_probe("  Duration: 00:00:10.01, start: 1.400000, bitrate: 255 kb/s\n  Stream #0:0[0x100]: Video: mpeg2video (Main), yuv420p(tv), 320x240, 25 fps\n  Stream #0:1[0x101]: Audio: ac3, 0 channels, fltp\n  Stream #0:2[0x102]: Audio: ac3, 48000 Hz, mono, fltp\n");
        assert_eq!((i.start_ms, i.clock), (1400, vec!["0:V:0".to_string(), "0:a:1".into()]));
        assert!(super::probe::parse_probe("  Stream #0:0: Video: h264, none, 90k tbr\n").clock.is_empty());
    }

    #[test]
    fn extracts_embedded_text_subtitles() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("subs");
        let srt = d.join("in.srt");
        fs::write(&srt, "1\n00:00:00,500 --> 00:00:01,500\nCiao, Paolo!\n\n2\n00:00:02,000 --> 00:00:03,000\nAndiamo.\n").unwrap();
        let mkv = d.join("film.mkv");
        let (srt_s, mkv_s) = (srt.to_string_lossy().into_owned(), mkv.to_string_lossy().into_owned());
        ff(&["-f", "lavfi", "-i", "sine=f=440:d=4", "-i", &srt_s, "-map", "0:a", "-map", "1:s", "-c:a", "aac", "-c:s", "srt", "-metadata:s:s:0", "language=ita", &mkv_s]);
        let info = probe(&mkv_s, false).unwrap();
        assert_eq!(info.subtitles.len(), 1);
        assert_eq!(info.subtitles[0].language.as_deref(), Some("ita"));
        let jobs = Jobs::default();
        let text = extract_subtitle(&d.join("work"), &quiet_emit(), &jobs, "s", &mkv_s, 0).unwrap();
        assert!(text.contains("Ciao, Paolo!") && text.contains("00:00:02,0") && text.contains("--> 00:00:03,0"), "{text}");
        assert!(extract_subtitle(&d.join("work"), &quiet_emit(), &jobs, "s", &mkv_s, 3).unwrap_err().contains("not found"));
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn extracts_file_tracks_and_center_channel() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("file");
        let src = d.join("in put 영상.mkv");
        ff(&[
            "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=12",
            "-f", "lavfi", "-i", "sine=f=440:duration=12",
            "-f", "lavfi", "-i", "sine=f=1000:duration=12:sample_rate=48000",
            "-filter_complex", "[1]aformat=channel_layouts=stereo[st];[2]pan=5.1|FC=c0[six]",
            "-map", "0:v", "-map", "[st]", "-map", "[six]",
            "-c:v", "mpeg4", "-c:a", "ac3", "-metadata:s:a:1", "title=Track B", "-metadata:s:a:1", "language=xxa",
            src.to_str().unwrap(),
        ]);
        let info = probe(src.to_str().unwrap(), false).unwrap();
        assert_eq!(info.audio.len(), 2);
        assert_eq!(info.audio[1].channels, 6);
        assert_eq!(info.audio[1].title.as_deref(), Some("Track B"));
        assert!(info.video.is_some());

        let jobs = Jobs::default();
        let work = d.join("work");
        let emit_count = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let ec = emit_count.clone();
        let emit: Emit = Arc::new(move |_: &str, _: &str, _: f64| {
            ec.fetch_add(1, Ordering::Relaxed);
        });
        let mut req = ExtractRequest {
            input: src.to_string_lossy().into_owned(),
            kind: "video".into(),
            dvd_title: None,
            track: Some(1),
            channel: "center".into(),
            cleanup: Cleanup { denoise: "off".into(), bandpass: false, normalize: false },
        };
        let r = extract(&work, &emit, &jobs, "j1", &req).unwrap();
        assert!(!r.reused);
        assert!((r.duration_ms as i64 - 12_000).abs() < 200, "duration {}", r.duration_ms);
        assert!(mean_level(&r.wav_path) > 1000.0, "center channel should be loud");
        assert!(emit_count.load(Ordering::Relaxed) >= 2);

        assert!(extract(&work, &emit, &jobs, "j2", &req).unwrap().reused);
        req.cleanup = Cleanup { denoise: "light".into(), bandpass: true, normalize: true };
        let r2 = extract(&work, &emit, &jobs, "j3", &req).unwrap();
        assert!(!r2.reused);
        assert_eq!(r2.base_path, r.base_path);
        assert_ne!(r2.wav_path, r.wav_path);
        assert!((wav_duration_ms(Path::new(&r2.wav_path)).unwrap() as i64 - 12_000).abs() < 200);

        let s1 = make_sample(&jobs, "s1", &SampleRequest { base_path: r.base_path.clone(), start_ms: 4000, length_ms: 5000, cleanup: None }).unwrap();
        let s2 = make_sample(&jobs, "s2", &SampleRequest { base_path: r.base_path.clone(), start_ms: 4000, length_ms: 5000, cleanup: Some(req.cleanup.clone()) }).unwrap();
        assert_ne!(s1, s2);
        for s in [&s1, &s2] {
            let ms = wav_duration_ms(Path::new(s)).unwrap() as i64;
            assert!((ms - 5000).abs() < 100, "sample {ms}");
        }

        req.channel = "mix".into();
        req.cleanup.denoise = "off".into();
        let mix = extract(&work, &emit, &jobs, "j4", &req).unwrap();
        assert!(mean_level(&mix.base_path) < mean_level(&r.base_path));
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn late_audio_stays_in_step_with_the_video() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("late");
        let jobs = Jobs::default();
        for (name, vcodec) in [("late.mkv", "mpeg4"), ("late.ts", "mpeg2video")] {
            let src = d.join(name);
            ff(&[
                "-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=8",
                "-itsoffset", "2", "-f", "lavfi", "-i", "aevalsrc='if(gte(t,3),0.8*sin(2*PI*1000*t),0)':s=48000:d=5",
                "-map", "0:v", "-map", "1:a", "-c:v", vcodec, "-c:a", "ac3", src.to_str().unwrap(),
            ]);
            let req = ExtractRequest { input: src.to_string_lossy().into_owned(), kind: "video".into(), dvd_title: None, track: Some(0), channel: "mix".into(), cleanup: Cleanup::default() };
            let r = extract(&d.join("work"), &quiet_emit(), &jobs, "l", &req).unwrap();
            let b = fs::read(&r.wav_path).unwrap();
            let at = b[78..].chunks_exact(2).position(|c| i16::from_le_bytes([c[0], c[1]]).unsigned_abs() > 8000).unwrap() / 16;
            assert!((at as i64 - 5000).abs() < 60, "{name}: tone at {at} ms");
        }
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn extracts_dvd_title_cells_and_can_cancel() {
        if !have_ffmpeg() {
            eprintln!("ffmpeg not found, skipped");
            return;
        }
        let d = tmp("dvd");
        let root = d.join("VIDEO_TS");
        fs::create_dir_all(&root).unwrap();
        let mpg = d.join("title.mpg");
        ff(&[
            "-f", "lavfi", "-i", "testsrc=size=720x480:rate=30000/1001:duration=20",
            "-f", "lavfi", "-i", "sine=f=600:duration=20",
            "-target", "ntsc-dvd", "-b:v", "500k", mpg.to_str().unwrap(),
        ]);
        let bytes = fs::read(&mpg).unwrap();
        let sectors = bytes.len() as u64 / SECTOR;
        assert!(sectors > 10);
        let half = (sectors / 2 * SECTOR) as usize;
        fs::write(root.join("VTS_01_1.VOB"), &bytes[..half]).unwrap();
        fs::write(root.join("VTS_01_2.VOB"), &bytes[half..(sectors * SECTOR) as usize]).unwrap();
        fs::write(root.join("VIDEO_TS.IFO"), testdata::vmg(&[(1, 1, 3)])).unwrap();
        fs::write(root.join("VTS_01_0.IFO"), testdata::vts(&[(20_000, vec![(0, sectors as u32 - 1)])], &[(0, "xx", 2)])).unwrap();

        let info = probe(root.to_str().unwrap(), true).unwrap();
        assert_eq!(info.duration_ms, Some(20_000));
        assert_eq!(info.audio[0].index, 0x80);

        let jobs = Jobs::default();
        let req = ExtractRequest {
            input: root.to_string_lossy().into_owned(),
            kind: "dvd".into(),
            dvd_title: Some(1),
            track: Some(0x80),
            channel: "mix".into(),
            cleanup: Cleanup { denoise: "off".into(), bandpass: false, normalize: false },
        };
        let r = extract(&d.join("work"), &quiet_emit(), &jobs, "d1", &req).unwrap();
        assert!((r.duration_ms as i64 - 20_000).abs() < 400, "dvd duration {}", r.duration_ms);
        assert!(mean_level(&r.wav_path) > 1000.0);

        let pr = PreviewRequest { input: req.input.clone(), kind: "dvd".into(), dvd_title: Some(1), track: Some(0x80) };
        let pv = make_preview(&d.join("work"), &quiet_emit(), &jobs, "pv", &pr).unwrap();
        let pinfo = probe(&pv, false).unwrap();
        assert!(pinfo.video.as_deref().unwrap_or("").contains("360"), "{:?}", pinfo.video);
        assert!(pv.ends_with("preview.webm"), "{pv}");
        assert!(pinfo.video.as_deref().unwrap_or("").starts_with("vp9"), "{:?}", pinfo.video);
        assert!((pinfo.duration_ms.unwrap() as i64 - 20_000).abs() < 600, "preview {:?}", pinfo.duration_ms);
        assert_eq!(make_preview(&d.join("work"), &quiet_emit(), &jobs, "pv2", &pr).unwrap(), pv);

        let shots = detect_shots(&d.join("work"), &quiet_emit(), &jobs, "sh", &pv, 0.3).unwrap();
        assert_eq!(detect_shots(&d.join("work"), &quiet_emit(), &jobs, "sh2", &pv, 0.3).unwrap(), shots);

        let again = extract(&d.join("work"), &quiet_emit(), &jobs, "d2", &req).unwrap();
        assert!(again.reused);
        fs::write(root.join("VTS_01_2.VOB"), &bytes[half..half + SECTOR as usize]).unwrap();
        assert!(!extract(&d.join("work"), &quiet_emit(), &jobs, "d3", &req).unwrap().reused);
        fs::write(root.join("VTS_01_2.VOB"), &bytes[half..(sectors * SECTOR) as usize]).unwrap();

        let jobs = Arc::new(Jobs::default());
        let j2 = jobs.clone();
        let mut req2 = req.clone();
        req2.cleanup = Cleanup { denoise: "strong".into(), bandpass: true, normalize: true };
        let work = d.join("work2");
        let t = std::thread::spawn(move || extract(&work, &quiet_emit(), &j2, "c1", &req2));
        std::thread::sleep(Duration::from_millis(150));
        jobs.cancel("c1");
        let res = t.join().unwrap();
        if let Err(e) = res {
            assert_eq!(e, CANCELLED);
        }
        let _ = fs::remove_dir_all(d);
    }
}
