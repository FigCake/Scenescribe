use crate::wav;
use crate::wav::Wav;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use super::sherpa::Extractor;

pub(super) const MIN_EMBED_MS: u64 = 800;

pub(super) const SUB_MIN_CUE_MS: u64 = 2_400;

pub(super) const SUB_LEN_MS: u64 = 1_200;

pub(super) const SUB_HOP_MS: u64 = 600;

#[derive(Debug, Clone, Default)]
pub struct CueEmbedding {
    pub main: Option<Vec<f32>>,
    pub subs: Vec<(u64, Vec<f32>)>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Hash)]
pub struct Span {
    pub start: u64,
    pub end: u64,
}

pub(super) fn sub_windows(span: Span) -> Vec<(u64, u64)> {
    let len = span.end.saturating_sub(span.start);
    if len < SUB_MIN_CUE_MS {
        return Vec::new();
    }
    let n = ((len - SUB_LEN_MS) as f64 / SUB_HOP_MS as f64).round() as u64 + 1;
    let hop = if n > 1 { (len - SUB_LEN_MS) / (n - 1) } else { 0 };
    (0..n).map(|k| (span.start + k * hop, span.start + k * hop + SUB_LEN_MS)).collect()
}

pub(super) fn embed_span(ex: &Extractor, wav: &Wav, span: Span) -> Result<CueEmbedding, String> {
    let (mut s, mut e) = (span.start, span.end.max(span.start));
    if e - s < MIN_EMBED_MS {
        let grow = (MIN_EMBED_MS - (e - s)) / 2;
        s = s.saturating_sub(grow);
        e = (e + grow).min(wav.duration_ms);
    }
    let samples = wav.read_samples(s, e)?;
    let main = ex.embed(&samples);
    let mut subs = Vec::new();
    for (a, b) in sub_windows(span) {
        let off = ((a - s) * wav::SAMPLE_RATE / 1000) as usize;
        let end = (((b - s) * wav::SAMPLE_RATE / 1000) as usize).min(samples.len());
        if off < end {
            if let Some(v) = ex.embed(&samples[off..end]) {
                subs.push((a, v));
            }
        }
    }
    Ok(CueEmbedding { main, subs })
}

pub(super) const CACHE_MAGIC: &[u8; 4] = b"SSV1";

pub(super) fn write_cache(path: &Path, dim: usize, items: &[(Span, CueEmbedding)]) -> Result<(), String> {
    let mut b = Vec::with_capacity(items.len() * (dim * 4 + 32));
    b.extend_from_slice(CACHE_MAGIC);
    b.extend_from_slice(&(dim as u32).to_le_bytes());
    let fl = |b: &mut Vec<u8>, v: &[f32]| v.iter().for_each(|x| b.extend_from_slice(&x.to_le_bytes()));
    for (span, e) in items {
        b.extend_from_slice(&span.start.to_le_bytes());
        b.extend_from_slice(&span.end.to_le_bytes());
        match &e.main {
            Some(v) => {
                b.push(1);
                fl(&mut b, v);
            }
            None => b.push(0),
        }
        b.extend_from_slice(&(e.subs.len() as u32).to_le_bytes());
        for (at, v) in &e.subs {
            b.extend_from_slice(&at.to_le_bytes());
            fl(&mut b, v);
        }
    }
    let tmp = path.with_extension("part");
    fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(&b))
        .and_then(|_| fs::rename(&tmp, path))
        .map_err(|e| format!("Couldn't save voice features. ({e})"))
}

pub(super) fn read_cache(path: &Path, dim: usize) -> std::collections::HashMap<Span, CueEmbedding> {
    let mut map = std::collections::HashMap::new();
    let Ok(mut f) = fs::File::open(path) else { return map };
    let mut b = Vec::new();
    if f.read_to_end(&mut b).is_err() || b.len() < 8 || &b[0..4] != CACHE_MAGIC || u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize != dim {
        return map;
    }
    let mut p = 8;
    let take = |p: &mut usize, n: usize| -> Option<&[u8]> {
        let s = b.get(*p..*p + n)?;
        *p += n;
        Some(s)
    };
    let u64_ = |s: &[u8]| u64::from_le_bytes(s.try_into().unwrap());
    let vec_ = |s: &[u8]| s.chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect::<Vec<f32>>();
    while let Some(h) = take(&mut p, 17) {
        let span = Span { start: u64_(&h[0..8]), end: u64_(&h[8..16]) };
        let main = if h[16] == 1 {
            match take(&mut p, dim * 4) {
                Some(s) => Some(vec_(s)),
                None => break,
            }
        } else {
            None
        };
        let Some(n) = take(&mut p, 4).map(|s| u32::from_le_bytes(s.try_into().unwrap()) as usize) else { break };
        let mut subs = Vec::with_capacity(n);
        for _ in 0..n {
            let Some(at) = take(&mut p, 8).map(u64_) else { return map };
            let Some(v) = take(&mut p, dim * 4).map(vec_) else { return map };
            subs.push((at, v));
        }
        map.insert(span, CueEmbedding { main, subs });
    }
    map
}
