// "Don't show this": tracks and artists left out of selections and similar
// music. Kept on this computer in blocked.json.

import { invoke, tid } from "./api.js";

let data = { tracks: {}, users: {} };
export const init = invoke("data_load", { name: "blocked" })
  .then((d) => { if (d?.tracks && d?.users) data = d; }).catch(() => {});
const save = () => invoke("data_save", { name: "blocked", value: data }).catch(() => {});

export const hasUser = (id) => !!data.users[id];
export const has = (t) => !!(data.tracks[tid(t)] || (t.user && data.users[t.user.id]));
export const keep = (list) => list.filter((t) => !has(t));

export function addTrack(t) { data.tracks[tid(t)] = { title: t.title, artist: t.user?.username || "" }; save(); }
export function addUser(u) { data.users[u.id] = { name: u.username }; save(); }
export function remove(kind, id) { delete data[kind][id]; save(); }

/** For the phone. */
export async function raw() { await init; return data; }
export async function merge(other) {
  await init;
  for (const [id, t] of Object.entries(other?.tracks || {})) data.tracks[id] ||= { title: String(t?.title || ""), artist: String(t?.artist || "") };
  for (const [id, u] of Object.entries(other?.users || {})) data.users[id] ||= { name: String(u?.name || "") };
  await save();
}

/** For the settings page. */
export const entries = () => [
  ...Object.entries(data.users).map(([id, u]) => ({ kind: "users", id, name: u.name, sub: "Исполнитель целиком" })),
  ...Object.entries(data.tracks).map(([id, t]) => ({ kind: "tracks", id, name: t.title, sub: t.artist })),
];
