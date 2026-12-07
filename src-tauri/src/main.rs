// No console window, in debug builds too: the app is launched from Explorer and autostart.
#![windows_subsystem = "windows"]

fn main() {
    soundclaude_lib::run()
}
