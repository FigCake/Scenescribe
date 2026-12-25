use super::{base, need_key, parse_response, Completion, EngineConfig, Usage};
use crate::http::post;
use serde_json::{json, Value};

pub(super) fn complete(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    let key = need_key(cfg)?;
    let headers: Vec<(&str, String)> = if key.is_empty() { vec![] } else { vec![("authorization", format!("Bearer {key}"))] };
    if base(cfg).is_empty() {
        return Err("Enter an OpenAI-compatible URL (e.g. http://localhost:11434/v1).".into());
    }
    if search && cfg.provider == "openai" {
        let body = json!({
            "model": cfg.model,
            "instructions": system,
            "input": user,
            "tools": [{ "type": "web_search" }],
            "max_output_tokens": max_tokens,
        });
        return parse_response("openai-responses", &cfg.model, post(&format!("{}/responses", base(cfg)), &headers, &body)?);
    }
    let body = json!({
        "model": cfg.model,
        "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
    });
    parse_response("openai", &cfg.model, post(&format!("{}/chat/completions", base(cfg)), &headers, &body)?)
}

pub(super) fn parse_responses(v: &Value, model: &str) -> Result<Completion, String> {
    let u = |x: &Value| x.as_u64().unwrap_or(0);
    let items = v["output"].as_array().cloned().unwrap_or_default();
    let parts: Vec<&Value> = items.iter().filter(|i| i["type"] == "message").flat_map(|i| i["content"].as_array().into_iter().flatten()).collect();
    if let Some(r) = parts.iter().find(|p| p["type"] == "refusal") {
        return Err(format!("REFUSED:The engine refused the request. ({})", r["refusal"].as_str().unwrap_or("")));
    }
    Ok(Completion {
        text: parts.iter().filter(|p| p["type"] == "output_text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join(""),
        usage: Usage {
            input_tokens: u(&v["usage"]["input_tokens"]),
            output_tokens: u(&v["usage"]["output_tokens"]),
            cache_read_tokens: u(&v["usage"]["input_tokens_details"]["cached_tokens"]),
            thinking_tokens: u(&v["usage"]["output_tokens_details"]["reasoning_tokens"]),
            cache_write_tokens: 0,
            web_searches: items.iter().filter(|i| i["type"] == "web_search_call").count() as u64,
        },
        truncated: v["status"] == "incomplete",
        model: v["model"].as_str().unwrap_or(model).to_string(),
    })
}

pub(super) fn parse_chat(v: &Value, model: &str) -> Result<Completion, String> {
    let u = |x: &Value| x.as_u64().unwrap_or(0);
    let ch = &v["choices"][0];
    let finish = ch["finish_reason"].as_str().unwrap_or("");
    if finish == "content_filter" {
        return Err("REFUSED:The engine declined to translate this part (content_filter).".into());
    }
    Ok(Completion {
        text: ch["message"]["content"].as_str().unwrap_or("").to_string(),
        usage: Usage {
            input_tokens: u(&v["usage"]["prompt_tokens"]),
            output_tokens: u(&v["usage"]["completion_tokens"]),
            cache_read_tokens: u(&v["usage"]["prompt_tokens_details"]["cached_tokens"]),
            thinking_tokens: u(&v["usage"]["completion_tokens_details"]["reasoning_tokens"]),
            cache_write_tokens: 0,
            web_searches: 0,
        },
        truncated: finish == "length",
        model: v["model"].as_str().unwrap_or(model).to_string(),
    })
}
