use crate::wav;
use std::ffi::{c_char, c_void, CString};
use std::path::Path;
use super::cluster::normalize;

#[repr(C)]
pub(super) struct ExtractorConfig {
    model: *const c_char,
    num_threads: i32,
    debug: i32,
    provider: *const c_char,
}

pub(super) type CreateExtractor = unsafe extern "C" fn(*const ExtractorConfig) -> *const c_void;

pub(super) type DestroyExtractor = unsafe extern "C" fn(*const c_void);

pub(super) type ExtractorDim = unsafe extern "C" fn(*const c_void) -> i32;

pub(super) type CreateStream = unsafe extern "C" fn(*const c_void) -> *const c_void;

pub(super) type DestroyStream = unsafe extern "C" fn(*const c_void);

pub(super) type AcceptWaveform = unsafe extern "C" fn(*const c_void, i32, *const f32, i32);

pub(super) type InputFinished = unsafe extern "C" fn(*const c_void);

pub(super) type IsReady = unsafe extern "C" fn(*const c_void, *const c_void) -> i32;

pub(super) type Compute = unsafe extern "C" fn(*const c_void, *const c_void) -> *const f32;

pub(super) type DestroyEmbedding = unsafe extern "C" fn(*const f32);

pub struct Sherpa {
    create_extractor: CreateExtractor,
    destroy_extractor: DestroyExtractor,
    dim: ExtractorDim,
    create_stream: CreateStream,
    destroy_stream: DestroyStream,
    accept: AcceptWaveform,
    finished: InputFinished,
    is_ready: IsReady,
    compute: Compute,
    destroy_embedding: DestroyEmbedding,
    _lib: libloading::Library,
    _ort: libloading::Library,
}

pub(super) fn lib_names() -> (&'static str, &'static str) {
    if cfg!(windows) {
        ("onnxruntime.dll", "sherpa-onnx-c-api.dll")
    } else if cfg!(target_os = "macos") {
        ("libonnxruntime.dylib", "libsherpa-onnx-c-api.dylib")
    } else {
        ("libonnxruntime.so", "libsherpa-onnx-c-api.so")
    }
}

#[cfg(windows)]
pub(super) fn open_lib(path: &Path) -> Result<libloading::Library, libloading::Error> {
    use libloading::os::windows::{Library, LOAD_WITH_ALTERED_SEARCH_PATH};
    unsafe { Library::load_with_flags(path, LOAD_WITH_ALTERED_SEARCH_PATH).map(Into::into) }
}

#[cfg(not(windows))]
pub(super) fn open_lib(path: &Path) -> Result<libloading::Library, libloading::Error> {
    unsafe { libloading::Library::new(path) }
}

pub(super) static LOADED: std::sync::OnceLock<Sherpa> = std::sync::OnceLock::new();

impl Sherpa {
    pub fn get(dir: &Path) -> Result<&'static Sherpa, String> {
        if let Some(s) = LOADED.get() {
            return Ok(s);
        }
        let s = Sherpa::load(dir)?;
        Ok(LOADED.get_or_init(|| s))
    }

    fn load(dir: &Path) -> Result<Self, String> {
        let (ort_name, api_name) = lib_names();
        let missing = || format!("Voice detection engine (sherpa-onnx) not found: {}\nPlease reinstall the app.", dir.display());
        if !dir.join(api_name).exists() || !dir.join(ort_name).exists() {
            return Err(missing());
        }
        let fail = |e: libloading::Error| format!("Couldn't load the voice detection engine. ({e})");
        let ort = open_lib(&dir.join(ort_name)).map_err(fail)?;
        let lib = open_lib(&dir.join(api_name)).map_err(fail)?;
        unsafe {
            macro_rules! sym {
                ($name:literal) => {
                    *lib.get(concat!($name, "\0").as_bytes()).map_err(fail)?
                };
            }
            Ok(Sherpa {
                create_extractor: sym!("SherpaOnnxCreateSpeakerEmbeddingExtractor"),
                destroy_extractor: sym!("SherpaOnnxDestroySpeakerEmbeddingExtractor"),
                dim: sym!("SherpaOnnxSpeakerEmbeddingExtractorDim"),
                create_stream: sym!("SherpaOnnxSpeakerEmbeddingExtractorCreateStream"),
                destroy_stream: sym!("SherpaOnnxDestroyOnlineStream"),
                accept: sym!("SherpaOnnxOnlineStreamAcceptWaveform"),
                finished: sym!("SherpaOnnxOnlineStreamInputFinished"),
                is_ready: sym!("SherpaOnnxSpeakerEmbeddingExtractorIsReady"),
                compute: sym!("SherpaOnnxSpeakerEmbeddingExtractorComputeEmbedding"),
                destroy_embedding: sym!("SherpaOnnxSpeakerEmbeddingExtractorDestroyEmbedding"),
                _lib: lib,
                _ort: ort,
            })
        }
    }
}

pub struct Extractor<'a> {
    api: &'a Sherpa,
    ptr: *const c_void,
    pub dim: usize,
}

impl<'a> Extractor<'a> {
    pub fn new(api: &'a Sherpa, model: &Path, threads: usize) -> Result<Self, String> {
        let model_c = CString::new(crate::winpath::c_bytes(model)).map_err(|e| e.to_string())?;
        let provider = CString::new("cpu").unwrap();
        let cfg = ExtractorConfig { model: model_c.as_ptr(), num_threads: threads as i32, debug: 0, provider: provider.as_ptr() };
        let ptr = unsafe { (api.create_extractor)(&cfg) };
        if ptr.is_null() {
            return Err(format!("Couldn't open the voice model: {}\nPlease download it again.", model.display()));
        }
        let dim = unsafe { (api.dim)(ptr) }.max(0) as usize;
        Ok(Extractor { api, ptr, dim })
    }

    pub fn embed(&self, samples: &[f32]) -> Option<Vec<f32>> {
        if samples.is_empty() {
            return None;
        }
        unsafe {
            let s = (self.api.create_stream)(self.ptr);
            if s.is_null() {
                return None;
            }
            (self.api.accept)(s, wav::SAMPLE_RATE as i32, samples.as_ptr(), samples.len() as i32);
            (self.api.finished)(s);
            let mut out = None;
            if (self.api.is_ready)(self.ptr, s) != 0 {
                let v = (self.api.compute)(self.ptr, s);
                if !v.is_null() {
                    let mut e = std::slice::from_raw_parts(v, self.dim).to_vec();
                    (self.api.destroy_embedding)(v);
                    if normalize(&mut e) {
                        out = Some(e);
                    }
                }
            }
            (self.api.destroy_stream)(s);
            out
        }
    }
}

impl Drop for Extractor<'_> {
    fn drop(&mut self) {
        unsafe { (self.api.destroy_extractor)(self.ptr) }
    }
}
