use crate::transcript::{decode_marked, Segment};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutCue {
    pub start: u64,
    pub end: u64,
    pub text: String,
    pub flag: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lang: String,
    #[serde(skip)]
    pub conf: f32,
    #[serde(skip)]
    pub window: usize,
    #[serde(skip)]
    pub last_in_window: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub removed_silence: usize,
    pub removed_repeats: usize,
    pub shortened_loops: usize,
    pub suspect: usize,
}

const MAX_DUR_MS: u64 = 7_000;
const MIN_DUR_MS: u64 = 800;
const GAP_MS: u64 = 40;

fn is_dense_char(c: char) -> bool {
    matches!(c as u32,
        0x3040..=0x30FF
        | 0x3400..=0x9FFF
        | 0xAC00..=0xD7AF
        | 0x0E00..=0x0E7F
        | 0xF900..=0xFAFF)
}

fn is_dense(text: &str) -> bool {
    let total = text.chars().filter(|c| !c.is_whitespace()).count().max(1);
    text.chars().filter(|c| is_dense_char(*c)).count() * 10 >= total * 3
}

fn max_chars(text: &str) -> usize {
    if is_dense(text) {
        32
    } else {
        84
    }
}

fn break_weight(text: &str) -> u8 {
    let t = text.trim_end();
    match t.chars().last() {
        Some('.' | '!' | '?' | '。' | '！' | '？' | '…' | '؟' | '।' | '」' | '』') => 3,
        Some(',' | ';' | ':' | '、' | '，' | '；' | '：' | '—' | '–' | '،') => 2,
        _ => 0,
    }
}

#[derive(Debug, Clone)]
struct Unit {
    text: String,
    start: u64,
    end: u64,
    p: f32,
}

fn units_of(seg: &Segment) -> Vec<Unit> {
    let mut out: Vec<Unit> = Vec::new();
    let mut pending: Option<Unit> = None;
    for t in &seg.tokens {
        let mut u = match pending.take() {
            Some(mut p) => {
                p.text.push_str(&t.text);
                p.end = t.end;
                p.p = p.p.min(t.p);
                p
            }
            None => Unit { text: t.text.clone(), start: t.start, end: t.end, p: t.p },
        };
        let has_marker = u.text.chars().any(|c| (0xF700..=0xF7FF).contains(&(c as u32)));
        let decoded = decode_marked(&u.text);
        if has_marker && !marked_complete(&u.text) {
            pending = Some(u);
            continue;
        }
        u.text = decoded;
        out.push(u);
    }
    if let Some(mut p) = pending {
        p.text = decode_marked(&p.text);
        out.push(p);
    }
    out.retain(|u| !u.text.is_empty());
    let (s, e) = (seg.start, seg.end.max(seg.start));
    for u in &mut out {
        u.start = u.start.clamp(s, e);
        u.end = u.end.clamp(u.start, e);
    }
    out
}

fn marked_complete(s: &str) -> bool {
    let mut bytes = Vec::new();
    let mut buf = [0u8; 4];
    for c in s.chars() {
        let u = c as u32;
        if (0xF700..=0xF7FF).contains(&u) {
            bytes.push((u - 0xF700) as u8);
        } else {
            bytes.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
        }
    }
    std::str::from_utf8(&bytes).is_ok()
}

fn join(units: &[Unit]) -> String {
    units.iter().map(|u| u.text.as_str()).collect::<String>().trim().to_string()
}

fn char_len(s: &str) -> usize {
    s.chars().filter(|c| !c.is_whitespace()).count()
}

fn split_units(units: &[Unit], limit: usize) -> Vec<Vec<Unit>> {
    if units.len() <= 1 {
        return vec![units.to_vec()];
    }
    let text = join(units);
    let dur = units.last().unwrap().end.saturating_sub(units[0].start);
    if char_len(&text) <= limit && dur <= MAX_DUR_MS {
        return vec![units.to_vec()];
    }
    let total = char_len(&text).max(1) as f32;
    let mut best = (f32::MIN, 1usize);
    let mut left = 0usize;
    for i in 0..units.len() - 1 {
        left += char_len(&units[i].text);
        let mut w = break_weight(&units[i].text) as f32;
        if w == 0.0 && units[i + 1].text.starts_with(' ') {
            w = 1.0;
        }
        let balance = 1.0 - ((left as f32 / total) - 0.5).abs() * 2.0;
        let score = w * 1.2 + balance * 2.0;
        if score > best.0 {
            best = (score, i + 1);
        }
    }
    let (a, b) = units.split_at(best.1);
    let mut out = split_units(a, limit);
    out.extend(split_units(b, limit));
    out
}

pub fn collapse_loops(text: &str) -> (String, bool) {
    let dense = is_dense(text);
    let items: Vec<String> = if dense {
        text.chars().map(|c| c.to_string()).collect()
    } else {
        text.split_whitespace().map(|s| s.to_string()).collect()
    };
    let norm: Vec<String> = items.iter().map(|s| s.to_lowercase().trim_matches(|c: char| c.is_ascii_punctuation()).to_string()).collect();
    let mut out: Vec<String> = Vec::new();
    let mut changed = false;
    let mut i = 0;
    let max_n = if dense { 12 } else { 6 };
    while i < items.len() {
        let mut collapsed = false;
        for n in 1..=max_n {
            if i + n * 4 > items.len() {
                break;
            }
            let unit = &norm[i..i + n];
            if unit.iter().all(|s| s.is_empty()) || dense && unit.iter().all(|s| s.trim().chars().all(|c| c.is_ascii_digit())) {
                continue;
            }
            let mut r = 1;
            while i + (r + 1) * n <= items.len() && &norm[i + r * n..i + (r + 1) * n] == unit {
                r += 1;
            }
            if r >= 4 {
                out.extend_from_slice(&items[i..i + n]);
                i += r * n;
                changed = true;
                collapsed = true;
                break;
            }
        }
        if !collapsed {
            out.push(items[i].clone());
            i += 1;
        }
    }
    let joined = if dense { out.concat() } else { out.join(" ") };
    (joined, changed)
}

fn normalize(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(|c| c.to_lowercase()).collect()
}

const STOCK_EXACT: &[&str] = &["thankyou", "thankyouverymuch", "thanks", "you", "bye", "byebye", "music", "grazie", "merci", "danke", "gracias", "감사합니다", "ありがとうございました", "谢谢"];
const STOCK_PART: &[&str] = &[
    "thanksforwatching", "subscribe", "subtitlesby", "sottotitoli", "soustitres", "untertitel", "subtítulos", "subtitulos", "legendas", "napisy",
    "字幕", "자막제공", "시청해주셔서", "구독", "ご視聴", "продолжениеследует", "субтитры",
];

pub fn is_sound_description(text: &str) -> bool {
    let t = text.trim();
    let wrapped = |a: char, b: char| t.starts_with(a) && t.ends_with(b) && t.chars().count() > 2;
    wrapped('[', ']') || wrapped('(', ')') || (t.starts_with('♪') && t.ends_with('♪')) || t.chars().all(|c| c == '♪' || c.is_whitespace()) && t.contains('♪')
}

pub fn looks_like_stock(text: &str) -> bool {
    let n = normalize(text);
    !n.is_empty() && (STOCK_EXACT.contains(&n.as_str()) || STOCK_PART.iter().any(|p| n.contains(p)))
}

fn speech_overlap(speech: &[(u64, u64)], s: u64, e: u64) -> u64 {
    speech.iter().map(|&(a, b)| b.min(e).saturating_sub(a.max(s))).sum()
}

pub fn build_cues(segments: &[Segment], speech: &[(u64, u64)]) -> (Vec<OutCue>, Stats) {
    let mut stats = Stats::default();
    let mut cues: Vec<OutCue> = Vec::new();

    let mut segs: Vec<&Segment> = segments.iter().collect();
    segs.sort_by_key(|s| s.start);
    let mut last_of_window: HashMap<usize, usize> = HashMap::new();
    for seg in segs {
        let units = units_of(seg);
        let parts: Vec<(String, u64, u64, f32)> = if units.is_empty() {
            vec![(seg.text.clone(), seg.start, seg.end, 1.0)]
        } else {
            let limit = max_chars(&seg.text);
            split_units(&units, limit)
                .into_iter()
                .filter(|p| !p.is_empty())
                .map(|p| {
                    let conf = p.iter().map(|u| u.p).sum::<f32>() / p.len() as f32;
                    (join(&p), p[0].start, p.last().unwrap().end, conf)
                })
                .collect()
        };
        for (text, start, end, conf) in parts {
            if normalize(&text).is_empty() {
                continue;
            }
            let (text, looped) = collapse_loops(&text);
            if looped {
                stats.shortened_loops += 1;
            }
            last_of_window.insert(seg.window, cues.len());
            cues.push(OutCue { start, end: end.max(start), text, flag: if looped { "repeat".into() } else { String::new() }, lang: String::new(), conf, window: seg.window, last_in_window: false });
        }
    }
    for (_, i) in last_of_window {
        cues[i].last_in_window = true;
    }

    if !speech.is_empty() {
        let before = cues.len();
        cues.retain(|c| {
            let d = (c.end - c.start).max(300);
            speech_overlap(speech, c.start, c.end.max(c.start + 300)) * 5 >= d
        });
        stats.removed_silence = before - cues.len();
    }

    let mut kept: Vec<OutCue> = Vec::new();
    let mut run = 0;
    for c in cues {
        let same = kept.last().map(|p| normalize(&p.text) == normalize(&c.text)).unwrap_or(false);
        run = if same { run + 1 } else { 0 };
        if run >= 2 {
            stats.removed_repeats += 1;
            continue;
        }
        kept.push(c);
    }
    let mut cues: Vec<OutCue> = Vec::new();
    for c in kept {
        if let Some(p) = cues.last() {
            if normalize(&p.text) == normalize(&c.text) && c.start.saturating_sub(p.end) < 1_500 && (p.conf < 0.5 || c.conf < 0.5) {
                stats.removed_repeats += 1;
                continue;
            }
        }
        cues.push(c);
    }

    let mut freq: HashMap<String, (usize, usize)> = HashMap::new();
    for c in &cues {
        let n = normalize(&c.text);
        if n.chars().count() >= 6 {
            let e = freq.entry(n).or_default();
            e.0 += 1;
            if c.last_in_window {
                e.1 += 1;
            }
        }
    }
    for c in &mut cues {
        if !c.flag.is_empty() {
            continue;
        }
        if is_sound_description(&c.text) {
            continue;
        }
        let n = normalize(&c.text);
        let len = char_len(&c.text) as f32;
        let secs = ((c.end - c.start) as f32 / 1000.0).max(0.3);
        let cps_limit = if is_dense(&c.text) { 14.0 } else { 30.0 };
        if let Some((count, at_end)) = freq.get(&n) {
            if *count >= 3 && *at_end >= 2 {
                c.flag = "stock".into();
                continue;
            }
        }
        if c.conf < 0.35 {
            c.flag = "uncertain".into();
        } else if len / secs > cps_limit {
            c.flag = "fast".into();
        }
    }
    stats.suspect = cues.iter().filter(|c| !c.flag.is_empty() && c.flag != "repeat").count();

    let mut heard_until = 0;
    for c in &mut cues {
        let heard_end = c.end;
        if let Some(&(a, _)) = speech.iter().find(|&&(a, b)| a <= c.start + 400 && b > c.start && a + 600 >= c.start) {
            c.start = a.saturating_sub(80).max(c.start.saturating_sub(600)).min(c.start.max(a)).max(c.start.min(heard_until));
        }
        if let Some(&(_, b)) = speech.iter().rev().find(|&&(a, b)| a < c.end && b + 400 >= c.end && b <= c.end + 800) {
            c.end = b + 120;
        }
        c.end = c.end.max(c.start);
        heard_until = heard_until.max(heard_end);
    }
    let n = cues.len();
    for i in 0..n {
        let next_start = if i + 1 < n { cues[i + 1].start } else { u64::MAX };
        if cues[i].end - cues[i].start < MIN_DUR_MS {
            cues[i].end = (cues[i].start + MIN_DUR_MS).min(next_start.saturating_sub(GAP_MS)).max(cues[i].end);
        }
        if i + 1 < n && cues[i].end + GAP_MS > next_start {
            cues[i].end = next_start.saturating_sub(GAP_MS).max(cues[i].start + 200.min(next_start.saturating_sub(cues[i].start)));
        }
    }
    (cues, stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_quick_lines_keep_their_own_time() {
        let seg = |start, end, text: &str| Segment { start, end, text: text.into(), tokens: vec![], window: 0 };
        let (cues, _) = build_cues(&[seg(1_200, 1_500, "Yes."), seg(1_550, 2_500, "Let's go.")], &[(1_200, 3_000)]);
        assert_eq!(cues.len(), 2);
        assert!(cues.iter().all(|c| c.end >= c.start + 200), "{cues:?}");
        assert!(cues[0].end <= cues[1].start, "{cues:?}");
    }

    #[test]
    fn very_short_segment_keeps_end_after_start() {
        let seg = Segment { start: 1_000, end: 1_050, text: "Yes.".into(), tokens: vec![], window: 0 };
        let (cues, _) = build_cues(&[seg], &[(1_200, 3_000)]);
        assert_eq!(cues.len(), 1);
        assert!(cues[0].end > cues[0].start, "{:?}", cues[0]);
    }

    #[test]
    fn keeps_sound_descriptions_unflagged() {
        assert!(is_sound_description("[Music]"));
        assert!(is_sound_description(" (laughs) "));
        assert!(is_sound_description("♪ La la, oh oh ♪"));
        assert!(is_sound_description("♪♪"));
        assert!(!is_sound_description("(Paolo) Ciao"));
        assert!(!is_sound_description("[]"));
        let seg = |s: u64, e: u64, t: &str| Segment { start: s, end: e, text: t.into(), tokens: vec![], window: 0 };
        let (cues, _) = build_cues(&[seg(0, 400, "[Door slams, footsteps running away]")], &[]);
        assert_eq!(cues[0].flag, "");
    }
    use crate::transcript;
    use crate::transcript::{Segment, Token};

    fn tok(text: &str, start: u64, end: u64, p: f32) -> Token {
        Token { text: text.into(), start, end, p }
    }

    #[test]
    fn splits_long_sentence_at_punctuation() {
        let words = ["Alpha", " beta", " gamma", " delta,", " epsilon", " zeta", " eta", " theta.", " Iota", " kappa", " lambda", " mu", " nu", " xi", " omicron", " pi", " rho", " sigma", " tau", " upsilon", " phi", " chi."];
        let tokens: Vec<Token> = words.iter().enumerate().map(|(i, w)| tok(w, 1000 + i as u64 * 500, 1000 + i as u64 * 500 + 450, 0.9)).collect();
        let text: String = words.concat();
        let seg = Segment { start: 1000, end: 12_000, text: text.clone(), tokens, window: 0 };
        let (cues, _) = build_cues(&[seg], &[(900, 12_100)]);
        assert!(cues.len() >= 2, "{cues:?}");
        assert!(cues[0].text.ends_with("theta."), "{:?}", cues[0].text);
        assert!(cues.iter().all(|c| c.end - c.start <= MAX_DUR_MS + 500));
        assert!(cues.windows(2).all(|w| w[0].end + GAP_MS <= w[1].start));
    }

    #[test]
    fn splits_dense_text_without_breaking_characters() {
        let s = "おはようございます。今日はとても良い天気ですね。駅まで一緒に歩きましょう。";
        let bytes = s.as_bytes();
        let mut tokens = Vec::new();
        let mut i = 0;
        let mut t = 1000;
        while i < bytes.len() {
            let j = (i + 4).min(bytes.len());
            tokens.push(tok(&transcript::mark_invalid_utf8(&bytes[i..j]), t, t + 150, 0.9));
            i = j;
            t += 160;
        }
        let seg = Segment { start: 1000, end: t, text: s.into(), tokens, window: 0 };
        let (cues, _) = build_cues(&[seg], &[]);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect();
        assert_eq!(joined, s);
        assert!(cues.len() >= 2);
        assert!(cues.iter().all(|c| c.text.chars().count() <= 32));
    }

    #[test]
    fn collapses_loops() {
        assert_eq!(collapse_loops("yes yes yes yes yes and then"), ("yes and then".into(), true));
        assert_eq!(collapse_loops("a b a b a b a b c"), ("a b c".into(), true));
        assert_eq!(collapse_loops("ははははははは"), ("は".into(), true));
        assert!(!collapse_loops("one two one two").1);
        assert_eq!(collapse_loops("가격은 100000원입니다"), ("가격은 100000원입니다".into(), false));
    }

    fn cue_seg(text: &str, start: u64, end: u64, p: f32, window: usize) -> Segment {
        Segment { start, end, text: text.into(), tokens: vec![tok(&format!(" {text}"), start, end, p)], window }
    }

    #[test]
    fn knows_common_hallucinated_phrases() {
        assert!(looks_like_stock("Thank you."));
        assert!(looks_like_stock("Sottotitoli a cura di Tizio"));
        assert!(looks_like_stock("시청해 주셔서 감사합니다"));
        assert!(!looks_like_stock("Thank you for the coffee, Marco."));
        assert!(!looks_like_stock("Dove è la chiave?"));
    }

    #[test]
    fn removes_silence_and_repeats_and_flags_stock_phrases() {
        let speech = vec![(0, 60_000)];
        let mut segs = vec![
            cue_seg("Real line one.", 1_000, 2_500, 0.9, 0),
            cue_seg("Same again", 3_000, 4_000, 0.9, 0),
            cue_seg("Same again", 4_100, 5_000, 0.9, 0),
            cue_seg("Same again", 5_100, 6_000, 0.9, 0),
            cue_seg("Same again", 6_100, 7_000, 0.9, 0),
            cue_seg("mumble", 8_000, 9_000, 0.2, 1),
        ];
        for w in 2..5 {
            segs.push(cue_seg(&format!("Line in window {w}."), w as u64 * 10_000, w as u64 * 10_000 + 1_000, 0.9, w));
            segs.push(cue_seg("Credits text here", w as u64 * 10_000 + 2_000, w as u64 * 10_000 + 3_000, 0.9, w));
        }
        segs.push(cue_seg("Ghost", 70_000, 71_000, 0.9, 9));
        let (cues, stats) = build_cues(&segs, &speech);
        assert_eq!(stats.removed_silence, 1);
        assert_eq!(cues.iter().filter(|c| c.text == "Same again").count(), 2);
        assert_eq!(cues.iter().find(|c| c.text == "mumble").unwrap().flag, "uncertain");
        assert!(cues.iter().filter(|c| c.text == "Credits text here").all(|c| c.flag == "stock"));
        assert!(cues.iter().find(|c| c.text == "Real line one.").unwrap().flag.is_empty());
    }

    #[test]
    fn snaps_to_speech_and_fixes_overlaps() {
        let speech = vec![(1_000, 2_000), (2_050, 4_000)];
        let segs = vec![cue_seg("first", 1_300, 2_600, 0.9, 0), cue_seg("second", 2_500, 3_800, 0.9, 0)];
        let (cues, _) = build_cues(&segs, &speech);
        assert!(cues[0].start <= 1_300 && cues[0].start >= 900);
        assert!(cues[0].end + GAP_MS <= cues[1].start);
        assert!(cues[1].end >= 3_800);
    }
}
