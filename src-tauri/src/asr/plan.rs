use crate::transcript::{decode_marked, mark_invalid_utf8, Segment, Token, Window};
use serde::Deserialize;
use super::{BATCH_MAX_MS, WINDOW_MAX_MS, WINDOW_PAD_MS};

pub fn parse_vad_output(text: &str, offset_ms: u64) -> Vec<(u64, u64)> {
    let mut v = Vec::new();
    for line in text.lines() {
        let (Some(a), Some(b)) = (line.find("start ="), line.find("end =")) else { continue };
        let num = |s: &str| s.trim().trim_end_matches(',').parse::<f64>().ok();
        let start = line[a + 7..].split(',').next().and_then(num);
        let end = num(&line[b + 5..]);
        if let (Some(s), Some(e)) = (start, end) {
            v.push((offset_ms + (s * 10.0).round() as u64, offset_ms + (e * 10.0).round() as u64));
        }
    }
    v
}

pub fn plan_windows(speech: &[(u64, u64)], total_ms: u64) -> Vec<Window> {
    let mut segs: Vec<(u64, u64)> = Vec::new();
    for &(s, e) in speech {
        let mut a = s;
        while e - a > WINDOW_MAX_MS {
            segs.push((a, a + WINDOW_MAX_MS));
            a += WINDOW_MAX_MS;
        }
        if e > a {
            segs.push((a, e));
        }
    }
    let mut wins: Vec<Window> = Vec::new();
    let mut i = 0;
    while i < segs.len() {
        let (s0, mut e) = segs[i];
        let mut sp = e - s0;
        let mut j = i + 1;
        while j < segs.len() {
            let (s, e2) = segs[j];
            if s.saturating_sub(e) > 3_000 || e2 - s0 > WINDOW_MAX_MS {
                break;
            }
            e = e2;
            sp += e2 - s;
            j += 1;
        }
        wins.push(Window { start: s0, end: e, speech: sp });
        i = j;
    }
    let orig = wins.clone();
    let n = wins.len();
    for k in 0..n {
        let lo = if k > 0 { (orig[k - 1].end + orig[k].start) / 2 } else { 0 };
        let hi = if k + 1 < n { (orig[k].end + orig[k + 1].start) / 2 } else { total_ms.max(orig[k].end) };
        wins[k].start = orig[k].start.saturating_sub(WINDOW_PAD_MS).max(lo);
        wins[k].end = (orig[k].end + WINDOW_PAD_MS).min(hi);
    }
    wins
}

pub fn plan_batches(windows: &[Window]) -> Vec<std::ops::Range<usize>> {
    plan_batches_max(windows, BATCH_MAX_MS)
}

pub fn plan_batches_max(windows: &[Window], max_ms: u64) -> Vec<std::ops::Range<usize>> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut acc = 0;
    for (i, w) in windows.iter().enumerate() {
        let d = w.end - w.start;
        if acc > 0 && acc + d > max_ms {
            out.push(start..i);
            start = i;
            acc = 0;
        }
        acc += d;
    }
    if start < windows.len() {
        out.push(start..windows.len());
    }
    out
}

pub fn parse_detected(text: &str) -> Vec<(String, f32)> {
    let mut v = Vec::new();
    for line in text.lines() {
        if let Some(i) = line.find("auto-detected language:") {
            let rest = line[i + 23..].trim();
            let lang = rest.split_whitespace().next().unwrap_or("").to_string();
            let p = rest.split("p =").nth(1).and_then(|x| x.trim().trim_end_matches(')').trim().parse::<f32>().ok()).unwrap_or(0.0);
            if !lang.is_empty() {
                v.push((lang, p));
            }
        }
    }
    v
}

#[derive(Deserialize)]
pub(super) struct WJson {
    transcription: Vec<WSeg>,
}

#[derive(Deserialize)]
pub(super) struct WSeg {
    offsets: WOff,
    text: String,
    #[serde(default)]
    tokens: Vec<WTok>,
}

#[derive(Deserialize)]
pub(super) struct WOff {
    from: u64,
    to: u64,
}

#[derive(Deserialize)]
pub(super) struct WTok {
    text: String,
    offsets: WOff,
    #[serde(default)]
    p: f32,
}

pub fn parse_whisper_json(bytes: &[u8], window: usize, offset: u64) -> Result<Vec<Segment>, String> {
    let text = mark_invalid_utf8(bytes);
    let j: WJson = serde_json::from_str(&text).map_err(|e| format!("Couldn't read the transcription result. ({e})"))?;
    Ok(j.transcription
        .into_iter()
        .map(|s| Segment {
            start: offset + s.offsets.from,
            end: offset + s.offsets.to.max(s.offsets.from),
            text: decode_marked(&s.text).trim().to_string(),
            tokens: s
                .tokens
                .into_iter()
                .filter(|t| !t.text.starts_with("[_"))
                .map(|t| Token { text: t.text, start: offset + t.offsets.from, end: offset + t.offsets.to.max(t.offsets.from), p: t.p })
                .collect(),
            window,
        })
        .filter(|s| !s.text.is_empty())
        .collect())
}

pub(super) const UNLIKELY_LANGS: &[&str] = &["la", "nn", "haw", "ln", "jw", "su", "ba", "tt", "sa", "bo", "br", "oc", "yi", "lb", "mi", "sn", "yo"];

pub(super) const CLOSE_LANGS: &[&[&str]] = &[&["es", "gl", "ca", "pt"], &["no", "da", "sv"], &["ms", "id"], &["hr", "bs", "sr", "sl", "mk"], &["cs", "sk"], &["hi", "ur"], &["zh", "yue"], &["ru", "uk", "be"], &["fa", "tg"]];

pub fn pick_window_languages(detected: &[(String, f32)], windows: &[Window], main: &str) -> Vec<String> {
    let close = |a: &str, b: &str| CLOSE_LANGS.iter().any(|g| g.contains(&a) && g.contains(&b));
    (0..windows.len())
        .map(|i| match detected.get(i) {
            Some((l, p))
                if !l.is_empty()
                    && l != main
                    && main != "auto"
                    && !UNLIKELY_LANGS.contains(&l.as_str())
                    && *p >= if close(l, main) { 0.85 } else { 0.5 }
                    && windows[i].speech >= 800 =>
            {
                l.clone()
            }
            _ => String::new(),
        })
        .collect()
}

pub fn group_by_language(windows: &[Window], win_lang: &[String], max_ms: u64) -> Vec<Vec<usize>> {
    let mut order: Vec<&str> = Vec::new();
    for l in win_lang {
        if !order.contains(&l.as_str()) {
            order.push(l);
        }
    }
    let mut out = Vec::new();
    for lang in order {
        let mut cur: Vec<usize> = Vec::new();
        let mut acc = 0;
        for i in (0..windows.len()).filter(|&i| win_lang[i] == lang) {
            let d = windows[i].end - windows[i].start;
            if !cur.is_empty() && acc + d > max_ms {
                out.push(std::mem::take(&mut cur));
                acc = 0;
            }
            cur.push(i);
            acc += d;
        }
        if !cur.is_empty() {
            out.push(cur);
        }
    }
    out
}
