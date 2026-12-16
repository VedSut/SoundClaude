// Every command of the app is listed here, so that each window can be given
// only the ones it needs (see capabilities/). A new command goes into this
// list and into the capability of the window that calls it.
const COMMANDS: &[&str] = &[
    "status",
    "browsers",
    "login",
    "login_token",
    "check_update",
    "cancel_login",
    "logout",
    "api_get",
    "api_send",
    "resolve_stream",
    "waveform",
    "open_external",
    "autostart",
    "mini_show",
    "mini_hide",
    "show_main",
    "set_pinned",
    "quit",
    "mini_close",
    "set_close_to_tray",
    "set_tray_tooltip",
    "discord_enable",
    "discord_set",
    "data_load",
    "data_save",
    "hotkeys_set",
    "update_install",
    "offline_save",
    "track_audio",
    "save_clip",
    "offline_list",
    "offline_read",
    "offline_remove",
    "overlay_show",
    "overlay_get",
    "resolve_link",
    "lyrics_search",
    "lastfm_status",
    "lastfm_start",
    "lastfm_finish",
    "lastfm_disconnect",
    "lastfm_send",
    "notify",
    "save_picture",
];

fn main() {
    let attrs = tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attrs).expect("failed to run tauri-build");
}
