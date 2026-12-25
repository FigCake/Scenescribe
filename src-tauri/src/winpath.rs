use std::path::Path;

pub fn c_bytes(p: &Path) -> Vec<u8> {
    #[cfg(windows)]
    {
        win::c_bytes(p)
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::ffi::OsStrExt;
        p.as_os_str().as_bytes().to_vec()
    }
}

pub fn arg_in(cwd: &Path, p: &Path) -> String {
    #[cfg(windows)]
    {
        if let Some(s) = win::short_path(p) {
            return s;
        }
        if let Some(r) = relative(cwd, p).map(|r| r.to_string_lossy().into_owned()).filter(|r| r.is_ascii()) {
            return r;
        }
    }
    #[cfg(not(windows))]
    let _ = cwd;
    p.to_string_lossy().into_owned()
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn relative(from: &Path, to: &Path) -> Option<std::path::PathBuf> {
    let a: Vec<_> = from.components().collect();
    let b: Vec<_> = to.components().collect();
    let eq = |x: &std::path::Component, y: &std::path::Component| x.as_os_str().to_string_lossy().to_lowercase() == y.as_os_str().to_string_lossy().to_lowercase();
    if a.is_empty() || b.is_empty() || !eq(&a[0], &b[0]) {
        return None;
    }
    let mut i = 0;
    while i < a.len() && i < b.len() && eq(&a[i], &b[i]) {
        i += 1;
    }
    let mut r = std::path::PathBuf::new();
    for _ in i..a.len() {
        r.push("..");
    }
    for c in &b[i..] {
        r.push(c);
    }
    Some(r)
}

#[cfg(windows)]
mod win {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use windows_sys::Win32::Globalization::{WideCharToMultiByte, CP_ACP, WC_NO_BEST_FIT_CHARS};
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

    fn wide(p: &Path) -> Vec<u16> {
        p.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn short_path(p: &Path) -> Option<String> {
        let s = p.to_string_lossy();
        if s.is_ascii() {
            return Some(s.into_owned());
        }
        let w = wide(p);
        let n = unsafe { GetShortPathNameW(w.as_ptr(), std::ptr::null_mut(), 0) };
        if n == 0 {
            return None;
        }
        let mut buf = vec![0u16; n as usize];
        let m = unsafe { GetShortPathNameW(w.as_ptr(), buf.as_mut_ptr(), n) };
        if m == 0 || m >= n {
            return None;
        }
        let out = String::from_utf16_lossy(&buf[..m as usize]);
        out.is_ascii().then_some(out)
    }

    fn acp_bytes(p: &Path) -> Option<Vec<u8>> {
        let w = wide(p);
        let mut used: i32 = 0;
        let n = unsafe { WideCharToMultiByte(CP_ACP, WC_NO_BEST_FIT_CHARS, w.as_ptr(), -1, std::ptr::null_mut(), 0, std::ptr::null(), &mut used) };
        if n <= 0 || used != 0 {
            return None;
        }
        let mut buf = vec![0u8; n as usize];
        let m = unsafe { WideCharToMultiByte(CP_ACP, WC_NO_BEST_FIT_CHARS, w.as_ptr(), -1, buf.as_mut_ptr(), n, std::ptr::null(), &mut used) };
        if m <= 0 || used != 0 {
            return None;
        }
        buf.truncate(m as usize - 1);
        Some(buf)
    }

    pub fn c_bytes(p: &Path) -> Vec<u8> {
        if let Some(s) = short_path(p) {
            return s.into_bytes();
        }
        acp_bytes(p).unwrap_or_else(|| p.to_string_lossy().as_bytes().to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_paths_relative_to_work_folder_avoid_user_name() {
        let r = relative(Path::new("/u/홍길동/app/work/asr/x/tmp"), Path::new("/u/홍길동/app/models/ggml.bin")).unwrap();
        assert_eq!(r, Path::new("../../../../models/ggml.bin"));
        assert!(r.to_string_lossy().is_ascii());
    }

    #[test]
    fn korean_folder_path_stays_openable() {
        let dir = std::env::temp_dir().join(format!("scenescribe-경로-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("모델.onnx");
        std::fs::write(&f, b"x").unwrap();
        let a = arg_in(&dir, &f);
        assert!(Path::new(&a).exists(), "{a}");
        if cfg!(windows) && a.is_ascii() {
            eprintln!("short path: {a}");
        }
        assert!(!c_bytes(&f).is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }
}
