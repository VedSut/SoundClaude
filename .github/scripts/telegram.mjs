// Turns GitHub releases into posts in the Telegram channel. TAG may hold several tags.
// The text is .github/posts/<tag>.html if there is one, otherwise the release notes.
// How to install, the links and the last line are added here, the same for every post.
// DRY=1 prints the posts instead of sending them.
import { readFileSync, existsSync } from "node:fs";

const { TAG, REPO = "VedSut/SoundClaude", GH_TOKEN, TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT, DRY } = process.env;
const SITE = "https://vedsut.github.io/SoundClaude/";
const LIMIT = 4096;                      // Telegram counts the text without the tags

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot);/g, "_");

/** Release notes as Telegram HTML, one entry a line, without their own section on installing. */
function lines(r) {
  const out = [`<b>${esc(r.name || r.tag_name)}</b>`, ""];
  let skip = false;
  for (const raw of (r.body || "").replace(/\r/g, "").split("\n")) {
    const l = raw.trim(), head = l.match(/^#{1,6}\s+(.+)/);
    if (head) skip = /^Установка/i.test(head[1]);
    if (skip || /^(Установка:|Скачайте `)/.test(l)) continue;
    if (head) out.push("", `<b>${inline(head[1].replace(/\*\*/g, ""))}</b>`);
    else out.push(inline(l.replace(/^[-*]\s+/, "• ")));
  }
  return out;
}

function post(r) {
  const file = new URL(`../posts/${r.tag_name}.html`, import.meta.url);
  const all = /^v[\d.]+$/.test(r.tag_name) && existsSync(file) ? readFileSync(file, "utf8").replace(/\r/g, "").trim().split("\n") : lines(r);
  const apk = r.assets.find((a) => a.name.endsWith(".apk"));
  const foot = `\n\n<b>Как поставить</b>\n• Windows: нажмите «Обновить» в приложении или скачайте установщик`
    + (apk ? `\n• Android 8 и новее: скачайте <code>${esc(apk.name)}</code> и откройте на телефоне` : "")
    + `\n\nСкачать: ${esc(r.html_url)}\nСайт: ${SITE}\n\n<i>Нашли ошибку, пишите в комментарии.</i>`;
  const build = (n) => all.slice(0, n).join("\n").replace(/\n{3,}/g, "\n\n").trim() + (n < all.length ? "\n\nПродолжение на GitHub, ссылка ниже." : "") + foot;
  let n = all.length;
  while (n > 0 && plain(build(n)).length > LIMIT) n--;
  return build(n);
}

async function release(tag) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, { headers: { accept: "application/vnd.github+json", ...(GH_TOKEN && { authorization: `Bearer ${GH_TOKEN}` }) } });
  if (!r.ok) throw new Error(`GitHub: ${r.status} for ${tag}`);
  return r.json();
}

if (!DRY && !BOT) throw new Error("No TELEGRAM_BOT_TOKEN secret in the repository");
// all of them are read before the first one is sent: a typo must not leave half a set
const releases = [];
for (const tag of TAG.split(/\s+/).filter(Boolean)) releases.push(await release(tag));

for (const [i, r] of releases.entries()) {
  const text = post(r);
  if (DRY) { console.log(text, `\n===== ${plain(text).length}`); continue; }
  if (i) await new Promise((f) => setTimeout(f, 3500));          // a channel takes about 20 posts a minute
  const a = await fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: TELEGRAM_CHAT, text, parse_mode: "HTML", link_preview_options: { url: r.html_url } }),
  }).then((x) => x.json());
  if (!a.ok) throw new Error(`Telegram, ${r.tag_name}: ${a.description}`);
  console.log("posted", r.tag_name, a.result.message_id);
}
