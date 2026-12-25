use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct Engine {
    pub dir: PathBuf,
    pub sherpa_dir: PathBuf,
    pub cuda_dll: PathBuf,
    pub cuda_runtime: PathBuf,
}

impl Engine {
    fn exe(&self, name: &str) -> PathBuf {
        self.dir.join(if cfg!(windows) { format!("{name}.exe") } else { name.to_string() })
    }
    pub fn cli(&self) -> PathBuf {
        self.exe("whisper-cli")
    }
    pub fn vad(&self) -> PathBuf {
        self.exe("whisper-vad-speech-segments")
    }
    pub fn offline(&self) -> PathBuf {
        self.sherpa_dir.join(if cfg!(windows) { "sherpa-onnx-offline.exe" } else { "sherpa-onnx-offline" })
    }
    pub fn check(&self) -> Result<(), String> {
        if self.cli().exists() && self.vad().exists() {
            Ok(())
        } else {
            Err(format!("Transcription engine (whisper) not found: {}\nPlease reinstall the app.", self.dir.display()))
        }
    }
}
