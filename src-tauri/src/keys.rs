use crate::gcp::{self, Credential};

const KEYRING_SERVICE: &str = "com.scenescribe";

fn account(provider: &str) -> String {
    format!("llm:{provider}")
}

fn entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &account(provider)).map_err(|e| format!("Couldn't open secure storage. ({e})"))
}

pub fn set_key(provider: &str, key: &str) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return delete_key(provider);
    }
    entry(provider)?.set_password(key).map_err(|e| format!("Couldn't save the API key. ({e})"))
}

pub fn has_key(provider: &str) -> bool {
    if provider == "vertex" {
        return vertex_credential().is_ok();
    }
    get_key(provider).is_some()
}

pub fn set_vertex(text: &str) -> Result<gcp::CredentialInfo, String> {
    let cred = Credential::parse(text)?;
    entry("vertex")?.set_secret(&cred.encode()).map_err(|e| format!("Couldn't save the Vertex AI key. ({e})"))?;
    gcp::forget_token();
    Ok(cred.info())
}

pub fn vertex_info() -> Option<gcp::CredentialInfo> {
    vertex_credential().ok().map(|c| c.info())
}

pub(crate) fn vertex_credential() -> Result<Credential, String> {
    let stored = entry("vertex").ok().and_then(|e| e.get_secret().ok()).and_then(|b| Credential::decode(&b));
    let env = || {
        let v = std::env::var("SCENESCRIBE_KEY_VERTEX").ok().filter(|k| !k.is_empty())?;
        let text = if std::path::Path::new(&v).is_file() { std::fs::read_to_string(&v).ok()? } else { v };
        Credential::parse(&text).ok()
    };
    stored.or_else(env).ok_or_else(|| "No Vertex AI key. Provide a service account key (JSON) or API key in Translation Engines.".into())
}

pub(crate) fn get_key(provider: &str) -> Option<String> {
    let stored = entry(provider).ok().and_then(|e| e.get_password().ok()).filter(|k| !k.is_empty());
    stored.or_else(|| std::env::var(format!("SCENESCRIBE_KEY_{}", provider.to_uppercase())).ok().filter(|k| !k.is_empty()))
}

pub fn delete_key(provider: &str) -> Result<(), String> {
    if provider == "vertex" {
        gcp::forget_token();
    }
    match entry(provider)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Couldn't delete the API key. ({e})")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_keys_in_os_keyring() {
        let p = format!("test-{}", std::process::id());
        if set_key(&p, "sk-test").is_err() {
            eprintln!("secure storage unavailable, skipped");
            return;
        }
        assert!(has_key(&p));
        assert_eq!(get_key(&p).as_deref(), Some("sk-test"));
        delete_key(&p).unwrap();
        assert!(!has_key(&p));
        delete_key(&p).unwrap();
    }
}
