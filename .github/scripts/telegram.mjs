// Turns a GitHub release into a post in the Telegram channel.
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
    if (skip) continue;
    if (head) out.push("", `<b>${inline(head[1].replace(/\*\*/g, ""))}</b>`);
    else out.push(inline(l.replace(/^[-*]\s+/, "• ")));
  }
  return out;
}

function post(r) {
  const top = `<b>${esc(r.name || r.tag_name)}</b>\n\n`;
  const foot = `\n\nСайт: ${SITE}`, more = `\n\n<a href="${esc(r.html_url)}">Читать дальше на GitHub</a>`;
  const all = lines(r.body || "");
  const build = (n) => top + all.slice(0, n).join("\n").replace(/\n{3,}/g, "\n\n").trim() + (n < all.length ? more : "") + foot;
  let n = all.length;
  while (n > 0 && plain(build(n)).length > LIMIT) n--;
  return build(n);
}

const gh = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(TAG)}`, { headers: { accept: "application/vnd.github+json", ...(GH_TOKEN && { authorization: `Bearer ${GH_TOKEN}` }) } });
if (!gh.ok) throw new Error(`GitHub: ${gh.status} for ${TAG}`);
const release = await gh.json();
const file = (re) => release.assets.find((a) => re.test(a.name))?.browser_download_url;
const row = [["Windows", file(/setup\.exe$/)], ["Android", file(/\.apk$/)]].filter(([, url]) => url).map(([text, url]) => ({ text: `Скачать для ${text}`, url }));
const body = {
  chat_id: TELEGRAM_CHAT, text: post(release), parse_mode: "HTML", link_preview_options: { is_disabled: true },
  reply_markup: { inline_keyboard: [row, [{ text: "Сайт", url: SITE }, { text: "GitHub", url: release.html_url }]].filter((x) => x.length) },
};

if (DRY) console.log(body.text, "\n", JSON.stringify(body.reply_markup), plain(body.text).length);
else {
  if (!BOT) throw new Error("No TELEGRAM_BOT_TOKEN secret in the repository");
  const r = await fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
  if (!r.ok) throw new Error(`Telegram: ${r.description}`);
  console.log("posted", r.result.message_id);
}
