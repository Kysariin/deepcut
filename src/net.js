// how deepcut reaches the outside, in its three homes:
//   the app: rust does every request (and adds the last.fm key)
//   scripts/preview.mjs: a local proxy at /get does the same
//   a plain web page (github pages): straight to each service, deezer by
//   jsonp. spotify playlists are read through spotify's own api (spotify.js)

import { LASTFM_KEY, CACHE_URL } from './config.js';

const T = window.__TAURI__;
const invoke = T ? T.core.invoke : null;
export const mode = invoke ? 'app' : /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'preview' : 'web';

const KEY = 'deepcut:lastfm';
const validKey = k => /^[0-9a-f]{32}$/i.test(k);

let n = 0;
function jsonp(url) {
  return new Promise((ok, no) => {
    const cb = 'dzcb' + ++n + Date.now().toString(36),
      s = document.createElement('script');
    const done = () => {
      delete window[cb];
      s.remove();
      clearTimeout(t);
    };
    const t = setTimeout(() => {
      done();
      no(new Error('deezer took too long'));
    }, 15000);
    window[cb] = d => {
      done();
      ok(JSON.stringify(d));
    };
    s.onerror = () => {
      done();
      no(new Error("couldn't reach deezer"));
    };
    url.searchParams.set('output', 'jsonp');
    url.searchParams.set('callback', cb);
    s.src = url.href;
    document.head.appendChild(s);
  });
}

// through the shared cache when there is one. an answer from the service
// itself (even an error) is final; the cache being unreachable or busy isn't
const CACHED = new Set([
  'ws.audioscrobbler.com',
  'api.deezer.com',
  'api.reccobeats.com',
  'lrclib.net',
  'api.lyrics.ovh',
  'music.apple.com',
]);
// lookups made within a few milliseconds of each other go together, up to
// 16 in one request (a dig makes hundreds). sent as plain text so the
// browser doesn't first ask the cache whether it may
const BATCH = 16;
let waiting = [],
  timer = null;
function flush() {
  clearTimeout(timer);
  timer = null;
  while (waiting.length) {
    const batch = waiting.splice(0, BATCH);
    fetch(CACHE_URL.replace(/\/$/, '') + '/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ urls: batch.map(b => b.url) }),
    })
      .then(
        r => (r.ok ? r.json() : null),
        () => null
      )
      .then(
        out => batch.forEach((b, i) => b.ok(out?.[i])),
        () => batch.forEach(b => b.ok(undefined))
      );
  }
}
async function cacheGet(url) {
  if (!CACHED.has(new URL(url).host)) return undefined;
  const x = await new Promise(ok => {
    waiting.push({ url, ok });
    if (waiting.length >= BATCH) flush();
    else timer ??= setTimeout(flush, 12);
  });
  if (!x) return undefined;
  // refused, busy, or the service didn't answer cloudflare (reccobeats sometimes won't): go direct
  if (x.s === 403 || x.s >= 500 || (x.s === 429 && /slow down/.test(x.t))) return undefined;
  if (x.s < 200 || x.s >= 300) throw new Error(`${new URL(url).host} said ${x.s}`);
  return x.t;
}

async function webGet(url, { fresh } = {}) {
  if (!fresh && CACHE_URL && (mode === 'web' || localStorage.getItem('deepcut:viacache'))) {
    const t = await cacheGet(url);
    if (t !== undefined) return t;
  }
  const u = new URL(url);
  if (u.host === 'api.deezer.com') return jsonp(u);
  if (u.host === 'ws.audioscrobbler.com') {
    const key = localStorage.getItem(KEY) || LASTFM_KEY;
    if (!key) throw new Error('no last.fm api key yet');
    u.searchParams.set('api_key', key);
    u.searchParams.set('format', 'json');
  }
  const r = await fetch(u.href);
  const t = await r.text();
  if (!r.ok) throw new Error(`${u.host} said ${r.status}`);
  return t;
}

async function previewGet(url) {
  let r;
  try {
    r = await fetch('/get?url=' + encodeURIComponent(url));
  } catch {
    throw new Error('The preview server is off. Run scripts/preview.mjs, or use deepcut.exe.');
  }
  const t = await r.text();
  if (!r.ok) throw new Error(t);
  return t;
}

// lyrics into english, by the shared cache (worker/index.js). null when there's
// no cache, or it can't right now (its free daily allowance is used up)
export async function translate(text, from) {
  if (!CACHE_URL) return null;
  try {
    const r = await fetch(CACHE_URL + 'translate', { method: 'POST', body: JSON.stringify({ text, from }) });
    return r.ok ? (await r.json()).text || null : null;
  } catch {
    return null;
  }
}

// in the preview, localStorage deepcut:viacache = 1 tries the shared cache first
export const get =
  mode === 'app'
    ? url => invoke('http_get', { url })
    : mode === 'preview'
      ? async (url, o) =>
          (!o?.fresh && CACHE_URL && localStorage.getItem('deepcut:viacache') && (await cacheGet(url))) ||
          previewGet(url)
      : webGet;

export const api =
  mode === 'app'
    ? {
        status: () => invoke('status'),
        setKey: key => invoke('set_key', { key }),
        open: url => invoke('open_external', { url }),
      }
    : mode === 'preview'
      ? {
          status: () => fetch('/status').then(r => r.json()),
          setKey: async () => {
            throw new Error('Set LASTFM_API_KEY for the preview server.');
          },
          open: url => window.open(url, '_blank'),
        }
      : {
          // the shared cache brings its own last.fm key
          status: async () => ({ has_key: !!CACHE_URL || validKey(localStorage.getItem(KEY) || LASTFM_KEY) }),
          setKey: async key => {
            key = key.trim();
            if (key && !validKey(key))
              throw new Error("that doesn't look like a last.fm api key (32 hex characters)");
            if (key) localStorage.setItem(KEY, key);
            else localStorage.removeItem(KEY);
            return { has_key: !!key };
          },
          open: url => window.open(url, '_blank', 'noopener'),
        };
