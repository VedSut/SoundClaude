//! "Listening to SoundClaude" in the user's Discord profile. Off unless the
//! user turns it on. Talks to the Discord app on this computer over its local
//! named pipe; no Discord login, token or network request is involved.
//!
//! One worker thread owns the pipe. The UI only says what is playing; the
//! worker connects, reconnects when Discord restarts, and spaces updates out.

use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::File;
use std::io::{Error, ErrorKind, Read, Result as IoResult, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Public id of the "SoundClaude" application on discord.com/developers.
const CLIENT_ID: &str = "1581458923372945510";

const RETRY: Duration = Duration::from_secs(15);
/// Discord accepts 5 updates per 20 s.
const SPACING: Duration = Duration::from_secs(4);
/// The links carry the current second, so they are renewed while a track plays.
const REFRESH: Duration = Duration::from_secs(10);
const REPLY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_FRAME: usize = 64 * 1024;

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
const OP_PING: u32 = 3;
const OP_PONG: u32 = 4;

/// What is playing, as the UI reports it. Times are Unix milliseconds.
#[derive(Deserialize, Clone, PartialEq)]
pub struct Playing {
    title: String,
    artist: String,
    art: String,
    url: String,
    start: u64,
    end: u64,
    /// Playback speed.
    rate: f64,
    /// What the user lets the status show.
    #[serde(default = "yes")]
    cover: bool,
    #[serde(default = "yes")]
    button: bool,
    #[serde(default = "yes")]
    timer: bool,
}

fn yes() -> bool {
    true
}

enum Msg {
    Enable(bool),
    Show(Option<Playing>),
}

pub struct Discord(Mutex<Sender<Msg>>);

impl Discord {
    pub fn new(app: AppHandle) -> Self {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || worker(app, rx));
        Self(Mutex::new(tx))
    }

    pub fn enable(&self, on: bool) {
        self.send(Msg::Enable(on));
    }

    pub fn show(&self, p: Option<Playing>) {
        self.send(Msg::Show(p));
    }

    fn send(&self, m: Msg) {
        if let Ok(tx) = self.0.lock() {
            let _ = tx.send(m);
        }
    }
}

/// Discord wants 2 to 128 characters.
fn text(s: &str) -> String {
    let mut out: String = s.trim().chars().take(128).collect();
    while out.chars().count() < 2 {
        out.push('\u{2800}'); // blank that Discord does not trim away
    }
    out
}

/// An https link on `domain` (or below it), without its query string.
fn link(s: &str, domain: &str) -> Option<String> {
    let mut u = url::Url::parse(s).ok()?;
    let host = u.host_str()?;
    if u.scheme() != "https" || !(host == domain || host.ends_with(&format!(".{domain}"))) {
        return None;
    }
    u.set_query(None);
    u.set_fragment(None);
    let s = u.to_string();
    (s.len() <= 256).then_some(s)
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Probably at most 32 bytes (a Cyrillic letter takes two): with a longer one Discord on this
/// computer still shows the status, but nobody else gets it.
const BUTTON: &str = "С этой секунды";

/// The mark SoundCloud links use to start from a given moment: `#t=1%3A23`.
/// With a bare colon the site ignores it and starts from the beginning.
fn moment(p: &Playing, now: u64) -> String {
    let heard = now.min(p.end).saturating_sub(p.start) as f64 / 1000.0 * p.rate.clamp(0.1, 10.0);
    let s = heard as u64;
    match s / 3600 {
        0 => format!("#t={}%3A{:02}", s / 60, s % 60),
        h => format!("#t={h}%3A{:02}%3A{:02}", s / 60 % 60, s % 60),
    }
}

fn activity(p: &Playing, now: u64) -> Value {
    let mut a = json!({
        "type": 2, // listening
        "details": text(&p.title),
        "state": text(&p.artist),
        "instance": false,
    });
    if p.timer && p.end > p.start {
        a["timestamps"] = json!({ "start": p.start, "end": p.end });
    }
    if let Some(art) = link(&p.art, "sndcdn.com").filter(|_| p.cover) {
        a["assets"] = json!({ "large_image": art });
    }
    if let Some(url) = link(&p.url, "soundcloud.com") {
        let url = url + &moment(p, now);
        a["details_url"] = json!(url); // the title is a link too
        if p.button {
            a["buttons"] = json!([{ "label": BUTTON, "url": url }]);
        }
    }
    a
}

fn frame(op: u32, body: &Value) -> Vec<u8> {
    let body = body.to_string().into_bytes();
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend(op.to_le_bytes());
    out.extend((body.len() as u32).to_le_bytes());
    out.extend(body);
    out
}

/// Takes one complete frame off the front of `buf`, if there is one.
fn take_frame(buf: &mut Vec<u8>) -> IoResult<Option<(u32, Value)>> {
    if buf.len() < 8 {
        return Ok(None);
    }
    let word = |i: usize| u32::from_le_bytes([buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]);
    let (op, len) = (word(0), word(4) as usize);
    if len > MAX_FRAME {
        return Err(Error::new(ErrorKind::InvalidData, "frame too long"));
    }
    if buf.len() < 8 + len {
        return Ok(None);
    }
    let body = serde_json::from_slice(&buf[8..8 + len]).unwrap_or(Value::Null);
    buf.drain(..8 + len);
    Ok(Some((op, body)))
}

struct Conn {
    pipe: File,
    buf: Vec<u8>,
}

impl Conn {
    fn open() -> Option<Self> {
        (0..10).find_map(|i| {
            let pipe = File::options().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{i}")).ok()?;
            let mut c = Conn { pipe, buf: Vec::new() };
            c.pipe.write_all(&frame(OP_HANDSHAKE, &json!({ "v": 1, "client_id": CLIENT_ID }))).ok()?;
            let t = Instant::now();
            while t.elapsed() < REPLY_TIMEOUT {
                if c.poll().ok()? {
                    return Some(c);
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            None
        })
    }

    /// Handles everything Discord has sent, without waiting for more.
    /// Ok(true) if at least one ordinary reply was among it.
    fn poll(&mut self) -> IoResult<bool> {
        let n = waiting(&self.pipe)?;
        if n > 0 {
            let mut chunk = vec![0; n.min(MAX_FRAME)];
            let got = self.pipe.read(&mut chunk)?;
            self.buf.extend_from_slice(&chunk[..got]);
        }
        let mut replied = false;
        while let Some((op, body)) = take_frame(&mut self.buf)? {
            match op {
                OP_PING => self.pipe.write_all(&frame(OP_PONG, &body))?,
                OP_CLOSE => return Err(Error::new(ErrorKind::ConnectionAborted, body.to_string())),
                _ => {
                    #[cfg(debug_assertions)]
                    eprintln!("discord: {} {}", body["cmd"], if body["evt"] == "ERROR" { &body["data"] } else { &body["evt"] });
                    replied = true;
                }
            }
        }
        Ok(replied)
    }

    fn set_activity(&mut self, p: &Option<Playing>) -> IoResult<()> {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        self.pipe.write_all(&frame(OP_FRAME, &json!({
            "cmd": "SET_ACTIVITY",
            "args": { "pid": std::process::id(), "activity": p.as_ref().map(|p| activity(p, unix_ms())) },
            "nonce": nonce.to_string(),
        })))
    }
}

/// Bytes ready to read; fails once Discord has closed its end.
#[cfg(windows)]
fn waiting(pipe: &File) -> IoResult<usize> {
    use std::os::windows::io::AsRawHandle;
    let mut n = 0u32;
    let ok = unsafe {
        windows_sys::Win32::System::Pipes::PeekNamedPipe(
            pipe.as_raw_handle() as _,
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            &mut n,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 { Err(Error::last_os_error()) } else { Ok(n as usize) }
}

#[cfg(not(windows))]
fn waiting(_: &File) -> IoResult<usize> {
    Err(ErrorKind::Unsupported.into())
}

fn worker(app: AppHandle, rx: Receiver<Msg>) {
    let report = |s: &str| { let _ = app.emit("discord-state", s); };
    let mut on = false;
    let mut want: Option<Playing> = None;
    let mut shown: Option<Playing> = None;
    let mut conn: Option<Conn> = None;
    let mut last_try: Option<Instant> = None;
    let mut last_send: Option<Instant> = None;
    let due = |t: Option<Instant>, every: Duration| t.is_none_or(|t| t.elapsed() >= every);

    loop {
        // off: sleep until the UI says something; on: also look after the pipe
        let msg = if on {
            match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        } else {
            match rx.recv() { Ok(m) => Some(m), Err(_) => return }
        };
        match msg {
            Some(Msg::Show(p)) => want = p,
            Some(Msg::Enable(true)) => {
                if !on { last_try = None; }
                on = true;
                report(if conn.is_some() { "connected" } else { "waiting" });
            }
            Some(Msg::Enable(false)) => {
                on = false;
                if let Some(mut c) = conn.take() {
                    let _ = c.set_activity(&None);
                    // closing at once could drop the message
                    std::thread::sleep(Duration::from_millis(200));
                    let _ = c.poll();
                }
                report("off");
            }
            None => {}
        }
        if !on {
            continue;
        }
        if conn.is_none() && due(last_try, RETRY) {
            conn = Conn::open();
            last_try = Some(Instant::now());
            shown = None;
            report(if conn.is_some() { "connected" } else { "waiting" });
        }
        let Some(c) = conn.as_mut() else { continue };
        let mut ok = c.poll().is_ok();
        let old = want.is_some() && due(last_send, REFRESH);
        if ok && (old || (want != shown && due(last_send, SPACING))) {
            ok = c.set_activity(&want).is_ok();
            last_send = Some(Instant::now());
            shown = want.clone();
        }
        if !ok {
            conn = None;
            last_try = Some(Instant::now());
            report("waiting");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip() {
        let a = json!({ "a": "трек" });
        let mut buf = frame(OP_FRAME, &a);
        buf.extend(frame(OP_PING, &json!(1)));
        let tail = buf.split_off(buf.len() - 1);
        assert_eq!(take_frame(&mut buf).unwrap(), Some((OP_FRAME, a)));
        assert_eq!(take_frame(&mut buf).unwrap(), None); // the rest has not arrived yet
        buf.extend(tail);
        assert_eq!(take_frame(&mut buf).unwrap(), Some((OP_PING, json!(1))));
        assert!(buf.is_empty());
        assert!(take_frame(&mut vec![0xff; 8]).is_err());
    }

    #[test]
    fn text_fits_discord() {
        assert_eq!(text("я").chars().count(), 2);
        assert_eq!(text(&"я".repeat(300)).chars().count(), 128);
        assert_eq!(text(" ok "), "ok");
    }

    #[test]
    fn links_carry_the_moment() {
        let p = |rate| Playing { title: "a".into(), artist: "b".into(), art: String::new(), url: "https://soundcloud.com/a/b?x=1".into(), start: 1_000, end: 9_000_000, rate, cover: true, button: true, timer: true };
        assert_eq!(activity(&p(1.0), 84_000)["buttons"][0]["url"], "https://soundcloud.com/a/b#t=1%3A23");
        assert_eq!(moment(&p(2.0), 11_000), "#t=0%3A20");
        assert_eq!(moment(&p(1.0), 3_724_000), "#t=1%3A02%3A03");
        assert_eq!(moment(&p(1.0), 0), "#t=0%3A00");
    }

    #[test]
    fn button_fits_in_32_bytes() {
        assert!(BUTTON.len() <= 32);
    }

    #[test]
    fn only_soundcloud_links() {
        assert_eq!(link("https://soundcloud.com/a/b?si=1#t", "soundcloud.com").as_deref(), Some("https://soundcloud.com/a/b"));
        assert!(link("https://i1.sndcdn.com/x.jpg", "sndcdn.com").is_some());
        assert!(link("http://soundcloud.com/a", "soundcloud.com").is_none());
        assert!(link("https://evilsoundcloud.com/a", "soundcloud.com").is_none());
        assert!(link("", "soundcloud.com").is_none());
    }
}
