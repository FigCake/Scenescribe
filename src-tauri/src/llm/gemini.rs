use super::{need_key, parse_response, vertex::vertex_target, Completion, EngineConfig, Usage};
use crate::http::{post, Http};
use serde_json::{json, Value};

pub(super) fn complete(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    let body = gemini_body(cfg, system, user, max_tokens, search);
    let send = |body: &Value| -> Result<Http, String> {
        if cfg.provider == "vertex" {
            let (url, headers) = vertex_target(cfg, "google", "generateContent")?;
            post(&url, &headers, body)
        } else {
            let key = need_key(cfg)?;
            let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent", cfg.model.trim_start_matches("models/"));
            post(&url, &[("x-goog-api-key", key)], body)
        }
    };
    let mut http = send(&body)?;
    if rejects_thinking(&http) && !body["generationConfig"]["thinkingConfig"].is_null() {
        let mut plain = body.clone();
        plain["generationConfig"].as_object_mut().map(|g| g.remove("thinkingConfig"));
        http = send(&plain)?;
    }
    parse_response("gemini", &cfg.model, http)
}

pub(super) fn gemini_body(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Value {
    let mut gen = json!({ "maxOutputTokens": max_tokens });
    if let Some(t) = gemini_thinking(&cfg.model, &cfg.effort) {
        gen["thinkingConfig"] = t;
    }
    let mut body = json!({
        "systemInstruction": { "parts": [{ "text": system }] },
        "contents": [{ "role": "user", "parts": [{ "text": user }] }],
        "generationConfig": gen,
    });
    if search {
        body["tools"] = json!([{ "google_search": {} }]);
    }
    body
}

pub(super) fn gemini_thinking(model: &str, effort: &str) -> Option<Value> {
    if !matches!(effort, "low" | "medium" | "high") {
        return None;
    }
    let m = model.to_lowercase();
    let m = m.trim_start_matches("models/");
    let ver = m.strip_prefix("gemini-")?.split('-').next()?;
    let major: u32 = ver.split('.').next()?.parse().ok()?;
    if ver.starts_with("2.5") {
        Some(json!({ "thinkingBudget": match effort { "low" => 512, "medium" => 2048, _ => 8192 } }))
    } else if major >= 3 {
        Some(json!({ "thinkingLevel": effort }))
    } else {
        None
    }
}

pub(super) fn rejects_thinking(http: &Http) -> bool {
    http.status == 400 && http.body.to_lowercase().contains("thinking")
}

pub(super) fn parse(v: &Value, model: &str) -> Result<Completion, String> {
    let u = |x: &Value| x.as_u64().unwrap_or(0);
    let cand = &v["candidates"][0];
    let finish = cand["finishReason"].as_str().unwrap_or("");
    if matches!(finish, "SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "RECITATION") || v["promptFeedback"]["blockReason"].is_string() {
        return Err(format!("REFUSED:The engine declined to translate this part ({}).", if finish.is_empty() { v["promptFeedback"]["blockReason"].as_str().unwrap_or("") } else { finish }));
    }
    let text = cand["content"]["parts"].as_array().map(|a| a.iter().filter(|p| p["thought"] != true).filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("")).unwrap_or_default();
    Ok(Completion {
        text,
        usage: Usage {
            input_tokens: u(&v["usageMetadata"]["promptTokenCount"]),
            output_tokens: u(&v["usageMetadata"]["candidatesTokenCount"]) + u(&v["usageMetadata"]["thoughtsTokenCount"]),
            cache_read_tokens: u(&v["usageMetadata"]["cachedContentTokenCount"]),
            thinking_tokens: u(&v["usageMetadata"]["thoughtsTokenCount"]),
            cache_write_tokens: 0,
            web_searches: cand["groundingMetadata"]["webSearchQueries"].as_array().map(|a| a.len() as u64).unwrap_or(0),
        },
        truncated: finish == "MAX_TOKENS",
        model: model.to_string(),
    })
}
