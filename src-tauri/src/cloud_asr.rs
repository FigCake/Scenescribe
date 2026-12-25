use crate::http;
use crate::jobs;
use crate::keys;
use crate::wav;
use crate::wav::{wav_header_for, Wav};
use crate::jobs::Progress;
use crate::transcript::{Segment, Token, Window};
use crate::jobs::JobHandle;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use serde_json::Value;

pub const BATCH_MAX_MS: u64 = 540_000;
const GAP_MS: u64 = 600;
const RATE: u64 = wav::SAMPLE_RATE;

pub struct Service {
    pub url: &'static str,
    pub key: &'static str,
    pub name: &'static str,
}

pub fn service(engine: &str) -> Option<Service> {
    match engine {
        "openai" => Some(Service { url: "https://api.openai.com/v1/audio/transcriptions", key: "openai", name: "OpenAI" }),
        "groq" => Some(Service { url: "https://api.groq.com/openai/v1/audio/transcriptions", key: "groq", name: "Groq" }),
        _ => None,
    }
}

pub fn is_cloud(engine: &str) -> bool {
    service(engine).is_some()
}

pub fn plan_batches(windows: &[Window]) -> Vec<std::ops::Range<usize>> {
    let mut out = Vec::new();
    let (mut start, mut acc) = (0usize, 0u64);
    for (i, w) in windows.iter().enumerate() {
        let d = w.end - w.start + if i > start { GAP_MS } else { 0 };
        if i > start && acc + d > BATCH_MAX_MS {
            out.push(start..i);
            start = i;
            acc = w.end - w.start;
            continue;
        }
        acc += d;
    }
    if start < windows.len() {
        out.push(start..windows.len());
    }
    out
}

#[derive(Debug, Clone, Copy)]
struct Piece {
    cat_start: u64,
    cat_end: u64,
    orig_start: u64,
    window: usize,
}

fn concat(wav: &Wav, windows: &[Window], range: std::ops::Range<usize>) -> Result<(Vec<u8>, Vec<Piece>), String> {
    let mut pcm: Vec<u8> = Vec::new();
    let mut pieces = Vec::new();
    let gap = vec![0u8; (GAP_MS * RATE / 1000 * 2) as usize];
    for i in range {
        let w = &windows[i];
        if !pcm.is_empty() {
            pcm.extend_from_slice(&gap);
        }
        let cat_start = pcm.len() as u64 / 2 * 1000 / RATE;
        for s in wav.read_samples(w.start, w.end)? {
            pcm.extend_from_slice(&((s * 32768.0).round().clamp(-32768.0, 32767.0) as i16).to_le_bytes());
        }
        let cat_end = pcm.len() as u64 / 2 * 1000 / RATE;
        pieces.push(Piece { cat_start, cat_end, orig_start: w.start, window: i });
    }
    let mut out = wav_header_for((pcm.len() / 2) as u32);
    out.extend_from_slice(&pcm);
    Ok((out, pieces))
}

fn map_time(pieces: &[Piece], t: u64) -> (u64, usize) {
    let mut best = pieces[0];
    for p in pieces {
        if t < p.cat_start {
            if best.cat_end <= t && t - best.cat_end < p.cat_start - t {
                return (best.orig_start + (best.cat_end - best.cat_start), best.window);
            }
            return (p.orig_start, p.window);
        }
        best = *p;
        if t <= p.cat_end {
            break;
        }
    }
    (best.orig_start + t.min(best.cat_end).saturating_sub(best.cat_start), best.window)
}

fn multipart(boundary: &str, fields: &[(&str, String)], wav: &[u8]) -> Vec<u8> {
    let mut b = Vec::with_capacity(wav.len() + 1024);
    for (k, v) in fields {
        b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes());
    }
    b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes());
    b.extend_from_slice(wav);
    b.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    b
}

struct StopReader<'a> {
    data: &'a [u8],
    pos: usize,
    stop: &'a AtomicBool,
}

impl Read for StopReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.stop.load(Ordering::SeqCst) {
            return Err(std::io::Error::other("Stopped"));
        }
        let n = buf.len().min(64 * 1024).min(self.data.len() - self.pos);
        buf[..n].copy_from_slice(&self.data[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

fn send(svc: &Service, key: &str, fields: &[(&str, String)], wav: &[u8], stop: &AtomicBool) -> Result<String, String> {
    let boundary = format!("scenescribe{:016x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(7));
    let body = multipart(&boundary, fields, wav);
    let mut reader = StopReader { data: &body, pos: 0, stop };
    let resp = http::agent()
        .post(svc.url)
        .header("authorization", format!("Bearer {key}"))
        .header("content-type", format!("multipart/form-data; boundary={boundary}"))
        .header("content-length", body.len().to_string())
        .send(ureq::SendBody::from_reader(&mut reader))
        .map_err(|e| if stop.load(Ordering::SeqCst) { jobs::CANCELLED.to_string() } else { http::net_error(&e) })?;
    let http = http::read(resp)?;
    if http.status == 200 {
        return Ok(http.body);
    }
    let v: Value = serde_json::from_str(&http.body).unwrap_or(Value::Null);
    let msg = v["error"]["message"].as_str().unwrap_or("").to_string();
    let detail = if msg.is_empty() { http.body.chars().take(300).collect() } else { msg };
    Err(match http.status {
        429 | 500..=599 => format!("RETRY:{}:{} server is busy or the rate limit was reached. Try again shortly.\n({detail})", http.retry_after.unwrap_or(0), svc.name),
        401 | 403 => format!("{} API key is invalid or lacks permission. Check the key.\n({detail})", svc.name),
        413 => format!("Audio chunk exceeds the {} size limit.\n({detail})", svc.name),
        402 => format!("Check your {} billing or remaining credits.\n({detail})", svc.name),
        s => format!("{} transcription error ({s}).\n({detail})", svc.name),
    })
}

pub fn language_code(name: &str) -> Option<String> {
    const TABLE: &str = "en english|zh chinese|de german|es spanish|ru russian|ko korean|fr french|ja japanese|pt portuguese|tr turkish|pl polish|ca catalan|nl dutch|ar arabic|sv swedish|it italian|id indonesian|hi hindi|fi finnish|vi vietnamese|he hebrew|uk ukrainian|el greek|ms malay|cs czech|ro romanian|da danish|hu hungarian|ta tamil|no norwegian|th thai|ur urdu|hr croatian|bg bulgarian|lt lithuanian|la latin|mi maori|ml malayalam|cy welsh|sk slovak|te telugu|fa persian|lv latvian|bn bengali|sr serbian|az azerbaijani|sl slovenian|kn kannada|et estonian|mk macedonian|br breton|eu basque|is icelandic|hy armenian|ne nepali|mn mongolian|bs bosnian|kk kazakh|sq albanian|sw swahili|gl galician|mr marathi|pa punjabi|si sinhala|km khmer|sn shona|yo yoruba|so somali|af afrikaans|oc occitan|ka georgian|be belarusian|tg tajik|sd sindhi|gu gujarati|am amharic|yi yiddish|lo lao|uz uzbek|fo faroese|ht haitian creole|ps pashto|tk turkmen|nn nynorsk|mt maltese|sa sanskrit|lb luxembourgish|my myanmar|bo tibetan|tl tagalog|mg malagasy|as assamese|tt tatar|haw hawaiian|ln lingala|ha hausa|ba bashkir|jw javanese|su sundanese|yue cantonese";
    let n = name.trim().to_lowercase();
    if n.is_empty() {
        return None;
    }
    for pair in TABLE.split('|') {
        let (code, eng) = pair.split_once(' ').unwrap();
        if n == code || n == eng {
            return Some(code.to_string());
        }
    }
    None
}

fn tokens_for(text: &str, words: &[(String, u64, u64)], start: u64, end: u64, p: f32) -> Vec<Token> {
    let mut cuts: Vec<(usize, u64, u64)> = Vec::new();
    let mut from = 0usize;
    for (w, s, e) in words {
        let w = w.trim();
        if w.is_empty() {
            continue;
        }
        if let Some(i) = text[from..].find(w) {
            let mut at = from + i;
            while at > from && text[..at].ends_with(char::is_whitespace) {
                at -= text[..at].chars().last().unwrap().len_utf8();
            }
            cuts.push((at, *s, *e));
            from += i + w.len();
        }
    }
    if cuts.is_empty() {
        return vec![Token { text: text.to_string(), start, end, p }];
    }
    cuts[0].0 = 0;
    let mut out = Vec::with_capacity(cuts.len());
    for (k, (at, s, e)) in cuts.iter().enumerate() {
        let next = cuts.get(k + 1).map(|c| c.0).unwrap_or(text.len());
        if next > *at {
            out.push(Token { text: text[*at..next].to_string(), start: *s, end: (*e).max(*s), p });
        }
    }
    out
}

fn parse(body: &str, pieces: &[Piece]) -> Result<(Vec<Segment>, Option<String>), String> {
    let v: Value = serde_json::from_str(body).map_err(|e| format!("Couldn't read the transcription server response. ({e})"))?;
    let ms = |x: &Value| (x.as_f64().unwrap_or(0.0).max(0.0) * 1000.0).round() as u64;
    let words: Vec<(String, u64, u64)> = v["words"].as_array().into_iter().flatten().map(|w| (w["word"].as_str().unwrap_or("").to_string(), ms(&w["start"]), ms(&w["end"]))).collect();
    let mut out = Vec::new();
    for s in v["segments"].as_array().into_iter().flatten() {
        let text = s["text"].as_str().unwrap_or("").to_string();
        if text.trim().is_empty() {
            continue;
        }
        let logprob = s["avg_logprob"].as_f64().unwrap_or(-0.3);
        let no_speech = s["no_speech_prob"].as_f64().unwrap_or(0.0);
        if no_speech > 0.6 && logprob < -1.0 {
            continue;
        }
        let p = (logprob.exp() as f32).clamp(0.0, 1.0);
        let (cs, ce) = (ms(&s["start"]), ms(&s["end"]));
        let mine: Vec<(String, u64, u64)> = words.iter().filter(|(_, a, b)| (a + b) / 2 >= cs && (a + b) / 2 <= ce.max(cs)).cloned().collect();
        let (start, window) = map_time(pieces, cs);
        let (end, _) = map_time(pieces, ce.max(cs));
        let end = end.max(start);
        let tokens = tokens_for(&text, &mine, cs, ce.max(cs), p)
            .into_iter()
            .map(|t| {
                let (a, _) = map_time(pieces, t.start);
                let (b, _) = map_time(pieces, t.end);
                Token { start: a.clamp(start, end), end: b.clamp(a.clamp(start, end), end), ..t }
            })
            .collect();
        out.push(Segment { start, end, text, tokens, window });
    }
    let lang = v["language"].as_str().and_then(language_code);
    Ok((out, lang))
}

pub struct BatchOut {
    pub segments: Vec<Segment>,
    pub language: Option<String>,
    pub audio_ms: u64,
}

#[allow(clippy::too_many_arguments)]
pub fn run_batch(
    job: &JobHandle,
    engine: &str,
    model: &str,
    wav: &Wav,
    windows: &[Window],
    range: std::ops::Range<usize>,
    language: &str,
    prompt: &str,
    prog: &mut Progress,
    done_before: u64,
    total_ms: u64,
) -> Result<BatchOut, String> {
    let svc = service(engine).ok_or("Unknown transcription service.")?;
    let key = keys::get_key(svc.key).ok_or_else(|| format!("No {} API key. Enter one under Transcription.", svc.name))?;
    let (audio, pieces) = concat(wav, windows, range.clone())?;
    let audio_ms = pieces.last().map(|p| p.cat_end).unwrap_or(0);
    let mut fields: Vec<(&'static str, String)> = vec![
        ("model", model.to_string()),
        ("response_format", "verbose_json".into()),
        ("timestamp_granularities[]", "segment".into()),
        ("timestamp_granularities[]", "word".into()),
        ("temperature", "0".into()),
    ];
    if language != "auto" && !language.is_empty() {
        fields.push(("language", language.to_string()));
    }
    let hint = prompt.split([',', '\n', ';']).map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    if !hint.is_empty() {
        fields.push(("prompt", hint.chars().take(600).collect()));
    }
    let batch_ms: u64 = windows[range].iter().map(|w| w.end - w.start).sum();
    prog.send("transcribe", (done_before as f64 + batch_ms as f64 * 0.1) / total_ms as f64, true);
    let body = http::retrying(job, svc.name, move |stop| send(&svc, &key, &fields, &audio, stop))?;
    let (segments, language) = parse(&body, &pieces)?;
    Ok(BatchOut { segments, language, audio_ms })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pieces() -> Vec<Piece> {
        vec![Piece { cat_start: 0, cat_end: 5000, orig_start: 10_000, window: 3 }, Piece { cat_start: 5600, cat_end: 7600, orig_start: 40_000, window: 4 }]
    }

    #[test]
    fn maps_concatenated_time_back() {
        let p = pieces();
        assert_eq!(map_time(&p, 0), (10_000, 3));
        assert_eq!(map_time(&p, 4999), (14_999, 3));
        assert_eq!(map_time(&p, 5100), (15_000, 3));
        assert_eq!(map_time(&p, 5500), (40_000, 4));
        assert_eq!(map_time(&p, 6600), (41_000, 4));
        assert_eq!(map_time(&p, 9000), (42_000, 4));
    }

    #[test]
    fn parses_verbose_json() {
        let body = r#"{"language":"english","duration":7.6,
            "segments":[
              {"start":0.5,"end":2.0,"text":" Hello, world.","avg_logprob":-0.2,"no_speech_prob":0.01},
              {"start":3.0,"end":4.0,"text":" Thank you.","avg_logprob":-1.5,"no_speech_prob":0.9},
              {"start":5.8,"end":7.0,"text":" Good bye!","avg_logprob":-0.1,"no_speech_prob":0.0}],
            "words":[{"word":"Hello","start":0.5,"end":1.0},{"word":"world","start":1.1,"end":2.0},{"word":"Good","start":5.8,"end":6.2},{"word":"bye","start":6.3,"end":7.0}]}"#;
        let (segs, lang) = parse(body, &pieces()).unwrap();
        assert_eq!(lang.as_deref(), Some("en"));
        assert_eq!(segs.len(), 2, "hallucinated silent segments are dropped");
        assert_eq!((segs[0].start, segs[0].end, segs[0].window), (10_500, 12_000, 3));
        let t: Vec<&str> = segs[0].tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(t, [" Hello,", " world."]);
        assert_eq!((segs[1].start, segs[1].window), (40_200, 4));
        assert_eq!(segs[1].tokens[1].start, 40_700);
        assert!(segs[0].tokens[0].p > 0.8);
    }

    #[test]
    fn tokens_without_spaces_and_missing_words() {
        let t = tokens_for("こんにちは世界", &[("こんにちは".into(), 0, 500), ("世界".into(), 500, 900)], 0, 900, 0.9);
        assert_eq!(t.iter().map(|x| x.text.as_str()).collect::<Vec<_>>(), ["こんにちは", "世界"]);
        let t = tokens_for(" a b", &[], 0, 10, 0.5);
        assert_eq!(t.len(), 1);
        let t = tokens_for(" don't stop", &[("dont".into(), 0, 1), ("stop".into(), 2, 3)], 0, 3, 0.5);
        assert_eq!(t.iter().map(|x| x.text.as_str()).collect::<Vec<_>>(), [" don't stop"], "unmatched words merge into neighboring tokens");
        assert_eq!(language_code("Japanese").as_deref(), Some("ja"));
        assert_eq!(language_code("ko").as_deref(), Some("ko"));
        assert_eq!(language_code("klingon"), None);
    }

    #[test]
    fn sends_to_fake_server_and_retries() {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let seen2 = seen.clone();
        std::thread::spawn(move || {
            for (n, stream) in listener.incoming().take(2).enumerate() {
                let mut s = stream.unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 65536];
                loop {
                    let k = s.read(&mut chunk).unwrap();
                    buf.extend_from_slice(&chunk[..k]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some(h) = text.find("\r\n\r\n") {
                        let len: usize = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                        if buf.len() >= h + 4 + len {
                            break;
                        }
                    }
                    if k == 0 {
                        break;
                    }
                }
                seen2.lock().unwrap().push(String::from_utf8_lossy(&buf).to_string());
                let (status, body) = if n == 0 { ("429 Too Many Requests", r#"{"error":{"message":"slow"}}"#) } else { ("200 OK", r#"{"language":"korean","segments":[{"start":0.1,"end":0.9,"text":" 안녕","avg_logprob":-0.1}],"words":[]}"#) };
                let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nRetry-After: 1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                s.write_all(resp.as_bytes()).unwrap();
            }
        });
        let url: &'static str = Box::leak(format!("http://127.0.0.1:{port}/v1/audio/transcriptions").into_boxed_str());
        let job = JobHandle::default();
        let fields = vec![("model", "whisper-1".to_string()), ("language", "ko".to_string())];
        let started = std::time::Instant::now();
        let body = http::retrying(&job, "test server", move |stop| send(&Service { url, key: "test", name: "test" }, "sk-test", &fields, b"RIFF0000WAVE", stop)).unwrap();
        assert!(started.elapsed() >= std::time::Duration::from_millis(900), "waits for Retry-After");
        let (segs, lang) = parse(&body, &[Piece { cat_start: 0, cat_end: 1000, orig_start: 5000, window: 0 }]).unwrap();
        assert_eq!((lang.as_deref(), segs[0].start, segs[0].text.as_str()), (Some("ko"), 5100, " 안녕"));
        let reqs = seen.lock().unwrap();
        assert_eq!(reqs.len(), 2);
        assert!(reqs[1].contains("authorization: Bearer sk-test") || reqs[1].contains("Authorization: Bearer sk-test"));
        assert!(reqs[1].contains("name=\"language\"\r\n\r\nko\r\n"));
        assert!(reqs[1].contains("filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\nRIFF0000WAVE\r\n--"));
    }

    #[test]
    fn stop_flag_aborts_upload() {
        let stop = AtomicBool::new(false);
        let data = vec![1u8; 200_000];
        let mut r = StopReader { data: &data, pos: 0, stop: &stop };
        let mut buf = vec![0u8; 100_000];
        assert_eq!(r.read(&mut buf).unwrap(), 65_536);
        stop.store(true, Ordering::SeqCst);
        assert!(r.read(&mut buf).is_err());
        let svc = Service { url: "http://127.0.0.1:9/never", key: "test", name: "test" };
        assert_eq!(send(&svc, "k", &[], b"RIFF", &stop).unwrap_err(), jobs::CANCELLED);
    }

    #[test]
    fn batches_count_the_gaps() {
        let wins: Vec<Window> = (0..600).map(|i| Window { start: i * 5000, end: i * 5000 + 1000, speech: 1000 }).collect();
        let b = plan_batches(&wins);
        assert_eq!(b[0], 0..337);
        assert_eq!(b.iter().map(|r| r.len()).sum::<usize>(), 600);
        for r in &b {
            let total: u64 = wins[r.clone()].iter().map(|w| w.end - w.start).sum::<u64>() + GAP_MS * (r.len() as u64 - 1);
            assert!(total <= BATCH_MAX_MS);
        }
        assert_eq!(plan_batches(&[Window { start: 0, end: 600_000, speech: 1 }]), vec![0..1]);
    }

    #[test]
    fn builds_multipart_and_wav() {
        let b = multipart("XX", &[("model", "whisper-1".into())], b"RIFFdata");
        let s = String::from_utf8_lossy(&b);
        assert!(s.starts_with("--XX\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-1\r\n"));
        assert!(s.ends_with("RIFFdata\r\n--XX--\r\n"));
    }
}
