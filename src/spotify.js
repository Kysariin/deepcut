// spotify: log in (pkce, no server), read your own playlists on the web, and
// save picks as a playlist. spotify only gives a playlist's songs to its owner
// or collaborators, and an app in development mode takes 5 users at most.

import { SPOTIFY_CLIENT_ID } from './config.js';
import { mode } from './net.js';
import { sameArtist, sameTitle } from './engine.js';

const AUTH = 'https://accounts.spotify.com/authorize',
  TOKEN = 'https://accounts.spotify.com/api/token',
  API = 'https://api.spotify.com/v1/';
const SCOPES =
  'playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private';
const STORE = 'deepcut:spotify';
export const ready = !!SPOTIFY_CLIENT_ID;

// in the app, rust listens on this port for the redirect; on the web it comes back to this page
const redirectUri = () =>
  mode === 'app' ? 'http://127.0.0.1:8793/callback' : location.origin + location.pathname;

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || 'null');
  } catch {
    return null;
  }
};
const keep = t => localStorage.setItem(STORE, JSON.stringify(t));
export const loggedIn = () => !!load()?.refresh;
export const logout = () => localStorage.removeItem(STORE);

const b64url = buf =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

// the login window comes back here with ?code=. pass it to the page that asked and close
export function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.get('state') || !(q.get('code') || q.get('error'))) return false;
  new BroadcastChannel('deepcut-spotify').postMessage({
    code: q.get('code'),
    error: q.get('error'),
    state: q.get('state'),
  });
  document.body.innerHTML =
    '<p style="padding:40px;font:16px sans-serif;color:#c9c6d6">Logged in. You can close this window.</p>';
  setTimeout(() => window.close(), 300);
  return true;
}

async function tokenRequest(body) {
  const r = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...body }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Spotify login failed: ' + (d.error_description || d.error || r.status));
  const old = load();
  const t = {
    access: d.access_token,
    refresh: d.refresh_token || old?.refresh,
    exp: Date.now() + (d.expires_in - 60) * 1000,
  };
  keep(t);
  return t;
}

// opens the login window first, before anything async, so it isn't blocked as a popup
export function login() {
  if (!ready) return Promise.reject(new Error("Spotify isn't set up yet: add a client id to src/config.js."));
  const win = mode === 'app' ? null : window.open('', 'deepcut-spotify', 'width=480,height=720');
  return (async () => {
    const verifier = random(48),
      state = random(12);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const url =
      AUTH +
      '?' +
      new URLSearchParams({
        client_id: SPOTIFY_CLIENT_ID,
        response_type: 'code',
        redirect_uri: redirectUri(),
        scope: SCOPES,
        state,
        code_challenge_method: 'S256',
        code_challenge: challenge,
      });
    let answer;
    if (mode === 'app') {
      answer = Object.fromEntries(
        new URLSearchParams(await window.__TAURI__.core.invoke('spotify_login', { url }))
      );
    } else {
      if (!win)
        throw new Error(
          'The browser blocked the Spotify login window. Allow pop-ups for this page and try again.'
        );
      win.location = url;
      answer = await new Promise((ok, no) => {
        const ch = new BroadcastChannel('deepcut-spotify');
        const shut = setInterval(() => {
          if (win.closed) {
            setTimeout(() => {
              clearInterval(shut);
              ch.close();
              no(new Error('Spotify login was closed.'));
            }, 1500);
          }
        }, 500);
        ch.onmessage = e => {
          if (e.data?.state === state) {
            clearInterval(shut);
            ch.close();
            ok(e.data);
          }
        };
      });
    }
    if (answer.state !== state) throw new Error('Spotify login came back wrong. Try again.');
    if (answer.error || !answer.code)
      throw new Error(
        answer.error === 'access_denied'
          ? 'Spotify login was cancelled.'
          : 'Spotify login failed: ' + (answer.error || 'no code')
      );
    return tokenRequest({
      grant_type: 'authorization_code',
      code: answer.code,
      redirect_uri: redirectUri(),
      code_verifier: verifier,
    });
  })();
}

function token() {
  const t = load();
  if (t?.access && t.exp > Date.now()) return Promise.resolve(t);
  if (t?.refresh)
    return tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }).catch(() => {
      logout();
      throw new Error('Spotify logged you out. Press it again to log back in.');
    });
  return login();
}

// a current access token, without opening a login (for syncing your library)
export const accessToken = () =>
  loggedIn() ? token().then(t => t.access) : Promise.reject(new Error('not logged in'));

async function sp(path, opts = {}) {
  for (let tries = 0; ; tries++) {
    const t = await token();
    const r = await fetch(path.startsWith('http') ? path : API + path, {
      ...opts,
      headers: { authorization: 'Bearer ' + t.access, 'content-type': 'application/json', ...opts.headers },
    });
    if (r.status === 429 && tries < 3) {
      await new Promise(ok => setTimeout(ok, (+r.headers.get('retry-after') || 2) * 1000));
      continue;
    }
    if (r.status === 401 && tries < 1) {
      const s = load();
      if (s) keep({ ...s, exp: 0 });
      continue;
    }
    const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok)
      throw Object.assign(new Error(d.error?.message || `Spotify said ${r.status}`), { status: r.status });
    return d;
  }
}

/* ---------- reading ---------- */

const trackOf = x => x?.item || x?.track || x;
const fromTrack = t => ({
  title: t.name,
  artists: (t.artists || []).map(a => a.name),
  uri: t.uri,
  isrc: t.external_ids?.isrc || '',
  year: +(t.album?.release_date || '').slice(0, 4) || null,
});

// a playlist you own or collaborate on, or an album
export async function loadSpotify(src) {
  if (src.type === 'album') {
    const a = await sp(`albums/${src.id}`);
    const list = a.tracks?.items || a.items?.items || [];
    return {
      id: `album:${src.id}`,
      name: a.name,
      owner: (a.artists || []).map(x => x.name).join(', '),
      cover: a.images?.[0]?.url || '',
      tracks: list.map(fromTrack),
    };
  }
  const p = await sp(`playlists/${src.id}`);
  const page = p.items || p.tracks;
  if (!page)
    throw new Error(
      'Spotify only shares the songs of playlists you own or collaborate on. Open this one in the app, or use a Deezer link.'
    );
  let items = page.items || [],
    next = page.next;
  while (next && items.length < 500) {
    const d = await sp(next);
    items = items.concat(d.items || []);
    next = d.next;
  }
  return {
    id: `playlist:${src.id}`,
    name: p.name,
    owner: p.owner?.display_name || '',
    cover: p.images?.[0]?.url || '',
    tracks: items
      .map(trackOf)
      .filter(t => t && t.type !== 'episode' && t.name)
      .map(fromTrack),
  };
}

/* ---------- saving ---------- */

// a spotify uri for each song: a known track link if there is one, else a search
async function findUri(s) {
  const id = (s.spotify || '').match(/open\.spotify\.com\/track\/([A-Za-z0-9]+)/)?.[1];
  if (id) return 'spotify:track:' + id;
  let d = await sp(
    'search?' +
      new URLSearchParams({ q: `track:"${s.title}" artist:"${s.artist}"`, type: 'track', limit: '10' })
  ).catch(() => null);
  if (!d?.tracks?.items?.length)
    d = await sp(
      'search?' + new URLSearchParams({ q: `${s.artist} ${s.title}`, type: 'track', limit: '10' })
    ).catch(() => null);
  const hits = d?.tracks?.items || [];
  const hit =
    hits.find(t => t.artists?.some(a => sameArtist(a.name, s.artist)) && sameTitle(t.name, s.title)) ||
    hits.find(t => t.artists?.some(a => sameArtist(a.name, s.artist))) ||
    null;
  return hit?.uri || null;
}

async function addAll(playlistId, uris) {
  for (let i = 0; i < uris.length; i += 100)
    await sp(`playlists/${playlistId}/items`, {
      method: 'POST',
      body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
    });
}

// songs: [{artist, title, spotify?}]. to: 'new' with a name, or an existing playlist id
export async function save(songs, { name, public: pub = false, to = 'new', onProgress = () => {} }) {
  await token();
  const uris = [],
    missing = [];
  for (const [i, s] of songs.entries()) {
    onProgress(i / songs.length);
    const u = await findUri(s);
    if (u) uris.push(u);
    else missing.push(s);
  }
  if (!uris.length) throw new Error("Couldn't find any of these on Spotify.");
  let id = to,
    url = `https://open.spotify.com/playlist/${to}`;
  if (to === 'new') {
    const p = await sp('me/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, public: !!pub, description: 'made with deepcut' }),
    });
    id = p.id;
    url = p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`;
  }
  try {
    await addAll(id, uris);
  } catch (e) {
    if (e.status === 403)
      throw new Error(
        "Spotify won't let you add to that playlist. It has to be yours, or one you collaborate on."
      );
    throw e;
  }
  return { url, added: uris.length, missing };
}
