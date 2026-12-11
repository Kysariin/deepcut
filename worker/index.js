// deepcut's shared cache. the web version asks this instead of last.fm,
// deezer, reccobeats and the lyrics sites directly: the first person to look
// something up waits the usual time, and everyone after gets the saved answer
// from cloudflare's cache. it also adds the last.fm key, so the page doesn't
// have to carry it.
//
//   GET /?url=<the real url>
//   GET or POST /sync, with a spotify login: your library, see sync() below
//   POST /batch {"urls": [up to 16]} -> [{s: status, t: text}, ...] in the
//     same order: one request from the page instead of 16. 16 keeps a batch
//     under the free plan's 50 outside calls a request (a look in the cache,
//     the service, a save)
//
// only the hosts below, only from the origins in ALLOWED_ORIGINS.

const BATCH = 16;

const TTL = {
  // seconds an answer is kept
  'ws.audioscrobbler.com': 14 * 86400,
  'api.deezer.com': 30 * 86400,
  'api.reccobeats.com': 90 * 86400,
  'lrclib.net': 30 * 86400,
  'api.lyrics.ovh': 30 * 86400,
  'music.apple.com': 86400, // playlists change, so a day
};

const cors = (origin, env) => {
  const ok = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return ok.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : null;
};
const reply = (status, body, headers) =>
  new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

// an answer worth keeping: not an error, not deezer saying slow down
function keepable(host, text) {
  try {
    const d = JSON.parse(text);
    if (host === 'ws.audioscrobbler.com' && d?.error) return false;
    if (host === 'api.deezer.com' && d?.error) return false;
    return true;
  } catch {
    return false;
  }
}

// lyrics into english, so their themes (and the words you look for) can be
// read, by gemma 4 on workers ai (the page says which language it guessed, so
// english needn't be sent). translations are kept for 90 days, keyed by the
// text itself. when the day's free allowance is used up this says so (503)
// and the page reads the song as unknown instead
const LANGS = new Set([
  'japanese',
  'korean',
  'chinese',
  'russian',
  'ukrainian',
  'arabic',
  'hindi',
  'thai',
  'spanish',
  'portuguese',
  'french',
  'german',
  'italian',
  'dutch',
  'polish',
  'turkish',
  'indonesian',
  'swedish',
]);
async function translate(req, env, ctx, c) {
  let body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return reply(400, '{"error":"bad body"}', c);
  }
  const text = String(body?.text || '')
      .slice(0, 2000)
      .trim(),
    from = String(body?.from || '');
  if (!text || !LANGS.has(from) || !env.AI) return reply(400, '{"error":"nothing to translate"}', c);
  const hash = [
    ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(from + '\n' + text))),
  ]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  const key = new Request('https://deepcut-cache/translate/' + hash),
    cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return reply(200, await hit.text(), { ...c, 'X-Cache': 'hit' });
  // in pieces of a few verses, all at once: a whole song in one go takes ~10s
  const parts = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length > 450 && !line.trim()) {
      parts.push(cur);
      cur = '';
    } else cur += (cur ? '\n' : '') + line;
  }
  if (cur.trim()) parts.push(cur);
  const one = async t => {
    const r = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
      messages: [
        {
          role: 'system',
          content:
            'You translate song lyrics into plain English. Keep the line breaks. Reply with the translation only: no notes, no title, no romanisation.',
        },
        { role: 'user', content: `(${from})\n${t}` },
      ],
      max_tokens: 900,
      temperature: 0.2,
      // a plain translation needs no thinking first; this cuts the wait to a second or so
      chat_template_kwargs: { enable_thinking: false },
      reasoning_effort: 'low',
    });
    const en = String(r?.response ?? r?.choices?.[0]?.message?.content ?? '').trim();
    if (!en) throw new Error('empty');
    return en;
  };
  let out;
  try {
    out = JSON.stringify({ text: (await Promise.all(parts.map(one))).join('\n\n') });
  } catch (e) {
    return reply(
      503,
      JSON.stringify({ error: 'translation unavailable', why: String(e?.message || e).slice(0, 120) }),
      c
    );
  }
  ctx.waitUntil(
    cache.put(key, new Response(out, { headers: { 'Cache-Control': `public, max-age=${90 * 86400}` } }))
  );
  return reply(200, out, { ...c, 'X-Cache': 'miss' });
}

// a vibe in someone's own words ("60 degree spring day") -> moods, moments
// and genres from the lists the page sends (src/vibes.js keeps them). the
// model only picks from those lists, so what comes back is always something
// last.fm can search. cached for 90 days, like translations
const sha = async s =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
// bump when the prompt changes, so saved answers from the old one aren't reused
const VIBE_PROMPT_V = 2;
async function vibe(req, env, ctx, c) {
  let body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return reply(400, '{"error":"bad body"}', c);
  }
  const text = String(body?.text || '')
    .slice(0, 300)
    .trim();
  const list = k => (Array.isArray(body?.[k]) ? body[k].map(String).slice(0, 200) : []);
  const moods = list('moods'),
    moments = list('moments'),
    genres = list('genres');
  if (!text || !moods.length || !env.AI) return reply(400, '{"error":"nothing to read"}', c);
  const key = new Request(
      'https://deepcut-cache/vibe/' +
        (await sha([VIBE_PROMPT_V, text.toLowerCase(), moods, moments, genres].join('\n')))
    ),
    cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return reply(200, await hit.text(), { ...c, 'X-Cache': 'hit' });
  let got;
  try {
    const r = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
      messages: [
        {
          role: 'system',
          content:
            'You help someone find music for a vibe they describe in their own words. ' +
            'Pick moods and moments only from these lists:\n' +
            `moods: ${moods.join(', ')}\n` +
            `moments (when or where it plays): ${moments.join(', ')}\n` +
            'Genres can be any genre or subgenre as listeners tag it on last.fm, lowercase, ' +
            `for example: ${genres.slice(0, 40).join(', ')}. ` +
            'Prefer specific subgenres that fit the vibe closely, including its era and place if it names one, over broad ones like pop or rock, ' +
            'and make one of them a less obvious pick a crate digger would suggest. ' +
            'Take the vibe literally: a season or time of day named in it is the moment. ' +
            'Choose 1 to 3 moods, 0 to 2 moments, and 0 to 3 genres (genres only if the vibe points to a sound). ' +
            'Reply with JSON only, like {"moods":["..."],"moments":["..."],"genres":["..."]}.',
        },
        { role: 'user', content: text },
      ],
      max_tokens: 160,
      temperature: 0.1,
      chat_template_kwargs: { enable_thinking: false },
      reasoning_effort: 'low',
    });
    const raw = String(r?.response ?? r?.choices?.[0]?.message?.content ?? '');
    const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    const keep = (xs, from, n) =>
      [...new Set((Array.isArray(xs) ? xs : []).map(x => String(x).toLowerCase()))]
        .filter(x => from.includes(x))
        .slice(0, n);
    got = {
      moods: keep(j.moods, moods, 3),
      moments: keep(j.moments, moments, 2),
      // any genre, as long as it looks like a tag
      genres: [...new Set((Array.isArray(j.genres) ? j.genres : []).map(x => String(x).toLowerCase().trim()))]
        .filter(x => /^[a-z0-9][a-z0-9 &'.-]{1,30}$/.test(x) && x.split(' ').length <= 4)
        .slice(0, 3),
    };
  } catch (e) {
    return reply(
      503,
      JSON.stringify({ error: 'vibe reading unavailable', why: String(e?.message || e).slice(0, 120) }),
      c
    );
  }
  const out = JSON.stringify(got);
  ctx.waitUntil(
    cache.put(key, new Response(out, { headers: { 'Cache-Control': `public, max-age=${90 * 86400}` } }))
  );
  return reply(200, out, { ...c, 'X-Cache': 'miss' });
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const c = cors(origin, env);
    if (req.method === 'OPTIONS')
      return new Response(null, {
        status: c ? 204 : 403,
        headers: {
          ...c,
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      });
    if (!c) return reply(403, '{"error":"not allowed"}');
    const path = new URL(req.url).pathname,
      isTr = path === '/translate',
      isVibe = path === '/vibe',
      isBatch = path === '/batch';
    if (path === '/sync') return sync(req, env, c);
    if (req.method !== (isTr || isVibe || isBatch ? 'POST' : 'GET'))
      return reply(405, '{"error":"wrong method"}', c);

    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'anon' });
      if (!success) return reply(429, '{"error":"slow down"}', c);
    }
    if (isTr) return translate(req, env, ctx, c);
    if (isVibe) return vibe(req, env, ctx, c);

    if (isBatch) {
      let urls;
      try {
        urls = (await req.json()).urls;
      } catch {}
      if (!Array.isArray(urls) || !urls.length || urls.length > BATCH)
        return reply(400, `{"error":"send 1 to ${BATCH} urls"}`, c);
      const out = await Promise.all(urls.map(x => one(String(x), env, ctx).catch(() => ({ s: 502, t: '' }))));
      return reply(200, JSON.stringify(out), c);
    }
    const r = await one(new URL(req.url).searchParams.get('url'), env, ctx);
    return reply(r.s, r.t, { ...c, ...(r.h && { 'X-Cache': r.h }) });
  },
};

// your library (digs, kept songs, settings) on every device you log in to
// spotify on. the page sends its spotify token; spotify says whose it is, and
// that account's library is read (GET) or written (POST) in KV under a hash
// of the account id. nothing else about you is kept
const MAX_LIBRARY = 1 << 20;
async function sync(req, env, c) {
  if (!env.SYNC) return reply(503, '{"error":"sync isn\'t set up"}', c);
  if (req.method !== 'GET' && req.method !== 'POST') return reply(405, '{"error":"wrong method"}', c);
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer [\w.-]{20,}$/.test(auth)) return reply(401, '{"error":"log in to spotify"}', c);
  let me;
  try {
    const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: auth } });
    if (r.ok) me = await r.json();
  } catch {}
  if (!me?.id) return reply(401, '{"error":"spotify didn\'t recognise that login"}', c);
  const hash = [
    ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('deepcut:' + me.id))),
  ]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  const key = 'lib:' + hash;
  if (req.method === 'GET') return reply(200, (await env.SYNC.get(key)) || '{}', c);
  const body = await req.text();
  if (body.length > MAX_LIBRARY) return reply(413, '{"error":"library too big"}', c);
  try {
    JSON.parse(body);
  } catch {
    return reply(400, '{"error":"not json"}', c);
  }
  await env.SYNC.put(key, body);
  return reply(200, '{"ok":true}', c);
}

// one url: the saved answer, or the service's (kept if it's worth keeping).
// { s: status, t: text, h: hit or miss }
async function one(raw, env, ctx) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { s: 400, t: '{"error":"bad url"}' };
  }
  const ttl = TTL[u.hostname];
  if (u.protocol !== 'https:' || !ttl) return { s: 400, t: '{"error":"host not allowed"}' };

  // the cache key never holds the last.fm key; the request to last.fm does
  u.searchParams.delete('api_key');
  if (u.hostname === 'ws.audioscrobbler.com') u.searchParams.set('format', 'json');
  u.searchParams.sort();
  const key = new Request('https://deepcut-cache/' + encodeURIComponent(u.toString()));
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return { s: 200, t: await hit.text(), h: 'hit' };

  const real = new URL(u);
  if (real.hostname === 'ws.audioscrobbler.com') real.searchParams.set('api_key', env.LASTFM_KEY);
  let res;
  try {
    res = await fetch(real, { headers: { 'User-Agent': 'deepcut (playlist tool)' } });
  } catch {
    return { s: 502, t: '{"error":"upstream didn\'t answer"}' };
  }
  let text = await res.text();
  // an apple music page is ~400kb of html around the json deepcut reads: keep just the json
  if (u.hostname === 'music.apple.com')
    text =
      text.match(/<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/)?.[1] ||
      '';
  // a "none found" (404) from the lyrics sites is an answer too
  const fine =
    res.ok || (res.status === 404 && (u.hostname === 'api.lyrics.ovh' || u.hostname === 'lrclib.net'));
  if (fine && keepable(u.hostname, text)) {
    ctx.waitUntil(
      cache.put(
        key,
        new Response(text, { status: res.status, headers: { 'Cache-Control': `public, max-age=${ttl}` } })
      )
    );
  }
  return { s: res.status, t: text, h: 'miss' };
}
