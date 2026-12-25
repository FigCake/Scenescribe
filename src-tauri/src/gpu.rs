use crate::tool;
use crate::wav;
use crate::winpath;
use crate::engine::Engine;
use crate::wav::Wav;
use serde::Serialize;
use std::path::Path;
use std::process::Stdio;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    pub name: String,
    pub vendor: String,
    pub vram_mb: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GpuDevice {
    pub index: u32,
    pub name: String,
    pub integrated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CudaDevice {
    pub index: u32,
    pub name: String,
    pub vram_mb: u64,
    pub compute_cap: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuReport {
    pub adapters: Vec<Adapter>,
    pub devices: Vec<GpuDevice>,
    pub cuda: Vec<CudaDevice>,
    pub note: Option<String>,
}

pub fn vendor_of(name: &str) -> String {
    let n = name.to_lowercase();
    if n.contains("nvidia") || n.contains("geforce") || n.contains("quadro") || n.contains("rtx") {
        "nvidia"
    } else if n.contains("amd") || n.contains("radeon") || n.contains("ati ") {
        "amd"
    } else if n.contains("intel") || n.contains("arc") || n.contains("iris") || n.contains("uhd") {
        "intel"
    } else if n.contains("apple") {
        "apple"
    } else {
        "other"
    }
    .into()
}

pub fn parse_vulkan_devices(text: &str) -> Vec<GpuDevice> {
    let mut v = Vec::new();
    for line in text.lines() {
        let Some(rest) = line.split("ggml_vulkan:").nth(1) else { continue };
        let rest = rest.trim();
        let Some((num, tail)) = rest.split_once(" = ") else { continue };
        let Ok(index) = num.trim().parse::<u32>() else { continue };
        let name_part = tail.split(" | ").next().unwrap_or(tail);
        let name = match name_part.rfind(" (") {
            Some(i) if name_part.ends_with(')') => &name_part[..i],
            _ => name_part,
        }
        .trim()
        .to_string();
        let integrated = tail.contains("uma: 1");
        if !v.iter().any(|d: &GpuDevice| d.index == index) {
            v.push(GpuDevice { index, name, integrated });
        }
    }
    v
}

pub fn report(engine: &Engine, vad_model: Option<&Path>, scratch: &Path) -> GpuReport {
    let mut adapters = system_adapters();
    let nvidia = nvidia_smi().unwrap_or_default();
    for d in &nvidia {
        match adapters.iter_mut().find(|a| a.name.eq_ignore_ascii_case(&d.name)) {
            Some(a) => a.vram_mb = Some(d.vram_mb),
            None => adapters.push(Adapter { vendor: vendor_of(&d.name), name: d.name.clone(), vram_mb: Some(d.vram_mb) }),
        }
    }
    let cuda = nvidia.into_iter().filter(|d| d.compute_cap >= 5.0).collect();
    let (devices, note) = match vad_model {
        Some(m) if m.exists() => probe_devices(engine, m, scratch),
        _ => (Vec::new(), Some("GPU acceleration can be checked after the speech detection model is downloaded.".into())),
    };
    GpuReport { adapters, devices, cuda, note }
}

fn probe_devices(engine: &Engine, vad_model: &Path, scratch: &Path) -> (Vec<GpuDevice>, Option<String>) {
    if engine.check().is_err() {
        return (Vec::new(), Some("Transcription engine not found.".into()));
    }
    let _ = std::fs::create_dir_all(scratch);
    let wav = scratch.join("probe.wav");
    let mut data = wav::wav_header_for(16_000);
    data.extend(std::iter::repeat_n(0u8, 32_000));
    if std::fs::write(&wav, data).is_err() || Wav::open(&wav).is_err() {
        return (Vec::new(), Some("Couldn't create a temporary file.".into()));
    }
    let out = tool::command(&engine.vad())
        .args(["-f", &winpath::arg_in(scratch, &wav), "-vm", &winpath::arg_in(scratch, vad_model), "-ug", "-np"])
        .current_dir(scratch)
        .stdin(Stdio::null())
        .output();
    let _ = std::fs::remove_file(&wav);
    match out {
        Ok(o) => {
            let text = format!("{}\n{}", String::from_utf8_lossy(&o.stderr), String::from_utf8_lossy(&o.stdout));
            let devices = parse_vulkan_devices(&text);
            let note = if devices.is_empty() {
                Some("No Vulkan-capable GPU found; using the CPU. Updating the graphics driver may help.".into())
            } else {
                None
            };
            (devices, note)
        }
        Err(e) => (Vec::new(), Some(format!("Couldn't run the transcription engine. ({e})"))),
    }
}

fn nvidia_smi() -> Option<Vec<CudaDevice>> {
    let out = tool::command(Path::new("nvidia-smi"))
        .args(["--query-gpu=name,memory.total,compute_cap", "--format=csv,noheader,nounits"])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let v = parse_nvidia_smi(&text);
    (!v.is_empty()).then_some(v)
}

pub fn parse_nvidia_smi(text: &str) -> Vec<CudaDevice> {
    text.lines()
        .enumerate()
        .filter_map(|(i, l)| {
            let (rest, cc) = l.rsplit_once(',')?;
            let (n, m) = rest.rsplit_once(',')?;
            Some(CudaDevice { index: i as u32, name: n.trim().to_string(), vram_mb: m.trim().parse().ok()?, compute_cap: cc.trim().parse().unwrap_or(0.0) })
        })
        .collect()
}

#[cfg(windows)]
fn system_adapters() -> Vec<Adapter> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    const CLASS: &str = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    let mut v = Vec::new();
    let Ok(class) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(CLASS) else { return v };
    for key in class.enum_keys().flatten() {
        let Ok(k) = class.open_subkey(&key) else { continue };
        let Ok(name) = k.get_value::<String, _>("DriverDesc") else { continue };
        let lower = name.to_lowercase();
        if lower.contains("basic display") || lower.contains("basic render") || lower.contains("remote") || lower.contains("virtual") {
            continue;
        }
        let vram = k
            .get_value::<u64, _>("HardwareInformation.qwMemorySize")
            .ok()
            .or_else(|| k.get_value::<u32, _>("HardwareInformation.MemorySize").ok().map(|x| x as u64))
            .or_else(|| {
                k.get_raw_value("HardwareInformation.MemorySize").ok().and_then(|r| {
                    let b = r.bytes;
                    (b.len() >= 4).then(|| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as u64)
                })
            })
            .map(|b| b / (1024 * 1024));
        if !v.iter().any(|a: &Adapter| a.name == name) {
            v.push(Adapter { vendor: vendor_of(&name), name, vram_mb: vram });
        }
    }
    v
}

#[cfg(not(windows))]
fn system_adapters() -> Vec<Adapter> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vulkan_lines() {
        let t = "load_backend: loaded Vulkan backend\nggml_vulkan: Found 2 Vulkan devices:\nggml_vulkan: 0 = NVIDIA GeForce RTX 3060 (NVIDIA) | uma: 0 | fp16: 1 | bf16: 0 | warp size: 32\nggml_vulkan: 1 = Intel(R) Arc(TM) Graphics (Intel Corporation) | uma: 1 | fp16: 1\n";
        let d = parse_vulkan_devices(t);
        assert_eq!(d.len(), 2);
        assert_eq!(d[0], GpuDevice { index: 0, name: "NVIDIA GeForce RTX 3060".into(), integrated: false });
        assert_eq!(d[1].name, "Intel(R) Arc(TM) Graphics");
        assert!(d[1].integrated);
        assert_eq!(vendor_of(&d[1].name), "intel");
        assert_eq!(vendor_of("AMD Radeon RX 6600"), "amd");
    }

    #[test]
    fn parses_nvidia_smi() {
        let d = parse_nvidia_smi("NVIDIA GeForce RTX 3060, 12288, 8.6\nQuadro K2200, 4096, 5.0\nbad line\n");
        assert_eq!(d.len(), 2);
        assert_eq!(d[0], CudaDevice { index: 0, name: "NVIDIA GeForce RTX 3060".into(), vram_mb: 12288, compute_cap: 8.6 });
        assert_eq!(d[1].index, 1);
        assert_eq!(parse_nvidia_smi("Tesla X, [N/A], 9.0\nTesla Y, 8192, 9.0\n")[0].index, 1);
    }
}
