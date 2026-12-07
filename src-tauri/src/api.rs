//! SoundCloud public API client: authorised requests, token refresh,
//! stream resolution and waveform data.

use crate::store::{self, Config, Tokens};
use reqwest::{header, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tokio::sync::oneshot;

pub const API: &str = "https://api.soundcloud.com";
pub const TOKEN_URL: &str = "https://secure.soundcloud.com/oauth/token";

pub struct Sc {
    pub dir: PathBuf,
    pub http: reqwest::Client,
    /// Same client but without following redirects: stream URLs answer
    /// with a 302 to a signed CDN address that the audio element can play.
    pub raw: reqwest::Client,
    pub config: Mutex<Config>,
    pub tokens: tokio::sync::Mutex<Option<Tokens>>,
    pub cancel_login: Mutex<Option<oneshot::Sender<()>>>,
}

#[derive(Serialize)]
pub struct Stream {
    pub url: String,
    pub kind: &'static str,
}

#[derive(Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<u64>,
}

impl TokenResponse {
    pub fn into_tokens(self, previous_refresh: Option<String>) -> Tokens {
        Tokens {
            access_token: self.access_token,
            refresh_token: self.refresh_token.or(previous_refresh),
            expires_at: store::now() + self.expires_in.unwrap_or(3600),
        }
    }
}

impl Sc {
    pub fn new(dir: PathBuf) -> Self {
        let ua = concat!("SoundClaude/", env!("CARGO_PKG_VERSION"));
        let http = reqwest::Client::builder()
            .user_agent(ua)
            .timeout(std::time::Duration::from_secs(25))
            .build()
            .expect("http client");
        let raw = reqwest::Client::builder()
            .user_agent(ua)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(25))
            .build()
            .expect("http client");

        let mut config: Config = store::load(&dir.join("config.json")).unwrap_or_default();
        if config.client_id.is_empty() {
            config.client_id = std::env::var("SC_CLIENT_ID").unwrap_or_default();
            config.client_secret = std::env::var("SC_CLIENT_SECRET").unwrap_or_default();
        }
        let tokens: Option<Tokens> = store::load(&dir.join("session.json"));

        Self {
            dir,
            http,
            raw,
            config: Mutex::new(config),
            tokens: tokio::sync::Mutex::new(tokens),
            cancel_login: Mutex::new(None),
        }
    }

    pub fn config(&self) -> Config {
        self.config.lock().unwrap().clone()
    }

    pub fn save_config(&self, cfg: Config) -> Result<(), String> {
        store::save(&self.dir.join("config.json"), &cfg)?;
        *self.config.lock().unwrap() = cfg;
        Ok(())
    }

    pub async fn set_tokens(&self, t: Option<Tokens>) -> Result<(), String> {
        let path = self.dir.join("session.json");
        match &t {
            Some(t) => store::save(&path, t)?,
            None => store::remove(&path),
        }
        *self.tokens.lock().await = t;
        Ok(())
    }

    pub async fn logged_in(&self) -> bool {
        self.tokens.lock().await.is_some()
    }

    async fn refresh(&self, t: &Tokens) -> Result<Tokens, String> {
        let cfg = self.config();
        let refresh = t.refresh_token.clone().ok_or("session_expired")?;
        let res = self
            .http
            .post(TOKEN_URL)
            .header(header::ACCEPT, "application/json; charset=utf-8")
            .form(&[
                ("grant_type", "refresh_token"),
                ("client_id", cfg.client_id.as_str()),
                ("client_secret", cfg.client_secret.as_str()),
                ("refresh_token", refresh.as_str()),
            ])
            .send()
            .await
            .map_err(|_| "network")?;
        if !res.status().is_success() {
            return Err("session_expired".into());
        }
        let tr: TokenResponse = res.json().await.map_err(|_| "session_expired")?;
        Ok(tr.into_tokens(Some(refresh)))
    }

    /// A valid access token, refreshed when it is about to expire.
    async fn token(&self, force: bool) -> Result<String, String> {
        let mut guard = self.tokens.lock().await;
        let current = guard.clone().ok_or("not_logged_in")?;
        if !force && current.expires_at > store::now() + 60 {
            return Ok(current.access_token);
        }
        match self.refresh(&current).await {
            Ok(fresh) => {
                store::save(&self.dir.join("session.json"), &fresh)?;
                let token = fresh.access_token.clone();
                *guard = Some(fresh);
                Ok(token)
            }
            Err(e) => {
                if e == "session_expired" {
                    store::remove(&self.dir.join("session.json"));
                    *guard = None;
                }
                Err(e)
            }
        }
    }

    fn api_url(path: &str, query: Option<&HashMap<String, String>>) -> Result<url::Url, String> {
        let full = if path.starts_with("https://api.soundcloud.com/") {
            path.to_string()
        } else if path.starts_with('/') && !path.contains("..") && !path.contains("//") {
            format!("{API}{path}")
        } else {
            return Err("bad_path".into());
        };
        let mut url = url::Url::parse(&full).map_err(|_| "bad_path")?;
        if url.host_str() != Some("api.soundcloud.com") {
            return Err("bad_path".into());
        }
        if let Some(q) = query {
            let mut pairs = url.query_pairs_mut();
            for (k, v) in q {
                pairs.append_pair(k, v);
            }
        }
        Ok(url)
    }

    async fn send(
        &self,
        client: &reqwest::Client,
        method: Method,
        url: &url::Url,
    ) -> Result<reqwest::Response, String> {
        let mut force = false;
        loop {
            let token = self.token(force).await?;
            let res = client
                .request(method.clone(), url.clone())
                .header(header::AUTHORIZATION, format!("OAuth {token}"))
                .header(header::ACCEPT, "application/json; charset=utf-8")
                .send()
                .await
                .map_err(|_| "network")?;
            if res.status() == StatusCode::UNAUTHORIZED && !force {
                force = true;
                continue;
            }
            return Ok(res);
        }
    }

    pub async fn get_json(
        &self,
        path: &str,
        query: Option<&HashMap<String, String>>,
    ) -> Result<Value, String> {
        let url = Self::api_url(path, query)?;
        let res = self.send(&self.http, Method::GET, &url).await?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("http_{}", status.as_u16()));
        }
        res.json().await.map_err(|_| "bad_response".into())
    }

    pub async fn send_action(&self, method: &str, path: &str) -> Result<(), String> {
        let method = match method {
            "POST" => Method::POST,
            "PUT" => Method::PUT,
            "DELETE" => Method::DELETE,
            _ => return Err("bad_method".into()),
        };
        let url = Self::api_url(path, None)?;
        let res = self.send(&self.http, method, &url).await?;
        if res.status().is_success() {
            Ok(())
        } else {
            Err(format!("http_{}", res.status().as_u16()))
        }
    }

    /// Turn an authorised `/streams/...` address into a playable signed URL.
    async fn follow(&self, stream_url: &str) -> Result<String, String> {
        let url = Self::api_url(stream_url, None)?;
        let res = self.send(&self.raw, Method::GET, &url).await?;
        let status = res.status();
        if status.is_redirection() {
            return res
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string)
                .ok_or_else(|| "no_location".into());
        }
        if status.is_success() {
            let v: Value = res.json().await.map_err(|_| "bad_response")?;
            if let Some(u) = v.get("url").and_then(Value::as_str) {
                return Ok(u.to_string());
            }
        }
        Err(format!("http_{}", status.as_u16()))
    }

    pub async fn resolve_stream(&self, urn: &str) -> Result<Stream, String> {
        if urn.contains('/') || urn.contains("..") {
            return Err("bad_path".into());
        }
        let v = self.get_json(&format!("/tracks/{urn}/streams"), None).await?;
        let order = [
            ("http_mp3_128_url", "mp3"),
            ("hls_aac_160_url", "hls"),
            ("hls_mp3_128_url", "hls"),
            ("hls_opus_64_url", "hls"),
            ("preview_mp3_128_url", "mp3"),
        ];
        let mut last = String::from("no_stream");
        for (key, kind) in order {
            if let Some(u) = v.get(key).and_then(Value::as_str) {
                match self.follow(u).await {
                    Ok(url) => return Ok(Stream { url, kind }),
                    Err(e) => last = e,
                }
            }
        }
        Err(last)
    }

    /// Real waveform peaks from SoundCloud's waveform JSON, reduced to `n` bars in 0..1.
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
        let out = (0..n)
            .map(|i| {
                let a = i * len / n;
                let b = (((i + 1) * len) / n).max(a + 1).min(len);
                let peak = w.samples[a..b].iter().cloned().fold(0.0, f32::max);
                (peak / height).clamp(0.0, 1.0)
            })
            .collect();
        Ok(out)
    }
}
