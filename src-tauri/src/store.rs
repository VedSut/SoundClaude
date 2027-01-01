//! Small JSON files in the app data folder.

use serde::{de::DeserializeOwned, Serialize};
use std::path::Path;
static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn load<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn save<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let _write = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn remove(path: &Path) {
    let _write = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let _ = std::fs::remove_file(path);
}

#[cfg(test)]
mod tests {
    #[test]
    fn concurrent_writes_keep_valid_json() {
        let dir = std::env::temp_dir().join(format!("soundclaude-store-{}-{}",
            std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("queue.json");
        let start = std::sync::Arc::new(std::sync::Barrier::new(8));
        let threads: Vec<_> = (0..8).map(|writer| {
            let path = path.clone();
            let start = start.clone();
            std::thread::spawn(move || {
                start.wait();
                for n in 0..30 { super::save(&path, &(writer, n)).unwrap(); }
            })
        }).collect();
        for t in threads { t.join().unwrap(); }
        assert!(super::load::<(usize, usize)>(&path).is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
