// A poll in the Telegram channel: "what do we make next". OPTIONS are separated
// by "|". STOP closes a poll by the number of its post and prints the votes.
// DRY=1 prints what would be sent.
const { QUESTION = "", OPTIONS = "", STOP = "", TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT: chat_id, DRY } = process.env;

async function call(method, body) {
  if (DRY) { console.log(method, JSON.stringify(body, null, 2)); return null; }
  if (!BOT) throw new Error("No TELEGRAM_BOT_TOKEN secret in the repository");
  const a = await fetch(`https://api.telegram.org/bot${BOT}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  if (!a.ok) throw new Error(`Telegram: ${a.description}`);
  return a.result;
}

if (STOP.trim()) {
  if (!/^\d+$/.test(STOP.trim())) throw new Error("STOP is the number at the end of the post's link");
  const p = await call("stopPoll", { chat_id, message_id: +STOP });
  for (const o of (p?.options || []).sort((a, b) => b.voter_count - a.voter_count)) console.log(o.voter_count, o.text);
} else {
  const options = OPTIONS.split("|").map((s) => s.trim()).filter(Boolean), question = QUESTION.trim();
  if (!question || question.length > 300) throw new Error("The question must have 1 to 300 characters");
  if (options.length < 2 || options.length > 10) throw new Error("A poll takes 2 to 10 options");
  const long = options.find((o) => o.length > 100);
  if (long) throw new Error("Longer than 100 characters: " + long);
  const m = await call("sendPoll", { chat_id, question, options: options.map((text) => ({ text })), is_anonymous: true, allows_multiple_answers: true });
  if (m) console.log("posted", m.message_id);
}
