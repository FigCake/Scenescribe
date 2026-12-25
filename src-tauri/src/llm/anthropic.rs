use super::{need_key, parse_response, vertex::vertex_target, Completion, EngineConfig, Usage};
use crate::http::{post, Http};
use serde_json::{json, Value};

pub(super) const ANTHROPIC_VERSION: &str = "2026-10-21";

pub(super) fn complete(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    let key = need_key(cfg)?;
    let mut headers = vec![("x-api-key", key), ("anthropic-version", ANTHROPIC_VERSION.to_string())];
    let mut body = anthropic_body(cfg, system, max_tokens, search, false);
    body["model"] = json!(cfg.model);
    if supports_fallbacks(&cfg.model) {
        body["fallbacks"] = json!("default");
        headers.push(("anthropic-beta", "server-side-fallback-2026-07-01".into()));
    }
    anthropic_rounds(&cfg.model, body, user, |b| post("https://api.anthropic.com/v1/messages", &headers, b))
}

pub(super) fn complete_vertex(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    let (url, headers) = vertex_target(cfg, "anthropic", "rawPredict")?;
    let mut body = anthropic_body(cfg, system, max_tokens, search, true);
    body["anthropic_version"] = json!("vertex-2023-10-16");
    anthropic_rounds(&cfg.model, body, user, |b| post(&url, &headers, b))
}

pub(super) fn is_claude(model: &str) -> bool {
    model.trim().starts_with("claude")
}

pub(super) fn web_search_tool(model: &str, vertex: bool) -> Value {
    let dynamic = !vertex && ["claude-fable", "claude-mythos", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-5", "claude-sonnet-4-6"].iter().any(|p| model.starts_with(p));
    json!({ "type": if dynamic { "web_search_20260209" } else { "web_search_20250305" }, "name": "web_search", "max_uses": 8 })
}

pub(super) fn supports_effort(model: &str) -> bool {
    let m = model.trim();
    let old = ["claude-3", "claude-haiku-4", "claude-sonnet-4-5", "claude-sonnet-4-2", "claude-sonnet-4-0", "claude-sonnet-4@", "claude-opus-4-1", "claude-opus-4-0", "claude-opus-4-2", "claude-opus-4@"];
    !(old.iter().any(|p| m.starts_with(p)) || m == "claude-sonnet-4" || m == "claude-opus-4")
}

pub(super) fn supports_fallbacks(model: &str) -> bool {
    ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-mythos-5-2", "claude-mythos-5-1"].contains(&model)
}

pub(super) fn anthropic_body(cfg: &EngineConfig, system: &str, max_tokens: u32, search: bool, vertex: bool) -> Value {
    let mut body = json!({
        "max_tokens": max_tokens,
        "system": [{ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } }],
    });
    if matches!(cfg.effort.as_str(), "low" | "medium" | "high") && supports_effort(&cfg.model) {
        body["output_config"] = json!({ "effort": cfg.effort });
    }
    if search {
        body["tools"] = json!([web_search_tool(&cfg.model, vertex)]);
    }
    body
}

pub(super) fn anthropic_rounds(model: &str, mut body: Value, user: &str, send: impl Fn(&Value) -> Result<Http, String>) -> Result<Completion, String> {
    let mut messages = vec![json!({ "role": "user", "content": user })];
    let mut total = Usage::default();
    for round in 0..4 {
        body["messages"] = json!(messages);
        let http = send(&body)?;
        let paused = http.status == 200 && serde_json::from_str::<Value>(&http.body).map(|v| v["stop_reason"] == "pause_turn").unwrap_or(false);
        if paused && round == 3 {
            return Err("The web search ran too long and was stopped. Add details (year, country) and try again.".into());
        }
        if paused {
            let v: Value = serde_json::from_str(&http.body).unwrap();
            total.add(&anthropic_usage(&v));
            if let Some(id) = v["container"]["id"].as_str() {
                body["container"] = json!(id);
            }
            messages.push(json!({ "role": "assistant", "content": v["content"] }));
            continue;
        }
        let mut c = parse_response("anthropic", model, http)?;
        c.usage.add(&total);
        return Ok(c);
    }
    unreachable!("always returns on the 4th attempt")
}

pub(super) fn anthropic_usage(v: &Value) -> Usage {
    let u = |x: &Value| x.as_u64().unwrap_or(0);
    let read = u(&v["usage"]["cache_read_input_tokens"]);
    let write = u(&v["usage"]["cache_creation_input_tokens"]);
    Usage {
        input_tokens: u(&v["usage"]["input_tokens"]) + read + write,
        output_tokens: u(&v["usage"]["output_tokens"]),
        cache_read_tokens: read,
        cache_write_tokens: write,
        web_searches: u(&v["usage"]["server_tool_use"]["web_search_requests"]),
        thinking_tokens: 0,
    }
}

pub(super) fn parse(v: &Value, model: &str) -> Result<Completion, String> {
    let stop = v["stop_reason"].as_str().unwrap_or("");
    if stop == "refusal" {
        let cat = v["stop_details"]["category"].as_str().unwrap_or("");
        return Err(format!("REFUSED:The engine declined to translate this part{}.", if cat.is_empty() { String::new() } else { format!(" ({cat})") }));
    }
    let text = v["content"].as_array().map(|a| a.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("")).unwrap_or_default();
    Ok(Completion {
        text,
        usage: anthropic_usage(v),
        truncated: stop == "max_tokens",
        model: v["model"].as_str().unwrap_or(model).to_string(),
    })
}
