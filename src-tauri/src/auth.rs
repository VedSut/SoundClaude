//! Sign-in through the user's own browser: OAuth 2.1 authorization code
//! with PKCE and a one-shot loopback listener on 127.0.0.1.

use crate::api::{Sc, TokenResponse, TOKEN_URL};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

pub const PORT: u16 = 8976;
const AUTHORIZE_URL: &str = "https://secure.soundcloud.com/authorize";

#[derive(serde::Serialize, Clone)]
pub struct Browser {
    pub id: &'static str,
    pub name: &'static str,
    #[serde(skip)]
    pub path: std::path::PathBuf,
}

/// Browsers installed on this PC, so sign-in can open in the one the user
/// is already signed in to Google with.
pub fn browsers() -> Vec<Browser> {
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let (pf, pf86, local) = (env("ProgramFiles"), env("ProgramFiles(x86)"), env("LOCALAPPDATA"));
    let candidates: [(&str, &str, Vec<String>); 7] = [
        ("chrome", "Chrome", vec![
            format!(r"{pf}\Google\Chrome\Application\chrome.exe"),
            format!(r"{pf86}\Google\Chrome\Application\chrome.exe"),
            format!(r"{local}\Google\Chrome\Application\chrome.exe"),
        ]),
        ("firefox", "Firefox", vec![
            format!(r"{pf}\Mozilla Firefox\firefox.exe"),
            format!(r"{pf86}\Mozilla Firefox\firefox.exe"),
        ]),
        ("edge", "Edge", vec![
            format!(r"{pf86}\Microsoft\Edge\Application\msedge.exe"),
            format!(r"{pf}\Microsoft\Edge\Application\msedge.exe"),
        ]),
        ("yandex", "Яндекс Браузер", vec![format!(r"{local}\Yandex\YandexBrowser\Application\browser.exe")]),
        ("opera", "Opera", vec![format!(r"{local}\Programs\Opera\opera.exe")]),
        ("operagx", "Opera GX", vec![format!(r"{local}\Programs\Opera GX\opera.exe")]),
        ("brave", "Brave", vec![
            format!(r"{pf}\BraveSoftware\Brave-Browser\Application\brave.exe"),
            format!(r"{local}\BraveSoftware\Brave-Browser\Application\brave.exe"),
        ]),
    ];
    candidates
        .into_iter()
        .filter_map(|(id, name, paths)| {
            paths
                .into_iter()
                .map(std::path::PathBuf::from)
                .find(|p| p.is_file())
                .map(|path| Browser { id, name, path })
        })
        .collect()
}

pub fn redirect_uri() -> String {
    format!("http://127.0.0.1:{PORT}/callback")
}

fn random(len: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

/// Opens the browser and waits for SoundCloud to redirect back.
/// `open` is called with the authorize URL once the listener is ready.
pub async fn login(sc: &Sc, open: impl FnOnce(&str) -> Result<(), String>) -> Result<(), String> {
    let cfg = sc.config();
    if cfg.client_id.trim().is_empty() || cfg.client_secret.trim().is_empty() {
        return Err("no_keys".into());
    }
    let listener = TcpListener::bind(("127.0.0.1", PORT))
        .await
        .map_err(|_| "port_busy")?;

    let verifier = random(64);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random(32);

    let mut url = url::Url::parse(AUTHORIZE_URL).unwrap();
    url.query_pairs_mut()
        .append_pair("client_id", cfg.client_id.trim())
        .append_pair("redirect_uri", &redirect_uri())
        .append_pair("response_type", "code")
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state);

    let (tx, rx) = oneshot::channel();
    *sc.cancel_login.lock().unwrap() = Some(tx);
    open(url.as_str())?;

    let code = tokio::select! {
        r = wait_for_code(&listener, &state) => r,
        _ = rx => Err("cancelled".to_string()),
        _ = tokio::time::sleep(Duration::from_secs(300)) => Err("timeout".to_string()),
    };
    sc.cancel_login.lock().unwrap().take();
    let code = code?;

    let res = sc
        .http
        .post(TOKEN_URL)
        .header("accept", "application/json; charset=utf-8")
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", cfg.client_id.trim()),
            ("client_secret", cfg.client_secret.trim()),
            ("redirect_uri", redirect_uri().as_str()),
            ("code_verifier", verifier.as_str()),
            ("code", code.as_str()),
        ])
        .send()
        .await
        .map_err(|_| "network")?;
    if !res.status().is_success() {
        return Err("token_rejected".into());
    }
    let tr: TokenResponse = res.json().await.map_err(|_| "token_rejected")?;
    sc.set_tokens(Some(tr.into_tokens(None))).await
}

pub fn cancel(sc: &Sc) {
    if let Some(tx) = sc.cancel_login.lock().unwrap().take() {
        let _ = tx.send(());
    }
}

async fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    loop {
        let (mut sock, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let Some(target) = read_target(&mut sock).await else {
            continue;
        };
        let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
            respond(&mut sock, 400, "").await;
            continue;
        };
        if url.path() != "/callback" {
            respond(&mut sock, 404, "").await;
            continue;
        }
        let get = |k: &str| {
            url.query_pairs()
                .find(|(key, _)| key == k)
                .map(|(_, v)| v.into_owned())
        };
        if get("state").as_deref() != Some(state) {
            respond(&mut sock, 400, &page(false)).await;
            return Err("state_mismatch".into());
        }
        if get("error").is_some() {
            respond(&mut sock, 200, &page(false)).await;
            return Err("denied".into());
        }
        if let Some(code) = get("code") {
            respond(&mut sock, 200, &page(true)).await;
            return Ok(code);
        }
        respond(&mut sock, 400, &page(false)).await;
        return Err("denied".into());
    }
}

async fn read_target(sock: &mut TcpStream) -> Option<String> {
    let mut buf = vec![0u8; 8192];
    let mut len = 0;
    while len < buf.len() {
        let n = tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf[len..]))
            .await
            .ok()?
            .ok()?;
        if n == 0 {
            break;
        }
        len += n;
        if buf[..len].windows(2).any(|w| w == b"\r\n") {
            break;
        }
    }
    let text = String::from_utf8_lossy(&buf[..len]);
    let line = text.lines().next()?;
    let mut parts = line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    Some(parts.next()?.to_string())
}

async fn respond(sock: &mut TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        _ => "Bad Request",
    };
    let msg = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(msg.as_bytes()).await;
    let _ = sock.shutdown().await;
}

fn page(ok: bool) -> String {
    let (title, text) = if ok {
        (
            "Вы вошли",
            "Эту вкладку можно закрыть. SoundClaude уже открыт на вашем компьютере.",
        )
    } else {
        (
            "Вход не завершён",
            "Вернитесь в приложение и нажмите «Войти через браузер» ещё раз.",
        )
    };
    let bars: String = [14, 26, 40, 22, 52, 34, 18, 44, 28, 12]
        .iter()
        .enumerate()
        .map(|(i, h)| {
            format!(
                "<i style=\"height:{h}px;animation-delay:{}ms\"></i>",
                i * 70
            )
        })
        .collect();
    format!(
        r#"<!doctype html><html lang="ru"><meta charset="utf-8"><title>{title}</title>
<style>
html,body{{margin:0;height:100%;background:#E6E8EB;color:#000;font:16px/1.5 "Segoe UI",system-ui,sans-serif}}
main{{height:100%;display:grid;place-content:center;justify-items:start;padding:0 12vw}}
.w{{display:flex;gap:5px;align-items:center;height:60px;margin-bottom:28px}}
.w i{{width:5px;border-radius:3px;background:{color};transform-origin:center;animation:r .9s cubic-bezier(.2,1.4,.4,1) both}}
@keyframes r{{from{{transform:scaleY(.05)}}}}
h1{{font-size:44px;line-height:1.05;letter-spacing:-.02em;margin:0 0 12px;font-weight:700}}
p{{margin:0;color:#4A4F57;max-width:34em}}
</style><main><div class="w">{bars}</div><h1>{title}</h1><p>{text}</p></main></html>"#,
        color = if ok { "#FF5500" } else { "#8A9099" }
    )
}
