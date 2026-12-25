use crate::jobs::{JobHandle, CANCELLED};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

pub(crate) fn agent() -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig};
    ureq::Agent::config_builder()
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_global(Some(Duration::from_secs(600)))
        .user_agent("scenescribe")
        .build()
        .new_agent()
}

pub(crate) struct Http {
    pub status: u16,
    pub body: String,
    pub retry_after: Option<u64>,
}

pub(crate) fn post(url: &str, headers: &[(&str, String)], body: &Value) -> Result<Http, String> {
    let mut req = agent().post(url).header("content-type", "application/json");
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    let resp = req.send(body.to_string()).map_err(|e| net_error(&e))?;
    read(resp)
}

pub(crate) fn post_form(url: &str, body: &str) -> Result<(u16, String), String> {
    let resp = agent().post(url).header("content-type", "application/x-www-form-urlencoded").send(body).map_err(|e| net_error(&e))?;
    let h = read(resp)?;
    Ok((h.status, h.body))
}

pub(crate) fn get(url: &str, headers: &[(&str, String)]) -> Result<Http, String> {
    let mut req = agent().get(url);
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    let resp = req.call().map_err(|e| net_error(&e))?;
    read(resp)
}

pub(crate) fn net_error(e: &ureq::Error) -> String {
    use ureq::{Error, Timeout};
    let before_send = matches!(
        e,
        Error::HostNotFound | Error::ConnectionFailed | Error::Tls(_) | Error::BadUri(_) | Error::InvalidProxyUrl | Error::Timeout(Timeout::Resolve | Timeout::Connect | Timeout::SendRequest | Timeout::SendBody | Timeout::Await100)
    );
    if before_send {
        format!("NET:{e}")
    } else {
        format!("SENT:{e}")
    }
}

pub(crate) fn plain(e: &str) -> &str {
    e.strip_prefix("NET:").or_else(|| e.strip_prefix("SENT:")).unwrap_or(e)
}

pub(crate) fn read(resp: ureq::http::Response<ureq::Body>) -> Result<Http, String> {
    let status = resp.status().as_u16();
    let retry_after = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    let body = resp.into_body().read_to_string().map_err(|e| format!("SENT:{e}"))?;
    Ok(Http { status, body, retry_after })
}

pub(crate) fn retrying<T: Send + 'static>(job: &JobHandle, what: &str, f: impl Fn(&AtomicBool) -> Result<T, String> + Send + Sync + 'static) -> Result<T, String> {
    let f = std::sync::Arc::new(f);
    let stop = std::sync::Arc::new(AtomicBool::new(false));
    let mut attempt = 0u32;
    loop {
        attempt += 1;
        let (tx, rx) = std::sync::mpsc::channel();
        let (g, s) = (f.clone(), stop.clone());
        std::thread::spawn(move || {
            let _ = tx.send(g(&s));
        });
        let res = loop {
            if job.is_cancelled() {
                stop.store(true, Ordering::SeqCst);
                return Err(CANCELLED.to_string());
            }
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(r) => break r,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => break Err("The request was interrupted.".into()),
            }
        };
        let retry = match &res {
            Err(e) if e.starts_with("RETRY:") => e.split(':').nth(1).and_then(|s| s.parse::<u64>().ok()).or(Some(0)),
            Err(e) if e.starts_with("NET:") => Some(0),
            _ => None,
        };
        match (retry, attempt) {
            (Some(after), n) if n < 6 => {
                let wait = if after > 0 { after.min(120) } else { 1u64 << (n - 1) };
                for _ in 0..(wait * 5) {
                    if job.is_cancelled() {
                        stop.store(true, Ordering::SeqCst);
                        return Err(CANCELLED.to_string());
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
            _ => {
                return res.map_err(|e| {
                    if let Some(rest) = e.strip_prefix("RETRY:") {
                        rest.split_once(':').map(|x| x.1).unwrap_or(rest).to_string()
                    } else if let Some(rest) = e.strip_prefix("NET:") {
                        format!("Couldn't connect to {what}. Check your internet connection.\n({rest})")
                    } else if let Some(rest) = e.strip_prefix("SENT:") {
                        format!("The connection to {what} was lost after the request was sent. It may have been processed and charged, so it was not sent again. Try again if needed.\n({rest})")
                    } else {
                        e
                    }
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;

    #[test]
    fn only_errors_before_sending_are_retryable() {
        assert!(net_error(&ureq::Error::ConnectionFailed).starts_with("NET:"));
        assert!(net_error(&ureq::Error::Timeout(ureq::Timeout::Connect)).starts_with("NET:"));
        assert!(net_error(&ureq::Error::Timeout(ureq::Timeout::RecvResponse)).starts_with("SENT:"));
        assert!(net_error(&ureq::Error::Io(std::io::Error::from(std::io::ErrorKind::ConnectionReset))).starts_with("SENT:"));
        assert_eq!(plain("SENT:reset"), "reset");
    }

    #[test]
    fn paid_request_lost_after_sending_is_not_sent_again() {
        let calls = std::sync::Arc::new(AtomicU32::new(0));
        let c = calls.clone();
        let err = retrying(&JobHandle::default(), "the engine", move |_| -> Result<(), String> {
            c.fetch_add(1, Ordering::SeqCst);
            Err("SENT:connection reset".into())
        })
        .unwrap_err();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(err.contains("not sent again"), "{err}");
    }
}
