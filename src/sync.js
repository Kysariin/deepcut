// your library on every device: when you're logged in to spotify, the list of
// digs, each one's kept songs and settings, and the names you gave them are
// kept by deepcut's worker under your spotify account (see worker/index.js).
// each device merges what it has with what's there: the newer of anything
// wins, and a dig you forgot stays forgotten

import { CACHE_URL } from './config.js';
import * as spotify from './spotify.js';

const URL_ = CACHE_URL ? CACHE_URL.replace(/\/$/, '') + '/sync' : '';
export const available = () => !!URL_ && spotify.ready && spotify.loggedIn();

const read = k => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch {
    return null;
  }
};
const GONE = 'deepcut:gone';

// a dig taken out of the library, so other devices drop it too
export function forget(ids) {
  const g = read(GONE) || {},
    now = Date.now();
  for (const id of ids) g[id] = now;
  localStorage.setItem(GONE, JSON.stringify(g));
}

// what this device has
function collect() {
  const recent = read('deepcut:recent') || [],
    digs = {};
  for (const r of recent) {
    const d = {};
    const st = read('deepcut:' + r.id);
    if (st) d.state = st;
    const title = localStorage.getItem('deepcut:title:' + r.id);
    if (title != null) d.title = title;
    const sp = localStorage.getItem('deepcut:spname:' + r.id);
    if (sp != null) d.spname = sp;
    digs[r.id] = d;
  }
  return { v: 1, recent, digs, gone: read(GONE) || {} };
}

// what's there and what's here, together. true if anything here changed
function merge(there) {
  if (!there || there.v !== 1) return false;
  const here = collect(),
    gone = { ...here.gone };
  for (const [id, t] of Object.entries(there.gone || {})) gone[id] = Math.max(gone[id] || 0, t);
  const byId = new Map();
  for (const r of [...here.recent, ...(there.recent || [])])
    if (!byId.has(r.id) || (r.at || 0) > (byId.get(r.id).at || 0)) byId.set(r.id, r);
  const recent = [...byId.values()]
    .filter(r => !(gone[r.id] >= (r.at || 0)))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 200);
  let changed = JSON.stringify(recent) !== JSON.stringify(here.recent);
  for (const r of recent) {
    const a = here.digs[r.id] || {},
      b = there.digs?.[r.id] || {};
    // kept songs and settings: whichever was saved last
    if (b.state && (b.state.t || 0) > (a.state?.t || 0)) {
      localStorage.setItem('deepcut:' + r.id, JSON.stringify(b.state));
      changed = true;
    }
    if (b.title != null && a.title == null) {
      localStorage.setItem('deepcut:title:' + r.id, b.title);
      changed = true;
    }
    if (b.spname != null && a.spname == null) {
      localStorage.setItem('deepcut:spname:' + r.id, b.spname);
      changed = true;
    }
  }
  localStorage.setItem('deepcut:recent', JSON.stringify(recent));
  localStorage.setItem(GONE, JSON.stringify(gone));
  return changed;
}

async function call(method, body) {
  const t = await spotify.accessToken();
  const r = await fetch(URL_, {
    method,
    headers: { Authorization: 'Bearer ' + t, ...(body && { 'Content-Type': 'text/plain' }) },
    body,
  });
  if (!r.ok) throw new Error('sync ' + r.status);
  return r.json();
}

let pulled = false,
  timer = null,
  last = 0,
  handler = null;
// bring in the library from other devices, then send back the merged one.
// onChange runs if this device's library changed
export async function pull(onChange = handler) {
  handler = onChange;
  if (!available()) return;
  const there = await call('GET');
  pulled = true;
  last = Date.now();
  if (merge(there)) onChange?.();
  await call('POST', JSON.stringify(collect()));
}
// after a change here: a few seconds later (changes come in runs), merge
// with what other devices sent since and send the result
export function soon() {
  if (!available() || !pulled) return;
  clearTimeout(timer);
  timer = setTimeout(() => pull().catch(() => {}), 4000);
}
// on coming back to the window, at most once a minute
export const stale = () => available() && Date.now() - last > 60e3;
