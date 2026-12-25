use super::app_data_dir;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub(super) const SETTINGS_FILE: &str = "settings.json";

pub(super) const RECOVERY_FILE: &str = "recovery.scenescribe";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    text: String,
    encoding: String,
}

#[tauri::command]
pub fn take_launch_path(state: tauri::State<'_, crate::launch::LaunchPath>) -> Option<String> {
    state.0.lock().unwrap().take()
}

#[tauri::command(async)]
pub fn installer_language() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let text = std::fs::read_to_string(exe.parent()?.join("language.txt")).ok()?;
    Some(text.trim().to_string())
}

const MAX_TEXT_FILE: u64 = 200 * 1024 * 1024;

#[tauri::command(async)]
pub fn read_text_file(path: String) -> Result<TextFile, String> {
    let size = fs::metadata(&path).map_err(|e| read_error(&path, &e))?.len();
    if size > MAX_TEXT_FILE {
        return Err(format!("{path}\nThis file is too large ({} MB) to be a subtitle or project file. Choose another file.", size / (1024 * 1024)));
    }
    let bytes = fs::read(&path).map_err(|e| read_error(&path, &e))?;
    Ok(decode_text(&bytes))
}

pub(super) fn decode_text(bytes: &[u8]) -> TextFile {
    if let Some((enc, bom_len)) = encoding_rs::Encoding::for_bom(bytes) {
        let (text, _) = enc.decode_without_bom_handling(&bytes[bom_len..]);
        return TextFile { text: text.into_owned(), encoding: enc.name().to_string() };
    }
    if let Some(enc) = utf16_without_bom(bytes) {
        return TextFile { text: enc.decode_without_bom_handling(bytes).0.into_owned(), encoding: enc.name().to_string() };
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return TextFile { text: text.to_string(), encoding: "UTF-8".into() };
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let enc = detector.guess(None, chardetng::Utf8Detection::Allow);
    let (text, _, _) = enc.decode(bytes);
    TextFile { text: text.into_owned(), encoding: enc.name().to_string() }
}

fn utf16_without_bom(bytes: &[u8]) -> Option<&'static encoding_rs::Encoding> {
    let head = &bytes[..bytes.len().min(4096)];
    let zeros = |odd: usize| head.iter().skip(odd).step_by(2).filter(|b| **b == 0).count();
    let (even, odd, many) = (zeros(0), zeros(1), head.len() / 8);
    if odd > many && even * 8 < odd {
        Some(encoding_rs::UTF_16LE)
    } else if even > many && odd * 8 < even {
        Some(encoding_rs::UTF_16BE)
    } else {
        None
    }
}

#[tauri::command(async)]
pub fn write_text_file(path: String, text: String) -> Result<(), String> {
    write_atomic(Path::new(&path), text.as_bytes()).map_err(|e| write_error(&path, &e))
}

pub(super) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() {
            fs::create_dir_all(dir)?;
        }
    }
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = path.with_file_name(format!(".scenescribe-{}-{n}.tmp", std::process::id()));
    let r = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        replace_with_retry(&tmp, path)
    })();
    if r.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    r
}

fn replace_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Err(e) if tries < 20 && is_transient_lock(&e) => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            r => return r,
        }
    }
}

fn is_transient_lock(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::PermissionDenied || matches!(e.raw_os_error(), Some(32 | 33)) && cfg!(windows)
}

pub(super) fn read_error(path: &str, e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => format!("File not found: {path}\nThe file may have been moved or deleted."),
        std::io::ErrorKind::PermissionDenied => format!("Permission denied: {path}\nCheck that no other program is using it and that you have read access."),
        _ => format!("Couldn't read the file: {path}\n({e})"),
    }
}

pub(super) fn write_error(path: &str, e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => format!("Permission denied: {path}\nChoose another folder, or check that the file isn't open elsewhere."),
        _ => format!("Couldn't save: {path}\nCheck disk space and folder permissions. ({e})"),
    }
}

fn read_with_retry(path: &Path) -> std::io::Result<Vec<u8>> {
    let mut tries = 0;
    loop {
        match fs::read(path) {
            Err(e) if tries < 10 && is_transient_lock(&e) => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            r => return r,
        }
    }
}

pub(super) fn keep_aside(dir: &Path, file: &str, now_ms: u128) -> Result<Option<String>, String> {
    let from = dir.join(file);
    let (stem, ext) = file.rsplit_once('.').unwrap_or((file, ""));
    let to = dir.join(format!("{stem}-unreadable-{now_ms}.{ext}"));
    match replace_with_retry(&from, &to) {
        Ok(()) => Ok(Some(to.to_string_lossy().into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(write_error(&from.to_string_lossy(), &e)),
    }
}

#[tauri::command(async)]
pub fn set_aside(app: AppHandle, what: String) -> Result<Option<String>, String> {
    let file = match what.as_str() {
        "settings" => SETTINGS_FILE,
        "recovery" => RECOVERY_FILE,
        _ => return Err(format!("Unknown file: {what}")),
    };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    keep_aside(&app_data_dir(&app)?, file, now)
}

pub(super) fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match read_with_retry(path) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(read_error(&path.to_string_lossy(), &e)),
    }
}

#[tauri::command(async)]
pub fn load_settings(app: AppHandle) -> Result<Option<String>, String> {
    read_optional(&app_data_dir(&app)?.join(SETTINGS_FILE))
}

#[tauri::command(async)]
pub fn save_settings(app: AppHandle, text: String) -> Result<(), String> {
    let path = app_data_dir(&app)?.join(SETTINGS_FILE);
    write_atomic(&path, text.as_bytes()).map_err(|e| write_error(&path.to_string_lossy(), &e))
}

#[tauri::command(async)]
pub fn load_recovery(app: AppHandle) -> Result<Option<String>, String> {
    read_optional(&app_data_dir(&app)?.join(RECOVERY_FILE))
}

#[tauri::command(async)]
pub fn save_recovery(app: AppHandle, text: String) -> Result<(), String> {
    let path = app_data_dir(&app)?.join(RECOVERY_FILE);
    write_atomic(&path, text.as_bytes()).map_err(|e| write_error(&path.to_string_lossy(), &e))
}

#[tauri::command(async)]
pub fn clear_recovery(app: AppHandle) -> Result<(), String> {
    let path = app_data_dir(&app)?.join(RECOVERY_FILE);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(write_error(&path.to_string_lossy(), &e)),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    exists: bool,
    is_dir: bool,
    dvd_root: Option<String>,
}

#[tauri::command(async)]
pub fn path_info(path: String) -> PathInfo {
    let p = Path::new(&path);
    let Ok(meta) = fs::metadata(p) else {
        return PathInfo { exists: false, is_dir: false, dvd_root: None };
    };
    let dvd_root = if meta.is_dir() { find_video_ts(p) } else { None };
    PathInfo { exists: true, is_dir: meta.is_dir(), dvd_root: dvd_root.map(|d| d.to_string_lossy().into_owned()) }
}

pub(super) fn has_vob(dir: &Path) -> bool {
    fs::read_dir(dir)
        .map(|entries| {
            entries.flatten().any(|e| {
                e.path()
                    .extension()
                    .map(|x| x.eq_ignore_ascii_case("vob") || x.eq_ignore_ascii_case("ifo"))
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

pub(super) fn find_video_ts(dir: &Path) -> Option<PathBuf> {
    let is_video_ts = dir
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case("VIDEO_TS"))
        .unwrap_or(false);
    if is_video_ts && has_vob(dir) {
        return Some(dir.to_path_buf());
    }
    let entries = fs::read_dir(dir).ok()?;
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir()
            && p.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case("VIDEO_TS")).unwrap_or(false)
            && has_vob(&p)
        {
            return Some(p);
        }
    }
    if has_vob(dir) {
        return Some(dir.to_path_buf());
    }
    None
}

#[tauri::command(async)]
pub fn read_small_file(path: String) -> Result<tauri::ipc::Response, String> {
    let meta = fs::metadata(&path).map_err(|e| read_error(&path, &e))?;
    if meta.len() > 32 * 1024 * 1024 {
        return Err("The file is too large.".into());
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| read_error(&path, &e))
}

#[tauri::command(async)]
pub fn log_message(level: String, message: String) {
    let level = if matches!(level.as_str(), "error" | "warn" | "info") { level } else { "info".into() };
    crate::applog::line(&level, &message);
}

fn open_with_system(target: &std::ffi::OsStr) -> Result<(), String> {
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(target).spawn().map(|_| ()).map_err(|e| format!("Couldn't open {}. ({e})", target.to_string_lossy()))
}

#[tauri::command(async)]
pub fn open_log_folder() -> Result<(), String> {
    let dir = crate::applog::dir().ok_or("The log folder isn't ready.")?;
    open_with_system(dir.as_os_str())
}

const RELEASES_API: &str = "https://api.github.com/repos/FigCake/scenescribe/releases/latest";
const RELEASES_PAGE: &str = "https://github.com/FigCake/scenescribe/releases/latest";

#[tauri::command]
pub async fn latest_version() -> Result<Option<String>, String> {
    super::blocking(|| {
        let h = crate::http::get(RELEASES_API, &[("accept", "application/vnd.github+json".into())]).map_err(|e| format!("Couldn't reach GitHub. {}", crate::http::plain(&e)))?;
        match h.status {
            200 => {}
            404 => return Ok(None),
            s => return Err(format!("GitHub answered with an error ({s}). Try again later.")),
        }
        let v: serde_json::Value = serde_json::from_str(&h.body).map_err(|_| "GitHub sent an unexpected answer.".to_string())?;
        Ok(v["tag_name"].as_str().map(|t| t.trim_start_matches('v').to_string()))
    })
    .await
}

#[tauri::command(async)]
pub fn open_download_page() -> Result<(), String> {
    open_with_system(std::ffi::OsStr::new(RELEASES_PAGE))
}

fn legal_file(doc: &str) -> Option<&'static str> {
    match doc {
        "notices" => Some("THIRD-PARTY-NOTICES.txt"),
        "license" => Some("LICENSE.txt"),
        "privacy" => Some("PRIVACY.txt"),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn read_legal(app: AppHandle, doc: String) -> Result<String, String> {
    let name = legal_file(&doc).ok_or_else(|| format!("Unknown document: {doc}"))?;
    let bundled = app.path().resource_dir().map(|d| d.join("licenses")).unwrap_or_default();
    let dir = if !bundled.exists() && cfg!(debug_assertions) { std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("licenses") } else { bundled };
    fs::read_to_string(dir.join(name)).map_err(|e| format!("Couldn't read {name}. ({e})"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_save_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("scenescribe-wa-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("target.srt")).unwrap();
        assert!(write_atomic(&dir.join("target.srt"), b"x").is_err());
        let left: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left.len(), 1, "{left:?}");
        write_atomic(&dir.join("ok.srt"), b"y").unwrap();
        assert_eq!(fs::read(dir.join("ok.srt")).unwrap(), b"y");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn legal_documents_are_a_fixed_set() {
        assert_eq!(legal_file("license"), Some("LICENSE.txt"));
        assert_eq!(legal_file("privacy"), Some("PRIVACY.txt"));
        assert_eq!(legal_file("notices"), Some("THIRD-PARTY-NOTICES.txt"));
        assert_eq!(legal_file("../settings.json"), None);
        assert_eq!(legal_file("LICENSE.txt"), None);
    }

    #[test]
    fn decodes_utf8_and_bom() {
        assert_eq!(decode_text("가나다".as_bytes()).text, "가나다");
        let mut bom = vec![0xEF, 0xBB, 0xBF];
        bom.extend_from_slice("abc".as_bytes());
        assert_eq!(decode_text(&bom).text, "abc");
        let srt = "1\r\n00:00:01,000 --> 00:00:02,000\r\n안녕하세요, 반갑습니다\r\n";
        for (order, name) in [(u16::to_le_bytes as fn(u16) -> [u8; 2], "UTF-16LE"), (u16::to_be_bytes, "UTF-16BE")] {
            let out = decode_text(&srt.encode_utf16().flat_map(order).collect::<Vec<u8>>());
            assert_eq!((out.text.as_str(), out.encoding.as_str()), (srt, name));
        }
        assert_eq!(decode_text(b"").text, "");
    }

    #[test]
    fn decodes_legacy_single_byte() {
        let (bytes, _, _) = encoding_rs::WINDOWS_1251.encode("Привет, как дела? Это проверка кодировки.");
        let out = decode_text(&bytes);
        assert!(out.text.contains("Привет"), "got {} as {}", out.text, out.encoding);
    }

    #[test]
    fn unreadable_files_are_kept_aside() {
        let dir = std::env::temp_dir().join(format!("ss-aside-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(SETTINGS_FILE), "{broken").unwrap();
        let kept = keep_aside(&dir, SETTINGS_FILE, 7).unwrap().unwrap();
        assert!(kept.ends_with("settings-unreadable-7.json"));
        assert_eq!(fs::read_to_string(kept).unwrap(), "{broken");
        assert!(!dir.join(SETTINGS_FILE).exists());
        assert_eq!(keep_aside(&dir, SETTINGS_FILE, 8).unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_write_roundtrip() {
        let dir = std::env::temp_dir().join(format!("scenescribe-test-{}", std::process::id()));
        let path = dir.join("a.txt");
        write_atomic(&path, b"one").unwrap();
        write_atomic(&path, b"two").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn atomic_writes_to_same_path_do_not_collide() {
        let dir = std::env::temp_dir().join(format!("ss-atomic-{}", std::process::id()));
        let path = dir.join("p.scenescribe");
        let hs: Vec<_> = (0..8)
            .map(|k| {
                let p = path.clone();
                std::thread::spawn(move || write_atomic(&p, format!("v{k}").as_bytes()))
            })
            .collect();
        for h in hs {
            h.join().unwrap().unwrap();
        }
        let got = fs::read_to_string(&path).unwrap();
        assert!(got.starts_with('v') && got.len() == 2);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
