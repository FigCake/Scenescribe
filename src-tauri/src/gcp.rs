use ring::rand::SystemRandom;
use ring::signature::{RsaKeyPair, RSA_PKCS1_SHA256};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub email: String,
    pub project: String,
    pub key_id: String,
    pub token_uri: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Credential {
    ServiceAccount { account: Account, der: Vec<u8> },
    ApiKey(String),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialInfo {
    pub kind: String,
    pub email: String,
    pub project: String,
}

impl Credential {
    pub fn info(&self) -> CredentialInfo {
        match self {
            Credential::ServiceAccount { account, .. } => CredentialInfo { kind: "serviceAccount".into(), email: account.email.clone(), project: account.project.clone() },
            Credential::ApiKey(_) => CredentialInfo { kind: "apiKey".into(), email: String::new(), project: String::new() },
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        match self {
            Credential::ServiceAccount { account, der } => {
                let mut out = b"SA1\n".to_vec();
                out.extend_from_slice(serde_json::to_string(account).unwrap().as_bytes());
                out.push(b'\n');
                out.extend_from_slice(der);
                out
            }
            Credential::ApiKey(k) => format!("KEY\n{k}").into_bytes(),
        }
    }

    pub fn decode(b: &[u8]) -> Option<Credential> {
        if let Some(rest) = b.strip_prefix(b"KEY\n") {
            return String::from_utf8(rest.to_vec()).ok().filter(|k| !k.is_empty()).map(Credential::ApiKey);
        }
        let rest = b.strip_prefix(b"SA1\n")?;
        let nl = rest.iter().position(|&c| c == b'\n')?;
        let account: Account = serde_json::from_slice(&rest[..nl]).ok()?;
        Some(Credential::ServiceAccount { account, der: rest[nl + 1..].to_vec() })
    }

    pub fn parse(text: &str) -> Result<Credential, String> {
        let t = text.trim();
        if !t.starts_with('{') {
            if t.is_empty() || t.contains(char::is_whitespace) {
                return Err("Provide a service account key file (JSON) or an API key.".into());
            }
            return Ok(Credential::ApiKey(t.to_string()));
        }
        let v: Value = serde_json::from_str(t).map_err(|_| "Couldn't read the service account key (JSON). Check that it came from Google Cloud.".to_string())?;
        if v["type"] != "service_account" {
            return Err("Not a service account key. In Google Cloud Console, go to IAM → Service Accounts → Keys and create a JSON key.".into());
        }
        let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
        let pem = s("private_key");
        let der = pem_to_der(&pem).ok_or("Couldn't read the private_key in the key file.")?;
        RsaKeyPair::from_pkcs8(&der).map_err(|_| "The private key in the key file is invalid.".to_string())?;
        let account = Account {
            email: s("client_email"),
            project: s("project_id"),
            key_id: s("private_key_id"),
            token_uri: Some(s("token_uri")).filter(|u| u.starts_with("https://")).unwrap_or_else(|| "https://oauth2.googleapis.com/token".into()),
        };
        if account.email.is_empty() || account.project.is_empty() {
            return Err("The key file has no service account email or project ID.".into());
        }
        Ok(Credential::ServiceAccount { account, der })
    }
}

fn pem_to_der(pem: &str) -> Option<Vec<u8>> {
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect::<Vec<_>>().join("");
    b64_decode(body.trim())
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = match c {
            b'-' => 62,
            b'_' => 63,
            _ => B64.iter().position(|&x| x == c)? as u32,
        };
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Some(out)
}

pub fn b64url(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = chunk.len();
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let v = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        for i in 0..=n {
            let idx = ((v >> (18 - 6 * i)) & 63) as usize;
            out.push(match B64[idx] {
                b'+' => '-',
                b'/' => '_',
                c => c as char,
            });
        }
    }
    out
}

const SCOPE: &str = "https://www.googleapis.com/auth/cloud-platform";

pub fn signed_jwt(account: &Account, der: &[u8], now: u64) -> Result<String, String> {
    let header = serde_json::json!({ "alg": "RS256", "typ": "JWT", "kid": account.key_id });
    let claims = serde_json::json!({ "iss": account.email, "scope": SCOPE, "aud": account.token_uri, "iat": now, "exp": now + 3600 });
    let msg = format!("{}.{}", b64url(header.to_string().as_bytes()), b64url(claims.to_string().as_bytes()));
    let key = RsaKeyPair::from_pkcs8(der).map_err(|_| "The saved Vertex AI private key is invalid. Provide the key file again.".to_string())?;
    let mut sig = vec![0u8; key.public().modulus_len()];
    key.sign(&RSA_PKCS1_SHA256, &SystemRandom::new(), msg.as_bytes(), &mut sig).map_err(|_| "Vertex AI authentication signing failed.".to_string())?;
    Ok(format!("{msg}.{}", b64url(&sig)))
}

struct Cached {
    email: String,
    token: String,
    until: Instant,
}

static TOKEN: Mutex<Option<Cached>> = Mutex::new(None);

pub fn access_token(account: &Account, der: &[u8], post_form: impl Fn(&str, &str) -> Result<(u16, String), String>) -> Result<String, String> {
    if let Some(c) = TOKEN.lock().unwrap().as_ref() {
        if c.email == account.email && Instant::now() < c.until {
            return Ok(c.token.clone());
        }
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let jwt = signed_jwt(account, der, now)?;
    let body = format!("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion={jwt}");
    let (status, text) = post_form(&account.token_uri, &body)?;
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if status != 200 {
        let why = v["error_description"].as_str().or_else(|| v["error"].as_str()).unwrap_or("");
        return Err(format!(
            "Vertex AI authentication failed. The service account key may have been deleted or disabled. Also check the system clock.\n({status} {why})"
        ));
    }
    let token = v["access_token"].as_str().ok_or("No token in the Vertex AI authentication response.")?.to_string();
    let secs = v["expires_in"].as_u64().unwrap_or(3600).max(120);
    *TOKEN.lock().unwrap() = Some(Cached { email: account.email.clone(), token: token.clone(), until: Instant::now() + Duration::from_secs(secs - 60) });
    Ok(token)
}

pub fn forget_token() {
    *TOKEN.lock().unwrap() = None;
}

pub fn host(location: &str) -> String {
    let l = location.trim();
    let valid = !l.is_empty() && l.len() <= 40 && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !valid || l == "global" {
        "aiplatform.googleapis.com".into()
    } else if l == "us" || l == "eu" {
        format!("aiplatform.{l}.rep.googleapis.com")
    } else {
        format!("{l}-aiplatform.googleapis.com")
    }
}

pub fn location(l: &str) -> String {
    let l = l.trim();
    if l.is_empty() {
        "global".into()
    } else {
        l.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{KeyPair, UnparsedPublicKey, RSA_PKCS1_2048_8192_SHA256};

    const TEST_PEM: &str = include_str!("../tests/test-rsa-key.b64");

    #[test]
    fn host_accepts_only_region_names() {
        assert_eq!(host("global"), "aiplatform.googleapis.com");
        assert_eq!(host(" us-east5 "), "us-east5-aiplatform.googleapis.com");
        assert_eq!(host("us"), "aiplatform.us.rep.googleapis.com");
        assert_eq!(host("eu"), "aiplatform.eu.rep.googleapis.com");
        assert_eq!(host(""), "aiplatform.googleapis.com");
        assert_eq!(host("evil.com/"), "aiplatform.googleapis.com");
        assert_eq!(host("a@b"), "aiplatform.googleapis.com");
    }

    fn sa_json() -> String {
        serde_json::json!({
            "type": "service_account",
            "project_id": "my-proj",
            "private_key_id": "abc123",
            "private_key": TEST_PEM,
            "client_email": "app@my-proj.iam.gserviceaccount.com",
            "token_uri": "https://oauth2.googleapis.com/token"
        })
        .to_string()
    }

    #[test]
    fn base64_roundtrip() {
        for s in [&b""[..], b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar", &[0xff, 0xfe, 0x00]] {
            assert_eq!(b64_decode(&b64url(s)).unwrap(), s);
        }
        assert_eq!(b64url(b"foobar"), "Zm9vYmFy");
        assert_eq!(b64_decode("Zm9vYg==").unwrap(), b"foob");
    }

    #[test]
    fn parses_and_stores_service_account_compactly() {
        let c = Credential::parse(&sa_json()).unwrap();
        let enc = c.encode();
        assert!(enc.len() < 2560, "must fit within the secure storage limit: {}", enc.len());
        assert_eq!(Credential::decode(&enc).unwrap(), c);
        assert_eq!(c.info().project, "my-proj");
        let k = Credential::parse("  AQ.abc-key  ").unwrap();
        assert_eq!(Credential::decode(&k.encode()).unwrap(), Credential::ApiKey("AQ.abc-key".into()));
        assert!(Credential::parse(r#"{"type":"authorized_user"}"#).is_err());
        assert!(Credential::parse("two words").is_err());
    }

    #[test]
    fn jwt_signature_verifies() {
        let Credential::ServiceAccount { account, der } = Credential::parse(&sa_json()).unwrap() else { panic!() };
        let jwt = signed_jwt(&account, &der, 1_700_000_000).unwrap();
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: Value = serde_json::from_slice(&b64_decode(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["iss"], "app@my-proj.iam.gserviceaccount.com");
        assert_eq!(claims["exp"], 1_700_003_600u64);
        let key = RsaKeyPair::from_pkcs8(&der).unwrap();
        let public = UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, key.public_key().as_ref().to_vec());
        public.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &b64_decode(parts[2]).unwrap()).unwrap();
    }

    #[test]
    fn token_is_cached_until_expiry() {
        forget_token();
        let Credential::ServiceAccount { account, der } = Credential::parse(&sa_json()).unwrap() else { panic!() };
        let calls = std::cell::Cell::new(0);
        let post = |url: &str, body: &str| {
            assert_eq!(url, "https://oauth2.googleapis.com/token");
            assert!(body.starts_with("grant_type=urn%3Aietf"));
            calls.set(calls.get() + 1);
            Ok((200, r#"{"access_token":"ya29.t","expires_in":3599}"#.to_string()))
        };
        assert_eq!(access_token(&account, &der, post).unwrap(), "ya29.t");
        assert_eq!(access_token(&account, &der, post).unwrap(), "ya29.t");
        assert_eq!(calls.get(), 1);
        forget_token();
        let bad = |_: &str, _: &str| Ok((400, r#"{"error":"invalid_grant","error_description":"Invalid JWT Signature."}"#.to_string()));
        assert!(access_token(&account, &der, bad).unwrap_err().contains("Invalid JWT"));
        assert_eq!(host("global"), "aiplatform.googleapis.com");
        assert_eq!(host("us-east5"), "us-east5-aiplatform.googleapis.com");
    }
}
