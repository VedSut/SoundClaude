// Sealed messages between the computer and the phone that is its remote:
// AES-256-GCM, a fresh 12-byte nonce in front, the sender's name ("pc" or
// "phone") as associated data, so that nobody can play a message back to its
// author. The phone's side: android/…/features/Remote.kt (RemoteSeal).

const te = new TextEncoder(), td = new TextDecoder();

export const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
export const unb64 = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export const keyOf = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

export async function seal(key, from, value, iv = crypto.getRandomValues(new Uint8Array(12))) {
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(from) }, key, te.encode(JSON.stringify(value))));
  return b64(new Uint8Array([...iv, ...out]));
}

/** Throws on anything changed, or sent by somebody without the key. */
export async function open(key, from, text) {
  const raw = unb64(text);
  return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: te.encode(from) }, key, raw.slice(12))));
}
