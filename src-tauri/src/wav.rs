use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const SAMPLE_RATE: u64 = 16_000;

pub struct Wav {
    path: PathBuf,
    pub(crate) data_offset: u64,
    pub duration_ms: u64,
}

impl Wav {
    pub fn open(path: &Path) -> Result<Self, String> {
        let mut f = fs::File::open(path).map_err(|e| format!("Couldn't open the audio file: {} ({e})\nPlease extract the audio again.", path.display()))?;
        let mut head = vec![0u8; 4096];
        let n = f.read(&mut head).map_err(|e| e.to_string())?;
        head.truncate(n);
        if head.len() < 12 || &head[0..4] != b"RIFF" || &head[8..12] != b"WAVE" {
            return Err("Invalid audio file format. Please extract the audio again.".into());
        }
        let mut o = 12;
        while o + 8 <= head.len() {
            let id = &head[o..o + 4];
            let size = u32::from_le_bytes(head[o + 4..o + 8].try_into().unwrap()) as u64;
            if id == b"data" {
                let len = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                let data_len = len.saturating_sub(o as u64 + 8).min(if size == 0 || size == 0xFFFF_FFFF { u64::MAX } else { size });
                return Ok(Wav { path: path.to_path_buf(), data_offset: o as u64 + 8, duration_ms: data_len / 2 * 1000 / SAMPLE_RATE });
            }
            o += 8 + size as usize + (size as usize & 1);
        }
        Err("No audio data found. Please extract the audio again.".into())
    }

    pub fn read_samples(&self, start_ms: u64, end_ms: u64) -> Result<Vec<f32>, String> {
        let s = start_ms.min(self.duration_ms) * SAMPLE_RATE / 1000;
        let e = end_ms.min(self.duration_ms) * SAMPLE_RATE / 1000;
        let n = e.saturating_sub(s) as usize;
        let mut f = fs::File::open(&self.path).map_err(|e| format!("Couldn't open the audio file. ({e})"))?;
        f.seek(SeekFrom::Start(self.data_offset + s * 2)).map_err(|e| e.to_string())?;
        let mut data = vec![0u8; n * 2];
        f.read_exact(&mut data).map_err(|e| format!("Couldn't read the audio file. ({e})"))?;
        Ok(data.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect())
    }

    pub fn write_slice(&self, start_ms: u64, end_ms: u64, out: &Path) -> Result<(), String> {
        let s = start_ms * SAMPLE_RATE / 1000;
        let e = (end_ms.min(self.duration_ms)) * SAMPLE_RATE / 1000;
        let n = e.saturating_sub(s);
        let mut f = fs::File::open(&self.path).map_err(|e| e.to_string())?;
        f.seek(SeekFrom::Start(self.data_offset + s * 2)).map_err(|e| e.to_string())?;
        let mut data = vec![0u8; (n * 2) as usize];
        f.read_exact(&mut data).map_err(|e| format!("Couldn't read the audio file. ({e})"))?;
        let mut w = fs::File::create(out).map_err(|e| format!("Couldn't create a temporary file. ({e})"))?;
        w.write_all(&wav_header(n as u32)).and_then(|_| w.write_all(&data)).map_err(|e| format!("Couldn't write a temporary file. ({e})"))
    }
}

pub fn wav_header_for(samples: u32) -> Vec<u8> {
    wav_header(samples)
}

pub(crate) fn wav_header(samples: u32) -> Vec<u8> {
    let rate = SAMPLE_RATE as u32;
    let data = samples * 2;
    let mut h = Vec::with_capacity(44);
    h.extend_from_slice(b"RIFF");
    h.extend_from_slice(&(36 + data).to_le_bytes());
    h.extend_from_slice(b"WAVEfmt ");
    h.extend_from_slice(&16u32.to_le_bytes());
    h.extend_from_slice(&1u16.to_le_bytes());
    h.extend_from_slice(&1u16.to_le_bytes());
    h.extend_from_slice(&rate.to_le_bytes());
    h.extend_from_slice(&(rate * 2).to_le_bytes());
    h.extend_from_slice(&2u16.to_le_bytes());
    h.extend_from_slice(&16u16.to_le_bytes());
    h.extend_from_slice(b"data");
    h.extend_from_slice(&data.to_le_bytes());
    h
}

pub fn waveform(wav_path: &Path, per_sec: u32) -> Result<Vec<u8>, String> {
    let per_sec = per_sec.clamp(10, 200) as u64;
    let cache = wav_path.with_extension(format!("peaks{per_sec}"));
    let wav = Wav::open(wav_path)?;
    if let (Ok(c), Ok(m)) = (fs::read(&cache), fs::metadata(wav_path)) {
        let fresh = fs::metadata(&cache).and_then(|cm| Ok(cm.modified()? >= m.modified()?)).unwrap_or(false);
        if fresh && c.len() as u64 == wav.duration_ms * per_sec / 1000 {
            return Ok(c);
        }
    }
    let n = (wav.duration_ms * per_sec / 1000) as usize;
    let step = SAMPLE_RATE / per_sec;
    let mut f = fs::File::open(wav_path).map_err(|e| format!("Couldn't open the audio file. ({e})"))?;
    f.seek(SeekFrom::Start(wav.data_offset)).map_err(|e| e.to_string())?;
    let mut r = std::io::BufReader::with_capacity(1 << 20, f);
    let mut buf = vec![0u8; (step * 2) as usize];
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        if r.read_exact(&mut buf).is_err() {
            break;
        }
        let peak = buf.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs()).max().unwrap_or(0) as f64 / 32768.0;
        out.push((peak.sqrt() * 255.0).round().min(255.0) as u8);
    }
    let _ = fs::write(&cache, &out);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summarizes_waveform_and_caches() {
        let dir = std::env::temp_dir().join(format!("scenescribe-wave-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.wav");
        let mut data = wav_header_for(32_000);
        data.extend(std::iter::repeat_n(0u8, 32_000));
        for i in 0..16_000 {
            let v: i16 = if i % 2 == 0 { 16_000 } else { -16_000 };
            data.extend_from_slice(&v.to_le_bytes());
        }
        fs::write(&p, data).unwrap();
        let w = waveform(&p, 50).unwrap();
        assert_eq!(w.len(), 100);
        assert_eq!(w[10], 0);
        assert!(w[80] > 170, "{}", w[80]);
        assert!(p.with_extension("peaks50").exists());
        assert_eq!(waveform(&p, 50).unwrap(), w);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn wav_slice() {
        let dir = std::env::temp_dir().join(format!("scenescribe-wav-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.wav");
        let mut data = wav_header(16_000 * 3);
        data.extend((0..16_000 * 3).flat_map(|i: u32| ((i % 100) as i16).to_le_bytes()));
        fs::write(&p, data).unwrap();
        let w = Wav::open(&p).unwrap();
        assert_eq!(w.duration_ms, 3000);
        let out = dir.join("b.wav");
        w.write_slice(1000, 2500, &out).unwrap();
        assert_eq!(Wav::open(&out).unwrap().duration_ms, 1500);
        let _ = fs::remove_dir_all(dir);
    }
}
