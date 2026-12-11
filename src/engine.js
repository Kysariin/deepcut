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
const close = (x, y) =>
  !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))));
// one key per artist however it's spaced, so spellings merge into one candidate
export const artistKey = s => squash(s);
export const sameArtist = (a, b) => close(squash(a), squash(b));
export const sameTitle = (a, b) => close(normTitle(a).replace(/ /g, ''), normTitle(b).replace(/ /g, ''));

export const norm = s =>
  (s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9À-￿]+/g, ' ')
    .trim();

// "Song (2011 Remaster) - Live" -> "song"
export const normTitle = s =>
  norm(
    (s || '')
      .replace(/\s+[-–]\s+.*(remaster|version|mix|edit|live|mono|stereo|demo|single).*$/i, '')
      .replace(
        /\s*[\(\[][^\)\]]*(remaster|version|mix|edit|live|mono|stereo|demo|single|feat|ft\.)[^\)\]]*[\)\]]/gi,
        ''
      )
  );

export const trackKey = (artist, title) => norm(artist) + '\u0000' + normTitle(title);

// tags that say how people feel about a band, not what it sounds like
const JUNK = new Set([
  'seen live',
  'favorites',
  'favourite',
  'favorite',
  'favourites',
  'my favorite',
  'awesome',
  'love',
  'loved',
  'beautiful',
  'cool',
  'good',
  'great',
  'best',
  'albums i own',
  'spotify',
  'under 2000 listeners',
  'all',
  'music',
  'male vocalists',
  'female vocalists',
  'male vocalist',
  'female vocalist',
  'american',
  'usa',
  'german',
  'germany',
  'british',
  'uk',
  'english',
  'canadian',
  'canada',
  'swedish',
  'sweden',
  'belgian',
  'belgium',
  'french',
  'norwegian',
  'finnish',
  'dutch',
  'australian',
  'japanese',
  'italian',
  'polish',
  'russian',
  'spanish',
  '00s',
  '90s',
  '80s',
  '70s',
  '10s',
  '2000s',
  '1990s',
  '1980s',
  'heard on pandora',
  'check out',
  'fip',
]);
const goodTag = t => t && t.length < 32 && !JUNK.has(t) && !/^\d{4}$/.test(t);
// tags for things that aren't music: podcasts, audiobooks, tv. last.fm has
// them too (tagged by the people who scrobble them), and a vibe word few
// people use can lead straight to them ("marathon": a german gaming podcast)
export const NOT_MUSIC =
  /\b(podcasts?|audio ?books?|hörbuch|hörspiel|hoerspiel|radio (show|drama|play)|talk ?(show|radio)|comedy|stand ?up|sketch|interviews?|news|politics|sermons?|lectures?|asmr|tv|television|mtv|series|gameone|let'?s ?plays?|youtubers?|streamers?|audio ?drama|gay ?fish)\b/;
const musicTag = t => goodTag(t) && !NOT_MUSIC.test(t);

/* ---------- reading the playlist ---------- */

// a spotify or deezer link, or lines of "artist - title", or genres, vibes
// and keywords (comma separated, on lines without a dash), or a mix
export function parseSource(input) {
  const s = (input || '').trim();
  const m = s.match(
    /(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?|spotify:)(playlist|album)[\/:]([A-Za-z0-9]{10,})/
  );
  if (m) return { kind: 'spotify', type: m[1], id: m[2] };
  const am = s.match(
    /music\.apple\.com\/(?:([a-z]{2})\/)?(playlist|album)\/([^/?#\s]+)\/((?:pl\.)?[A-Za-z0-9.-]+)/
  );
  if (am)
    return {
      kind: 'apple',
      type: am[2],
      id: am[4],
      url: `https://music.apple.com/${am[1] || 'us'}/${am[2]}/${am[3]}/${am[4]}`,
    };
  const d = s.match(/deezer\.com\/(?:[a-z]{2}\/)?(playlist|album)\/(\d+)/);
  if (d) return { kind: 'deezer', type: d[1], id: d[2] };
  const tracks = [],
    words = [];
  for (const l of s
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)) {
    const p = l.split(/\s+[-–—]\s+/);
    if (p.length >= 2) tracks.push({ artists: [p[0].trim()], title: p.slice(1).join(' - ').trim() });
    else
      words.push(
        ...l
          .split(',')
          .map(w => w.trim().toLowerCase())
          .filter(Boolean)
      );
  }
  if (words.length) return { kind: 'words', words: [...new Set(words)].slice(0, 8), tracks };
  if (tracks.length) return { kind: 'text', tracks };
  return null;
}

// plain-language vibes, as genres and moods last.fm knows well. a word here is
// read as these (and as itself too, if plenty of people tag with it)
const VIBES = (() => {
  const m = new Map(),
    def = (words, tags) => words.forEach(w => m.set(w, tags));
  def(
    ['airport', 'airports', 'travel', 'traveling', 'travelling', 'flight', 'plane', 'train ride', 'layover'],
    ['ambient', 'chillout', 'downtempo', 'lounge']
  );
  def(
    [
      'hotel',
      'hotel lobby',
      'lobby',
      'boutique',
      'cocktail bar',
      'cocktails',
      'wine bar',
      'rooftop bar',
      'lounge',
    ],
    ['lounge', 'nu jazz', 'bossa nova', 'downtempo']
  );
  def(
    [
      'work out',
      'workout',
      'working out',
      'gym',
      'lifting',
      'weightlifting',
      'exercise',
      'training',
      'pump up',
      'hype',
      'beast mode',
    ],
    ['edm', 'phonk', 'hip hop', 'electro house']
  );
  def(
    [
      'running',
      'run',
      'runs',
      'jogging',
      'jog',
      'marathon',
      'half marathon',
      'marathon training',
      'run club',
      '5k',
      '10k',
      'long run',
      'sprint',
      'sprinting',
      'cardio',
      'steady state',
      'zone 2',
      'treadmill',
      'elliptical',
      'spin class',
      'cycling',
    ],
    // steady cardio: a beat that holds, which is drum and bass or house
    ['drum and bass', 'house', 'electro house', 'running']
  );
  // "energetic" and "upbeat" as last.fm tags are mostly 2000s pop: these are the sound
  def(
    ['high energy', 'energy', 'energetic', 'adrenaline', 'intense', 'hyped', 'amped'],
    ['edm', 'drum and bass', 'big room', 'pop punk']
  );
  def(
    [
      'gay club',
      'gay bar',
      'queer club',
      'clubbing',
      'dancefloor',
      'dance floor',
      'ballroom',
      'drag',
      'drag race',
      'vogue',
      'pride',
      'gay anthems',
    ],
    ['house', 'disco', 'diva', 'dance pop']
  );
  def(['sapphic', 'wlw', 'gay girl', 'gay girls', 'lesbians'], ['lesbian', 'queer']);
  def(['mlm', 'gay boy', 'gay boys', 'lgbt', 'lgbtq', 'lgbtq+'], ['queer', 'gay']);
  def(
    ['late night drive', 'night drive', 'midnight drive', 'driving at night', 'night driving'],
    ['synthwave', 'chillwave', 'dream pop', 'night']
  );
  def(['road trip', 'roadtrip', 'drive', 'driving', 'car'], ['driving', 'feel good', 'indie rock']);
  def(
    ['study', 'studying', 'focus', 'homework', 'reading', 'work', 'working', 'coding', 'concentration'],
    ['lo-fi', 'instrumental', 'ambient', 'chillout']
  );
  def(
    ['cooking', 'dinner', 'dinner party', 'kitchen', 'brunch'],
    ['soul', 'jazz', 'bossa nova', 'feel good']
  );
  def(
    ['coffee shop', 'cafe', 'café', 'coffee', 'morning coffee', 'sunday morning'],
    ['acoustic', 'indie folk', 'jazz', 'chill']
  );
  def(['sleep', 'sleeping', 'bedtime', 'falling asleep'], ['sleep', 'ambient', 'chillout']);
  def(['pregame', 'pre game', 'pregaming', 'house party', 'party'], ['party', 'dance pop', 'hip hop']);
  def(['beach', 'vacation', 'holiday', 'pool party', 'pool'], ['tropical', 'summer', 'beach']);
  def(
    ['breakup', 'break up', 'heartbreak', 'heartbroken', 'crying', 'cry'],
    ['heartbreak', 'sad', 'breakup']
  );
  def(
    ['main character', 'romanticizing life', 'romanticising life'],
    ['indie pop', 'feel good', 'dream pop']
  );
  def(['villain era', 'rage', 'angry'], ['angry', 'rage', 'trap']);
  return m;
})();
const vibeKey = w =>
  w
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(songs|music) (for|to) /, '')
    .replace(/ (songs|music|vibes?)$/, '')
    .trim();

// how many people tag with a word on last.fm. a word few people use (airport:
// 77, gay club: 54) brings back whatever those few tagged, not a sound
const reachOf = async (get, tag) => {
  try {
    return +JSON.parse(await get(LFM + new URLSearchParams({ method: 'tag.getinfo', tag })))?.tag?.reach || 0;
  } catch {
    return null;
  }
};
const TRUST = 1000;

// a thin word that isn't in VIBES: what the artists people tagged with it
// mostly sound like (tags at least two of them share)
async function inferVibe(get, word, tracks) {
  const artists = [...new Set(tracks.map(t => t.artist?.name).filter(Boolean))].slice(0, 8);
  if (artists.length < 3) return [];
  const sum = new Map(),
    n = new Map();
  await Promise.all(
    artists.map(async a => {
      try {
        const d = JSON.parse(
          await get(LFM + new URLSearchParams({ method: 'artist.gettoptags', artist: a }))
        );
        for (const t of arr(d?.toptags?.tag).slice(0, 8)) {
          const k = norm(t.name);
          if (!musicTag(k) || k === norm(word) || !(+t.count > 0)) continue;
          sum.set(k, (sum.get(k) || 0) + +t.count);
          n.set(k, (n.get(k) || 0) + 1);
        }
      } catch {}
    })
  );
  return [...sum]
    .filter(([k]) => n.get(k) >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(x => x[0]);
}

// a phrase last.fm has nothing for ("video game boss fight"): the longest
// piece of it that it does know well ("video game"), or one of ours, or else
// its words that are well known tags on their own
// words that are well-used tags but don't say anything about a sound alone
const PLAIN = new Set([
  'girl',
  'girls',
  'boy',
  'boys',
  'the',
  'a',
  'and',
  'of',
  'for',
  'to',
  'in',
  'my',
  'songs',
  'music',
  'vibe',
  'vibes',
  'song',
  'time',
  'day',
  'life',
  'man',
  'woman',
  'love',
]);
async function subPhrase(get, w) {
  const ws = vibeKey(w).split(' ');
  for (let n = ws.length - 1; n >= 1; n--) {
    const parts = Array.from({ length: ws.length - n + 1 }, (_, i) => ws.slice(i, i + n).join(' '));
    for (const p of parts) if (VIBES.has(p)) return VIBES.get(p);
    const rs = await Promise.all(parts.map(p => reachOf(get, p)));
    // single words: every one it knows well ("sad girl autumn" as sad, autumn)
    if (n === 1) return parts.filter((p, i) => !PLAIN.has(p) && (rs[i] || 0) >= TRUST * 1.5).slice(0, 3);
    const best = rs.reduce((b, r, i) => ((r || 0) > (rs[b] || 0) ? i : b), 0);
    if ((rs[best] || 0) >= TRUST) return [parts[best]];
  }
  return [];
}

// genres and vibes become a starting list: each word's top songs on last.fm,
// taken in turns. a word few people tag with is read as genres and moods
// instead (`read` says how). fewer songs when you gave songs too, so yours lead.
// words last.fm doesn't know at all come back as `loose`
// n of a ranked list, picked at random from its first 2n (at known) to all of
// it (at obscure), kept in rank order
function sampleOf(list, n, depth) {
  const pool = list.slice(0, Math.round(n * 2 + depth * Math.max(0, list.length - n * 2)));
  if (pool.length <= n) return pool;
  const picked = new Set();
  while (picked.size < n) picked.add(Math.floor(Math.random() * pool.length));
  return [...picked].sort((a, b) => a - b).map(i => pool[i]);
}

async function fromWords(src, get) {
  const per = src.tracks.length ? 8 : 25;
  // a tag's top 150, then a different handful of them each search, so the same
  // words don't always start from the same songs. the further the known–obscure
  // slider is toward obscure (src.depth, 0..1), the deeper into the 150 it reaches.
  // null: last.fm didn't answer (asked twice), which isn't the same as not knowing the word
  const depth = src.depth ?? 0.5;
  const top = async (tag, limit = per) => {
    for (let tries = 0; tries < 2; tries++) {
      try {
        const d = JSON.parse(
          await get(LFM + new URLSearchParams({ method: 'tag.gettoptracks', tag, limit: '150' }))
        );
        if (!d?.error) return sampleOf(arr(d?.tracks?.track), limit, depth);
      } catch {}
      await new Promise(r => setTimeout(r, 600));
    }
    return null;
  };
  const read = [];
  const lists = await Promise.all(
    src.words.map(async w => {
      const dict = VIBES.get(vibeKey(w));
      const [own, reach] = await Promise.all([top(w), reachOf(get, w)]);
      // well tagged and not one of ours: the word itself (reach unknown counts as fine)
      if (!dict && (reach == null || reach >= TRUST || own == null)) return own;
      let as = dict || (own?.length >= 5 ? await inferVibe(get, w, own) : await subPhrase(get, w));
      if (!as.length) return own;
      const mine = reach != null && reach >= TRUST && own?.length >= 5;
      read.push({ word: w, as });
      // the word's own songs (if it's well tagged) and each reading's, in turns
      const ls = (await Promise.all(as.map(t => top(t, Math.ceil(per * 1.5))))).filter(l => l?.length >= 5);
      if (mine) ls.unshift(own);
      if (!ls.length) return own;
      const out = [],
        seen = new Set();
      for (let i = 0; out.length < per && i < 60; i++)
        for (const l of ls) {
          const t = l[i];
          if (t && !seen.has(t.url || t.name)) {
            seen.add(t.url || t.name);
            out.push(t);
          }
        }
      return out.slice(0, per);
    })
  );
  const tags = src.words.filter((w, i) => lists[i]?.length >= 5),
    loose = src.words.filter((w, i) => lists[i] && lists[i].length < 5);
  const seen = new Set(),
    tracks = [];
  const add = t => {
    const k = trackKey(t.artists[0] || '', t.title);
    if (t.artists[0] && !seen.has(k)) {
      seen.add(k);
      tracks.push(t);
    }
  };
  src.tracks.forEach(add);
  for (let i = 0; i < per; i++)
    lists.forEach(l => {
      if (l?.length >= 5 && l[i]) add({ title: l[i].name, artists: [l[i].artist?.name].filter(Boolean) });
    });
  if (!tracks.length)
    throw new Error(
      `Last.fm doesn't know ${src.words.join(', ')} as a genre or vibe. Try another word, or add a song or two as artist – title.`
    );
  // named by what you typed: the genres that worked, then the vibe as you wrote it
  const fromVibe = new Set(src.vibeTags || []),
    typed = src.words.filter(w => !fromVibe.has(w)),
    genres = typed.filter(w => tags.includes(w));
  const name =
    [...(genres.length ? genres : typed), src.vibe].filter(Boolean).join(', ') +
    (src.tracks.length ? ` + ${src.tracks.length} song${src.tracks.length > 1 ? 's' : ''}` : '');
  return {
    id:
      'words:' +
      hash(
        src.words.join(',') +
          '|' +
          (src.vibe || '') +
          '|' +
          src.tracks.map(t => t.artists[0] + t.title).join('|')
      ),
    name,
    owner: '',
    cover: '',
    tracks,
    tags,
    loose,
    // how each word was searched; the vibe's own words show as one line for the whole sentence
    read: [
      ...read.filter(r => tags.includes(r.word) && !fromVibe.has(r.word)),
      ...(src.vibeRead ? [src.vibeRead] : []),
    ],
    fromWords: true,
  };
}

// an apple music playlist or album, from its public page: the page carries
// its contents as json (the shared cache sends just that json). only about the
// first 100 songs are on the page, which is plenty to dig from
function fromApple(src, page) {
  const raw = page.trimStart().startsWith('<')
    ? page.match(/<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/)?.[1]
    : page;
  let p;
  try {
    p = JSON.parse(raw)?.data?.[0]?.data;
  } catch {}
  if (!p) throw new Error("couldn't read that Apple Music page");
  const head = p.sections?.find(x => /header/i.test(x.id))?.items?.[0];
  const items = (p.sections || []).filter(x => x.itemKind === 'trackLockup').flatMap(x => x.items || []);
  if (!items.length) throw new Error('that Apple Music playlist looks empty (or private)');
  const art = head?.artwork?.dictionary?.url || '';
  return {
    id: `apple-${src.type}:${src.id}`,
    name: head?.title || 'untitled',
    owner: (head?.subtitleLinks || []).map(x => x.title).join(', '),
    cover: art.replace('{w}', '300').replace('{h}', '300').replace('{c}', 'bb').replace('{f}', 'jpg'),
    tracks: items
      .filter(t => t.title)
      .map(t => {
        const named = (t.subtitleLinks || []).map(x => x.title).filter(Boolean);
        return {
          title: t.title,
          artists: named.length ? named : (t.artistName || '').split(/\s*(?:,|&)\s*/).filter(Boolean),
        };
      })
      .filter(t => t.artists.length),
  };
}

export async function loadPlaylist(src, get) {
  if (src.kind === 'words') return fromWords(src, get);
  if (src.kind === 'text')
    return {
      name: 'pasted list',
      owner: '',
      cover: '',
      tracks: src.tracks,
      id: 'text:' + hash(src.tracks.map(t => t.artists[0] + t.title).join('|')),
    };
  if (src.kind === 'apple') return fromApple(src, await get(src.url));
  if (src.kind === 'deezer') {
    const d = JSON.parse(await get(`https://api.deezer.com/${src.type}/${src.id}`));
    if (d.error || !d.tracks?.data?.length) throw new Error('that deezer playlist looks empty (or private)');
    let tracks = d.tracks.data,
      next = d.tracks.next;
    while (next && tracks.length < 400) {
      const p = JSON.parse(await get(next));
      tracks = tracks.concat(p.data || []);
      next = p.next;
    }
    return {
      id: `deezer-${src.type}:${src.id}`,
      name: d.title || 'untitled',
      owner: d.creator?.name || d.artist?.name || '',
      cover: d.picture_medium || d.cover_medium || '',
      tracks: tracks.map(t => ({
        title: t.title,
        artists: [t.artist?.name].filter(Boolean),
        isrc: t.isrc || '',
        dzId: t.id || null,
      })),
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
    tracks: e.trackList
      .filter(t => t.entityType !== 'episode')
      .map(t => ({
        title: t.title,
        artists: (t.subtitle || '')
          .split(/,\s+/)
          .map(x => x.trim())
          .filter(Boolean),
        uri: t.uri,
      })),
  };
}

function hash(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------- fetching helpers ---------- */

// n at a time. low-priority work (your playlist's own songs' keys) waits
// behind everything else, so the picks on screen come first
function pool(n) {
  let active = 0;
  const hi = [],
    lo = [];
  const next = () => {
    if (active >= n) return;
    const job = hi.shift() || lo.shift();
    if (!job) return;
    active++;
    const [f, ok, no] = job;
    f()
      .then(ok, no)
      .finally(() => {
        active--;
        next();
      });
  };
  return (f, low) =>
    new Promise((ok, no) => {
      (low ? lo : hi).push([f, ok, no]);
      next();
    });
}

export function makeClient(get, { concurrency = 8 } = {}) {
  const cache = new Map();
  // a queue per service, so slow deezer doesn't hold up last.fm and back.
  // deezer gets fewer at once: it allows about 10 requests a second
  const pools = { dz: pool(5), lfm: pool(concurrency), other: pool(6) };
  const poolOf = url => (url.startsWith(DZ) ? pools.dz : url.startsWith(LFM) ? pools.lfm : pools.other);
  // memory first, then what earlier runs saved, then the network
  const json = (url, low) => {
    if (!cache.has(url))
      cache.set(
        url,
        (async () => {
          const saved = await cacheGet(url);
          if (saved !== undefined) return saved;
          const d = await poolOf(url)(() => get(url), low)
            .then(t => JSON.parse(t))
            .catch(() => null);
          if (d && !d.error) cacheSet(url, d, ttlOf(url));
          return d;
        })()
      );
    return cache.get(url);
  };
  const lfm = (method, params) =>
    json(LFM + new URLSearchParams({ method, autocorrect: '1', ...params })).then(d =>
      d && !d.error ? d : null
    );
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

const arr = x => (x == null ? [] : Array.isArray(x) ? x : [x]);

/* ---------- gathering candidates ---------- */

// returns a model: everything the ranker needs, so moving the slider or
// keeping/dismissing a pick re-ranks without touching the network
export async function gather(pl, client, onProgress = () => {}) {
  const { lfm, dz } = client;

  const seeds = new Map(); // norm artist -> {name, w}
  const have = new Set(); // track keys already on the playlist
  for (const t of pl.tracks) {
    t.artists.forEach((a, i) => {
      const k = artistKey(a);
      if (!k) return;
      const s = seeds.get(k) || { name: a, w: 0, title: t.title };
      s.w += i === 0 ? 1 : 0.5;
      seeds.set(k, s);
    });
    if (t.artists[0]) have.add(trackKey(t.artists[0], t.title));
  }
  // the strongest artists, then the rest spread across the playlist: a playlist
  // with a few sides (rap, j-pop, house) shouldn't be read as only the side
  // whose artists come up most often
  const byWeight = [...seeds.entries()].sort((a, b) => b[1].w - a[1].w);
  const spread = (n, head) => {
    if (byWeight.length <= n) return byWeight;
    const rest = byWeight.slice(head),
      step = rest.length / (n - head);
    return [
      ...byWeight.slice(0, head),
      ...Array.from({ length: n - head }, (_, i) => rest[Math.floor(i * step)]),
    ];
  };
  const seedList = spread(40, 16);
  // 40 songs, spread across the playlist rather than just its start
  const named = pl.tracks.filter(t => t.artists[0]),
    step = Math.max(1, named.length / 40);
  const seedTracks = Array.from(
    { length: Math.min(40, named.length) },
    (_, i) => named[Math.floor(i * step)]
  );

  const cands = new Map(); // norm artist -> candidate
  const cand = name => {
    const k = artistKey(name);
    if (!cands.has(k))
      cands.set(k, {
        key: k,
        name,
        lfm: 0,
        dz: 0,
        trk: 0,
        via: new Map(),
        tracks: new Map(),
        own: seeds.has(k),
      });
    return cands.get(k);
  };
  const credit = (c, seedName, amount) => c.via.set(seedName, (c.via.get(seedName) || 0) + amount);
  const tagProfile = new Map();

  // deezer's related artists only for the 20 strongest: it allows ~10 requests
  // a second, and last.fm already covers the rest
  const dzSeeds = new Set(seedList.slice(0, 20).map(([k]) => k));
  // the playlist's sound: tags for up to 80 of its artists, spread the same way
  const tagSeedList = spread(80, 16);
  const artistTags = new Map(); // seed key -> tag -> weight
  let done = 0;
  const total = seedList.length + tagSeedList.length + dzSeeds.size + seedTracks.length;
  const tick = label => onProgress(++done / total, label);

  const jobs = [],
    dzJobs = [];
  for (const [key, s] of seedList) {
    jobs.push(
      lfm('artist.getsimilar', { artist: s.name, limit: '60' }).then(d => {
        for (const a of arr(d?.similarartists?.artist)) {
          const m = +a.match || 0;
          if (m <= 0) continue;
          const c = cand(a.name);
          c.lfm += m * s.w;
          credit(c, s.name, m * s.w);
        }
        tick(s.name);
      })
    );
    if (dzSeeds.has(key))
      dzJobs.push(
        dz('search/artist', { q: s.name, limit: '3' }).then(async d => {
          const hit = arr(d?.data).find(a => sameArtist(a.name, s.name));
          if (hit) {
            const r = await dz(`artist/${hit.id}/related`, { limit: '25' });
            arr(r?.data).forEach((a, i, all) => {
              const m = 1 - i / all.length;
              const c = cand(a.name);
              c.dz += m * s.w;
              credit(c, s.name, m * s.w * 0.7);
              c.dzFans = a.nb_fan;
              c.dzId = a.id;
              c.dzPic = a.picture_medium || '';
            });
          }
          tick(s.name);
        })
      );
  }
  const fixed = [];
  jobs.push(...tagJobs(client, tagSeedList, artistTags, tagProfile, tick, fixed));
  for (const t of seedTracks) {
    jobs.push(
      lfm('track.getsimilar', { artist: t.artists[0], track: t.title, limit: '30' }).then(d => {
        for (const x of arr(d?.similartracks?.track)) {
          const m = +x.match || 0;
          const an = x.artist?.name;
          if (!an || m <= 0) continue;
          const k = trackKey(an, x.name);
          if (have.has(k)) continue;
          const c = cand(an);
          c.trk += m;
          credit(c, t.artists[0], m * 0.8);
          const tr = c.tracks.get(k) || { title: x.name, score: 0, via: new Set() };
          tr.score += m;
          tr.via.add(JSON.stringify([t.artists[0], t.title]));
          c.tracks.set(k, tr);
        }
        tick(t.title);
      })
    );
  }
  // last.fm is the backbone, so wait for all of it; deezer gets two more
  // seconds after that, and whatever's still out is left behind
  await Promise.all(jobs);
  await Promise.race([Promise.all(dzJobs), new Promise(ok => setTimeout(ok, 2000))]);

  // second pass: listeners and tags for the strongest candidates
  // the strongest 110, with each side of the playlist getting its share of
  // them (a small side at least a sixth): otherwise the biggest side's
  // candidates, with the most playlist artists behind them, fill the list
  // (a list built from words is one blend of them, not sides)
  const sides = pl.fromWords ? [] : findSides(artistTags, seeds);
  const ranked = [...cands.values()].sort((a, b) => base(b) - base(a));
  let pre = ranked.slice(0, 110);
  if (sides.length) {
    const viaSide = c => {
      const v = sides.map(() => 0);
      for (const [n, x] of c.via) {
        const i = sides.findIndex(sd => sd.keys.has(artistKey(n)));
        if (i >= 0) v[i] += x;
      }
      return v.indexOf(Math.max(...v));
    };
    const picked = new Set();
    sides.forEach((sd, i) =>
      ranked
        .filter(c => viaSide(c) === i)
        .slice(0, Math.round(110 * Math.max(1 / 6, sd.share)))
        .forEach(c => picked.add(c))
    );
    for (const c of ranked) {
      if (picked.size >= 110) break;
      picked.add(c);
    }
    pre = [...picked];
  }
  let d2 = 0;
  await Promise.all(pre.map(c => artistInfo(lfm, c).then(() => onProgress(++d2 / pre.length, c.name, 2))));

  await Promise.all([collabs(lfm, pre, seeds), acrossScripts(dz, pre, seeds)]);

  const profile = unitTop(tagProfile);
  return { playlist: pl, seeds, have, cands: pre, profile, sides, fixed };
}

// deezer files every album under a genre or two. that belongs to the actual
// release, so it can't be thrown by two artists sharing a name the way
// last.fm's tags can (last.fm's "Lyn" is a korean ballad singer; the "Lyn"
// singing on the persona soundtracks is Lyn Inaizumi). each rule: deezer's
// genre, the last.fm tags that agree with it, and the tags it stands for
const DZ_RULES = [
  [
    /film|game|score|soundtrack/i,
    /soundtrack|game|ost|anime|score|film|orchest|instrumental|persona|cinematic|j.?pop|j.?rock|japan|vocaloid|musical|broadway/,
    ['soundtrack', 'video game music'],
  ],
  [/k-?pop/i, /k.?pop|korea/, ['k-pop', 'korean']],
  [
    /j-?pop|asian/i,
    /j.?pop|k.?pop|c.?pop|japan|korea|chin|anime|city pop|j.?rock|asia|mandarin|cantonese|taiwan|vocaloid/,
    ['asian'],
  ],
  [/rap|hip ?hop/i, /hip|rap|trap|drill|grime|boom bap/, ['hip-hop']],
  [/r&b|soul|funk/i, /r.?n.?b|r&b|soul|funk|neo|motown|disco/, ['rnb', 'soul']],
  [/metal/i, /metal|core|thrash|doom|djent|sludge|black|death/, ['metal']],
  [
    /electro|dance|techno|house|dubstep|trance/i,
    /electr|synth|house|techno|edm|dance|wave|ambient|idm|trance|dubstep|industrial|ebm|club|garage|bass|breakbeat|disco|trip/,
    ['electronic'],
  ],
  [
    /alternative|indie/i,
    /alt|indie|rock|punk|wave|gaze|grunge|emo|post|lo.?fi|bedroom|dream|garage|psych|folk|pop/,
    ['alternative'],
  ],
  [/rock/i, /rock|punk|metal|grunge|alt|indie|gaze|wave|emo|post|garage|psych|core/, ['rock']],
  [/jazz/i, /jazz|swing|bop|lounge|fusion/, ['jazz']],
  [
    /classical|opera/i,
    /classical|orchest|piano|baroque|opera|compos|neoclassical|ambient|instrumental/,
    ['classical'],
  ],
  [/folk|country|singer/i, /folk|acoustic|singer|country|americana|bluegrass/, ['folk']],
  [
    /latin|reggaeton|salsa|cumbia|brazil/i,
    /latin|regga|salsa|cumbia|spanish|bachata|urbano|brazil|mpb|bossa|samba/,
    ['latin'],
  ],
  [/reggae/i, /reggae|dub|ska|dancehall/, ['reggae']],
  [/blues/i, /blues/, ['blues']],
  [/pop/i, /pop|singer|female|male|vocal|dance/, ['pop']],
];
// broad genres (pop, rock, dance...) cover too much to overrule anyone; only
// the specific ones can say last.fm has the wrong artist
const BROAD = /pop|rock|alternative|indie|dance|electro|r&b|soul|funk/i,
  SPECIFIC = /k-?pop|j-?pop|asian/i;
const rulesOf = genres =>
  genres
    .filter(g => SPECIFIC.test(g) || !BROAD.test(g))
    .map(g => DZ_RULES.find(r => r[0].test(g)))
    .filter(Boolean);

// deezer's genres for one of the artist's songs on the playlist, and the
// artist's name as deezer has it there
async function trackGenres(dz, artist, title) {
  const r = await dz('search', { q: `artist:"${artist}" track:"${title}"`, limit: '1' });
  // the right song by the same artist, or one with a fuller name (Lyn ->
  // Lyn Inaizumi); deezer's search is loose enough to return someone else
  const same = (x, y) => {
    const a = norm(x),
      b = norm(y);
    return sameArtist(x, y) || a.startsWith(b + ' ') || b.startsWith(a + ' ');
  };
  const t = arr(r?.data)[0];
  if (!t?.album?.id || !same(t.artist?.name || '', artist) || !sameTitle(t.title, title)) return null;
  const al = await dz('album/' + t.album.id);
  return { genres: arr(al?.genres?.data).map(g => g.name), artist: t.artist?.name || '' };
}

const tagsOf = async (lfm, name) => {
  const d = await lfm('artist.gettoptags', { artist: name }),
    v = new Map();
  for (const t of arr(d?.toptags?.tag).slice(0, 15)) {
    const n = norm(t.name);
    if (!goodTag(n) || !(+t.count > 0)) continue;
    v.set(n, +t.count / 100);
  }
  return v;
};

// each artist's top tags (into artistTags) and the playlist's overall sound
// (into tagProfile, weighted by how much of the playlist the artist is).
// the heaviest 40 are checked against deezer's genre for their song: when
// none of their top last.fm tags fits it, last.fm probably has someone else
// by that name. then deezer's fuller name is tried on last.fm (Lyn ->
// Lyn Inaizumi), and failing that deezer's genre stands in for the tags.
// fixed: what was changed, to say so
function tagJobs(client, list, artistTags, tagProfile, tick = () => {}, fixed = []) {
  const { lfm, dz } = client;
  return list.map(async ([key, s], i) => {
    let v = await tagsOf(lfm, s.name);
    if (i < 40 && s.title && dz) {
      const g = await trackGenres(dz, s.name, s.title).catch(() => null);
      const rules = rulesOf(g?.genres || []);
      const fits = m => [...m.keys()].slice(0, 6).some(t => rules.some(r => r[1].test(t)));
      if (rules.length && !fits(v)) {
        const was = [...v.keys()].slice(0, 3);
        let alt = null;
        if (g.artist && !sameArtist(g.artist, s.name)) {
          alt = await tagsOf(lfm, g.artist);
          if (!alt.size || !fits(alt)) alt = null;
        }
        if (alt) v = alt;
        else {
          const nv = new Map([...v].map(([t, x]) => [t, x * 0.3]));
          for (const t of rules.flatMap(r => r[2])) nv.set(t, Math.max(nv.get(t) || 0, 1));
          v = nv;
        }
        fixed.push({ name: s.name, was, genres: g.genres, as: alt ? g.artist : null });
      } else if (!v.size && rules.length) for (const t of rules.flatMap(r => r[2])) v.set(t, 1);
    }
    for (const [t, x] of v) tagProfile.set(t, (tagProfile.get(t) || 0) + x * s.w);
    if (v.size) artistTags.set(key, v);
    tick(s.name);
  });
}

// the playlist's artists weighted by how much of it they are (a featured
// artist counts half), heaviest first
function seedsOf(pl) {
  const seeds = new Map();
  for (const t of pl.tracks)
    t.artists.forEach((a, i) => {
      const k = artistKey(a);
      if (!k) return;
      const s = seeds.get(k) || { name: a, w: 0, title: t.title };
      s.w += i === 0 ? 1 : 0.5;
      seeds.set(k, s);
    });
  return seeds;
}

// just the playlist's sound and its sides, for the analysis (no digging)
export async function sidesOf(pl, client) {
  const seeds = seedsOf(pl),
    artistTags = new Map(),
    tagProfile = new Map();
  const byWeight = [...seeds.entries()].sort((a, b) => b[1].w - a[1].w);
  const rest = byWeight.slice(16),
    n = Math.min(64, rest.length),
    step = rest.length / (n || 1);
  const list = [...byWeight.slice(0, 16), ...Array.from({ length: n }, (_, i) => rest[Math.floor(i * step)])];
  const fixed = [];
  await Promise.all(tagJobs(client, list, artistTags, tagProfile, undefined, fixed));
  return { sides: pl.fromWords ? [] : findSides(artistTags, seeds), profile: unitTop(tagProfile), fixed };
}

// a tag profile cut to its top 40, at unit length
function unitTop(m) {
  const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const len = Math.hypot(...top.map(t => t[1])) || 1;
  return new Map(top.map(([t, v]) => [t, v / len]));
}

// the playlist's sides: its artists grouped by how alike their tags are (the
// two closest groups merge until none are much alike), then every group with at
// least a twelfth of the playlist (and three artists), or a twentieth with
// five artists or more, is a side, up to four. smaller groups join the
// side they're closest to. one side is the usual answer
function findSides(artistTags, seeds) {
  const dot = (a, b) => {
    let d = 0;
    for (const [t, x] of a) d += x * (b.get(t) || 0);
    return d;
  };
  const add = (m, o) => {
    for (const [t, x] of o) m.set(t, (m.get(t) || 0) + x);
  };
  const merge = (a, b) => {
    a.keys.push(...b.keys);
    a.w += b.w;
    add(a.vec, b.vec);
    add(a.iv, b.iv);
    a.u = unitTop(a.iv);
  };
  // grouping looks past tags most of the playlist shares ("pop", "electronic"),
  // which would otherwise tie j-pop to house: a tag counts less the more of the
  // playlist's artists have it. the sides' own profiles keep every tag as is
  const df = new Map(),
    N = artistTags.size;
  for (const v of artistTags.values()) for (const t of v.keys()) df.set(t, (df.get(t) || 0) + 1);
  const idf = t => Math.log(1 + N / df.get(t));
  let groups = [...artistTags].map(([k, v]) => {
    const w = seeds.get(k)?.w || 1;
    const vec = new Map([...v].map(([t, x]) => [t, x * w])),
      iv = new Map([...v].map(([t, x]) => [t, x * w * idf(t)]));
    return { keys: [k], w, vec, iv, u: unitTop(iv) };
  });
  while (groups.length > 1) {
    let best = 0.3,
      bi = -1,
      bj = -1;
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const s = dot(groups[i].u, groups[j].u);
        if (s > best) {
          best = s;
          bi = i;
          bj = j;
        }
      }
    if (bi < 0) break;
    const a = groups[bi],
      b = groups[bj];
    groups = groups.filter((_, i) => i !== bi && i !== bj);
    merge(a, b);
    groups.push(a);
  }
  const all = groups.reduce((n, g) => n + g.w, 0) || 1;
  // then small groups (j-rock next to j-pop, techno next to house) join the
  // group they're closest to, if they're at all alike, smallest first
  for (let again = true; again; ) {
    again = false;
    for (const g of [...groups].sort((a, b) => a.w - b.w)) {
      if (g.w / all >= 0.08) continue;
      let to = null,
        best = 0.2;
      for (const o of groups)
        if (o !== g) {
          const s = dot(g.u, o.u);
          if (s > best) {
            best = s;
            to = o;
          }
        }
      if (to) {
        merge(to, g);
        groups = groups.filter(x => x !== g);
        again = true;
        break;
      }
    }
  }
  groups.sort((a, b) => b.w - a.w);
  let sides = groups
    .filter(g => (g.w / all >= 0.08 && g.keys.length >= 3) || (g.w / all >= 0.05 && g.keys.length >= 5))
    .slice(0, 4);
  if (sides.length < 2) return [];
  for (const g of groups)
    if (!sides.includes(g)) {
      const to = sides.reduce((x, s) => (dot(g.u, s.u) > dot(g.u, x.u) ? s : x));
      merge(to, g);
    }
  const total = sides.reduce((n, g) => n + g.w, 0);
  sides = sides.map(g => ({ keys: new Set(g.keys), share: g.w / total, profile: unitTop(g.vec) }));
  // each side named by the tags that are most its own, among ones at least two
  // of its artists have (one artist's "slovenian" doesn't name a side)
  for (const sd of sides) {
    const n = t => [...sd.keys].filter(k => artistTags.get(k)?.has(t)).length;
    const own = [...sd.profile]
      .filter(([t]) => n(t) >= Math.min(2, sd.keys.size))
      .map(([t, x]) => [t, x - Math.max(0, ...sides.filter(o => o !== sd).map(o => o.profile.get(t) || 0))]);
    sd.name = own
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(x => x[0]);
  }
  return sides;
}

// which side a candidate belongs to: the sides of the playlist artists that led
// to it, and how its tags compare with each side's
function sideOf(model, c) {
  const { sides } = model;
  if (!sides?.length) return 0;
  const via = sides.map(() => 0);
  let sum = 0;
  for (const [name, x] of c.via) {
    const i = sides.findIndex(sd => sd.keys.has(artistKey(name)));
    if (i >= 0) {
      via[i] += x;
      sum += x;
    }
  }
  let bi = 0,
    bs = -1;
  sides.forEach((sd, i) => {
    const s = (sum ? (0.6 * via[i]) / sum : 0) + tagSim(sd.profile, c.tags);
    if (s > bs) {
      bs = s;
      bi = i;
    }
  });
  return bi;
}

// listeners, tags and link for a candidate. last.fm's autocorrect fixes case
// and small typos, but now and then it swaps a small artist for a different
// one entirely (a dream pop band turning into a broadway composer): then the
// answer is for someone else, so ask again for the name exactly as given
async function artistInfo(lfm, c) {
  let a = (await lfm('artist.getinfo', { artist: c.name }))?.artist;
  if (a?.name && !sameArtist(a.name, c.name)) {
    c.exact = true;
    a = (await lfm('artist.getinfo', { artist: c.name, autocorrect: '0' }))?.artist;
  }
  if (!a) return;
  c.listeners = +a.stats?.listeners || 0;
  c.tags = arr(a.tags?.tag)
    .map(t => norm(t.name))
    .filter(goodTag);
  // a podcast or an audiobook isn't a pick, however close last.fm puts it
  if (
    c.tags.slice(0, 3).some(t => NOT_MUSIC.test(t)) &&
    !c.tags
      .slice(0, 2)
      .some(
        t =>
          /music|rock|pop|rap|hip|electr|jazz|folk|metal|indie|soundtrack|ost/.test(t) && !NOT_MUSIC.test(t)
      )
  )
    c.notMusic = true;
  c.tags = c.tags.filter(t => !NOT_MUSIC.test(t));
  c.url = a.url;
  if (a.name && sameArtist(a.name, c.name)) c.name = a.name;
}

// a shared credit ("A & B", "A feat. B", a cast list) is as well known as the
// biggest name in it: a soundtrack song credited to six actors isn't obscure
// because that exact credit has few listeners. one of the playlist's own
// artists in it leaves it out, like the artist alone would be
async function collabs(lfm, list, seeds) {
  await Promise.all(
    list
      .filter(c => nameParts(c.name).length > 1)
      .map(async c => {
        const parts = nameParts(c.name).slice(0, 6);
        if (parts.some(x => seeds.has(artistKey(x)))) c.own = true;
        const ls = await Promise.all(
          parts.map(x =>
            lfm('artist.getinfo', { artist: x }).then(
              d => +d?.artist?.stats?.listeners || 0,
              () => 0
            )
          )
        );
        c.listeners = Math.max(c.listeners || 0, ...ls);
      })
  );
}

// last.fm writes some names in their own script (キタニタツヤ) where the
// playlist has them romanised (Tatsuya Kitani), or the other way round, so the
// playlist's own artist can come back as a new pick. deezer's artist search
// knows both spellings: its first romanised answer among the top two is taken
// as the same artist, and only that one (further down it lists collaborators)
const otherScript = s => /[^\u0000-\u024f\s\p{P}\p{S}\d]/u.test(s || '');
async function romanised(dz, name) {
  try {
    const d = await dz('search/artist', { q: name, limit: '2' });
    return (
      arr(d?.data)
        .map(a => a.name)
        .find(n => n && !otherScript(n)) || null
    );
  } catch {
    return null;
  }
}
// one artist under two names, in its own script and romanised (ヨルシカ and
// Yorushika, 幾田りら and Lilas Ikuta): last.fm keeps them apart, deezer
// knows they're the same. a pick that's a playlist artist under its other name
// counts as the playlist's; two picks that are one artist become one (the
// stronger), so its songs don't come up twice. `all`: every pick so far
async function acrossScripts(dz, list, seeds, all = list) {
  const own = new Set(seeds.keys()),
    alias = new Map(); // romanised key -> the seed's own name
  // the playlist's artists in another script, as romanised names too
  const foreign = [...seeds.values()].filter(s => otherScript(s.name)).slice(0, 40);
  await Promise.all(
    foreign.map(async s => {
      const r = await romanised(dz, s.name);
      if (r) {
        own.add(artistKey(r));
        alias.set(artistKey(r), s.name);
      }
    })
  );
  const byKey = new Map(all.map(c => [c.key, c]));
  await Promise.all(
    list
      .filter(c => !c.same)
      .map(async c => {
        if (!c.own && own.has(c.key)) c.own = true;
        if (!otherScript(c.name)) return;
        const r = await romanised(dz, c.name);
        if (!r) return;
        const k = artistKey(r);
        c.alias = alias.get(k) || r;
        if (own.has(k)) c.own = true;
        const twin = byKey.get(k);
        if (twin && twin !== c && !twin.same) {
          const [keep, drop] = base(twin) >= base(c) ? [twin, c] : [c, twin];
          drop.same = keep.key;
          keep.alias ??= drop.name;
          for (const [n, x] of drop.via) keep.via.set(n, Math.max(keep.via.get(n) || 0, x));
          if (drop.own) keep.own = true;
        }
      })
  );
}

function base(c) {
  const breadth = 1 + 0.18 * Math.max(0, c.via.size - 1);
  return (c.lfm + 0.7 * c.dz + 0.6 * c.trk) * breadth;
}

/* ---------- ranking ---------- */

// candidate tags are an ordered top-5 list: weight them by position
const tagVec = tags => new Map((tags || []).map((t, i) => [t, 1 / (1 + i * 0.35)]));

function tagSim(profile, tags) {
  const v = tagVec(tags);
  let dot = 0,
    n = 0;
  for (const [t, w] of v) {
    n += w * w;
    dot += w * (profile.get(t) || 0);
  }
  return n ? dot / Math.sqrt(n) : 0;
}

/**
 * opts.niche 0..1   0 aims for well-known artists, 1 for obscure ones
 * opts.keep / opts.nope   sets of artist keys the user kept or dismissed
 * opts.newOnly   leave out artists already on the playlist
 * opts.lyrics 0..1   how much lyric themes count, using opts.themeOf(c) -> 0..1 or null
 */
export function rank(
  model,
  {
    niche = 0.5,
    keep = new Set(),
    nope = new Set(),
    newOnly = true,
    lyrics = 0,
    themeOf = () => null,
    wordsOf = () => null,
    mix = 0,
    mixOf = () => null,
    fresh = 0,
    playsOf = () => null,
    elsewhere = () => 0,
  } = {}
) {
  const { cands } = model;
  const sides = model.sides?.length ? model.sides : [{ profile: model.profile, share: 1 }];
  // tags of kept artists pull, tags of dismissed ones push
  const fb = new Map();
  for (const c of cands) {
    const s = keep.has(c.key) ? 1 : nope.has(c.key) ? -1 : 0;
    if (!s || !c.tags) continue;
    tagVec(c.tags).forEach((w, t) => fb.set(t, (fb.get(t) || 0) + s * w));
  }
  // each side's picks measured against that side's own: a playlist's smaller
  // side has fewer artists pointing at its picks, which isn't a reason to bury them
  for (const c of cands) c.side = sideOf(model, c);
  const maxBase = sides.map((_, i) => Math.max(...cands.filter(c => c.side === i).map(base), 1e-9));
  // lyric match is relative: a pick is pushed up or down by how it compares
  // with the other picks whose lyrics were found
  const sims = cands.map(themeOf).filter(x => x != null);
  const meanSim = sims.length >= 5 ? sims.reduce((a, b) => a + b, 0) / sims.length : 0;
  // how spread out the matches are: a pick 1.5 spreads above the average
  // counts as a close match (about what "twice the average" used to mean)
  const sdSim =
    sims.length >= 5
      ? Math.max(0.02, Math.sqrt(sims.reduce((a, b) => a + (b - meanSim) ** 2, 0) / sims.length))
      : 0;
  const rows = [];
  for (const c of cands) {
    if (newOnly && c.own) continue;
    if (nope.has(c.key) || c.same || c.notMusic) continue;
    // how strongly similar it is. toward either end of the slider this counts
    // for less, so being as obscure (or as known) as asked can win
    const profile = sides[c.side].profile;
    const b = Math.pow(base(c) / maxBase[c.side], 0.5 - 0.3 * Math.abs(niche - 0.5) * 2);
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
    let f = 0;
    tagVec(c.tags).forEach((w, t) => (f += w * (fb.get(t) || 0)));
    const fbMult = Math.exp(Math.max(-1.2, Math.min(1.2, 0.35 * f)));
    const sim = themeOf(c);
    const lyrMult =
      lyrics && sdSim && sim != null
        ? Math.max(0.35, Math.min(2.5, Math.pow(2, (1.8 * lyrics * (sim - meanSim)) / sdSim / 1.5)))
        : 1;
    // your own words: lyrics that mention them go well up, ones that don't go
    // down, and ones not read yet sit a little lower until they are
    const w = wordsOf(c);
    const wordMult = w === null ? 1 : w === undefined ? 0.75 : w > 0 ? 1.6 + 1.4 * w : 0.45;
    // mixing: songs that mix cleanly with one on the playlist go up, ones that
    // jump from everything go down. mixOf: 'clean' | 'close' | 'jump' | null (no key yet)
    const g = mix ? mixOf(c) : undefined;
    const mixMult = !mix
      ? 1
      : g === 'clean'
        ? 1 + 1.5 * mix
        : g === 'close'
          ? 1 + 0.3 * mix
          : g === 'jump'
            ? 1 - 0.6 * mix
            : 1 - 0.25 * mix;
    // new music: an artist you've played a lot moves down, by how much the
    // slider says. 10 plays costs half as much as 100, which costs half as much as 1000
    const plays = fresh ? playsOf(c) : null;
    const freshMult = plays ? 1 / (1 + fresh * 0.5 * Math.log10(1 + plays)) : 1;
    // shown near the top of other recent digs: a little lower each time, so
    // a new dig reaches past the usual names
    const seenMult = 1 / (1 + 0.7 * Math.min(3, elsewhere(c)));
    const score =
      seenMult *
      b *
      tagMult *
      nicheMult *
      fbMult *
      lyrMult *
      wordMult *
      mixMult *
      freshMult *
      (keep.has(c.key) ? 100 : 1);
    rows.push({ c, score, ts, listeners: lis, kept: keep.has(c.key), side: c.side });
  }
  rows.sort((a, b) => b.score - a.score);
  return spreadSides(rows, sides).map(r => ({ ...r, why: explain(r.c, sides[r.side].profile) }));
}

// with more than one side, the order takes turns between them, each about as
// often as it shows up on the playlist (a small side at least one in six).
// kept picks stay at the top
function spreadSides(rows, sides) {
  if (sides.length < 2) return rows;
  const kept = rows.filter(r => r.kept),
    q = sides.map((_, i) => rows.filter(r => !r.kept && r.side === i));
  const share = sides.map(sd => Math.max(1 / 6, sd.share)),
    got = sides.map(() => 0),
    out = [...kept];
  for (let n = 0, left = rows.length - kept.length; n < left; n++) {
    let bi = -1,
      bd = -Infinity;
    q.forEach((l, i) => {
      if (!l.length) return;
      const d = share[i] * (n + 1) - got[i];
      if (d > bd) {
        bd = d;
        bi = i;
      }
    });
    out.push(q[bi].shift());
    got[bi]++;
  }
  return out;
}

function explain(c, profile) {
  const via = [...c.via.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const shared = (c.tags || []).filter(t => profile.has(t)).slice(0, 3);
  return {
    top: via.slice(0, 2),
    more: Math.max(0, via.length - 2),
    rest: via.slice(2),
    shared,
    viaCount: via.length,
  };
}

/* ---------- going deeper ---------- */

// similar-artist lists lean toward well-known names, so the obscure end runs
// thin. this looks one step further out: artists similar to the smaller
// candidates, which are usually smaller still. runs once per dig, when the
// slider goes toward obscure
export async function deepen(model, client, onProgress = () => {}) {
  if (model.deep) return false;
  model.deep = true;
  const { lfm } = client;
  const known = new Set([...model.cands.map(c => c.key), ...model.seeds.keys()]);
  const roots = model.cands
    .filter(c => !c.own && c.listeners && c.listeners < 200000)
    .sort((a, b) => base(b) - base(a))
    .slice(0, 16);
  if (!roots.length) return false;
  const top = Math.max(...roots.map(base), 1e-9);
  const fresh = new Map();
  let done = 0;
  await Promise.all(
    roots.map(r =>
      lfm('artist.getsimilar', { artist: r.name, limit: '40', ...(r.exact && { autocorrect: '0' }) }).then(
        d => {
          const w = (0.9 * base(r)) / top;
          const from = [...r.via.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(x => x[0]);
          for (const a of arr(d?.similarartists?.artist)) {
            const m = +a.match || 0,
              k = artistKey(a.name);
            if (m <= 0 || known.has(k)) continue;
            const c = fresh.get(k) || {
              key: k,
              name: a.name,
              lfm: 0,
              dz: 0,
              trk: 0,
              via: new Map(),
              tracks: new Map(),
              own: false,
              deep: true,
            };
            c.lfm += m * w;
            for (const s of from) c.via.set(s, (c.via.get(s) || 0) + m * w * 0.5);
            fresh.set(k, c);
          }
          onProgress(++done / roots.length, r.name);
        }
      )
    )
  );
  const add = [...fresh.values()].sort((a, b) => base(b) - base(a)).slice(0, 70);
  await Promise.all(add.map(c => artistInfo(lfm, c)));
  await Promise.all([
    collabs(lfm, add, model.seeds),
    acrossScripts(client.dz, add, model.seeds, [...model.cands, ...add]),
  ]);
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
  const d = await client.lfm('artist.gettoptracks', {
    artist: c.name,
    limit: '15',
    ...(c.exact && { autocorrect: '0' }),
  });
  // not a song already on the playlist, under either of the artist's names
  const onIt = t =>
    model.have.has(trackKey(c.name, t.name)) || (c.alias && model.have.has(trackKey(c.alias, t.name)));
  const tops = arr(d?.toptracks?.track)
    .filter(t => !onIt(t))
    .map(t => ({ title: t.name, lis: +t.listeners || 0 }));
  const linked = [...c.tracks.values()]
    .filter(t => !onIt({ name: t.title }))
    .sort((a, b) => b.score - a.score)[0];
  const target = aimListeners(niche) / 3;
  if (linked) {
    const lis = tops.find(t => sameTitle(t.title, linked.title))?.lis || 0;
    const tooBig = niche >= 0.6 && tops.length > 3 && lis > target * 3;
    if (!tooBig) {
      const [artist, title] = JSON.parse([...linked.via][0]);
      return (c.pick = { title: linked.title, lis, from: { artist, title } });
    }
  }
  if (!tops.length) return (c.pick = null);
  const off = t => Math.abs(Math.log10(t.lis + 1) - Math.log10(target));
  const t = niche < 0.35 ? tops[0] : tops.slice(0, 12).reduce((b, x) => (off(x) < off(b) ? x : b));
  return (c.pick = { title: t.title, lis: t.lis });
}

// "Cocteau Twins, Harold Budd" -> ["Cocteau Twins", "Harold Budd"]
export const nameParts = name =>
  (name || '')
    .split(/\s*(?:,|&|\+|\bfeat\.?|\bft\.?|\bwith\b|\bx\b|\bvs\.?)\s*/i)
    .map(s => s.trim())
    .filter(Boolean);
const related = (a, b) =>
  nameParts(a).some(x => nameParts(b).some(y => sameArtist(x, y))) || sameArtist(a, b);

// how many people know the picked song, under any name it's listed as. last.fm
// keeps a song separately for each spelling of the artist, so a famous song
// under a rare duo name ("Sea, Swallow Me" by "Cocteau Twins, Harold Budd")
// would otherwise look obscure
export async function songReach(client, c) {
  const p = c.pick;
  if (!p || p.reach != null) return p?.reach;
  const d = await client.lfm('track.search', { track: p.title, limit: '20' });
  const same = arr(d?.results?.trackmatches?.track).filter(
    t => sameTitle(t.name, p.title) && related(t.artist, c.name)
  );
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
  const best = list =>
    list.find(x => isArtist(x) && sameTitle(x.title, title)) ||
    (script(title) ? list.find(isArtist) : undefined);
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
    artistName: hit?.artist?.name || '',
    titleName: hit?.title || '',
    spotify: 'https://open.spotify.com/search/' + encodeURIComponent(`${artist} ${title}`),
  };
}
