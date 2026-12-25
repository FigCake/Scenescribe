use std::collections::HashMap;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Jobs {
    map: Mutex<HashMap<String, Arc<JobHandle>>>,
}

#[derive(Default)]
pub struct JobHandle {
    child: Mutex<Option<Child>>,
    cancelled: AtomicBool,
}

impl Jobs {
    pub fn start(&self, id: &str) -> Arc<JobHandle> {
        let h = Arc::new(JobHandle::default());
        self.map.lock().unwrap().insert(id.to_string(), h.clone());
        keep_awake(true);
        h
    }
    pub fn finish(&self, id: &str) {
        let mut map = self.map.lock().unwrap();
        map.remove(id);
        keep_awake(!map.is_empty());
    }
    pub fn is_idle(&self) -> bool {
        self.map.lock().unwrap().is_empty()
    }
    pub fn cancel(&self, id: &str) {
        if let Some(h) = self.map.lock().unwrap().get(id) {
            h.cancelled.store(true, Ordering::SeqCst);
            if let Some(c) = h.child.lock().unwrap().as_mut() {
                let _ = c.kill();
            }
        }
    }
}

pub const CANCELLED: &str = "CANCELLED";

#[cfg(windows)]
fn keep_awake(on: bool) {
    use std::sync::{Condvar, Once};
    use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
    static WANT: Mutex<bool> = Mutex::new(false);
    static CHANGED: Condvar = Condvar::new();
    static KEEPER: Once = Once::new();
    *WANT.lock().unwrap() = on;
    CHANGED.notify_all();
    KEEPER.call_once(|| {
        std::thread::spawn(|| {
            let mut want = WANT.lock().unwrap();
            loop {
                let now = *want;
                unsafe { SetThreadExecutionState(if now { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
                while *want == now {
                    want = CHANGED.wait(want).unwrap();
                }
            }
        });
    });
}

#[cfg(not(windows))]
fn keep_awake(_on: bool) {}

#[cfg(windows)]
fn die_with_app(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    static JOB: OnceLock<usize> = OnceLock::new();
    let job = *JOB.get_or_init(|| unsafe {
        let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if h.is_null() {
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(h, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of_val(&info) as u32);
        h as usize
    });
    if job != 0 {
        unsafe { AssignProcessToJobObject(job as _, child.as_raw_handle() as _) };
    }
}

#[cfg(not(windows))]
fn die_with_app(_child: &Child) {}

impl JobHandle {
    pub fn set_child(&self, child: Child) {
        die_with_app(&child);
        *self.child.lock().unwrap() = Some(child);
        if self.is_cancelled() {
            if let Some(c) = self.child.lock().unwrap().as_mut() {
                let _ = c.kill();
            }
        }
    }
    pub fn wait_child(&self) -> Option<std::process::ExitStatus> {
        loop {
            {
                let mut g = self.child.lock().unwrap();
                match g.as_mut()?.try_wait() {
                    Ok(Some(st)) => {
                        *g = None;
                        return Some(st);
                    }
                    Ok(None) => {}
                    Err(_) => {
                        *g = None;
                        return None;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
    pub(crate) fn check(&self) -> Result<(), String> {
        if self.is_cancelled() {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
}

pub type Emit = Arc<dyn Fn(&str, &str, f64) + Send + Sync>;

pub(crate) struct Progress<'a> {
    pub(crate) emit: &'a Emit,
    pub(crate) job_id: &'a str,
    pub(crate) last: Instant,
}
impl Progress<'_> {
    pub(crate) fn send(&mut self, stage: &str, f: f64, force: bool) {
        if force || self.last.elapsed() >= Duration::from_millis(250) {
            self.last = Instant::now();
            (self.emit)(self.job_id, stage, f.clamp(0.0, 1.0));
        }
    }
}
