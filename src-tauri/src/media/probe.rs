use crate::dvd::{self, DvdInfo};
use crate::tool::command;
use regex::Regex;
use serde::Serialize;
use std::path::Path;
use std::process::Stdio;
use std::sync::OnceLock;
use super::{ffmpeg_missing, ffmpeg_path};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    pub index: u32,
    pub codec: String,
    pub channels: u32,
    pub language: Option<String>,
    pub title: Option<String>,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    pub index: u32,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub is_default: bool,
    pub text: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub kind: String,
    pub duration_ms: Option<u64>,
    pub start_ms: u64,
    pub video: Option<String>,
    pub audio: Vec<AudioTrack>,
    pub subtitles: Vec<SubtitleTrack>,
    pub dvd: Option<DvdInfo>,
    #[serde(skip)]
    pub clock: Vec<String>,
}

pub fn is_text_subtitle(codec: &str) -> bool {
    matches!(codec, "subrip" | "srt" | "ass" | "ssa" | "mov_text" | "webvtt" | "text" | "microdvd" | "sami" | "realtext" | "subviewer" | "jacosub" | "mpl2" | "stl")
}

pub fn probe(path: &str, is_dvd: bool) -> Result<MediaInfo, String> {
    if is_dvd {
        let info = dvd::read_dvd(Path::new(path))?;
        let main = info.titles.iter().find(|t| t.number == info.main_title);
        return Ok(MediaInfo {
            kind: "dvd".into(),
            duration_ms: main.map(|t| t.duration_ms).filter(|d| *d > 0),
            start_ms: 0,
            video: None,
            audio: main.map(|t| dvd_tracks(&t.audio)).unwrap_or_default(),
            subtitles: Vec::new(),
            dvd: Some(info),
            clock: Vec::new(),
        });
    }
    if !Path::new(path).exists() {
        return Err(format!("File not found: {path}\nThe file may have been moved or deleted."));
    }
    let out = command(&ffmpeg_path())
        .args(["-hide_banner", "-nostdin", "-i", path])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| ffmpeg_missing(&e))?;
    let text = String::from_utf8_lossy(&out.stderr);
    let info = parse_probe(&text);
    if info.audio.is_empty() {
        if text.contains("Invalid data") || !text.contains("Input #0") {
            return Err("Couldn't read the file. It may be damaged or unsupported. Check that it plays in other apps.".into());
        }
        return Err("This file has no audio track. Choose a file with sound.".into());
    }
    Ok(info)
}

pub fn dvd_tracks(a: &[dvd::DvdAudio]) -> Vec<AudioTrack> {
    a.iter()
        .enumerate()
        .map(|(i, t)| AudioTrack {
            index: t.stream_id,
            codec: t.codec.clone(),
            channels: t.channels,
            language: t.language.clone(),
            title: t.note.clone(),
            is_default: i == 0,
        })
        .collect()
}

pub(super) fn re(pattern: &'static str, cell: &'static OnceLock<Regex>) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).unwrap())
}

fn language_tag(raw: &str) -> Option<String> {
    let l = raw.split(['-', '_']).next()?.to_lowercase();
    ((2..=3).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_lowercase()) && l != "und").then_some(l)
}

pub fn parse_probe(text: &str) -> MediaInfo {
    static DUR: OnceLock<Regex> = OnceLock::new();
    static STREAM: OnceLock<Regex> = OnceLock::new();
    static TITLE: OnceLock<Regex> = OnceLock::new();
    static SIZE: OnceLock<Regex> = OnceLock::new();
    static FPS: OnceLock<Regex> = OnceLock::new();
    static START: OnceLock<Regex> = OnceLock::new();
    let dur = re(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", &DUR);
    let stream = re(r"^\s*Stream #0:(\d+)(?:\[0x[0-9a-fA-F]+\])?(?:\(([^)]*)\))?(?:\[0x[0-9a-fA-F]+\])?:\s*(Video|Audio|Subtitle):\s*(.*)$", &STREAM);
    let title = re(r"^\s+title\s*:\s*(.+)$", &TITLE);
    let size = re(r"\b(\d{2,5})x(\d{2,5})\b", &SIZE);
    let fps = re(r"([\d.]+) fps", &FPS);
    let start = re(r"Duration:.*\bstart: (\d+(?:\.\d+)?)", &START);
    let start_ms = start.captures(text).and_then(|c| c[1].parse::<f64>().ok()).map_or(0, |s| (s * 1000.0).round() as u64);

    let duration_ms = dur.captures(text).map(|c| {
        let h: f64 = c[1].parse().unwrap_or(0.0);
        let m: f64 = c[2].parse().unwrap_or(0.0);
        let s: f64 = c[3].parse().unwrap_or(0.0);
        ((h * 3600.0 + m * 60.0 + s) * 1000.0).round() as u64
    });

    let mut video = None;
    let mut audio: Vec<AudioTrack> = Vec::new();
    let mut subtitles: Vec<SubtitleTrack> = Vec::new();
    let mut last_audio: Option<usize> = None;
    let mut last_sub: Option<usize> = None;
    let mut in_stream_meta = false;
    let mut clock = Vec::new();
    for line in text.lines() {
        if let Some(c) = stream.captures(line) {
            in_stream_meta = true;
            let rest = &c[4];
            last_sub = None;
            if &c[3] == "Subtitle" {
                last_audio = None;
                let codec = rest.split([',', ' ']).next().unwrap_or("").to_string();
                let lang = c.get(2).and_then(|m| language_tag(m.as_str()));
                subtitles.push(SubtitleTrack {
                    index: subtitles.len() as u32,
                    text: is_text_subtitle(&codec),
                    codec,
                    language: lang,
                    title: None,
                    is_default: rest.contains("(default)"),
                });
                last_sub = Some(subtitles.len() - 1);
            } else if &c[3] == "Video" {
                last_audio = None;
                if video.is_none() && !rest.contains("attached pic") {
                    let codec = rest.split([',', ' ']).next().unwrap_or("").to_string();
                    let wh = size.captures(rest).map(|s| format!(" {}x{}", &s[1], &s[2])).unwrap_or_default();
                    if !wh.is_empty() {
                        clock.push("0:V:0".to_string());
                    }
                    let f = fps.captures(rest).map(|s| format!(" {}fps", &s[1])).unwrap_or_default();
                    video = Some(format!("{codec}{wh}{f}"));
                }
            } else {
                if rest.contains(" Hz") && !rest.contains(" 0 channels") {
                    clock.push(format!("0:a:{}", audio.len()));
                }
                let parts: Vec<&str> = rest.split(',').map(|s| s.trim()).collect();
                let codec = parts.first().map(|s| s.split(' ').next().unwrap_or(s)).unwrap_or("").to_string();
                let layout = parts.get(2).copied().unwrap_or("");
                let lang = c.get(2).and_then(|m| language_tag(m.as_str()));
                audio.push(AudioTrack {
                    index: audio.len() as u32,
                    codec,
                    channels: channels_of(layout),
                    language: lang,
                    title: None,
                    is_default: rest.contains("(default)"),
                });
                last_audio = Some(audio.len() - 1);
            }
            continue;
        }
        if line.trim_start().starts_with("Stream #") || line.starts_with("Output") {
            last_audio = None;
            last_sub = None;
            in_stream_meta = false;
        }
        if in_stream_meta {
            if let (Some(i), Some(t)) = (last_audio, title.captures(line)) {
                if audio[i].title.is_none() {
                    audio[i].title = Some(t[1].trim().to_string());
                }
            }
            if let (Some(i), Some(t)) = (last_sub, title.captures(line)) {
                if subtitles[i].title.is_none() {
                    subtitles[i].title = Some(t[1].trim().to_string());
                }
            }
        }
    }
    if !audio.iter().any(|a| a.is_default) {
        if let Some(a) = audio.first_mut() {
            a.is_default = true;
        }
    }
    MediaInfo { kind: "file".into(), duration_ms, start_ms, video, audio, subtitles, dvd: None, clock }
}

pub(super) fn channels_of(layout: &str) -> u32 {
    let l = layout.to_lowercase();
    if l.starts_with("mono") {
        1
    } else if l.starts_with("stereo") || l.starts_with("downmix") {
        2
    } else if l.starts_with("7.1") {
        8
    } else if l.starts_with("6.1") {
        7
    } else if l.starts_with("5.1") {
        6
    } else if l.starts_with("5.0") {
        5
    } else if l.starts_with("quad") || l.starts_with("4.0") {
        4
    } else if l.starts_with("2.1") || l.starts_with("3.0") {
        3
    } else {
        l.split(' ').next().and_then(|n| n.parse().ok()).unwrap_or(2)
    }
}
