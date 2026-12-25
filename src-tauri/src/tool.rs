use crate::jobs::{JobHandle, CANCELLED};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, Stdio};

#[allow(unused_mut)]
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    c
}

pub(crate) fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8)
}

pub(crate) fn run_tool_in(job: &JobHandle, exe: &Path, args: &[String], env: &[(String, String)], cwd: Option<&Path>, mut on_line: impl FnMut(&str)) -> Result<(String, String, bool), String> {
    if job.is_cancelled() {
        return Err(CANCELLED.into());
    }
    let mut cmd = command(exe);
    if let Some(d) = cwd {
        cmd.current_dir(d);
    }
    let mut child = cmd
        .args(args)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't run the transcription engine: {} ({e})", exe.display()))?;
    let mut stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    job.set_child(child);
    let out_thread = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = stdout.read_to_end(&mut s);
        String::from_utf8_lossy(&s).into_owned()
    });
    let mut err_all = String::new();
    for line in BufReader::new(stderr).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line).into_owned();
        on_line(&line);
        if !line.contains("progress =") {
            err_all.push_str(&line);
            err_all.push('\n');
        }
    }
    let status = job.wait_child();
    let out = out_thread.join().unwrap_or_default();
    if job.is_cancelled() {
        return Err(CANCELLED.into());
    }
    Ok((out, err_all, status.map(|s| s.success()).unwrap_or(false)))
}

pub(crate) fn tail(s: &str, n: usize) -> String {
    let v: Vec<&str> = s.lines().filter(|l| !l.trim().is_empty()).collect();
    v[v.len().saturating_sub(n)..].join("\n")
}
