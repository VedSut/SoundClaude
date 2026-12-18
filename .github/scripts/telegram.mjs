// Turns GitHub releases into posts in the Telegram channel. TAG may hold several
// tags; a release that is no longer the latest gets its date, no sound, and a
// button to the current version instead of its own old files.
// DRY=1 prints the post instead of sending it.
const { TAG, REPO = "VedSut/SoundClaude", GH_TOKEN, TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT, DRY } = process.env;
const SITE = "https://vedsut.github.io/SoundClaude/";
const LIMIT = 4096;                      // Telegram counts the text without the tags

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot);/g, "_");

/** Release notes as Telegram HTML, one entry a line; how to install is left to the buttons. */
function lines(md) {
  const out = [];
  let skip = false;
  for (const raw of md.replace(/\r/g, "").split("\n")) {
    const l = raw.trim(), head = l.match(/^#{1,6}\s+(.+)/);
    if (head) skip = /^Установка/i.test(head[1]);
    if (skip || /^(Установка:|Скачайте `)/.test(l)) continue;
    if (head) out.push("", `<b>${inline(head[1].replace(/\*\*/g, ""))}</b>`);
    else out.push(inline(l.replace(/^[-*]\s+/, "• ")));
  }
  return out;
}

function post(r, old) {
  const day = new Date(r.published_at).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" });
  const top = `<b>${esc(r.name || r.tag_name)}</b>\n${old ? `<i>Вышла ${day}</i>\n` : ""}\n`;
  const foot = `\n\nСайт: ${SITE}`, more = `\n\n<a href="${esc(r.html_url)}">Читать дальше на GitHub</a>`;
  const all = lines(r.body || "");
  const build = (n) => top + all.slice(0, n).join("\n").replace(/\n{3,}/g, "\n\n").trim() + (n < all.length ? more : "") + foot;
  let n = all.length;
  while (n > 0 && plain(build(n)).length > LIMIT) n--;
  return build(n);
}

async function github(path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/${path}`, { headers: { accept: "application/vnd.github+json", ...(GH_TOKEN && { authorization: `Bearer ${GH_TOKEN}` }) } });
  if (!r.ok) throw new Error(`GitHub: ${r.status} for ${path}`);
  return r.json();
}

if (!DRY && !BOT) throw new Error("No TELEGRAM_BOT_TOKEN secret in the repository");
const latest = (await github("latest")).tag_name;
// all of them are read before the first one is sent: a typo must not leave half a set
const releases = [];
for (const tag of TAG.split(/\s+/).filter(Boolean)) releases.push(await github("tags/" + encodeURIComponent(tag)));

for (const [i, r] of releases.entries()) {
  const old = r.tag_name !== latest;
  const file = (re) => r.assets.find((a) => re.test(a.name))?.browser_download_url;
  const row = old ? [{ text: "Скачать последнюю версию", url: SITE + "#download" }]
    : [["Windows", file(/setup\.exe$/)], ["Android", file(/\.apk$/)]].filter(([, url]) => url).map(([text, url]) => ({ text: `Скачать для ${text}`, url }));
  const body = {
    chat_id: TELEGRAM_CHAT, text: post(r, old), parse_mode: "HTML", link_preview_options: { is_disabled: true }, disable_notification: old,
    reply_markup: { inline_keyboard: [row, [{ text: "Сайт", url: SITE }, { text: "GitHub", url: r.html_url }]].filter((x) => x.length) },
  };
  if (DRY) { console.log(body.text, "\n", JSON.stringify(body.reply_markup), plain(body.text).length); continue; }
  if (i) await new Promise((f) => setTimeout(f, 3500));          // a channel takes about 20 posts a minute
  const a = await fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
  if (!a.ok) throw new Error(`Telegram, ${r.tag_name}: ${a.description}`);
  console.log("posted", r.tag_name, a.result.message_id);
}
