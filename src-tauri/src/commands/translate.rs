use super::blocking;
use crate::{gcp, jobs, keys, llm, spell};
use tauri::{AppHandle, Manager};

#[tauri::command(async)]
pub fn llm_set_key(provider: String, key: String) -> Result<(), String> {
    keys::set_key(&provider, &key)
}

#[tauri::command(async)]
pub fn llm_key_status(providers: Vec<String>) -> std::collections::HashMap<String, bool> {
    providers.into_iter().map(|p| {
        let has = keys::has_key(&p);
        (p, has)
    }).collect()
}

#[tauri::command(async)]
pub fn llm_set_vertex(path: Option<String>, key: Option<String>) -> Result<gcp::CredentialInfo, String> {
    let text = match (path, key) {
        (Some(p), _) if !p.is_empty() => {
            let meta = std::fs::metadata(&p).map_err(|e| format!("Couldn't open the key file. ({e})"))?;
            if meta.len() > 64 * 1024 {
                return Err("This doesn't look like a service account key (too large).".into());
            }
            std::fs::read_to_string(&p).map_err(|e| format!("Couldn't read the key file. ({e})"))?
        }
        (_, Some(k)) => k,
        _ => return Err("Provide a key file or an API key.".into()),
    };
    keys::set_vertex(&text)
}

#[tauri::command(async)]
pub fn llm_vertex_info() -> Option<gcp::CredentialInfo> {
    keys::vertex_info()
}

#[tauri::command]
pub async fn llm_models(cfg: llm::EngineConfig) -> Result<Vec<String>, String> {
    blocking(move || llm::list_models(&cfg)).await
}

#[tauri::command]
pub async fn llm_complete(app: AppHandle, job_id: String, cfg: llm::EngineConfig, system: String, user: String, max_tokens: u32, search: Option<bool>) -> Result<llm::Completion, String> {
    blocking(move || {
        let jobs = app.state::<jobs::Jobs>();
        llm::complete(&jobs, &job_id, &cfg, &system, &user, max_tokens, search.unwrap_or(false))
    }).await
}

#[tauri::command]
pub async fn spell_check(lang: String, texts: Vec<String>) -> Result<Vec<Vec<spell::Miss>>, String> {
    blocking(move || spell::check(&lang, &texts)).await
}
