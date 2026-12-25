use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeRequest {
    pub wav_path: String,
    pub model_path: String,
    pub vad_model_path: String,
    pub language: String,
    pub prompt: String,
    pub use_gpu: bool,
    pub gpu_device: u32,
    pub beam_size: u32,
    pub vad_threshold: f32,
    #[serde(default)]
    pub engine: String,
    #[serde(default)]
    pub cuda: bool,
    #[serde(default)]
    pub fallback_gpu: Option<u32>,
    #[serde(default)]
    pub multi_language: bool,
    #[serde(default)]
    pub keep_sounds: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub text: String,
    pub start: u64,
    pub end: u64,
    pub p: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start: u64,
    pub end: u64,
    pub text: String,
    pub tokens: Vec<Token>,
    pub window: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Window {
    pub start: u64,
    pub end: u64,
    pub speech: u64,
}

pub fn mark_invalid_utf8(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len());
    let mut rest = bytes;
    loop {
        match std::str::from_utf8(rest) {
            Ok(s) => {
                out.push_str(s);
                break;
            }
            Err(e) => {
                let (ok, bad) = rest.split_at(e.valid_up_to());
                out.push_str(std::str::from_utf8(ok).unwrap());
                let n = e.error_len().unwrap_or(bad.len()).max(1);
                for b in &bad[..n] {
                    out.push(char::from_u32(0xF700 + *b as u32).unwrap());
                }
                rest = &bad[n..];
            }
        }
    }
    out
}

pub fn decode_marked(s: &str) -> String {
    let mut bytes = Vec::with_capacity(s.len());
    let mut buf = [0u8; 4];
    for c in s.chars() {
        let u = c as u32;
        if (0xF700..=0xF7FF).contains(&u) {
            bytes.push((u - 0xF700) as u8);
        } else {
            bytes.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
        }
    }
    String::from_utf8_lossy(&bytes).replace('\u{FFFD}', "")
}
