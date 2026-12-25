use crate::jobs::{Emit, Jobs, CANCELLED};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const CUDA_VERSION: &str = "12.8";
const REDIST: &str = "https://developer.download.nvidia.com/compute/cuda/redist";

struct Archive {
    url: &'static str,
    size: u64,
    sha256: &'static str,
    files: &'static [&'static str],
}

const ARCHIVES: &[Archive] = &[
    Archive {
        url: "cuda_cudart/windows-x86_64/cuda_cudart-windows-x86_64-12.8.90-archive.zip",
        size: 3_037_735,
        sha256: "4a39058fd8519444a81cfc7ae055d136f48d1a31ffa41ae255b35b2edd61e13b",
        files: &["cudart64_12.dll"],
    },
    Archive {
        url: "libcublas/windows-x86_64/libcublas-windows-x86_64-12.8.4.1-archive.zip",
        size: 563_660_944,
        sha256: "57a470112cec7e112c95253dde8b3c7184d795dbd92b0bde77a4cb7f8c94c8aa",
        files: &["cublas64_12.dll", "cublasLt64_12.dll"],
    },
];

pub const LICENSE_URL: &str = "https://docs.nvidia.com/cuda/eula/index.html";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CudaStatus {
    pub bundled: bool,
    pub installed: bool,
    pub download_size: u64,
    pub installed_size: u64,
    pub license_url: &'static str,
}

pub fn runtime_dir(local_data: &Path) -> PathBuf {
    local_data.join("cuda").join(CUDA_VERSION)
}

fn all_files() -> impl Iterator<Item = &'static str> {
    ARCHIVES.iter().flat_map(|a| a.files.iter().copied())
}

pub fn status(cuda_dll: &Path, runtime: &Path) -> CudaStatus {
    let installed = runtime.join("READY").exists() && all_files().all(|f| runtime.join(f).exists());
    let installed_size = if installed { all_files().filter_map(|f| fs::metadata(runtime.join(f)).ok()).map(|m| m.len()).sum() } else { 0 };
    CudaStatus {
        bundled: cuda_dll.exists(),
        installed,
        download_size: ARCHIVES.iter().map(|a| a.size).sum(),
        installed_size,
        license_url: LICENSE_URL,
    }
}

pub fn download(runtime: &Path, emit: &Emit, jobs: &Jobs, job_id: &str) -> Result<(), String> {
    let job = jobs.start(job_id);
    let r = download_inner(runtime, emit, &|| job.is_cancelled(), job_id);
    jobs.finish(job_id);
    r
}

fn download_inner(runtime: &Path, emit: &Emit, cancel: &dyn Fn() -> bool, job_id: &str) -> Result<(), String> {
    fs::create_dir_all(runtime).map_err(|e| format!("Couldn't create the CUDA folder: {} ({e})", runtime.display()))?;
    let _ = fs::remove_file(runtime.join("READY"));
    let total: u64 = ARCHIVES.iter().map(|a| a.size).sum();
    let mut before = 0u64;
    for a in ARCHIVES {
        let zip_path = runtime.join(a.url.rsplit('/').next().unwrap());
        let done = a.files.iter().all(|f| runtime.join(f).exists());
        if !done {
            let base = before;
            let report = |stage: &str, f: f64| emit(job_id, stage, (base as f64 + f * a.size as f64) / total as f64);
            if fs::metadata(&zip_path).map(|m| m.len()).ok() != Some(a.size) {
                crate::models::download_inner(&format!("{REDIST}/{}", a.url), a.size, a.sha256, &zip_path, &report, cancel)?;
            }
            emit(job_id, "unpack", 0.0);
            extract(&zip_path, a.files, runtime, cancel)?;
            let _ = fs::remove_file(&zip_path);
        }
        before += a.size;
    }
    let _ = fs::write(
        runtime.join("NVIDIA-LICENSE.txt"),
        format!("cudart64_12.dll, cublas64_12.dll, and cublasLt64_12.dll in this folder are redistributable files from NVIDIA CUDA Toolkit {CUDA_VERSION},\ndownloaded from NVIDIA ({REDIST}).\nNVIDIA CUDA Toolkit EULA: {LICENSE_URL}\n"),
    );
    fs::write(runtime.join("READY"), CUDA_VERSION).map_err(|e| e.to_string())?;
    emit(job_id, "unpack", 1.0);
    Ok(())
}

fn extract(zip_path: &Path, files: &[&str], out: &Path, cancel: &dyn Fn() -> bool) -> Result<(), String> {
    let f = fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(f).map_err(|e| format!("Couldn't open the CUDA download. Please download again. ({e})"))?;
    for name in files {
        let idx = (0..z.len())
            .find(|&i| z.name_for_index(i).is_some_and(|n| n.is_ok_and(|n| n.ends_with(&format!("/bin/{name}")))))
            .ok_or_else(|| format!("{name} is missing from the CUDA download."))?;
        let mut entry = z.by_index(idx).map_err(|e| e.to_string())?;
        let part = out.join(format!("{name}.part"));
        let mut w = fs::File::create(&part).map_err(|e| format!("Couldn't write CUDA files. Check disk space. ({e})"))?;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            if cancel() {
                drop(w);
                let _ = fs::remove_file(&part);
                return Err(CANCELLED.into());
            }
            let n = entry.read(&mut buf).map_err(|e| format!("The CUDA download is damaged. Please download again. ({e})"))?;
            if n == 0 {
                break;
            }
            std::io::Write::write_all(&mut w, &buf[..n]).map_err(|e| format!("Couldn't write CUDA files. Check disk space. ({e})"))?;
        }
        drop(w);
        fs::rename(&part, out.join(name)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn remove(runtime: &Path) -> Result<(), String> {
    match fs::remove_dir_all(runtime) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete CUDA files. Try again after transcription finishes. ({e})")),
    }
}

pub fn env(cuda_dll: &Path, runtime: &Path) -> Vec<(String, String)> {
    let sep = if cfg!(windows) { ";" } else { ":" };
    let path = std::env::var("PATH").unwrap_or_default();
    vec![
        ("GGML_BACKEND_PATH".into(), cuda_dll.to_string_lossy().into_owned()),
        ("PATH".into(), format!("{}{sep}{path}", runtime.display())),
        ("GGML_VK_VISIBLE_DEVICES".into(), " ".into()),
        ("CUDA_DEVICE_ORDER".into(), "PCI_BUS_ID".into()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn extracts_bin_files_and_reports_status() {
        let dir = std::env::temp_dir().join(format!("scenescribe-cuda-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let zp = dir.join("a.zip");
        let mut zw = zip::ZipWriter::new(fs::File::create(&zp).unwrap());
        let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zw.start_file("pkg/LICENSE", opt).unwrap();
        zw.write_all(b"license").unwrap();
        zw.start_file("pkg/bin/cudart64_12.dll", opt).unwrap();
        zw.write_all(&vec![7u8; 100_000]).unwrap();
        zw.finish().unwrap();
        let rt = dir.join("rt");
        fs::create_dir_all(&rt).unwrap();
        extract(&zp, &["cudart64_12.dll"], &rt, &|| false).unwrap();
        assert_eq!(fs::read(rt.join("cudart64_12.dll")).unwrap().len(), 100_000);
        assert!(extract(&zp, &["없는.dll"], &rt, &|| false).is_err());
        assert_eq!(extract(&zp, &["cudart64_12.dll"], &rt, &|| true).unwrap_err(), CANCELLED);
        let st = status(&dir.join("ggml-cuda.dll"), &rt);
        assert!(!st.bundled && !st.installed);
        assert!(st.download_size > 500_000_000);
        let e = env(Path::new("/x/ggml-cuda.dll"), &rt);
        assert!(e.iter().any(|(k, v)| k == "PATH" && v.starts_with(&rt.display().to_string())));
        remove(&rt).unwrap();
        assert!(!rt.exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn downloads_cudart_from_nvidia() {
        if std::env::var("SCENESCRIBE_TEST_DOWNLOAD").is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("scenescribe-cuda-dl-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let a = &ARCHIVES[0];
        let zp = dir.join("cudart.zip");
        crate::models::download_inner(&format!("{REDIST}/{}", a.url), a.size, a.sha256, &zp, &|_, _| {}, &|| false).unwrap();
        extract(&zp, a.files, &dir, &|| false).unwrap();
        assert!(fs::metadata(dir.join("cudart64_12.dll")).unwrap().len() > 100_000);
        let _ = fs::remove_dir_all(dir);
    }
}
