use crate::http::{get, retrying, Http};
use crate::jobs::Jobs;
use crate::keys::get_key;
use serde::{Deserialize, Serialize};
use serde_json::Value;

mod anthropic;
mod gemini;
mod openai;
mod vertex;

use anthropic::{is_claude, ANTHROPIC_VERSION};
use vertex::vertex_models;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub effort: String,
    #[serde(default)]
    pub location: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub web_searches: u64,
    pub thinking_tokens: u64,
    pub cache_write_tokens: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub text: String,
    pub usage: Usage,
    pub truncated: bool,
    pub model: String,
}

fn need_key(cfg: &EngineConfig) -> Result<String, String> {
    match get_key(&cfg.provider) {
        Some(k) => Ok(k),
        None if cfg.provider == "compatible" => Ok(String::new()),
        None => Err("No API key. Enter one in Translation Engines.".into()),
    }
}

fn base(cfg: &EngineConfig) -> String {
    match cfg.provider.as_str() {
        "openai" => "https://api.openai.com/v1".into(),
        _ => cfg.base_url.trim().trim_end_matches('/').to_string(),
    }
}

fn net_message(e: &str) -> String {
    if e.starts_with("NET:") || e.starts_with("SENT:") {
        format!("Couldn't connect to the translation engine. Check your internet connection.\n({})", crate::http::plain(e))
    } else {
        e.to_string()
    }
}

fn complete_once(cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    match cfg.provider.as_str() {
        "anthropic" => anthropic::complete(cfg, system, user, max_tokens, search),
        "vertex" if is_claude(&cfg.model) => anthropic::complete_vertex(cfg, system, user, max_tokens, search),
        "gemini" | "vertex" => gemini::complete(cfg, system, user, max_tokens, search),
        "openai" | "compatible" => openai::complete(cfg, system, user, max_tokens, search),
        p => Err(format!("Unknown translation engine: {p}")),
    }
}

impl Usage {
    fn add(&mut self, b: &Usage) {
        self.input_tokens += b.input_tokens;
        self.output_tokens += b.output_tokens;
        self.cache_read_tokens += b.cache_read_tokens;
        self.web_searches += b.web_searches;
        self.thinking_tokens += b.thinking_tokens;
        self.cache_write_tokens += b.cache_write_tokens;
    }
}

fn api_error(http: &Http) -> String {
    let v: Value = serde_json::from_str(&http.body).unwrap_or(Value::Null);
    let msg = v["error"]["message"].as_str().or_else(|| v["message"].as_str()).unwrap_or("").to_string();
    let detail = if msg.is_empty() { http.body.chars().take(300).collect() } else { msg };
    match http.status {
        401 | 403 => format!("The API key is invalid or lacks permission. Check the key.\n({detail})"),
        404 => format!("Model or URL not found. Check the model name.\n({detail})"),
        400 => format!("The request was rejected.\n({detail})"),
        402 => format!("Check your billing or remaining credits.\n({detail})"),
        s => format!("Translation engine error ({s}).\n({detail})"),
    }
}

fn parse_response(provider: &str, model: &str, http: Http) -> Result<Completion, String> {
    if http.status == 429 || http.status >= 500 || http.status == 529 {
        let wait = http.retry_after.unwrap_or(0);
        return Err(format!("RETRY:{wait}:{}", api_error(&http)));
    }
    if http.status != 200 {
        return Err(api_error(&http));
    }
    let v: Value = serde_json::from_str(&http.body).map_err(|e| format!("Couldn't read the translation engine response. ({e})"))?;
    match provider {
        "anthropic" => anthropic::parse(&v, model),
        "gemini" => gemini::parse(&v, model),
        "openai-responses" => openai::parse_responses(&v, model),
        _ => openai::parse_chat(&v, model),
    }
}

pub fn complete(jobs: &Jobs, job_id: &str, cfg: &EngineConfig, system: &str, user: &str, max_tokens: u32, search: bool) -> Result<Completion, String> {
    let job = jobs.start(job_id);
    let (c, s, u) = (cfg.clone(), system.to_string(), user.to_string());
    let r = retrying(&job, "the translation engine", move |_| complete_once(&c, &s, &u, max_tokens, search));
    jobs.finish(job_id);
    r
}

pub fn list_models(cfg: &EngineConfig) -> Result<Vec<String>, String> {
    if cfg.provider == "vertex" {
        return vertex_models(cfg);
    }
    let key = need_key(cfg)?;
    let http = match cfg.provider.as_str() {
        "anthropic" => get("https://api.anthropic.com/v1/models?limit=100", &[("x-api-key", key), ("anthropic-version", ANTHROPIC_VERSION.into())]),
        "gemini" => get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", &[("x-goog-api-key", key)]),
        _ => {
            if base(cfg).is_empty() {
                return Err("Enter an OpenAI-compatible URL.".into());
            }
            let headers: Vec<(&str, String)> = if key.is_empty() { vec![] } else { vec![("authorization", format!("Bearer {key}"))] };
            get(&format!("{}/models", base(cfg)), &headers)
        }
    }
    .map_err(|e| format!("Couldn't connect to the translation engine. Check your internet connection.\n({})", crate::http::plain(&e)))?;
    if http.status != 200 {
        return Err(api_error(&http));
    }
    let v: Value = serde_json::from_str(&http.body).map_err(|e| e.to_string())?;
    let mut ids: Vec<String> = match cfg.provider.as_str() {
        "gemini" => v["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["supportedGenerationMethods"].as_array().is_some_and(|a| a.iter().any(|x| x == "generateContent")))
            .filter_map(|m| m["name"].as_str().map(|n| n.trim_start_matches("models/").to_string()))
            .collect(),
        _ => v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(String::from)).collect(),
    };
    ids.dedup();
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::anthropic::*;
    use super::gemini::*;
    use super::*;
    use serde_json::json;

    fn h(status: u16, body: &str) -> Http {
        Http { status, body: body.into(), retry_after: None }
    }

    #[test]
    fn parses_each_provider() {
        let a = parse_response(
            "anthropic",
            "claude-opus-5-5",
            h(200, r#"{"model":"claude-opus-5-5","stop_reason":"end_turn","content":[{"type":"thinking","thinking":""},{"type":"text","text":"[1] 안녕"}],"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":3}}"#),
        )
        .unwrap();
        assert_eq!(a.text, "[1] 안녕");
        assert_eq!(a.usage.cache_read_tokens, 3);
        let g = parse_response("gemini", "gemini-x", h(200, r#"{"candidates":[{"content":{"parts":[{"text":"a","thought":true},{"text":"[1] b"}]},"finishReason":"MAX_TOKENS"}],"usageMetadata":{"promptTokenCount":7}}"#)).unwrap();
        assert_eq!(g.text, "[1] b");
        assert!(g.truncated);
        let o = parse_response("openai", "m", h(200, r#"{"choices":[{"message":{"content":"[1] c"},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2}}"#)).unwrap();
        assert_eq!((o.text.as_str(), o.usage.input_tokens), ("[1] c", 4));
    }

    #[test]
    fn parses_search_answers() {
        let r = parse_response(
            "openai-responses",
            "gpt-x",
            h(200, r#"{"status":"completed","output":[{"type":"web_search_call","status":"completed"},{"type":"message","content":[{"type":"output_text","text":"{\"a\":1}"}]}],"usage":{"input_tokens":30,"output_tokens":9}}"#),
        )
        .unwrap();
        assert_eq!((r.text.as_str(), r.usage.web_searches, r.usage.input_tokens), ("{\"a\":1}", 1, 30));
        let a = parse_response(
            "anthropic",
            "claude-opus-5-5",
            h(200, r#"{"stop_reason":"end_turn","content":[{"type":"server_tool_use"},{"type":"web_search_tool_result","content":[]},{"type":"text","text":"찾았"},{"type":"text","text":"어요"}],"usage":{"input_tokens":5,"output_tokens":2,"server_tool_use":{"web_search_requests":3}}}"#),
        )
        .unwrap();
        assert_eq!((a.text.as_str(), a.usage.web_searches), ("찾았어요", 3));
        let g = parse_response("gemini", "g", h(200, r#"{"candidates":[{"content":{"parts":[{"text":"x"}]},"groundingMetadata":{"webSearchQueries":["a","b"]}}]}"#)).unwrap();
        let t = parse_response("gemini", "g", h(200, r#"{"candidates":[{"content":{"parts":[{"text":"[1] y"}]}}],"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":20,"thoughtsTokenCount":3000}}"#)).unwrap();
        assert_eq!(t.usage.output_tokens, 3020);
        assert_eq!(t.usage.thinking_tokens, 3000);
        let cfg = |model: &str, effort: &str| EngineConfig { provider: "gemini".into(), model: model.into(), base_url: String::new(), effort: effort.into(), location: String::new() };
        assert_eq!(gemini_body(&cfg("gemini-4-hydrogen", "low"), "s", "u", 100, false)["generationConfig"]["thinkingConfig"]["thinkingLevel"], "low");
        assert_eq!(gemini_body(&cfg("gemini-2.5-flash", "medium"), "s", "u", 100, false)["generationConfig"]["thinkingConfig"]["thinkingBudget"], 2048);
        assert_eq!(gemini_body(&cfg("models/gemini-3.1-pro", "high"), "s", "u", 100, false)["generationConfig"]["thinkingConfig"]["thinkingLevel"], "high");
        for m in ["gemini-2.0-flash", "gemini-1.5-pro", "gemma-3-27b-it", "gemini-exp"] {
            assert!(gemini_body(&cfg(m, "medium"), "s", "u", 100, false)["generationConfig"]["thinkingConfig"].is_null(), "{m}");
        }
        assert!(rejects_thinking(&Http { status: 400, body: "Thinking is not supported for this model".into(), retry_after: None }));
        assert!(!rejects_thinking(&Http { status: 400, body: "bad key".into(), retry_after: None }));
        let c = parse_response("anthropic", "claude-opus-5-5", h(200, r#"{"stop_reason":"end_turn","content":[{"type":"text","text":"x"}],"usage":{"input_tokens":300,"output_tokens":5,"cache_read_input_tokens":1500,"cache_creation_input_tokens":200}}"#)).unwrap();
        assert_eq!((c.usage.input_tokens, c.usage.cache_read_tokens, c.usage.cache_write_tokens), (2000, 1500, 200));
        assert!(gemini_body(&cfg("gemini-4-hydrogen", ""), "s", "u", 100, false)["generationConfig"]["thinkingConfig"].is_null());
        assert_eq!(g.usage.web_searches, 2);
        assert_eq!(web_search_tool("claude-opus-5-5", false)["type"], "web_search_20260209");
        assert_eq!(web_search_tool("claude-opus-5-5", true)["type"], "web_search_20250305");
        assert_eq!(web_search_tool("claude-haiku-5-5", false)["type"], "web_search_20250305");
    }

    #[test]
    fn continues_paused_search_turns() {
        let calls = std::cell::Cell::new(0);
        let r = anthropic_rounds("claude-opus-5-5", json!({}), "질문", |b| {
            calls.set(calls.get() + 1);
            let n = b["messages"].as_array().unwrap().len();
            Ok(if n == 1 {
                h(200, r#"{"stop_reason":"pause_turn","container":{"id":"c1"},"content":[{"type":"server_tool_use","id":"s1"}],"usage":{"input_tokens":10,"output_tokens":1,"server_tool_use":{"web_search_requests":2}}}"#)
            } else {
                assert_eq!(b["messages"][1]["role"], "assistant");
                assert_eq!(b["container"], "c1");
                h(200, r#"{"stop_reason":"end_turn","content":[{"type":"text","text":"끝"}],"usage":{"input_tokens":20,"output_tokens":3,"server_tool_use":{"web_search_requests":1}}}"#)
            })
        })
        .unwrap();
        assert_eq!(calls.get(), 2);
        assert_eq!((r.text.as_str(), r.usage.input_tokens, r.usage.web_searches), ("끝", 30, 3));
    }

    #[test]
    fn gives_up_after_too_many_paused_turns() {
        let paused = r#"{"stop_reason":"pause_turn","content":[{"type":"server_tool_use","id":"s"}],"usage":{"input_tokens":1,"output_tokens":1}}"#;
        let e = anthropic_rounds("claude-opus-5-5", json!({}), "q", |_| Ok(h(200, paused))).unwrap_err();
        assert!(e.contains("ran too long"), "{e}");
    }

    #[test]
    fn classifies_errors() {
        assert!(parse_response("anthropic", "m", h(200, r#"{"stop_reason":"refusal","stop_details":{"category":"cyber"},"content":[]}"#)).unwrap_err().starts_with("REFUSED:"));
        assert!(parse_response("openai", "m", h(429, r#"{"error":{"message":"slow down"}}"#)).unwrap_err().starts_with("RETRY:0:"));
        assert!(parse_response("openai", "m", h(401, r#"{"error":{"message":"bad key"}}"#)).unwrap_err().contains("API key"));
        assert!(supports_fallbacks("claude-opus-5-6") && supports_fallbacks("claude-sonnet-5-6") && supports_fallbacks("claude-opus-5-5") && !supports_fallbacks("claude-haiku-5-5"));
        for m in ["claude-opus-5-5", "claude-haiku-5-5", "claude-opus-4-6", "claude-opus-4-5", "claude-sonnet-4-6", "claude-fable-5-2", "claude-opus-6"] {
            assert!(supports_effort(m), "{m}");
        }
        for m in ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-haiku-4-5@20251001", "claude-3-7-sonnet", "claude-opus-4-1", "claude-sonnet-4"] {
            assert!(!supports_effort(m), "{m}");
        }
    }

}
