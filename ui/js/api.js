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

export const tid = (t) => t.urn || String(t.id);
export const pid = (p) => p.urn || String(p.id);

export function art(obj, size = "t500x500") {
  const u = obj?.artwork_url || obj?.user?.avatar_url || obj?.avatar_url;
  return u ? u.replace("-large", "-" + size) : "";
}

export function playable(t) {
  return t.streamable !== false && t.access !== "blocked";
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

const compact = new Intl.NumberFormat("ru", { notation: "compact", maximumFractionDigits: 1 });
export const fmtCount = (n) => (n == null ? "" : compact.format(n));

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
    no_keys: "Сначала добавьте ключи приложения SoundCloud: инструкция ниже.",
    port_busy: "Порт 8976 занят другой программой. Закройте её и войдите ещё раз.",
    timeout: "Браузер не ответил за 5 минут. Нажмите «Войти через браузер» ещё раз.",
    denied: "Вход отменён в браузере.",
    state_mismatch: "Ответ браузера не прошёл проверку. Войдите ещё раз.",
    token_rejected: "SoundCloud не принял ключи. Проверьте Client ID, Client Secret и адрес возврата.",
    network: "Нет соединения с SoundCloud. Проверьте интернет.",
    browser_failed: "Не удалось открыть браузер по умолчанию.",
    session_expired: "Сессия истекла. Войдите снова.",
    not_logged_in: "Войдите в аккаунт.",
    no_stream: "Этот трек нельзя воспроизвести.",
    no_hls: "Этот формат потока не поддерживается.",
    http_401: "Сессия истекла. Войдите снова.",
    http_403: "SoundCloud ограничил доступ к этому треку.",
    http_404: "Трек больше недоступен.",
    http_429: "SoundCloud просит подождать: слишком много запросов. Попробуйте через минуту.",
  };
  const c = String(code);
  return map[c] || (c.startsWith("http_5") ? "SoundCloud сейчас не отвечает. Попробуйте позже." : "Что-то пошло не так: " + c);
}
