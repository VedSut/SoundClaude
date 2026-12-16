//! Tells the page when somebody is talking in Discord or a video is playing in
//! a browser, so the music can step back for a while. Only the loudness of
//! those programs' audio sessions is read, never the sound itself.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;
use tauri::{AppHandle, Emitter};

static ON: AtomicBool = AtomicBool::new(false);
static START: Once = Once::new();

/// `on`: the setting is on and music is playing. Off costs nothing.
#[tauri::command]
pub fn duck_set(app: AppHandle, on: bool) {
    ON.store(on, Ordering::Relaxed);
    if on {
        START.call_once(|| {
            std::thread::spawn(move || watch(app));
        });
    }
}

const PROGRAMS: &[&str] = &[
    "discord.exe", "discordcanary.exe", "discordptb.exe", "telegram.exe",
    "chrome.exe", "firefox.exe", "msedge.exe", "opera.exe", "brave.exe", "browser.exe",
];

fn listened_to(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    #[cfg(debug_assertions)]
    if std::env::var("SC_DUCK_TEST").is_ok_and(|t| t.eq_ignore_ascii_case(&name)) {
        return true;
    }
    PROGRAMS.contains(&name.as_str())
}

/// Turns a stream of "is it loud right now" into "should the music be quiet":
/// a ping of a notification is too short to count, a pause between two
/// sentences too short to bring the music back.
#[derive(Default)]
struct Gate {
    loud_ms: u32,
    gap_ms: u32,
    ducked: bool,
}

impl Gate {
    fn step(&mut self, loud: bool, ms: u32) -> Option<bool> {
        if loud {
            self.loud_ms = self.loud_ms.saturating_add(ms);
            self.gap_ms = 0;
            if !self.ducked && self.loud_ms >= 450 {
                self.ducked = true;
                return Some(true);
            }
        } else {
            self.gap_ms = self.gap_ms.saturating_add(ms);
            if !self.ducked && self.gap_ms >= 300 {
                self.loud_ms = 0;
            }
            if self.ducked && self.gap_ms >= 1500 {
                self.ducked = false;
                self.loud_ms = 0;
                return Some(false);
            }
        }
        None
    }
}

#[cfg(windows)]
fn watch(app: AppHandle) {
    use std::time::Duration;
    const STEP: u32 = 150;
    let mut gate = Gate::default();
    let mut meters = Vec::new();
    let mut age = 0u32;
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
    }
    loop {
        if !ON.load(Ordering::Relaxed) {
            if gate.ducked {
                let _ = app.emit_to("main", "duck", false);
            }
            gate = Gate::default();
            meters.clear();
            age = 0;
            std::thread::sleep(Duration::from_millis(500));
            continue;
        }
        if age == 0 {
            meters = unsafe { sessions() }.unwrap_or_default();
            age = 2000;
        }
        let loud = meters.iter().any(|m| unsafe { m.GetPeakValue() }.is_ok_and(|p| p > 0.012));
        if let Some(d) = gate.step(loud, STEP) {
            let _ = app.emit_to("main", "duck", d);
        }
        age = age.saturating_sub(STEP);
        std::thread::sleep(Duration::from_millis(STEP as u64));
    }
}

#[cfg(windows)]
unsafe fn sessions() -> windows::core::Result<Vec<windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation>> {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let list = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
    let mut out = Vec::new();
    for d in 0..list.GetCount()? {
        let Ok(manager) = list.Item(d).and_then(|dev| dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)) else { continue };
        let Ok(all) = manager.GetSessionEnumerator() else { continue };
        for i in 0..all.GetCount().unwrap_or(0) {
            let Ok(s) = all.GetSession(i).and_then(|s| s.cast::<IAudioSessionControl2>()) else { continue };
            let Ok(pid) = s.GetProcessId() else { continue };
            if pid == 0 || !process_name(pid).is_some_and(|n| listened_to(&n)) {
                continue;
            }
            if let Ok(m) = s.cast() {
                out.push(m);
            }
        }
    }
    Ok(out)
}

#[cfg(windows)]
unsafe fn process_name(pid: u32) -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::*;
    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buf = [0u16; 512];
    let mut len = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
    let _ = CloseHandle(h);
    ok.ok()?;
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    path.rsplit('\\').next().map(str::to_string)
}

#[cfg(not(windows))]
fn watch(_app: AppHandle) {}

#[cfg(test)]
mod tests {
    use super::Gate;

    fn run(g: &mut Gate, loud: bool, ms: u32) -> Vec<bool> {
        (0..ms / 150).filter_map(|_| g.step(loud, 150)).collect()
    }

    #[test]
    fn a_ping_does_not_duck_and_a_pause_does_not_unduck() {
        let mut g = Gate::default();
        assert!(run(&mut g, true, 300).is_empty());
        assert!(run(&mut g, false, 600).is_empty());
        assert_eq!(run(&mut g, true, 600), [true]);
        assert!(run(&mut g, false, 900).is_empty());
        assert!(run(&mut g, true, 300).is_empty());
        assert_eq!(run(&mut g, false, 1800), [false]);
    }
}
