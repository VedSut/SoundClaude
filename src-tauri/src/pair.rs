//! "Connect a phone": hands a signed-in session to SoundClaude on Android, or
//! takes one from it, through the same small relay people listen together on.
//!
//! The QR code on this screen carries a fresh public key and a secret that
//! never touch the network; together with the phone's key they give both sides
//! the same two AES-256-GCM keys (ECDH P-256, HKDF-SHA256). The relay only sees
//! sealed pieces. The token stays in Rust: the page gets pieces to pass on.
//! The phone's side is android/…/features/Pairing.kt.

use crate::api::Sc;
use aes_gcm::aead::Aead;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use p256::ecdh::EphemeralSecret;
use p256::elliptic_curve::rand_core::{OsRng, RngCore};
use p256::elliptic_curve::sec1::ToEncodedPoint;
use p256::PublicKey;
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

const ABC: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/// How long a code may be scanned; the page shows a new one before that.
const FRESH: Duration = Duration::from_secs(150);
const PIECE: usize = 2200;
const MAX: usize = 24_000_000;

struct Keys {
    mine: Aes256Gcm,
    theirs: Aes256Gcm,
    code: String,
    sent: u64,
    got: u64,
}

impl Keys {
    fn new(shared: &[u8], secret: &[u8], pc: &[u8], phone: &[u8]) -> Keys {
        let mut info = b"soundclaude pair 1".to_vec();
        info.extend_from_slice(pc);
        info.extend_from_slice(phone);
        let mut k = [0u8; 68];
        hkdf::Hkdf::<sha2::Sha256>::new(Some(secret), shared).expand(&info, &mut k).expect("68 bytes is a valid length");
        let code = u32::from_be_bytes([k[64], k[65], k[66], k[67]]) % 10000;
        Keys {
            mine: Aes256Gcm::new_from_slice(&k[..32]).expect("32 bytes"),
            theirs: Aes256Gcm::new_from_slice(&k[32..64]).expect("32 bytes"),
            code: format!("{code:04}"),
            sent: 0,
            got: 0,
        }
    }
    fn nonce(n: u64) -> [u8; 12] {
        let mut b = [0u8; 12];
        b[4..].copy_from_slice(&n.to_be_bytes());
        b
    }
    fn seal(&mut self, data: &[u8]) -> Result<String, String> {
        let out = self.mine.encrypt(Nonce::from_slice(&Self::nonce(self.sent)), data).map_err(|_| "pair_broken")?;
        self.sent += 1;
        Ok(B64.encode(out))
    }
    /// Fails on anything missing, repeated or changed on the way.
    fn open(&mut self, text: &str) -> Result<Vec<u8>, String> {
        let raw = B64.decode(text).map_err(|_| "pair_broken")?;
        let out = self.theirs.decrypt(Nonce::from_slice(&Self::nonce(self.got)), raw.as_slice()).map_err(|_| "pair_broken")?;
        self.got += 1;
        Ok(out)
    }
    /// A message as sealed pieces small enough for the relay.
    fn message(&mut self, m: &Value) -> Result<Vec<String>, String> {
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        z.write_all(m.to_string().as_bytes()).and_then(|_| z.try_finish()).map_err(|_| "pair_broken")?;
        let all = z.finish().map_err(|_| "pair_broken")?;
        let n = all.len().div_ceil(PIECE).max(1);
        all.chunks(PIECE)
            .enumerate()
            .map(|(i, c)| {
                let mut b = vec![u8::from(i + 1 < n)];
                b.extend_from_slice(c);
                Ok(format!("M.{}", self.seal(&b)?))
            })
            .collect()
    }
}

struct Pairing {
    /// The phone signs this computer in (otherwise the other way round).
    want: bool,
    own: Option<EphemeralSecret>,
    public: Vec<u8>,
    secret: [u8; 16],
    born: Instant,
    keys: Option<Keys>,
    parts: Vec<u8>,
    allowed: bool,
    /// What has arrived may be merged: only after a session went through.
    library: bool,
}

#[derive(Default)]
pub struct Pair(Mutex<Option<Pairing>>);

#[derive(Serialize)]
pub struct Code {
    room: String,
    size: usize,
    /// The QR code's modules row by row, '1' is dark.
    cells: String,
}

#[derive(Serialize, Default)]
pub struct Event {
    kind: &'static str,
    /// Frames to pass on to the phone.
    send: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    me: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    library: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    why: Option<String>,
}

/// A new code to show. `want`: this computer asks the phone for a session.
#[tauri::command]
pub async fn pair_start(sc: State<'_, Sc>, pair: State<'_, Pair>, want: bool) -> Result<Code, String> {
    if want == sc.logged_in().await {
        return Err(if want { "pair_signed_in" } else { "not_logged_in" }.into());
    }
    let own = EphemeralSecret::random(&mut OsRng);
    let public = own.public_key().to_encoded_point(false).as_bytes().to_vec();
    let (mut secret, mut r) = ([0u8; 16], [0u8; 8]);
    OsRng.fill_bytes(&mut secret);
    OsRng.fill_bytes(&mut r);
    let room: String = r.iter().map(|b| ABC[*b as usize % ABC.len()] as char).collect();
    let text = format!("SOUNDCLAUDE1.{room}.{}.{}.{}", if want { "G" } else { "S" }, B64.encode(&public), B64.encode(secret));
    let code = draw(room, text)?;
    *pair.0.lock().unwrap() = Some(Pairing { want, own: Some(own), public, secret, born: Instant::now(), keys: None, parts: vec![], allowed: false, library: false });
    Ok(code)
}

fn draw(room: String, text: String) -> Result<Code, String> {
    let qr = qrcode::QrCode::with_error_correction_level(text, qrcode::EcLevel::L).map_err(|_| "pair_broken")?;
    let cells = qr.to_colors().iter().map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' }).collect();
    Ok(Code { room, size: qr.width(), cells })
}

/// The code for the remote control (ui/js/remote.js makes its text).
#[tauri::command]
pub fn qr(text: String) -> Result<Code, String> {
    draw(String::new(), text)
}

#[tauri::command]
pub fn pair_stop(pair: State<'_, Pair>) {
    *pair.0.lock().unwrap() = None;
}

/// One frame from the room. None: nothing to do yet, or not for us.
#[tauri::command]
pub async fn pair_frame(sc: State<'_, Sc>, pair: State<'_, Pair>, frame: String) -> Result<Option<Event>, String> {
    let m = {
        let mut g = pair.0.lock().unwrap();
        let Some(p) = g.as_mut() else { return Ok(None) };
        if let Some(rest) = frame.strip_prefix("H.") {
            return hello(p, rest);
        }
        let Some(rest) = frame.strip_prefix("M.") else { return Ok(None) };
        let Some(m) = piece(p, rest)? else { return Ok(None) };
        m
    };
    let kind = m["t"].as_str().unwrap_or_default();
    let mut ev = Event::default();
    match kind {
        "ok" => ev.kind = "ok",
        "done" => ev.kind = "done",
        "no" => {
            ev.kind = "no";
            ev.why = Some(m["why"].as_str().unwrap_or_default().chars().take(40).collect());
        }
        "library" => {
            let mut g = pair.0.lock().unwrap();
            let Some(p) = g.as_mut().filter(|p| p.want && p.library) else { return Ok(None) };
            p.library = false;
            ev.kind = "library";
            ev.data = Some(m["data"].clone());
        }
        "session" => {
            let born = {
                let mut g = pair.0.lock().unwrap();
                let Some(p) = g.as_mut().filter(|p| p.want && !p.allowed) else { return Ok(None) };
                p.allowed = true;
                p.born
            };
            let token = crate::auth::clean_token(m["token"].as_str().unwrap_or_default());
            let res = match token.as_deref() {
                Some(t) => sc.session_profile(t).await.and_then(|p| p.ok_or("token_rejected".into())),
                None => Err("token_bad".into()),
            };
            let mut session = sc.session.lock().await;
            let mut g = pair.0.lock().unwrap();
            let Some(p) = g.as_mut().filter(|p| p.born == born && p.want && p.allowed) else { return Ok(None) };
            let Some(k) = p.keys.as_mut() else { return Ok(None) };
            match res {
                Ok(me) => {
                    let next = crate::api::Session { oauth_token: token.ok_or("token_bad")?, ..Default::default() };
                    crate::api::save_session(&sc.dir.join("session.json"), &next)?;
                    *session = Some(next);
                    ev.kind = "session";
                    ev.send = k.message(&json!({ "t": "ok" }))?;
                    ev.me = Some(me);
                    ev.library = Some(m["library"].as_bool() == Some(true));
                    p.allowed = true;
                    p.library = true;
                }
                Err(e) => {
                    p.allowed = false;
                    ev.kind = "failed";
                    ev.send = k.message(&json!({ "t": "no", "why": e }))?;
                    ev.why = Some(e);
                }
            }
        }
        _ => return Ok(None),
    }
    Ok(Some(ev))
}

/// The first phone that knows the secret from the QR code gets the line.
fn hello(p: &mut Pairing, rest: &str) -> Result<Option<Event>, String> {
    if p.keys.is_some() || p.born.elapsed() > FRESH {
        return Ok(None);
    }
    let Some((key, name)) = rest.split_once('.') else { return Ok(None) };
    let Ok(phone) = B64.decode(key) else { return Ok(None) };
    if phone.len() != 65 {
        return Ok(None);
    }
    // checks that the point lies on the curve
    let Ok(public) = PublicKey::from_sec1_bytes(&phone) else { return Ok(None) };
    let Some(own) = p.own.take() else { return Ok(None) };
    let mut k = Keys::new(own.diffie_hellman(&public).raw_secret_bytes(), &p.secret, &p.public, &phone);
    let name = k.open(name)?;                              // somebody without the secret ends this code
    let name: String = String::from_utf8_lossy(&name).chars().filter(|c| !c.is_control()).take(60).collect();
    let pc = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Компьютер".into());
    let send = k.message(&json!({ "t": "hi", "name": pc }))?;
    let code = k.code.clone();
    p.keys = Some(k);
    Ok(Some(Event { kind: "hello", send, device: Some(name), code: Some(code), ..Default::default() }))
}

/// Opens a piece; returns the message once its last piece is here.
fn piece(p: &mut Pairing, text: &str) -> Result<Option<Value>, String> {
    let Some(k) = p.keys.as_mut() else { return Ok(None) };
    let b = k.open(text)?;
    let Some((more, rest)) = b.split_first() else { return Err("pair_broken".into()) };
    p.parts.extend_from_slice(rest);
    if p.parts.len() > MAX {
        return Err("pair_broken".into());
    }
    if *more == 1 {
        return Ok(None);
    }
    let parts = std::mem::take(&mut p.parts);
    let mut out = String::new();
    flate2::read::ZlibDecoder::new(parts.as_slice()).take(MAX as u64).read_to_string(&mut out).map_err(|_| "pair_broken")?;
    serde_json::from_str(&out).map(Some).map_err(|_| "pair_broken".into())
}

/// "Allow" was pressed here: the session, sealed for that phone.
#[tauri::command]
pub async fn pair_allow(sc: State<'_, Sc>, pair: State<'_, Pair>, library: bool) -> Result<Vec<String>, String> {
    let token = sc.session.lock().await.as_ref().map(|s| s.oauth_token.clone()).ok_or("not_logged_in")?;
    let mut g = pair.0.lock().unwrap();
    let p = g.as_mut().filter(|p| !p.want && !p.allowed).ok_or("pair_broken")?;
    p.allowed = true;
    p.keys.as_mut().ok_or("pair_broken")?.message(&json!({ "t": "session", "token": token, "library": library }))
}

/// Everything else that goes to the phone: "no", "done" and the library.
#[tauri::command]
pub fn pair_send(pair: State<'_, Pair>, kind: String, data: Option<Value>) -> Result<Vec<String>, String> {
    let m = match kind.as_str() {
        "no" => json!({ "t": "no", "why": "denied" }),
        "done" => json!({ "t": "done" }),
        "library" => json!({ "t": "library", "data": data }),
        _ => return Err("pair_broken".into()),
    };
    let mut g = pair.0.lock().unwrap();
    let k = g.as_mut().and_then(|p| p.keys.as_mut()).ok_or("pair_broken")?;
    k.message(&m)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    /// The same numbers stand in android/…/PairTest.kt: the two apps must not drift apart.
    #[test]
    fn same_as_phone() {
        let mut k = Keys::new(&[1; 32], &[2; 16], &[3; 65], &[4; 65]);
        assert_eq!(k.code, "2353");
        assert_eq!(k.open(&B64.encode((0..21).map(|i| u8::from_str_radix(&"cfcb8739f2dfefdcc7dffde6f1a1a72105aed134e6"[i * 2..i * 2 + 2], 16).unwrap()).collect::<Vec<_>>())).unwrap(), b"hello");
        std::mem::swap(&mut k.mine, &mut k.theirs);
        k.sent = 1;
        assert_eq!(hex(&B64.decode(k.seal(b"hello").unwrap()).unwrap()), "16ff0effb089bf5ecd9a41a09e953c158c128551f1");
    }

    #[test]
    fn a_whole_pairing() {
        let own = EphemeralSecret::random(&mut OsRng);
        let public = own.public_key().to_encoded_point(false).as_bytes().to_vec();
        let mut p = Pairing { want: true, own: Some(own), public: public.clone(), secret: [9; 16], born: Instant::now(), keys: None, parts: vec![], allowed: false, library: false };
        let phone = EphemeralSecret::random(&mut OsRng);
        let pp = phone.public_key().to_encoded_point(false).as_bytes().to_vec();
        let shared = phone.diffie_hellman(&PublicKey::from_sec1_bytes(&public).unwrap());
        let mut k = Keys::new(shared.raw_secret_bytes(), &[9; 16], &public, &pp);
        std::mem::swap(&mut k.mine, &mut k.theirs);
        let name = k.seal("Samsung".as_bytes()).unwrap();
        let ev = hello(&mut p, &format!("{}.{name}", B64.encode(&pp))).unwrap().unwrap();
        assert_eq!((ev.device.as_deref(), ev.code.as_deref()), (Some("Samsung"), Some(k.code.as_str())));
        let long = json!({ "t": "library", "data": (0..20000).map(|i| (i * 7919) % 10007).collect::<Vec<i32>>() });
        let parts = k.message(&long).unwrap();
        assert!(parts.len() > 1 && parts.iter().all(|x| x.len() < 3100));
        let mut got = None;
        for x in &parts {
            got = piece(&mut p, &x[2..]).unwrap();
        }
        assert_eq!(got.unwrap(), long);
        assert!(piece(&mut p, &parts[0][2..]).is_err(), "a repeated piece must not open");
        assert!(hello(&mut p, "x.y").unwrap().is_none(), "the line is taken");
    }
}
