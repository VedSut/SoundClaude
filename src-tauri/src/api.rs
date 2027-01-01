//! SoundCloud through the same API the soundcloud.com website uses
//! (api-v2). The signed-in session is the website's own `oauth_token`,
//! picked up from the browser after the user signs in there.

use crate::store;
use reqwest::{header, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
#[cfg(windows)]
use std::sync::Mutex;
#[cfg(windows)]
use tokio::sync::oneshot;

pub const API: &str = "https://api-v2.soundcloud.com";
pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Session {
    pub oauth_token: String,
    /// Whose session it is: a renewed one must belong to the same account.
    #[serde(default)]
    pub user: Option<u64>,
    /// The browser it was read from; empty for a code or a phone.
    #[serde(default)]
    pub browser: String,
}

/// What a rejected request turned out to mean.
enum Verdict {
    /// The session is fine, only this request was refused.
    Denied,
    /// There is a newer session to repeat the request with.
    Renewed(String),
    Over,
}

/// session.json as it is on disk: the token encrypted for this Windows user.
/// `oauth_token` is how versions up to 0.8.0 wrote it; read once and re-saved.
#[cfg(windows)]
#[derive(Serialize, Deserialize, Default)]
struct Stored {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    sealed: String,
    #[serde(default, skip_serializing)]
    oauth_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user: Option<u64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    browser: String,
}

#[cfg(windows)]
pub(crate) fn save_session(path: &std::path::Path, s: &Session) -> Result<(), String> {
    let sealed = crate::auth::seal(&s.oauth_token).ok_or("session_seal")?;
    store::save(path, &Stored { sealed, user: s.user, browser: s.browser.clone(), ..Default::default() })
}

#[cfg(windows)]
fn load_session(path: &std::path::Path) -> Option<Session> {
    let stored: Stored = store::load(path)?;
    if !stored.sealed.is_empty() {
        let (user, browser) = (stored.user, stored.browser);
        return crate::auth::unseal(&stored.sealed)
            .filter(|t| !t.is_empty())
            .map(|oauth_token| Session { oauth_token, user, browser });
    }
    if stored.oauth_token.is_empty() {
        return None;
    }
    let s = Session { oauth_token: stored.oauth_token, ..Default::default() };
    let _ = save_session(path, &s);
    Some(s)
}

/// On Android, app_data_dir lives inside the app's UID-isolated FBE storage.
#[cfg(not(windows))]
pub(crate) fn save_session(path: &std::path::Path, s: &Session) -> Result<(), String> {
    store::save(path, s)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(not(windows))]
fn load_session(path: &std::path::Path) -> Option<Session> {
    store::load(path).filter(|s: &Session| !s.oauth_token.is_empty())
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Cached {
    client_id: String,
}

pub struct Sc {
    pub dir: PathBuf,
    pub http: reqwest::Client,
    pub session: tokio::sync::Mutex<Option<Session>>,
    client_id: tokio::sync::Mutex<Option<String>>,
    /// Held only while the client id is re-read from soundcloud.com, so other
    /// requests keep using the current id meanwhile.
    cid_refresh: tokio::sync::Mutex<Option<std::time::Instant>>,
    /// Held while a rejected session is looked into: pages send several
    /// requests at once, and one answer serves them all.
    recovery: tokio::sync::Mutex<()>,
    #[cfg(windows)]
    pub cancel_login: Mutex<Option<oneshot::Sender<()>>>,
}

#[derive(Serialize)]
pub struct Stream {
    pub url: String,
    pub kind: &'static str,
}

impl Sc {
    pub fn new(dir: PathBuf) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(UA)
            .timeout(std::time::Duration::from_secs(25))
            .build()
            .expect("http client");
        let session = load_session(&dir.join("session.json"));
        let cached: Option<Cached> = store::load(&dir.join("client.json"));
        Self {
            dir,
            http,
            session: tokio::sync::Mutex::new(session),
            client_id: tokio::sync::Mutex::new(cached.map(|c| c.client_id).filter(|c| !c.is_empty())),
            cid_refresh: tokio::sync::Mutex::new(None),
            recovery: tokio::sync::Mutex::new(()),
            #[cfg(windows)]
            cancel_login: Mutex::new(None),
        }
    }

    pub async fn logged_in(&self) -> bool {
        self.session.lock().await.is_some()
    }

    pub async fn set_session(&self, s: Option<Session>) -> Result<(), String> {
        let path = self.dir.join("session.json");
        match &s {
            Some(s) => save_session(&path, s)?,
            None => store::remove(&path),
        }
        *self.session.lock().await = s;
        Ok(())
    }

    /// Signs out only if the stored session is still `token`: a request that
    /// started with an old token must not wipe a newer sign-in.
    async fn clear_session_if(&self, token: &str) {
        let mut guard = self.session.lock().await;
        if guard.as_ref().is_some_and(|s| s.oauth_token == token) {
            store::remove(&self.dir.join("session.json"));
            *guard = None;
        }
    }

    /// SoundCloud answered 401. That alone does not end the session: single
    /// tracks and streams are refused this way too. Only /me decides, and if
    /// it says no, the browser may already hold a newer session of the same
    /// account. An error means nobody could tell, and the session stays.
    async fn recover(&self, dead: &str) -> Result<Verdict, String> {
        let _one = self.recovery.lock().await;
        let now = self.session.lock().await.clone();
        let Some(s) = now else { return Ok(Verdict::Over) };
        if s.oauth_token != dead {
            return Ok(Verdict::Renewed(s.oauth_token));
        }
        if self.token_user(dead).await?.is_some() {
            return Ok(Verdict::Denied);
        }
        if let Some(user) = s.user {
            #[cfg(windows)]
            if let Some(t) = crate::auth::browser_session(&s.browser, &self.dir).await {
                if self.adopt(dead, &t, user).await? {
                    return Ok(Verdict::Renewed(t));
                }
            }
        }
        self.clear_session_if(dead).await;
        Ok(Verdict::Over)
    }

    /// Puts `fresh` in place of `dead` if it works and is the same account's.
    async fn adopt(&self, dead: &str, fresh: &str, user: u64) -> Result<bool, String> {
        if fresh == dead || self.token_user(fresh).await? != Some(user) {
            return Ok(false);
        }
        let mut guard = self.session.lock().await;
        // signed out or in again meanwhile: that choice stands
        let Some(s) = guard.as_mut().filter(|s| s.oauth_token == dead) else { return Ok(false) };
        s.oauth_token = fresh.to_string();
        let _ = save_session(&self.dir.join("session.json"), s);
        Ok(true)
    }

    /// Notes whose session this is, once /me has said so.
    async fn remember_user(&self, me: &Value) {
        let Some(id) = me.get("id").and_then(Value::as_u64) else { return };
        let mut guard = self.session.lock().await;
        if let Some(s) = guard.as_mut().filter(|s| s.user.is_none()) {
            s.user = Some(id);
            let _ = save_session(&self.dir.join("session.json"), s);
        }
    }

    /// The public client id of the soundcloud.com web app. With `stale`, the
    /// caller saw that id rejected: read a fresh one (at most once a minute).
    async fn client_id(&self, stale: Option<&str>) -> Result<String, String> {
        let current = self.client_id.lock().await.clone();
        if let Some(id) = &current {
            if stale != Some(id.as_str()) {
                return Ok(id.clone());
            }
        }
        let mut last = self.cid_refresh.lock().await;
        let current = self.client_id.lock().await.clone();
        if let Some(id) = &current {
            let recent = last.is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(60));
            if stale != Some(id.as_str()) || recent {
                return Ok(id.clone());
            }
        }
        #[cfg(target_os = "android")]
        let id = tokio::time::timeout(std::time::Duration::from_secs(18), self.scrape_client_id())
            .await.map_err(|_| "network")??;
        #[cfg(not(target_os = "android"))]
        let id = self.scrape_client_id().await?;
        *last = Some(std::time::Instant::now());
        let _ = store::save(&self.dir.join("client.json"), &Cached { client_id: id.clone() });
        *self.client_id.lock().await = Some(id.clone());
        Ok(id)
    }

    /// Does SoundCloud accept this session? Ok(false) only on a clear 401
    /// with a working client id.
    #[cfg(windows)]
    pub async fn token_works(&self, token: &str) -> Result<bool, String> {
        Ok(self.token_user(token).await?.is_some())
    }

    /// The account a token belongs to; None only on a clear 401.
    async fn token_user(&self, token: &str) -> Result<Option<u64>, String> {
        match self.session_profile(token).await? {
            Some(me) => me["id"].as_u64().map(Some).ok_or("bad_response".into()),
            None => Ok(None),
        }
    }

    pub async fn session_profile(&self, token: &str) -> Result<Option<Value>, String> {
        let mut cid = self.client_id(None).await?;
        for attempt in 0..2 {
            let mut url = url::Url::parse(&format!("{API}/me")).map_err(|_| "bad_path")?;
            set_params(&mut url, [("client_id", cid.as_str())]);
            let request = self
                .http
                .get(aim(url))
                .header(header::AUTHORIZATION, format!("OAuth {token}"))
                .header(header::ORIGIN, "https://soundcloud.com")
                .header(header::REFERER, "https://soundcloud.com/");
            let res = Self::profile_request(request).await?;
            match res.status() {
                s if s.is_success() => {
                    let profile: Value = res.json().await.map_err(|_| "bad_response")?;
                    if profile["id"].is_null() { return Err("bad_response".into()); }
                    return Ok(Some(profile));
                }
                StatusCode::UNAUTHORIZED if attempt == 0 => {
                    let fresh = self.client_id(Some(&cid)).await?;
                    if fresh == cid {
                        return Ok(None);
                    }
                    cid = fresh;
                }
                StatusCode::UNAUTHORIZED => return Ok(None),
                s => return Err(format!("http_{}", s.as_u16())),
            }
        }
        Ok(None)
    }

    async fn profile_request(request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        #[cfg(target_os = "android")]
        if let Some(first) = request.try_clone() {
            match first.timeout(std::time::Duration::from_secs(8)).send().await {
                Ok(res) => return Ok(res),
                Err(_) => tokio::time::sleep(std::time::Duration::from_millis(650)).await,
            }
        }
        request.send().await.map_err(|_| "network".into())
    }

    async fn scrape_client_id(&self) -> Result<String, String> {
        let html = self
            .http
            .get("https://soundcloud.com/")
            .send()
            .await
            .map_err(|_| "network")?
            .text()
            .await
            .map_err(|_| "network")?;
        let mut scripts: Vec<String> = html
            .split("<script")
            .filter_map(|chunk| {
                let start = chunk.find("src=\"")? + 5;
                let end = chunk[start..].find('"')? + start;
                let src = &chunk[start..end];
                (src.starts_with("https://a-v2.sndcdn.com/") && src.ends_with(".js")).then(|| src.to_string())
            })
            .collect();
        scripts.reverse(); // the id lives in one of the last bundles
        for src in scripts {
            let Ok(res) = self.http.get(&src).send().await else { continue };
            let Ok(js) = res.text().await else { continue };
            if let Some(id) = find_client_id(&js) {
                return Ok(id);
            }
        }
        Err("no_client_id".into())
    }

    fn api_url(path: &str, query: Option<&HashMap<String, String>>) -> Result<url::Url, String> {
        let full = if path.starts_with("https://api-v2.soundcloud.com/") {
            path.to_string()
        } else if path.starts_with('/') && !path.contains("..") && !path.contains("//") {
            format!("{API}{path}")
        } else {
            return Err("bad_path".into());
        };
        let mut url = url::Url::parse(&full).map_err(|_| "bad_path")?;
        if url.host_str() != Some("api-v2.soundcloud.com") {
            return Err("bad_path".into());
        }
        if let Some(q) = query {
            set_params(&mut url, q.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        }
        Ok(url)
    }

    /// Authorised request. A 401 first gets a fresh client id; if the id was
    /// fine, `recover` finds out whether the session is really over. A 403 is
    /// an ordinary answer (private, geo-blocked) and is returned as is.
    async fn send(&self, method: Method, mut url: url::Url, body: Option<&Value>) -> Result<reqwest::Response, String> {
        let mut token = self.session.lock().await.as_ref().map(|s| s.oauth_token.clone());
        let mut cid = self.client_id(None).await?;
        let (mut retried, mut renewed) = (false, false);
        loop {
            set_params(&mut url, [("client_id", cid.as_str())]);
            let mut req = self
                .http
                .request(method.clone(), aim(url.clone()))
                .header(header::ACCEPT, "application/json, text/javascript, */*; q=0.1")
                .header(header::ORIGIN, "https://soundcloud.com")
                .header(header::REFERER, "https://soundcloud.com/");
            if let Some(t) = &token {
                req = req.header(header::AUTHORIZATION, format!("OAuth {t}"));
            }
            if let Some(b) = body {
                req = req.json(b);
            }
            let res = if method == Method::GET && url.path() == "/me" {
                Self::profile_request(req).await?
            } else {
                req.send().await.map_err(|_| "network")?
            };
            if res.status() != StatusCode::UNAUTHORIZED {
                return Ok(res);
            }
            if !retried {
                retried = true;
                match self.client_id(Some(&cid)).await {
                    Ok(fresh) if fresh != cid => { cid = fresh; continue; }
                    Ok(_) => {}                // the id is fine: the session is not
                    Err(e) => return Err(e),   // cannot tell; do not sign out
                }
            }
            let Some(t) = &token else { return Ok(res) };
            if renewed {
                return Err("access_denied".into());
            }
            match self.recover(t).await? {
                Verdict::Denied => return Err("access_denied".into()),
                Verdict::Renewed(t) => { token = Some(t); renewed = true; }
                Verdict::Over => return Err("session_expired".into()),
            }
        }
    }

    pub async fn get_json(&self, path: &str, query: Option<&HashMap<String, String>>) -> Result<Value, String> {
        let url = Self::api_url(path, query)?;
        let res = self.send(Method::GET, url, None).await?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("http_{}", status.as_u16()));
        }
        let v: Value = res.json().await.map_err(|_| "bad_response")?;
        if path == "/me" {
            self.remember_user(&v).await;
        }
        Ok(v)
    }

    /// A change on the account (like, follow, playlist). Returns what SoundCloud
    /// answered, or null if the answer has no JSON.
    pub async fn send_action(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        let method = match method {
            "POST" => Method::POST,
            "PUT" => Method::PUT,
            "DELETE" => Method::DELETE,
            _ => return Err("bad_method".into()),
        };
        if !allowed_action(method.as_str(), path) {
            return Err("bad_path".into());
        }
        let url = Self::api_url(path, None)?;
        let res = self.send(method, url, body).await?;
        if res.status().is_success() {
            Ok(res.json().await.unwrap_or(Value::Null))
        } else {
            let status = res.status().as_u16();
            // SoundCloud wants a captcha, which only its site can show
            let guarded = status == 403 && res.headers().contains_key("x-datadome");
            if guarded && res.text().await.is_ok_and(|t| t.contains("captcha")) {
                return Err("needs_site".into());
            }
            Err(format!("http_{status}"))
        }
    }

    /// Pick a playable transcoding of the track and return its signed URL.
    pub async fn resolve_stream(&self, id: &str) -> Result<Stream, String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err("bad_path".into());
        }
        let t = self.get_json(&format!("/tracks/{id}"), None).await?;
        let auth = t.get("track_authorization").and_then(Value::as_str).unwrap_or_default().to_string();
        let list = t
            .pointer("/media/transcodings")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let rank = |tc: &Value| -> Option<(u8, &'static str)> {
            let proto = tc.pointer("/format/protocol").and_then(Value::as_str)?;
            let mime = tc.pointer("/format/mime_type").and_then(Value::as_str).unwrap_or_default();
            if proto.contains("encrypted") {
                return None;
            }
            // 30-second previews only if nothing full-length is offered
            let snipped = if tc.get("snipped").and_then(Value::as_bool).unwrap_or(false) { 10 } else { 0 };
            let hq = tc.get("preset").and_then(Value::as_str).map_or(false, |p| p.contains("160"));
            let (r, kind) = match (proto, mime) {
                ("progressive", m) if m.contains("mpeg") => (0, "mp3"),
                // AAC over HLS is what current tracks carry; the plain "mpegurl" one often 404s
                ("hls", m) if m.contains("mp4") => (if hq { 1 } else { 2 }, "hls"),
                ("hls", m) if m.contains("mpeg") => (3, "hls"),
                ("hls", m) if m.contains("ogg") => (4, "hls"),
                ("progressive", _) => (5, "mp3"),
                _ => return None,
            };
            Some((r + snipped, kind))
        };
        let mut options: Vec<(u8, &'static str, String)> = list
            .iter()
            .filter_map(|tc| {
                let (r, kind) = rank(tc)?;
                let url = tc.get("url").and_then(Value::as_str)?.to_string();
                Some((r, kind, url))
            })
            .collect();
        options.sort_by_key(|o| o.0);

        let mut last = String::from("no_stream");
        for (_, kind, u) in options {
            let mut q = HashMap::new();
            if !auth.is_empty() {
                q.insert("track_authorization".to_string(), auth.clone());
            }
            match self.get_json(&u, Some(&q)).await {
                Ok(v) => {
                    if let Some(url) = v.get("url").and_then(Value::as_str) {
                        return Ok(Stream { url: url.to_string(), kind });
                    }
                }
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    /// Real waveform peaks, reduced to `n` bars in 0..1.
    pub async fn waveform(&self, waveform_url: &str, n: usize) -> Result<Vec<f32>, String> {
        let mut url = url::Url::parse(waveform_url).map_err(|_| "bad_url")?;
        let host_ok = url
            .host_str()
            .map(|h| h == "sndcdn.com" || h.ends_with(".sndcdn.com"))
            .unwrap_or(false);
        if url.scheme() != "https" || !host_ok {
            return Err("bad_url".into());
        }
        let path = url.path().replace(".png", ".json");
        url.set_path(&path);

        #[derive(Deserialize)]
        struct Wave {
            height: Option<f32>,
            samples: Vec<f32>,
        }
        let w: Wave = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|_| "network")?
            .json()
            .await
            .map_err(|_| "bad_response")?;
        let n = n.clamp(16, 1024);
        if w.samples.is_empty() {
            return Ok(vec![0.0; n]);
        }
        let height = w
            .height
            .unwrap_or_else(|| w.samples.iter().cloned().fold(1.0, f32::max))
            .max(1.0);
        let len = w.samples.len();
        Ok((0..n)
            .map(|i| {
                let a = i * len / n;
                let b = (((i + 1) * len) / n).max(a + 1).min(len);
                let peak = w.samples[a..b].iter().cloned().fold(0.0, f32::max);
                (peak / height).clamp(0.0, 1.0)
            })
            .collect())
    }
}

/// Everything SoundClaude is allowed to change on the account: a like and a
/// follow. Anything else is refused here, whatever the page asks for.
fn allowed_action(method: &str, path: &str) -> bool {
    let num = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match path.split('/').collect::<Vec<_>>().as_slice() {
        ["", "users", me, "track_likes", id] => matches!(method, "PUT" | "DELETE") && num(me) && num(id),
        ["", "me", "followings", id] => matches!(method, "POST" | "DELETE") && num(id),
        _ => false,
    }
}

/// Where a request goes: SoundCloud, or in tests a server on this computer.
#[cfg(not(test))]
fn aim(url: url::Url) -> url::Url {
    url
}
#[cfg(test)]
fn aim(mut url: url::Url) -> url::Url {
    let port = tests::PORT.with(|p| p.get());
    url.set_scheme("http").unwrap();
    url.set_host(Some("127.0.0.1")).unwrap();
    url.set_port(Some(port)).unwrap();
    url
}

fn set_params<'a>(url: &mut url::Url, params: impl IntoIterator<Item = (&'a str, &'a str)>) {
    let params: Vec<(&str, &str)> = params.into_iter().collect();
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| !params.iter().any(|(p, _)| p == k))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let mut q = url.query_pairs_mut();
    q.clear();
    for (k, v) in &kept {
        q.append_pair(k, v);
    }
    for (k, v) in params {
        q.append_pair(k, v);
    }
}

fn find_client_id(js: &str) -> Option<String> {
    for marker in ["client_id:\"", "client_id=\"", "client_id:'", "?client_id="] {
        let mut from = 0;
        while let Some(pos) = js[from..].find(marker) {
            let start = from + pos + marker.len();
            let id: String = js[start..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            if id.len() == 32 {
                return Some(id);
            }
            from = start;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    thread_local!(pub static PORT: std::cell::Cell<u16> = const { std::cell::Cell::new(9) });

    /// SoundCloud with two working tokens, "good" (account 1) and "other"
    /// (account 2). Track 5 is refused to everyone; "down" finds /me broken.
    async fn signed_in(name: &str, token: &str) -> Sc {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        PORT.with(|p| p.set(server.local_addr().unwrap().port()));
        std::thread::spawn(move || {
            for c in server.incoming() {
                let Ok(mut c) = c else { continue };
                let (mut text, mut buf) = (String::new(), [0u8; 2048]);
                while !text.contains("\r\n\r\n") {
                    match c.read(&mut buf) {
                        Ok(n) if n > 0 => text.push_str(&String::from_utf8_lossy(&buf[..n])),
                        _ => break,
                    }
                }
                let me = text.starts_with("GET /me?");
                let (status, body) = if me && text.contains("OAuth down") {
                    ("503 Unavailable", "{}")
                } else if text.starts_with("GET /tracks/5?") {
                    ("401 Unauthorized", "{}")
                } else if text.contains("OAuth good") {
                    ("200 OK", r#"{"id":1}"#)
                } else if text.contains("OAuth other") {
                    ("200 OK", r#"{"id":2}"#)
                } else {
                    ("401 Unauthorized", "{}")
                };
                let _ = write!(c, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        let dir = std::env::temp_dir().join(format!("soundclaude-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        store::save(&dir.join("client.json"), &Cached { client_id: "x".repeat(32) }).unwrap();
        let sc = Sc::new(dir);
        // the client id counts as just refreshed, so nothing asks the real site
        *sc.cid_refresh.lock().await = Some(std::time::Instant::now());
        sc.set_session(Some(Session { oauth_token: token.into(), ..Default::default() })).await.unwrap();
        sc
    }
    fn on_disk(sc: &Sc) -> Option<Session> {
        load_session(&sc.dir.join("session.json"))
    }

    #[tokio::test]
    async fn one_refused_track_does_not_sign_out() {
        let sc = signed_in("refused", "good").await;
        assert_eq!(sc.get_json("/tracks/5", None).await.unwrap_err(), "access_denied");
        assert!(sc.logged_in().await && on_disk(&sc).is_some());
        std::fs::remove_dir_all(&sc.dir).unwrap();
    }

    #[tokio::test]
    async fn trouble_at_soundcloud_does_not_sign_out() {
        let sc = signed_in("down", "down").await;
        assert_eq!(sc.get_json("/tracks/5", None).await.unwrap_err(), "http_503");
        assert!(sc.logged_in().await && on_disk(&sc).is_some());
        std::fs::remove_dir_all(&sc.dir).unwrap();
    }

    #[tokio::test]
    async fn a_dead_session_signs_out() {
        let sc = signed_in("dead", "dead").await;
        assert_eq!(sc.get_json("/me", None).await.unwrap_err(), "session_expired");
        assert!(!sc.logged_in().await && on_disk(&sc).is_none());
        std::fs::remove_dir_all(&sc.dir).unwrap();
    }

    #[tokio::test]
    async fn only_the_same_account_renews() {
        let sc = signed_in("renew", "dead").await;
        assert!(!sc.adopt("dead", "other", 1).await.unwrap());
        assert!(!sc.adopt("dead", "dead", 1).await.unwrap());
        assert!(sc.adopt("dead", "good", 1).await.unwrap());
        assert_eq!(on_disk(&sc).unwrap().oauth_token, "good");
        // a request still holding the old token is repeated with the new one
        assert!(matches!(sc.recover("dead").await, Ok(Verdict::Renewed(t)) if t == "good"));
        sc.get_json("/me", None).await.unwrap();
        assert_eq!(on_disk(&sc).unwrap().user, Some(1));
        // signed out meanwhile: stays signed out
        sc.set_session(None).await.unwrap();
        assert!(!sc.adopt("good", "other", 2).await.unwrap());
        std::fs::remove_dir_all(&sc.dir).unwrap();
    }

    #[test]
    fn only_likes_and_follows() {
        assert!(allowed_action("PUT", "/users/12/track_likes/345"));
        assert!(allowed_action("DELETE", "/users/12/track_likes/345"));
        assert!(allowed_action("POST", "/me/followings/9"));
        assert!(!allowed_action("DELETE", "/tracks/345"));
        assert!(!allowed_action("DELETE", "/playlists/1"));
        assert!(!allowed_action("POST", "/users/12/track_likes/345"));
        assert!(!allowed_action("PUT", "/users/12/track_likes/345/../../x"));
        assert!(!allowed_action("PUT", "/users/12/track_likes/345?x=1"));
        assert!(!allowed_action("DELETE", "https://api-v2.soundcloud.com/me/followings/9"));
    }

    #[cfg(windows)]
    #[test]
    fn session_is_sealed_and_old_files_migrate() {
        let path = std::env::temp_dir().join(format!("soundclaude-test-{}.json", std::process::id()));
        std::fs::write(&path, r#"{ "oauth_token": "2-1-2-plainTokenValue" }"#).unwrap();
        assert_eq!(load_session(&path).unwrap().oauth_token, "2-1-2-plainTokenValue");
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(on_disk.contains("sealed") && !on_disk.contains("plainTokenValue"));
        assert_eq!(load_session(&path).unwrap().oauth_token, "2-1-2-plainTokenValue");
        std::fs::remove_file(&path).unwrap();
    }
}
