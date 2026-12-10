// deepcut's shared cache. the web version asks this instead of last.fm,
// deezer, reccobeats and the lyrics sites directly: the first person to look
// something up waits the usual time, and everyone after gets the saved answer
// from cloudflare's cache. it also adds the last.fm key, so the page doesn't
// have to carry it.
//
//   GET /?url=<the real url>
//
// only the hosts below, only from the origins in ALLOWED_ORIGINS.

const TTL = { // seconds an answer is kept
  'ws.audioscrobbler.com': 14 * 86400,
  'api.deezer.com': 30 * 86400,
  'api.reccobeats.com': 90 * 86400,
  'lrclib.net': 30 * 86400,
  'api.lyrics.ovh': 30 * 86400,
  'music.apple.com': 86400, // playlists change, so a day
};

const cors = (origin, env) => {
  const ok = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return ok.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : null;
};
const reply = (status, body, headers) => new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

// an answer worth keeping: not an error, not deezer saying slow down
function keepable(host, text) {
  try {
    const d = JSON.parse(text);
    if (host === 'ws.audioscrobbler.com' && d?.error) return false;
    if (host === 'api.deezer.com' && d?.error) return false;
    return true;
  } catch { return false }
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const c = cors(origin, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: c ? 204 : 403, headers: { ...c, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    if (!c) return reply(403, '{"error":"not allowed"}');
    if (req.method !== 'GET') return reply(405, '{"error":"GET only"}', c);

    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'anon' });
      if (!success) return reply(429, '{"error":"slow down"}', c);
    }

    let u;
    try { u = new URL(new URL(req.url).searchParams.get('url')) } catch { return reply(400, '{"error":"bad url"}', c) }
    const ttl = TTL[u.hostname];
    if (u.protocol !== 'https:' || !ttl) return reply(400, '{"error":"host not allowed"}', c);

    // the cache key never holds the last.fm key; the request to last.fm does
    u.searchParams.delete('api_key');
    if (u.hostname === 'ws.audioscrobbler.com') u.searchParams.set('format', 'json');
    u.searchParams.sort();
    const key = new Request('https://deepcut-cache/' + encodeURIComponent(u.toString()));
    const cache = caches.default;
    const hit = await cache.match(key);
    if (hit) return reply(200, await hit.text(), { ...c, 'X-Cache': 'hit' });

    const real = new URL(u);
    if (real.hostname === 'ws.audioscrobbler.com') real.searchParams.set('api_key', env.LASTFM_KEY);
    let res;
    try { res = await fetch(real, { headers: { 'User-Agent': 'deepcut (playlist tool)' } }) }
    catch { return reply(502, '{"error":"upstream didn\'t answer"}', c) }
    let text = await res.text();
    // an apple music page is ~400kb of html around the json deepcut reads: keep just the json
    if (u.hostname === 'music.apple.com') text = text.match(/<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/)?.[1] || '';
    // a "none found" (404) from the lyrics sites is an answer too
    const fine = res.ok || (res.status === 404 && (u.hostname === 'api.lyrics.ovh' || u.hostname === 'lrclib.net'));
    if (fine && keepable(u.hostname, text)) {
      ctx.waitUntil(cache.put(key, new Response(text, { status: res.status, headers: { 'Cache-Control': `public, max-age=${ttl}` } })));
    }
    return reply(res.status, text, { ...c, 'X-Cache': 'miss' });
  },
};
