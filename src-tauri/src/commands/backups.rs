use super::app_data_dir;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const KEEP: usize = 10;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub path: String,
    pub saved_at: u64,
    pub size: u64,
}

fn backup_dir(root: &Path, project: &str) -> PathBuf {
    let mut h: u32 = 0x811c9dc5;
    for b in project.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    let stem = Path::new(project).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let safe: String = stem.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).take(40).collect();
    root.join("backups").join(format!("{safe}-{h:08x}"))
}

pub fn backup(root: &Path, project: &str, now_ms: u64) -> Result<(), String> {
    let src = Path::new(project);
    if !src.is_file() {
        return Ok(());
    }
    let dir = backup_dir(root, project);
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the backup folder. ({e})"))?;
    let to = dir.join(format!("{now_ms}.scenescribe"));
    fs::copy(src, &to).map_err(|e| {
        let _ = fs::remove_file(&to);
        format!("Couldn't back up the project. ({e})")
    })?;
    let list = list(root, project);
    for old in list.iter().skip(KEEP) {
        let _ = fs::remove_file(&old.path);
    }
    Ok(())
}

pub fn list(root: &Path, project: &str) -> Vec<Backup> {
    let Ok(rd) = fs::read_dir(backup_dir(root, project)) else { return Vec::new() };
    let mut v: Vec<Backup> = rd
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let saved_at = p.file_stem()?.to_str()?.parse::<u64>().ok()?;
            let size = e.metadata().ok()?.len();
            Some(Backup { path: p.to_string_lossy().into_owned(), saved_at, size })
        })
        .collect();
    v.sort_by_key(|b| std::cmp::Reverse(b.saved_at));
    v
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[tauri::command(async)]
pub fn backup_project(app: AppHandle, path: String) -> Result<(), String> {
    backup(&app_data_dir(&app)?, &path, now_ms())
}

#[tauri::command(async)]
pub fn list_backups(app: AppHandle, path: String) -> Result<Vec<Backup>, String> {
    Ok(list(&app_data_dir(&app)?, &path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_newest_ten_per_project() {
        let root = std::env::temp_dir().join(format!("scenescribe-backup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let proj = root.join("내 영화.scenescribe");
        let p = proj.to_string_lossy().into_owned();
        backup(&root, &p, 1).unwrap();
        assert!(list(&root, &p).is_empty());
        for k in 0..12u64 {
            fs::write(&proj, format!("v{k}")).unwrap();
            backup(&root, &p, 1000 + k).unwrap();
        }
        let l = list(&root, &p);
        assert_eq!(l.len(), 10);
        assert_eq!(l[0].saved_at, 1011);
        assert_eq!(fs::read_to_string(&l[0].path).unwrap(), "v11");
        assert_eq!(l[9].saved_at, 1002);
        assert!(list(&root, &root.join("other.scenescribe").to_string_lossy()).is_empty());
        let _ = fs::remove_dir_all(root);
    }
}
