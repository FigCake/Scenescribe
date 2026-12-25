use super::{net_message, EngineConfig};
use crate::gcp::{self, Credential};
use crate::http::{get, post_form};
use crate::keys::vertex_credential;
use serde_json::Value;

pub(super) type Target = (String, Vec<(&'static str, String)>);

pub(super) fn vertex_target(cfg: &EngineConfig, publisher: &str, method: &str) -> Result<Target, String> {
    let model = cfg.model.trim().trim_start_matches("models/");
    match vertex_credential()? {
        Credential::ServiceAccount { account, der } => {
            let token = gcp::access_token(&account, &der, post_form).map_err(|e| net_message(&e))?;
            let loc = gcp::location(&cfg.location);
            let url = format!("https://{}/v1/projects/{}/locations/{loc}/publishers/{publisher}/models/{model}:{method}", gcp::host(&loc), account.project);
            Ok((url, vec![("authorization", format!("Bearer {token}"))]))
        }
        Credential::ApiKey(key) => {
            if publisher != "google" {
                return Err("Vertex AI API keys (express mode) support Gemini only. Use a service account key (JSON) for Claude.".into());
            }
            Ok((format!("https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:{method}"), vec![("x-goog-api-key", key)]))
        }
    }
}

pub(super) fn vertex_models(cfg: &EngineConfig) -> Result<Vec<String>, String> {
    let Credential::ServiceAccount { account, der } = vertex_credential()? else {
        return Ok(vec![]);
    };
    let token = gcp::access_token(&account, &der, post_form).map_err(|e| net_message(&e))?;
    let host = gcp::host(&gcp::location(&cfg.location));
    let mut out = Vec::new();
    for (publisher, prefix) in [("google", "gemini"), ("anthropic", "claude")] {
        let headers = [("authorization", format!("Bearer {token}")), ("x-goog-user-project", account.project.clone())];
        let Ok(http) = get(&format!("https://{host}/v1beta1/publishers/{publisher}/models?pageSize=200"), &headers) else { continue };
        if http.status != 200 {
            continue;
        }
        let v: Value = serde_json::from_str(&http.body).unwrap_or(Value::Null);
        out.extend(
            v["publisherModels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|m| m["name"].as_str())
                .map(|n| n.rsplit('/').next().unwrap_or(n).to_string())
                .filter(|n| n.starts_with(prefix)),
        );
    }
    out.sort();
    out.dedup();
    Ok(out)
}
