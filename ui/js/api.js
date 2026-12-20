// Bridge to the Rust backend plus small helpers for SoundCloud data.

const T = window.__TAURI__;

export function invoke(cmd, args) {
  if (T) return T.core.invoke(cmd, args);
  if (window.__SC_MOCK__) return window.__SC_MOCK__(cmd, args);
  return Promise.reject("no_backend");
}

export const appWindow = () => (T ? T.window.getCurrentWindow() : null);
export const openExternal = (url) => invoke("open_external", { url }).catch(() => {});

/** GET a list endpoint; works with and without linked partitioning. */
export async function page(path, query) {
  const res = await invoke("api_get", { path, query: query || null });
  if (Array.isArray(res)) return { items: res, next: null };
  return { items: res?.collection || [], next: res?.next_href || null };
}

export const get = (path, query) => invoke("api_get", { path, query: query || null });

/** Feed and search items can wrap the track; playlists are skipped. */
export function trackOf(item) {
  const t = item?.origin ?? item?.track ?? item;
  if (!t || typeof t !== "object") return null;
  if (t.kind && t.kind !== "track") return null;
  return t.title ? t : null;
}

/** Library and selection items wrap the playlist; system playlists (mixes, stations) included. */
export function playlistOf(item) {
  const p = item?.playlist ?? item?.system_playlist ?? item;
  if (!p || typeof p !== "object") return null;
  return p.kind === "playlist" || p.kind === "system-playlist" ? p : null;
}

export const tid = (t) => String(t.id);
/** System playlists are addressed by urn, ordinary ones by numeric id. */
export const pid = (p) => (p.kind === "system-playlist" ? String(p.urn) : String(p.id));

export function art(obj, size = "t500x500") {
  const u = obj?.artwork_url || obj?.calculated_artwork_url || obj?.user?.avatar_url || obj?.avatar_url;
  return u ? u.replace("-large", "-" + size) : "";
}

export function playable(t) {
  return t.policy !== "BLOCK" && t.streamable !== false;
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

const compact = new Intl.NumberFormat("ru", { notation: "compact", maximumFractionDigits: 1 });
export const fmtCount = (n) => (n == null ? "" : compact.format(n));

/** "7,6 млн прослушиваний", "3 лайка": a shortened number takes the genitive plural. */
export function countWord(n, forms, withNumber = true) {
  const word = n >= 1000 ? forms[2] : plural(n, forms);
  return withNumber ? `${fmtCount(n)} ${word}` : word;
}

export function plural(n, [one, few, many]) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Plain-language messages for backend error codes. */
export function explain(code) {
  const map = {
    no_browser: "Не нашёл на компьютере Chrome, Firefox, Edge или другой браузер. Установите любой и войдите снова.",
    browser_closed: "Окно браузера закрыли до входа. Нажмите «Войти через браузер» ещё раз.",
    cancelled: "Вход отменён.",
    timeout: "Вход занял больше 15 минут. Нажмите «Войти через браузер» ещё раз.",
    no_client_id: "Не удалось связаться с сайтом SoundCloud. Проверьте интернет.",
    network: "Нет соединения с SoundCloud. Проверьте интернет.",
    browser_failed: "Не удалось открыть браузер. Закройте его окна входа SoundClaude и попробуйте снова.",
    session_expired: "Сессия истекла. Войдите снова.",
    cookie_unreadable: "Этот браузер шифрует вход так, что другие программы не могут его прочитать (так делают новые версии Chrome). Войдите по коду сессии ниже или выберите Firefox.",
    token_bad: "Это не похоже на код сессии. Скопируйте целиком значение oauth_token — длинную строку, которая начинается с eyJ…",
    token_rejected: "SoundCloud не принял этот код. Возможно, сессия уже закончилась: обновите soundcloud.com в браузере и скопируйте код заново.",
    cookies_locked: "Браузер не даёт прочитать свои файлы. Закройте его полностью и нажмите «Войти через браузер» ещё раз, или выберите Firefox.",
    not_logged_in: "Войдите в аккаунт.",
    no_stream: "Этот трек нельзя воспроизвести.",
    play_gesture: "Нажмите кнопку воспроизведения ещё раз.",
    no_hls: "Этот формат потока не поддерживается.",
    needs_site: "SoundCloud разрешает это только на своём сайте. Открываю страницу в браузере.",
    no_update: "Новой версии нет.",
    http_401: "Сессия истекла. Войдите снова.",
    access_denied: "SoundCloud отклонил запрос. Вход в аккаунт сохранён.",
    login_busy: "Вход уже выполняется. Дождитесь завершения или отмените его.",
    http_403: "SoundCloud ограничил доступ к этому треку.",
    http_404: "Трек больше недоступен.",
    http_429: "SoundCloud просит подождать: слишком много запросов. Попробуйте через минуту.",
  };
  const c = String(code);
  return map[c] || (c.startsWith("http_5") ? "SoundCloud сейчас не отвечает. Попробуйте позже." : "Что-то пошло не так: " + c);
}
