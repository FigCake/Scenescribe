use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 3600);
pub const MAX_TOTAL: u64 = 10 * 1024 * 1024 * 1024;

const USED_MARK: &str = ".used";

pub fn open_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Couldn't create the work folder: {} ({e})", dir.display()))?;
    let _ = fs::write(dir.join(USED_MARK), b"");
    Ok(())
}

struct Entry {
    path: PathBuf,
    used: SystemTime,
    size: u64,
}

fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(p) else { return 0 };
    rd.flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            _ => e.metadata().map(|m| m.len()).unwrap_or(0),
        })
        .sum()
}

fn last_used(p: &Path) -> SystemTime {
    fs::metadata(p.join(USED_MARK))
        .or_else(|_| fs::metadata(p))
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

fn entries(work: &Path) -> Vec<Entry> {
    let mut out = Vec::new();
    let mut scan = |dir: &Path, skip: &[&str]| {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if skip.contains(&name.as_str()) || !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let p = e.path();
            out.push(Entry { used: last_used(&p), size: dir_size(&p), path: p });
        }
    };
    scan(work, &["asr", "voice"]);
    scan(&work.join("asr"), &[]);
    scan(&work.join("voice"), &[]);
    out
}

pub fn prune(work: &Path, now: SystemTime, max_age: Duration, max_total: u64) -> u64 {
    let mut list = entries(work);
    list.sort_by_key(|e| e.used);
    let mut total: u64 = list.iter().map(|e| e.size).sum();
    let mut freed = 0;
    for e in list {
        let old = now.duration_since(e.used).map(|d| d > max_age).unwrap_or(false);
        if (!old && total <= max_total) || last_used(&e.path) != e.used {
            continue;
        }
        if fs::remove_dir_all(&e.path).is_ok() {
            total -= e.size;
            freed += e.size;
        }
    }
    freed
}

pub fn size(work: &Path) -> u64 {
    dir_size(work)
}

pub fn clear(work: &Path) -> Result<(), String> {
    match fs::remove_dir_all(work) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete some work files. Close other programs using them and try again. ({e})")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make(root: &Path, rel: &str, bytes: usize, used: SystemTime) {
        let d = root.join(rel);
        open_dir(&d).unwrap();
        fs::write(d.join("base.wav"), vec![0u8; bytes]).unwrap();
        fs::File::options().write(true).open(d.join(USED_MARK)).unwrap().set_modified(used).unwrap();
    }

    #[test]
    fn removes_old_then_oldest_until_under_limit() {
        let root = std::env::temp_dir().join(format!("scenescribe-workcache-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let now = SystemTime::now();
        let day = Duration::from_secs(24 * 3600);
        make(&root, "aaaa", 100, now - day * 40);
        make(&root, "asr/bbbb", 100, now - day * 3);
        make(&root, "voice/cccc", 100, now - day * 2);
        make(&root, "dddd", 100, now - day);
        let freed = prune(&root, now, day * 30, 250);
        assert_eq!(freed, 200);
        assert!(!root.join("aaaa").exists());
        assert!(!root.join("asr/bbbb").exists(), "over the limit, the oldest is removed too");
        assert!(root.join("voice/cccc").exists());
        assert!(root.join("dddd").exists());
        assert!(root.join("asr").exists(), "the group folder itself stays");
        assert!(size(&root) >= 200);
        clear(&root).unwrap();
        assert!(!root.exists());
        clear(&root).unwrap();
    }
}
