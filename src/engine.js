// deepcut's recommender. no ui in here: every network call goes through the
// `get(url) -> text` function the caller passes in, so the same code runs in
// the app (rust does the fetching) and in node for testing.

import { cacheGet, cacheSet, ttlOf } from './cache.js';

const LFM = 'https://ws.audioscrobbler.com/2.0/?';
const DZ = 'https://api.deezer.com/';

/* ---------- names ---------- */

// services spell names differently ("POiSON GiRLFRiEND" vs "POiSON GiRL FRiEND",
// "Front 242" vs "Front242", "Artist feat. Someone"), so compare without spaces,
// and let a long enough name match inside the other
const squash = s => norm(s).replace(/ /g, '');
const close = (x, y) => !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))));
// one key per artist however it's spaced, so spellings merge into one candidate
export const artistKey = s => squash(s);
export const sameArtist = (a, b) => close(squash(a), squash(b));
export const sameTitle = (a, b) => close(normTitle(a).replace(/ /g, ''), normTitle(b).replace(/ /g, ''));

export const norm = s => (s || '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/^the\s+/, '')
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9À-￿]+/g, ' ')
  .trim();

// "Song (2011 Remaster) - Live" -> "song"
export const normTitle = s => norm((s || '')
  .replace(/\s+[-–]\s+.*(remaster|version|mix|edit|live|mono|stereo|demo|single).*$/i, '')
  .replace(/\s*[\(\[][^\)\]]*(remaster|version|mix|edit|live|mono|stereo|demo|single|feat|ft\.)[^\)\]]*[\)\]]/gi, ''));

export const trackKey = (artist, title) => norm(artist) + '\u0000' + normTitle(title);

// tags that say how people feel about a band, not what it sounds like
const JUNK = new Set(['seen live', 'favorites', 'favourite', 'favorite', 'favourites', 'my favorite', 'awesome',
  'love', 'loved', 'beautiful', 'cool', 'good', 'great', 'best', 'albums i own', 'spotify', 'under 2000 listeners',
  'all', 'music', 'male vocalists', 'female vocalists', 'male vocalist', 'female vocalist', 'american', 'usa',
  'german', 'germany', 'british', 'uk', 'english', 'canadian', 'canada', 'swedish', 'sweden', 'belgian', 'belgium',
  'french', 'norwegian', 'finnish', 'dutch', 'australian', 'japanese', 'italian', 'polish', 'russian', 'spanish',
  '00s', '90s', '80s', '70s', '10s', '2000s', '1990s', '1980s', 'heard on pandora', 'check out', 'fip']);
const goodTag = t => t && t.length < 32 && !JUNK.has(t) && !/^\d{4}$/.test(t);

/* ---------- reading the playlist ---------- */

// a spotify or deezer link, or lines of "artist - title", or genres, vibes
// and keywords (comma separated, on lines without a dash), or a mix
export function parseSource(input) {
  const s = (input || '').trim();
  const m = s.match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?|spotify:)(playlist|album)[\/:]([A-Za-z0-9]{10,})/);
  if (m) return { kind: 'spotify', type: m[1], id: m[2] };
  const d = s.match(/deezer\.com\/(?:[a-z]{2}\/)?(playlist|album)\/(\d+)/);
  if (d) return { kind: 'deezer', type: d[1], id: d[2] };
  const tracks = [], words = [];
  for (const l of s.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const p = l.split(/\s+[-–—]\s+/);
    if (p.length >= 2) tracks.push({ artists: [p[0].trim()], title: p.slice(1).join(' - ').trim() });
    else words.push(...l.split(',').map(w => w.trim().toLowerCase()).filter(Boolean));
  }
  if (words.length) return { kind: 'words', words: [...new Set(words)].slice(0, 8), tracks };
  if (tracks.length) return { kind: 'text', tracks };
  return null;
}

// genres and vibes become a starting list: each one's top songs on last.fm,
// taken in turns. fewer of them when you gave songs too, so yours lead.
// words last.fm doesn't know as tags come back as `loose`, for the lyrics filter
async function fromWords(src, get) {
  const per = src.tracks.length ? 8 : 25;
  // null: last.fm didn't answer (asked twice), which isn't the same as not knowing the word
  const lists = await Promise.all(src.words.map(async w => {
    for (let tries = 0; tries < 2; tries++) {
      try { const d = JSON.parse(await get(LFM + new URLSearchParams({ method: 'tag.gettoptracks', tag: w, limit: String(per) }))); if (!d?.error) return arr(d?.tracks?.track) }
      catch { }
      await new Promise(r => setTimeout(r, 600));
    }
    return null;
  }));
  const tags = src.words.filter((w, i) => lists[i]?.length >= 5), loose = src.words.filter((w, i) => lists[i] && lists[i].length < 5);
  const seen = new Set(), tracks = [];
  const add = t => { const k = trackKey(t.artists[0] || '', t.title); if (t.artists[0] && !seen.has(k)) { seen.add(k); tracks.push(t) } };
  src.tracks.forEach(add);
  for (let i = 0; i < per; i++) lists.forEach(l => { if (l?.length >= 5 && l[i]) add({ title: l[i].name, artists: [l[i].artist?.name].filter(Boolean) }) });
  if (!tracks.length) throw new Error(`Last.fm doesn't know ${src.words.join(', ')} as a genre or vibe. Try another word, or add a song or two as artist – title.`);
  const name = [...(tags.length ? tags : src.words)].join(', ') + (src.tracks.length ? ` + ${src.tracks.length} song${src.tracks.length > 1 ? 's' : ''}` : '');
  return { id: 'words:' + hash(src.words.join(',') + '|' + src.tracks.map(t => t.artists[0] + t.title).join('|')), name, owner: '', cover: '', tracks, tags, loose, fromWords: true };
}

export async function loadPlaylist(src, get) {
  if (src.kind === 'words') return fromWords(src, get);
  if (src.kind === 'text') return { name: 'pasted list', owner: '', cover: '', tracks: src.tracks, id: 'text:' + hash(src.tracks.map(t => t.artists[0] + t.title).join('|')) };
  if (src.kind === 'deezer') {
    const d = JSON.parse(await get(`https://api.deezer.com/${src.type}/${src.id}`));
    if (d.error || !d.tracks?.data?.length) throw new Error('that deezer playlist looks empty (or private)');
    let tracks = d.tracks.data, next = d.tracks.next;
    while (next && tracks.length < 400) { const p = JSON.parse(await get(next)); tracks = tracks.concat(p.data || []); next = p.next }
    return {
      id: `deezer-${src.type}:${src.id}`, name: d.title || 'untitled', owner: d.creator?.name || d.artist?.name || '',
      cover: d.picture_medium || d.cover_medium || '',
      tracks: tracks.map(t => ({ title: t.title, artists: [t.artist?.name].filter(Boolean), isrc: t.isrc || '' })),
    };
  }
  // the embed page carries the whole track list as json, no login needed
  const html = await get(`https://open.spotify.com/embed/${src.type}/${src.id}`);
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("couldn't read that spotify page");
  const e = JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
  if (!e?.trackList?.length) throw new Error('that playlist looks empty (or private)');
  return {
    id: `${src.type}:${src.id}`,
    name: e.name || e.title || 'untitled',
    owner: e.subtitle || e.authors?.map(a => a.name).join(', ') || '',
    cover: e.coverArt?.sources?.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '',
    tracks: e.trackList.filter(t => t.entityType !== 'episode').map(t => ({
      title: t.title,
      artists: (t.subtitle || '').split(/,\s+/).map(x => x.trim()).filter(Boolean),
      uri: t.uri,
    })),
  };
}

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); }

/* ---------- fetching helpers ---------- */

// n at a time. low-priority work (your playlist's own songs' keys) waits
// behind everything else, so the picks on screen come first
function pool(n) {
  let active = 0; const hi = [], lo = [];
  const next = () => { if (active >= n) return; const job = hi.shift() || lo.shift(); if (!job) return; active++; const [f, ok, no] = job; f().then(ok, no).finally(() => { active--; next() }) };
  return (f, low) => new Promise((ok, no) => { (low ? lo : hi).push([f, ok, no]); next() });
}

export function makeClient(get, { concurrency = 8 } = {}) {
  const cache = new Map();
  // a queue per service, so slow deezer doesn't hold up last.fm and back.
  // deezer gets fewer at once: it allows about 10 requests a second
  const pools = { dz: pool(5), lfm: pool(concurrency), other: pool(6) };
  const poolOf = url => url.startsWith(DZ) ? pools.dz : url.startsWith(LFM) ? pools.lfm : pools.other;
  // memory first, then what earlier runs saved, then the network
  const json = (url, low) => {
    if (!cache.has(url)) cache.set(url, (async () => {
      const saved = await cacheGet(url);
      if (saved !== undefined) return saved;
      const d = await poolOf(url)(() => get(url), low).then(t => JSON.parse(t)).catch(() => null);
      if (d && !d.error) cacheSet(url, d, ttlOf(url));
      return d;
    })());
    return cache.get(url);
  };
  const lfm = (method, params) => json(LFM + new URLSearchParams({ method, autocorrect: '1', ...params })).then(d => (d && !d.error) ? d : null);
  // deezer allows about 50 requests per 5 seconds and answers "quota" past that:
  // wait and ask again instead of remembering the refusal
  const dz = async (path, params = {}, low) => {
    const url = DZ + path + (Object.keys(params).length ? '?' + new URLSearchParams(params) : '');
    for (let tries = 0; ; tries++) {
      const d = await json(url, low);
      if (d && !d.error) return d;
      if (tries >= 4 || !(d?.error?.code === 4 || d === null)) return null;
      cache.delete(url);
      await new Promise(r => setTimeout(r, 1200 * (tries + 1)));
    }
  };
  const client = { lfm, dz, json, get };
  // the same, at low priority
  client.low = { ...client, dz: (path, params) => dz(path, params, true) };
  return client;
}

const arr = x => x == null ? [] : Array.isArray(x) ? x : [x];

/* ---------- gathering candidates ---------- */

// returns a model: everything the ranker needs, so moving the slider or
// keeping/dismissing a pick re-ranks without touching the network
export async function gather(pl, client, onProgress = () => {}) {
  const { lfm, dz } = client;

  const seeds = new Map(); // norm artist -> {name, w}
  const have = new Set(); // track keys already on the playlist
  for (const t of pl.tracks) {
    t.artists.forEach((a, i) => {
      const k = artistKey(a); if (!k) return;
      const s = seeds.get(k) || { name: a, w: 0 };
      s.w += i === 0 ? 1 : 0.5; seeds.set(k, s);
    });
    if (t.artists[0]) have.add(trackKey(t.artists[0], t.title));
  }
  const seedList = [...seeds.entries()].sort((a, b) => b[1].w - a[1].w).slice(0, 40);
  // 40 songs, spread across the playlist rather than just its start
  const named = pl.tracks.filter(t => t.artists[0]), step = Math.max(1, named.length / 40);
  const seedTracks = Array.from({ length: Math.min(40, named.length) }, (_, i) => named[Math.floor(i * step)]);

  const cands = new Map(); // norm artist -> candidate
  const cand = name => {
    const k = artistKey(name);
    if (!cands.has(k)) cands.set(k, { key: k, name, lfm: 0, dz: 0, trk: 0, via: new Map(), tracks: new Map(), own: seeds.has(k) });
    return cands.get(k);
  };
  const credit = (c, seedName, amount) => c.via.set(seedName, (c.via.get(seedName) || 0) + amount);
  const tagProfile = new Map();

  // deezer's related artists only for the 20 strongest: it allows ~10 requests
  // a second, and last.fm already covers the rest
  const dzSeeds = new Set(seedList.slice(0, 20).map(([k]) => k));
  // the playlist's sound (its tags) settles after the 24 strongest artists
  const tagSeeds = new Set(seedList.slice(0, 24).map(([k]) => k));
  let done = 0; const total = seedList.length + tagSeeds.size + dzSeeds.size + seedTracks.length;
  const tick = label => onProgress(++done / total, label);

  const jobs = [], dzJobs = [];
  for (const [key, s] of seedList) {
    jobs.push(lfm('artist.getsimilar', { artist: s.name, limit: '60' }).then(d => {
      for (const a of arr(d?.similarartists?.artist)) {
        const m = +a.match || 0; if (m <= 0) continue;
        const c = cand(a.name); c.lfm += m * s.w; credit(c, s.name, m * s.w);
      }
      tick(s.name);
    }));
    if (tagSeeds.has(key)) jobs.push(lfm('artist.gettoptags', { artist: s.name }).then(d => {
      const tags = arr(d?.toptags?.tag).slice(0, 15);
      for (const t of tags) {
        const n = norm(t.name); if (!goodTag(n)) continue;
        tagProfile.set(n, (tagProfile.get(n) || 0) + (+t.count || 0) / 100 * s.w);
      }
      tick(s.name);
    }));
    if (dzSeeds.has(key)) dzJobs.push(dz('search/artist', { q: s.name, limit: '3' }).then(async d => {
      const hit = arr(d?.data).find(a => sameArtist(a.name, s.name));
      if (hit) {
        const r = await dz(`artist/${hit.id}/related`, { limit: '25' });
        arr(r?.data).forEach((a, i, all) => {
          const m = 1 - i / all.length;
          const c = cand(a.name); c.dz += m * s.w; credit(c, s.name, m * s.w * 0.7);
          c.dzFans = a.nb_fan; c.dzId = a.id; c.dzPic = a.picture_medium || '';
        });
      }
      tick(s.name);
    }));
  }
  for (const t of seedTracks) {
    jobs.push(lfm('track.getsimilar', { artist: t.artists[0], track: t.title, limit: '30' }).then(d => {
      for (const x of arr(d?.similartracks?.track)) {
        const m = +x.match || 0; const an = x.artist?.name; if (!an || m <= 0) continue;
        const k = trackKey(an, x.name); if (have.has(k)) continue;
        const c = cand(an); c.trk += m; credit(c, t.artists[0], m * 0.8);
        const tr = c.tracks.get(k) || { title: x.name, score: 0, via: new Set() };
        tr.score += m; tr.via.add(JSON.stringify([t.artists[0], t.title])); c.tracks.set(k, tr);
      }
      tick(t.title);
    }));
  }
  // last.fm is the backbone, so wait for all of it; deezer gets two more
  // seconds after that, and whatever's still out is left behind
  await Promise.all(jobs);
  await Promise.race([Promise.all(dzJobs), new Promise(ok => setTimeout(ok, 2000))]);

  // second pass: listeners and tags for the strongest candidates
  const pre = [...cands.values()].map(c => ({ c, b: base(c) })).sort((a, b) => b.b - a.b).slice(0, 110).map(x => x.c);
  let d2 = 0;
  await Promise.all(pre.map(c => artistInfo(lfm, c).then(() => onProgress(++d2 / pre.length, c.name, 2))));

  await collabs(lfm, pre, seeds);

  // normalise the seed tag profile to unit length
  const top = [...tagProfile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const len = Math.hypot(...top.map(t => t[1])) || 1;
  const profile = new Map(top.map(([t, v]) => [t, v / len]));

  return { playlist: pl, seeds, have, cands: pre, profile };
}

// listeners, tags and link for a candidate. last.fm's autocorrect fixes case
// and small typos, but now and then it swaps a small artist for a different
// one entirely (a dream pop band turning into a broadway composer): then the
// answer is for someone else, so ask again for the name exactly as given
async function artistInfo(lfm, c) {
  let a = (await lfm('artist.getinfo', { artist: c.name }))?.artist;
  if (a?.name && !sameArtist(a.name, c.name)) { c.exact = true; a = (await lfm('artist.getinfo', { artist: c.name, autocorrect: '0' }))?.artist }
  if (!a) return;
  c.listeners = +a.stats?.listeners || 0;
  c.tags = arr(a.tags?.tag).map(t => norm(t.name)).filter(goodTag);
  c.url = a.url;
  if (a.name && sameArtist(a.name, c.name)) c.name = a.name;
}

// a shared credit ("A & B", "A feat. B", a cast list) is as well known as the
// biggest name in it: a soundtrack song credited to six actors isn't obscure
// because that exact credit has few listeners. one of the playlist's own
// artists in it leaves it out, like the artist alone would be
async function collabs(lfm, list, seeds) {
  await Promise.all(list.filter(c => nameParts(c.name).length > 1).map(async c => {
    const parts = nameParts(c.name).slice(0, 6);
    if (parts.some(x => seeds.has(artistKey(x)))) c.own = true;
    const ls = await Promise.all(parts.map(x => lfm('artist.getinfo', { artist: x }).then(d => +d?.artist?.stats?.listeners || 0, () => 0)));
    c.listeners = Math.max(c.listeners || 0, ...ls);
  }));
}

function base(c) {
  const breadth = 1 + 0.18 * Math.max(0, c.via.size - 1);
  return (c.lfm + 0.7 * c.dz + 0.6 * c.trk) * breadth;
}

/* ---------- ranking ---------- */

// candidate tags are an ordered top-5 list: weight them by position
const tagVec = tags => new Map((tags || []).map((t, i) => [t, 1 / (1 + i * 0.35)]));

function tagSim(profile, tags) {
  const v = tagVec(tags); let dot = 0, n = 0;
  for (const [t, w] of v) { n += w * w; dot += w * (profile.get(t) || 0) }
  return n ? dot / Math.sqrt(n) : 0;
}

/**
 * opts.niche 0..1   0 aims for well-known artists, 1 for obscure ones
 * opts.keep / opts.nope   sets of artist keys the user kept or dismissed
 * opts.newOnly   leave out artists already on the playlist
 * opts.lyrics 0..1   how much lyric themes count, using opts.themeOf(c) -> 0..1 or null
 */
export function rank(model, { niche = 0.5, keep = new Set(), nope = new Set(), newOnly = true, lyrics = 0, themeOf = () => null, wordsOf = () => null, mix = 0, mixOf = () => null } = {}) {
  const { cands, profile } = model;
  // tags of kept artists pull, tags of dismissed ones push
  const fb = new Map();
  for (const c of cands) {
    const s = keep.has(c.key) ? 1 : nope.has(c.key) ? -1 : 0; if (!s || !c.tags) continue;
    tagVec(c.tags).forEach((w, t) => fb.set(t, (fb.get(t) || 0) + s * w));
  }
  const maxBase = Math.max(...cands.map(base), 1e-9);
  // lyric match is relative: a pick is pushed up or down by how it compares
  // with the other picks whose lyrics were found
  const sims = cands.map(themeOf).filter(x => x != null);
  const meanSim = sims.length >= 5 ? sims.reduce((a, b) => a + b, 0) / sims.length : 0;
  const rows = [];
  for (const c of cands) {
    if (newOnly && c.own) continue;
    if (nope.has(c.key)) continue;
    // how strongly similar it is. toward either end of the slider this counts
    // for less, so being as obscure (or as known) as asked can win
    const b = Math.pow(base(c) / maxBase, 0.5 - 0.3 * Math.abs(niche - 0.5) * 2);
    const ts = tagSim(profile, c.tags);
    // an artist tagged nothing like the playlist (a musical cast that last.fm
    // links to a pop song on it) drops well down, however obscure it is
    const tagMult = c.tags?.length ? 0.08 + 1.6 * ts : 0.5;
    // how known this pick is: the artist's listeners, or its song's (times
    // 2.5, a song has fewer listeners than its artist) if that's bigger
    const artistLis = c.listeners ?? (c.dzFans ? c.dzFans * 4 : 50000);
    const lis = Math.max(artistLis, (c.pick?.reach || 0) * 2.5);
    // the slider picks a listener level to aim for, from ~1.6m (known) to ~10k
    // (obscure); picks are scored by how far they are from it, on a log scale
    const aim = Math.log10(aimListeners(niche));
    const off = Math.log10(lis + 1) - aim;
    // and the further the slider is pushed, the harder it pulls
    const k = 0.9 + 1.2 * Math.abs(niche - 0.5) * 2;
    const nicheMult = Math.exp(-k * off * off) * (lis < 300 ? 0.6 : 1);
    let f = 0; tagVec(c.tags).forEach((w, t) => f += w * (fb.get(t) || 0));
    const fbMult = Math.exp(Math.max(-1.2, Math.min(1.2, 0.35 * f)));
    const sim = themeOf(c);
    const lyrMult = lyrics && meanSim && sim != null ? Math.max(0.35, Math.min(2.5, Math.pow((sim + 0.05) / (meanSim + 0.05), 1.8 * lyrics))) : 1;
    // your own words: lyrics that mention them go well up, ones that don't go
    // down, and ones not read yet sit a little lower until they are
    const w = wordsOf(c);
    const wordMult = w === null ? 1 : w === undefined ? 0.75 : w > 0 ? 1.6 + 1.4 * w : 0.45;
    // mixing: songs that mix cleanly with one on the playlist go up, ones that
    // jump from everything go down. mixOf: 'clean' | 'close' | 'jump' | null (no key yet)
    const g = mix ? mixOf(c) : undefined;
    const mixMult = !mix ? 1 : g === 'clean' ? 1 + 1.5 * mix : g === 'close' ? 1 + 0.3 * mix : g === 'jump' ? 1 - 0.6 * mix : 1 - 0.25 * mix;
    const score = b * tagMult * nicheMult * fbMult * lyrMult * wordMult * mixMult * (keep.has(c.key) ? 100 : 1);
    rows.push({ c, score, ts, listeners: lis, kept: keep.has(c.key) });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows.map(r => ({ ...r, why: explain(r.c, profile) }));
}

function explain(c, profile) {
  const via = [...c.via.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const shared = (c.tags || []).filter(t => profile.has(t)).slice(0, 3);
  return { top: via.slice(0, 2), more: Math.max(0, via.length - 2), shared, viaCount: via.length };
}

/* ---------- going deeper ---------- */

// similar-artist lists lean toward well-known names, so the obscure end runs
// thin. this looks one step further out: artists similar to the smaller
// candidates, which are usually smaller still. runs once per dig, when the
// slider goes toward obscure
export async function deepen(model, client, onProgress = () => {}) {
  if (model.deep) return false; model.deep = true;
  const { lfm } = client;
  const known = new Set([...model.cands.map(c => c.key), ...model.seeds.keys()]);
  const roots = model.cands.filter(c => !c.own && c.listeners && c.listeners < 200000).sort((a, b) => base(b) - base(a)).slice(0, 16);
  if (!roots.length) return false;
  const top = Math.max(...roots.map(base), 1e-9);
  const fresh = new Map();
  let done = 0;
  await Promise.all(roots.map(r => lfm('artist.getsimilar', { artist: r.name, limit: '40', ...(r.exact && { autocorrect: '0' }) }).then(d => {
    const w = 0.9 * base(r) / top;
    const from = [...r.via.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
    for (const a of arr(d?.similarartists?.artist)) {
      const m = +a.match || 0, k = artistKey(a.name); if (m <= 0 || known.has(k)) continue;
      const c = fresh.get(k) || { key: k, name: a.name, lfm: 0, dz: 0, trk: 0, via: new Map(), tracks: new Map(), own: false, deep: true };
      c.lfm += m * w; for (const s of from) c.via.set(s, (c.via.get(s) || 0) + m * w * 0.5);
      fresh.set(k, c);
    }
    onProgress(++done / roots.length, r.name);
  })));
  const add = [...fresh.values()].sort((a, b) => base(b) - base(a)).slice(0, 70);
  await Promise.all(add.map(c => artistInfo(lfm, c)));
  await collabs(lfm, add, model.seeds);
  model.cands.push(...add.filter(c => c.listeners != null));
  return true;
}

/* ---------- picking a song per artist ---------- */

// the listener count the known–obscure slider aims for: ~1.6m at known, ~10k at obscure
export const aimListeners = niche => Math.pow(10, 6.2 - 2.2 * niche);

// the song to suggest for an artist. one last.fm linked to a song on the
// playlist comes first, unless the slider is toward obscure and it's one of
// the artist's biggest songs. otherwise the song whose popularity is closest
// to what the slider aims for (a song has roughly a third of its artist's listeners)
export async function pickTrack(model, c, client, { niche = 0.5 } = {}) {
  if (c.pick) return c.pick;
  const d = await client.lfm('artist.gettoptracks', { artist: c.name, limit: '15', ...(c.exact && { autocorrect: '0' }) });
  const tops = arr(d?.toptracks?.track).filter(t => !model.have.has(trackKey(c.name, t.name))).map(t => ({ title: t.name, lis: +t.listeners || 0 }));
  const linked = [...c.tracks.values()].sort((a, b) => b.score - a.score)[0];
  const target = aimListeners(niche) / 3;
  if (linked) {
    const lis = tops.find(t => sameTitle(t.title, linked.title))?.lis || 0;
    const tooBig = niche >= 0.6 && tops.length > 3 && lis > target * 3;
    if (!tooBig) { const [artist, title] = JSON.parse([...linked.via][0]); return (c.pick = { title: linked.title, lis, from: { artist, title } }) }
  }
  if (!tops.length) return (c.pick = null);
  const off = t => Math.abs(Math.log10(t.lis + 1) - Math.log10(target));
  const t = niche < 0.35 ? tops[0] : tops.slice(0, 12).reduce((b, x) => off(x) < off(b) ? x : b);
  return (c.pick = { title: t.title, lis: t.lis });
}

// "Cocteau Twins, Harold Budd" -> ["Cocteau Twins", "Harold Budd"]
export const nameParts = name => (name || '').split(/\s*(?:,|&|\+|\bfeat\.?|\bft\.?|\bwith\b|\bx\b|\bvs\.?)\s*/i).map(s => s.trim()).filter(Boolean);
const related = (a, b) => nameParts(a).some(x => nameParts(b).some(y => sameArtist(x, y))) || sameArtist(a, b);

// how many people know the picked song, under any name it's listed as. last.fm
// keeps a song separately for each spelling of the artist, so a famous song
// under a rare duo name ("Sea, Swallow Me" by "Cocteau Twins, Harold Budd")
// would otherwise look obscure
export async function songReach(client, c) {
  const p = c.pick; if (!p || p.reach != null) return p?.reach;
  const d = await client.lfm('track.search', { track: p.title, limit: '20' });
  const same = arr(d?.results?.trackmatches?.track).filter(t => sameTitle(t.name, p.title) && related(t.artist, c.name));
  p.reach = Math.max(p.lis || 0, ...same.map(t => +t.listeners || 0));
  return p.reach;
}

// 30 second preview, cover and links, from deezer
export async function lookupTrack(client, artist, title) {
  // last.fm often writes japanese, korean, cyrillic... names in their own script
  // (杏里) where deezer has them romanised (Anri). deezer's artist search
  // knows both, so ask it for its spelling first
  const script = s => /[^\u0000-ɏ\s]/.test(s);
  const names = [artist];
  if (script(artist)) {
    // deezer sometimes lists both spellings as separate artists, so take its top two
    const a = await client.dz('search/artist', { q: artist, limit: '2' });
    for (const x of arr(a?.data)) if (x.name && !names.some(n => sameArtist(n, x.name))) names.push(x.name);
  }
  const isArtist = x => names.some(n => sameArtist(x.artist?.name, n));
  // the right artist and the right song. a title in another script can't be
  // compared, so there the artist alone has to do (deezer ranks the song first)
  const best = list => list.find(x => isArtist(x) && sameTitle(x.title, title)) || (script(title) ? list.find(isArtist) : undefined);
  const strict = await client.dz('search', { q: `artist:"${artist}" track:"${title}"`, limit: '3' });
  let hit = best(arr(strict?.data));
  for (const n of names) {
    if (hit) break;
    const loose = await client.dz('search', { q: `${n} ${title}`, limit: '10' });
    hit = best(arr(loose?.data));
  }
  if (!hit) {
    // last try: the song title alone, kept only if the artist still looks the same
    const byTitle = await client.dz('search', { q: `track:"${normTitle(title)}"`, limit: '25' });
    hit = arr(byTitle?.data).find(x => isArtist(x) && sameTitle(x.title, title));
  }
  return {
    preview: hit?.preview || '',
    cover: hit?.album?.cover_medium || '',
    deezer: hit?.link || '',
    deezerId: hit?.id || null,
    artistName: hit?.artist?.name || '', titleName: hit?.title || '',
    spotify: 'https://open.spotify.com/search/' + encodeURIComponent(`${artist} ${title}`),
  };
}
