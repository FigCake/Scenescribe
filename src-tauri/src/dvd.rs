use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

pub const SECTOR: u64 = 2048;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DvdAudio {
    pub stream_id: u32,
    pub codec: String,
    pub channels: u32,
    pub language: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DvdTitle {
    pub number: u32,
    pub vts: u32,
    pub duration_ms: u64,
    pub chapters: u32,
    pub angles: u32,
    pub size_bytes: u64,
    pub audio: Vec<DvdAudio>,
    #[serde(skip)]
    pub cells: Vec<(u64, u64)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DvdInfo {
    pub root: String,
    pub titles: Vec<DvdTitle>,
    pub main_title: u32,
    pub estimated: bool,
}

fn u16be(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_be_bytes(b.get(o..o + 2)?.try_into().ok()?))
}
fn u32be(b: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(o..o + 4)?.try_into().ok()?))
}
fn bcd(v: u8) -> u64 {
    ((v >> 4) as u64) * 10 + (v & 0x0f) as u64
}

pub fn bcd_time_ms(b: &[u8]) -> u64 {
    if b.len() < 4 {
        return 0;
    }
    let fps = match b[3] >> 6 {
        1 => 25.0,
        3 => 29.97,
        _ => 30.0,
    };
    let frames = bcd(b[3] & 0x3f) as f64;
    (bcd(b[0]) * 3600 + bcd(b[1]) * 60 + bcd(b[2])) * 1000 + (frames * 1000.0 / fps).round() as u64
}

fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    let direct = dir.join(name);
    if direct.exists() {
        return Some(direct);
    }
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case(name)).unwrap_or(false))
}

pub fn title_vobs(root: &Path, vts: u32) -> Vec<(PathBuf, u64)> {
    let mut out = Vec::new();
    for i in 1..=9 {
        match find_file(root, &format!("VTS_{vts:02}_{i}.VOB")) {
            Some(p) => {
                let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                out.push((p, size));
            }
            None => break,
        }
    }
    out
}

type StreamNumbers = [Option<u32>; 8];

fn stream_numbers(ifo: &[u8], pgc_off: usize) -> StreamNumbers {
    std::array::from_fn(|i| u16be(ifo, pgc_off + 0x0C + i * 2).filter(|v| v & 0x8000 != 0).map(|v| (v >> 8) as u32 & 0x07))
}

fn first_pgc(ifo: &[u8]) -> Option<usize> {
    let pgcit = u32be(ifo, 0xCC)? as usize * SECTOR as usize;
    Some(pgcit + u32be(ifo, pgcit + 12)? as usize)
}

fn audio_attrs(vts_ifo: &[u8], numbers: StreamNumbers) -> Vec<DvdAudio> {
    let n = u16be(vts_ifo, 0x202).unwrap_or(0).min(8) as usize;
    let mut v = Vec::new();
    let mut counters = [0u32; 8];
    for i in 0..n {
        let o = 0x204 + i * 8;
        let Some(a) = vts_ifo.get(o..o + 8) else { break };
        let mode = a[0] >> 5;
        let (codec, base) = match mode {
            0 => ("AC3", 0x80),
            2 | 3 => ("MPEG", 0xC0),
            4 => ("LPCM", 0xA0),
            6 => ("DTS", 0x88),
            _ => ("?", 0x80),
        };
        let k = (mode as usize).min(7);
        let nth = counters[k];
        counters[k] += 1;
        let stream_id = match numbers[i] {
            Some(n) => base + n,
            None if numbers.iter().any(Option::is_some) => continue,
            None => base + nth,
        };
        let has_lang = (a[0] >> 2) & 0x03 == 1;
        let language = if has_lang && a[2].is_ascii_alphabetic() && a[3].is_ascii_alphabetic() {
            Some(format!("{}{}", a[2] as char, a[3] as char).to_lowercase())
        } else {
            None
        };
        let note = match a[5] {
            2 => Some("Audio description".to_string()),
            3 | 4 => Some("Commentary".to_string()),
            _ => None,
        };
        v.push(DvdAudio { stream_id, codec: codec.to_string(), channels: (a[1] & 0x07) as u32 + 1, language, note });
    }
    v
}

struct Pgc {
    duration_ms: u64,
    cells: Vec<(u64, u64)>,
    numbers: StreamNumbers,
}

fn read_pgc(ifo: &[u8], pgc_off: usize) -> Option<Pgc> {
    let duration_ms = bcd_time_ms(ifo.get(pgc_off + 4..pgc_off + 8)?);
    let ncells = *ifo.get(pgc_off + 3)? as usize;
    let cpbi = u16be(ifo, pgc_off + 0xE8)? as usize;
    let mut cells = Vec::new();
    if cpbi != 0 {
        for c in 0..ncells {
            let o = pgc_off + cpbi + c * 24;
            let cat = *ifo.get(o)?;
            let block_mode = cat >> 6;
            let block_type = (cat >> 4) & 0x03;
            if block_type == 1 && block_mode != 1 {
                continue;
            }
            let first = u32be(ifo, o + 8)? as u64;
            let last = u32be(ifo, o + 20)? as u64;
            if last >= first {
                cells.push((first, last));
            }
        }
    }
    Some(Pgc { duration_ms, cells, numbers: stream_numbers(ifo, pgc_off) })
}

fn vts_title(ifo: &[u8], ttn: u32) -> Option<Pgc> {
    let ptt_srpt = u32be(ifo, 0xC8)? as usize * SECTOR as usize;
    let pgcit = u32be(ifo, 0xCC)? as usize * SECTOR as usize;
    let nttn = u16be(ifo, ptt_srpt)? as u32;
    if ttn == 0 || ttn > nttn {
        return None;
    }
    let end = u32be(ifo, ptt_srpt + 4)? as usize + 1;
    let start = u32be(ifo, ptt_srpt + 8 + (ttn as usize - 1) * 4)? as usize;
    let stop = if ttn < nttn { u32be(ifo, ptt_srpt + 8 + ttn as usize * 4)? as usize } else { end };
    let mut pgcns: Vec<u16> = Vec::new();
    let mut o = start;
    while o + 4 <= stop {
        let pgcn = u16be(ifo, ptt_srpt + o)?;
        if !pgcns.contains(&pgcn) {
            pgcns.push(pgcn);
        }
        o += 4;
    }
    let npgc = u16be(ifo, pgcit)?;
    let mut title: Option<Pgc> = None;
    for pgcn in pgcns {
        if pgcn == 0 || pgcn > npgc {
            continue;
        }
        let off = u32be(ifo, pgcit + 8 + (pgcn as usize - 1) * 8 + 4)? as usize;
        let pgc = read_pgc(ifo, pgcit + off)?;
        match &mut title {
            Some(t) => {
                t.duration_ms += pgc.duration_ms;
                t.cells.extend(pgc.cells);
            }
            None => title = Some(pgc),
        }
    }
    title
}

pub fn read_dvd(root: &Path) -> Result<DvdInfo, String> {
    match read_from_ifo(root) {
        Some(info) if !info.titles.is_empty() => Ok(info),
        _ => estimate_from_files(root),
    }
}

fn read_from_ifo(root: &Path) -> Option<DvdInfo> {
    let vmg = fs::read(find_file(root, "VIDEO_TS.IFO")?).ok()?;
    if vmg.get(0..12)? != b"DVDVIDEO-VMG" {
        return None;
    }
    let tt = u32be(&vmg, 0xC4)? as usize * SECTOR as usize;
    let n = u16be(&vmg, tt)?;
    let mut vts_cache: std::collections::HashMap<u32, Vec<u8>> = Default::default();
    let mut titles = Vec::new();
    for i in 0..n as usize {
        let e = tt + 8 + i * 12;
        let angles = *vmg.get(e + 1)? as u32;
        let chapters = u16be(&vmg, e + 2)? as u32;
        let vts = *vmg.get(e + 6)? as u32;
        let ttn = *vmg.get(e + 7)? as u32;
        if let std::collections::hash_map::Entry::Vacant(slot) = vts_cache.entry(vts) {
            let Some(p) = find_file(root, &format!("VTS_{vts:02}_0.IFO")) else { continue };
            let Ok(bytes) = fs::read(p) else { continue };
            if bytes.get(0..12) != Some(b"DVDVIDEO-VTS".as_slice()) {
                continue;
            }
            slot.insert(bytes);
        }
        let ifo = &vts_cache[&vts];
        let Some(Pgc { duration_ms, cells, numbers }) = vts_title(ifo, ttn) else { continue };
        if cells.is_empty() || title_vobs(root, vts).is_empty() {
            continue;
        }
        let size_bytes = cells.iter().map(|(a, b)| (b - a + 1) * SECTOR).sum();
        titles.push(DvdTitle {
            number: i as u32 + 1,
            vts,
            duration_ms,
            chapters,
            angles: angles.max(1),
            size_bytes,
            audio: audio_attrs(ifo, numbers),
            cells,
        });
    }
    let main_title = titles.iter().max_by_key(|t| (t.duration_ms, t.size_bytes))?.number;
    Some(DvdInfo { root: root.to_string_lossy().into_owned(), titles, main_title, estimated: false })
}

fn estimate_from_files(root: &Path) -> Result<DvdInfo, String> {
    let mut titles = Vec::new();
    for vts in 1..=99u32 {
        let vobs = title_vobs(root, vts);
        if vobs.is_empty() {
            continue;
        }
        let size: u64 = vobs.iter().map(|(_, s)| s).sum();
        if size < SECTOR {
            continue;
        }
        let ifo = find_file(root, &format!("VTS_{vts:02}_0.IFO")).and_then(|p| fs::read(p).ok()).unwrap_or_default();
        titles.push(DvdTitle {
            number: titles.len() as u32 + 1,
            vts,
            duration_ms: 0,
            chapters: 0,
            angles: 1,
            size_bytes: size,
            audio: audio_attrs(&ifo, first_pgc(&ifo).map(|p| stream_numbers(&ifo, p)).unwrap_or_default()),
            cells: vec![(0, size / SECTOR - 1)],
        });
    }
    let main = titles
        .iter()
        .max_by_key(|t| t.size_bytes)
        .ok_or_else(|| "No DVD video files (VTS_xx_1.VOB) found. Make sure you chose the VIDEO_TS folder.".to_string())?
        .number;
    Ok(DvdInfo { root: root.to_string_lossy().into_owned(), titles, main_title: main, estimated: true })
}

pub fn cell_pieces(vobs: &[(PathBuf, u64)], cells: &[(u64, u64)]) -> Vec<(PathBuf, u64, u64)> {
    let mut pieces = Vec::new();
    for &(first, last) in cells {
        let mut start = first * SECTOR;
        let end = (last + 1) * SECTOR;
        let mut base = 0u64;
        for (path, size) in vobs {
            let file_end = base + size;
            if start < file_end && end > base {
                let s = start.max(base);
                let e = end.min(file_end);
                pieces.push((path.clone(), s - base, e - s));
                start = e;
            }
            base = file_end;
            if start >= end {
                break;
            }
        }
    }
    pieces
}

#[cfg(test)]
pub mod testdata {
    use super::SECTOR;

    fn put16(b: &mut [u8], o: usize, v: u16) {
        b[o..o + 2].copy_from_slice(&v.to_be_bytes());
    }
    fn put32(b: &mut [u8], o: usize, v: u32) {
        b[o..o + 4].copy_from_slice(&v.to_be_bytes());
    }
    fn bcd(v: u32) -> u8 {
        (((v / 10) << 4) | (v % 10)) as u8
    }
    fn time(ms: u64) -> [u8; 4] {
        let s = ms / 1000;
        let f = ((ms % 1000) * 25 / 1000) as u32;
        [bcd((s / 3600) as u32), bcd((s / 60 % 60) as u32), bcd((s % 60) as u32), bcd(f) | 0x40]
    }

    pub fn vmg(titles: &[(u8, u8, u16)]) -> Vec<u8> {
        let mut b = vec![0u8; 2 * SECTOR as usize];
        b[0..12].copy_from_slice(b"DVDVIDEO-VMG");
        put32(&mut b, 0xC4, 1);
        let t = SECTOR as usize;
        put16(&mut b, t, titles.len() as u16);
        for (i, (vts, ttn, ch)) in titles.iter().enumerate() {
            let e = t + 8 + i * 12;
            b[e + 1] = 1;
            put16(&mut b, e + 2, *ch);
            b[e + 6] = *vts;
            b[e + 7] = *ttn;
        }
        b
    }

    pub fn vts(pgcs: &[(u64, Vec<(u32, u32)>)], audio: &[(u8, &str, u8)]) -> Vec<u8> {
        let mut b = vec![0u8; 4 * SECTOR as usize];
        b[0..12].copy_from_slice(b"DVDVIDEO-VTS");
        put32(&mut b, 0xC8, 1);
        put32(&mut b, 0xCC, 2);
        put16(&mut b, 0x202, audio.len() as u16);
        for (i, (mode, lang, ch)) in audio.iter().enumerate() {
            let o = 0x204 + i * 8;
            b[o] = (mode << 5) | (1 << 2);
            b[o + 1] = ch - 1;
            b[o + 2] = lang.as_bytes()[0];
            b[o + 3] = lang.as_bytes()[1];
            b[o + 5] = 1;
        }
        let p = SECTOR as usize;
        let n = pgcs.len();
        put16(&mut b, p, n as u16);
        let list_start = 8 + n * 4;
        put32(&mut b, p + 4, (list_start + n * 4 - 1) as u32);
        for i in 0..n {
            put32(&mut b, p + 8 + i * 4, (list_start + i * 4) as u32);
            put16(&mut b, p + list_start + i * 4, i as u16 + 1);
            put16(&mut b, p + list_start + i * 4 + 2, 1);
        }
        let g = 2 * SECTOR as usize;
        put16(&mut b, g, n as u16);
        let mut off = 8 + n * 8;
        for (i, (ms, cells)) in pgcs.iter().enumerate() {
            put32(&mut b, g + 8 + i * 8 + 4, off as u32);
            let pg = g + off;
            b[pg + 3] = cells.len() as u8;
            b[pg + 4..pg + 8].copy_from_slice(&time(*ms));
            put16(&mut b, pg + 0xE8, 0xEC);
            for (c, (first, last)) in cells.iter().enumerate() {
                let o = pg + 0xEC + c * 24;
                put32(&mut b, o + 8, *first);
                put32(&mut b, o + 20, *last);
            }
            off += 0xEC + cells.len() * 24;
        }
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bcd_time() {
        assert_eq!(bcd_time_ms(&[0x01, 0x02, 0x03, 0x52]), 3_723_480);
    }

    #[test]
    fn reads_titles_and_picks_longest() {
        let dir = std::env::temp_dir().join(format!("scenescribe-dvd-{}", std::process::id()));
        let root = dir.join("VIDEO_TS");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("VIDEO_TS.IFO"), testdata::vmg(&[(1, 1, 1), (2, 1, 12), (2, 2, 1)])).unwrap();
        fs::write(root.join("VTS_01_0.IFO"), testdata::vts(&[(30_000, vec![(0, 9)])], &[(0, "xx", 2)])).unwrap();
        fs::write(
            root.join("VTS_02_0.IFO"),
            testdata::vts(&[(5_400_000, vec![(0, 19), (30, 39)]), (60_000, vec![(20, 29)])], &[(0, "aa", 6), (0, "bb", 2), (6, "aa", 6)]),
        )
        .unwrap();
        fs::write(root.join("VTS_01_1.VOB"), vec![0u8; 10 * SECTOR as usize]).unwrap();
        fs::write(root.join("vts_02_1.vob"), vec![0u8; 25 * SECTOR as usize]).unwrap();
        fs::write(root.join("VTS_02_2.VOB"), vec![0u8; 15 * SECTOR as usize]).unwrap();

        let info = read_dvd(&root).unwrap();
        assert!(!info.estimated);
        assert_eq!(info.titles.len(), 3);
        assert_eq!(info.main_title, 2);
        let main = &info.titles[1];
        assert_eq!(main.duration_ms, 5_400_000);
        assert_eq!(main.chapters, 12);
        assert_eq!(main.cells, vec![(0, 19), (30, 39)]);
        assert_eq!(main.audio.len(), 3);
        assert_eq!(main.audio[0].stream_id, 0x80);
        assert_eq!(main.audio[0].channels, 6);
        assert_eq!(main.audio[0].language.as_deref(), Some("aa"));
        assert_eq!(main.audio[1].stream_id, 0x81);
        assert_eq!(main.audio[2].codec, "DTS");
        assert_eq!(main.audio[2].stream_id, 0x88);

        let vobs = title_vobs(&root, 2);
        let pieces = cell_pieces(&vobs, &main.cells);
        assert_eq!(pieces.len(), 2);
        assert_eq!((pieces[0].1, pieces[0].2), (0, 20 * SECTOR));
        assert!(pieces[1].0.to_string_lossy().ends_with("VTS_02_2.VOB"));
        assert_eq!((pieces[1].1, pieces[1].2), (5 * SECTOR, 10 * SECTOR));

        fs::remove_file(root.join("VIDEO_TS.IFO")).unwrap();
        let est = read_dvd(&root).unwrap();
        assert!(est.estimated);
        assert_eq!(est.titles[est.main_title as usize - 1].vts, 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn audio_ids_follow_the_title_table() {
        let mut ifo = testdata::vts(&[(60_000, vec![(0, 9)])], &[(0, "en", 6), (6, "en", 6), (0, "fr", 2), (0, "de", 2)]);
        let pgc = first_pgc(&ifo).unwrap();
        for (i, v) in [0x8000u16, 0x8100, 0x8200, 0].iter().enumerate() {
            ifo[pgc + 0x0C + i * 2..pgc + 0x0E + i * 2].copy_from_slice(&v.to_be_bytes());
        }
        let numbers = vts_title(&ifo, 1).unwrap().numbers;
        assert_eq!(numbers, stream_numbers(&ifo, pgc));
        let ids: Vec<u32> = audio_attrs(&ifo, numbers).iter().map(|a| a.stream_id).collect();
        assert_eq!(ids, [0x80, 0x89, 0x82]);
    }

    #[test]
    fn piece_spanning_files() {
        let vobs = vec![(PathBuf::from("a"), 10 * SECTOR), (PathBuf::from("b"), 10 * SECTOR)];
        let p = cell_pieces(&vobs, &[(8, 11)]);
        assert_eq!(p, vec![(PathBuf::from("a"), 8 * SECTOR, 2 * SECTOR), (PathBuf::from("b"), 0, 2 * SECTOR)]);
    }
}
