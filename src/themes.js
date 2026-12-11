// lyric themes. lyrics come from lrclib.net (free, no key). each song is
// turned into two things: counts over a small hand-written theme list
// ("machines", "the body", "sin and faith"...) and plain word weights. a pick's
// theme score is how close those are to the playlist's average.

import { norm, sameArtist, sameTitle } from './engine.js';

const LRC = 'https://lrclib.net/api/search?';

const THEMES = {
  machines:
    'machine wire metal steel chrome circuit electric signal static program code data robot android synthetic plastic engine gear digital screen frequency transmit network reset virus system mechanical automat replica artificial',
  'the body':
    'flesh skin blood bone vein body nerve mouth teeth eye hand breath spine tongue wound scar bleed lung throat',
  death: 'die dead death grave kill corpse bury funeral decay rot ghost ash dust suicide coffin',
  violence:
    'gun war fight hit destroy bullet knife scream rage hate riot bomb murder attack weapon pain hurt',
  control:
    'control obey order power master slave rule chain submit command kneel cage prison law force authority own leash',
  isolation:
    'alone lonely empty cold silence distance nobody lost apart away hollow numb forgotten gone left without',
  'love and desire': 'love kiss touch desire lust heart lip baby darling sex pleasure crave beautiful lover',
  'sin and faith':
    'god sin pray heaven hell devil angel saint holy soul christ church faith demon damn worship cross bless',
  'drugs and escape':
    'drug pill high codeine needle dose drunk wine smoke fix trip swallow glue chemical poison',
  'night and dreams': 'night dream sleep dark moon star shadow midnight wake nightmare black',
  'the city': 'city street neon concrete traffic crowd building tower road car highway subway',
  madness: 'mad insane crazy mind brain head voice paranoia psycho sick fever twisted',
  'falling apart': 'break fall broken crack fade crumble shatter ruin wither collapse tear fail',
  'the future': 'future tomorrow world apocalypse generation evolution human alien space',
};

const STOP = new Set(
  `a about above after again against all am an and any are aren as at be because been before being below between both but by can
cannot could did do does doing don down during each few for from further get gets got had has have having he her here hers herself him himself his how
i if in into is isn it its itself just let me more most my myself no nor not now of off oh on once only or other our ours ourselves out over own same she
should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when
where which while who whom why will with would you your yours yourself yourselves yeah ooh ah la na hey uh gonna wanna gotta ill im ive id youre dont cant
wont aint thats its whats theres one two go going come came make made know say said see tell take give look like way thing things back still ever never
always every something nothing anything everything time can't won't don't i'm i've you're it's that's there's ya yea whoa
feel feeling want need find place wait day days well lead light life hope wish somebody someone right left around inside again keep try
think mean call little gave give leave stay turn run hear talk walk stand start stop real still another everyone everybody tonight today ready inside outside
put seem show bring believe change move open close long last first better good bad wrong done many much enough even sure only cause cuz till`.split(
    /\s+/
  )
);

// rough share of ordinary songs that touch each theme. dividing by it means
// a playlist full of love songs reads as such only if it's unusually so
const BASE = {
  'love and desire': 0.55,
  'night and dreams': 0.3,
  isolation: 0.3,
  'falling apart': 0.22,
  'the body': 0.2,
  madness: 0.14,
  'sin and faith': 0.12,
  death: 0.12,
  violence: 0.12,
  'the city': 0.1,
  'drugs and escape': 0.1,
  control: 0.08,
  'the future': 0.08,
  machines: 0.05,
};

const stem = w => (w.length > 4 ? w.replace(/(ing|ed|es|s|ly)$/, '') : w);

// stem -> theme name
const LEX = new Map();
for (const [theme, words] of Object.entries(THEMES))
  for (const w of words.split(' ')) LEX.set(stem(w), theme);

// accents come off (corazón -> corazon) so a word isn't cut in two at them
export function tokens(text) {
  return (text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\[[^\]]*\]/g, ' ') // [chorus]
    .replace(/[’']/g, '')
    .split(/[^\p{L}]+/u)
    .filter(w => w.length > 2 && !STOP.has(w))
    .map(stem);
}

function analyse(text) {
  const toks = tokens(text);
  const tf = new Map();
  for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
  const th = new Map();
  for (const [t, n] of tf) {
    const k = LEX.get(t);
    if (k) th.set(k, (th.get(k) || 0) + Math.sqrt(n));
  }
  for (const [k, v] of th) th.set(k, v / Math.sqrt(BASE[k] || 0.1));
  return { tf, th: unit(th), n: toks.length };
}

const unit = m => {
  const l = Math.hypot(...m.values()) || 1;
  return new Map([...m].map(([k, v]) => [k, v / l]));
};
const dot = (a, b) => {
  let s = 0;
  for (const [k, v] of a) s += v * (b.get(k) || 0);
  return s;
};

/* ---------- other languages ---------- */

// the themes and your words are english, so lyrics in another language are
// translated first (worker/, see translate in net.js). this guesses the
// language: by script, or for latin script by its most common small words
const COMMON = {
  english: 'the you and to it my me is in that of your be for on all this what with',
  spanish:
    'que el los las por para con una pero como mas mi tu yo te esta este eres soy quiero corazon noche nada todo cuando donde porque sin muy',
  portuguese:
    'que nao voce eu meu minha uma com por para mais tudo quando sempre coracao nada so tambem vou estou ele ela isso',
  french:
    'je tu il elle nous vous les des une est pas que qui dans pour avec mon ton mes moi toi suis sur ca plus tout',
  german:
    'ich du und der die das nicht ist ein eine mich dich mir dir wir ihr sie mit auf fur noch nur auch wenn',
  italian:
    'che non il di la le mi ti sono sei per con una come piu io tu cosa amore cuore anche quando ancora',
  dutch: 'ik je het een niet van dat wat mijn jij wij zijn maar voor met als nog ook naar',
  polish: 'nie sie jest jak ze to ja ty mnie cie juz tak co mi dla czy jeszcze',
  turkish: 'bir ve bu ben sen ne gibi icin cok daha degil var yok beni seni',
  indonesian: 'aku kau kamu yang dan tak tidak di ini itu ku untuk dengan cinta hati akan',
  swedish: 'jag du och det att som ar en pa inte med mig dig har for kan',
};
const COMMON_SETS = Object.entries(COMMON).map(([k, v]) => [k, new Set(v.split(' '))]);
const SCRIPTS = [
  [/[\u3040-\u30ff]/g, 'japanese'],
  [/[\uac00-\ud7af\u1100-\u11ff]/g, 'korean'],
  [/[\u4e00-\u9fff]/g, 'chinese'],
  [/[\u0400-\u04ff]/g, 'russian'],
  [/[\u0600-\u06ff]/g, 'arabic'],
  [/[\u0900-\u097f]/g, 'hindi'],
  [/[\u0e00-\u0e7f]/g, 'thai'],
];
export function langOf(text) {
  const t = text || '',
    letters = (t.match(/\p{L}/gu) || []).length || 1;
  for (const [re, lang] of SCRIPTS) {
    if ((t.match(re) || []).length / letters > 0.15)
      return lang === 'russian' && /[іїєґ]/i.test(t) ? 'ukrainian' : lang;
  }
  const words = t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  if (words.length < 20) return 'english';
  let best = 'english',
    most = 0;
  for (const [lang, set] of COMMON_SETS) {
    const n = words.filter(w => set.has(w)).length / words.length;
    if (n > most) {
      most = n;
      best = lang;
    }
  }
  return most < 0.06 ? 'english' : best;
}

// the english to read a song's lyrics by: the lyrics, their translation, or
// null when they're in another language and couldn't be translated (then the
// song is neither helped nor hurt by its lyrics)
export const readable = l => (!l?.text ? null : !l.lang || l.lang === 'english' ? l.text : l.en || null);

/* ---------- fetching ---------- */

// lrclib allows a few requests a second, so requests go out one at a time
// with a gap, back off when refused, and answers are kept in localStorage
// so a playlist only has to be read once.
// returns {text} | {instrumental: true} | {none: true} | null (couldn't ask)
export function makeLyrics(get, store = globalThis.localStorage, translate = null) {
  const cache = new Map();
  // translations, four at a time
  let running = 0;
  const waiting = [];
  const turn = () => (running < 4 ? (running++, Promise.resolve()) : new Promise(r => waiting.push(r)));
  const done = () => {
    const n = waiting.shift();
    n ? n() : running--;
  };
  const english = async (k, v) => {
    if (!v?.text) return v;
    let changed = false;
    if (!v.lang) {
      v.lang = langOf(v.text);
      changed = true;
    }
    if (v.lang !== 'english' && !v.en && translate) {
      await turn();
      try {
        const en = await translate(v.text.slice(0, 2000), v.lang);
        if (en) {
          v.en = en;
          changed = true;
        }
      } finally {
        done();
      }
    }
    if (changed) keep(k, v);
    return v;
  };
  let chain = Promise.resolve(),
    gap = 260;
  const slot = () => {
    const p = chain.then(() => new Promise(r => setTimeout(r, gap)));
    chain = p;
    return p;
  };
  const ask = async url => {
    for (let tries = 0; tries < 4; tries++) {
      await slot();
      try {
        const d = JSON.parse(await get(url));
        gap = Math.max(260, gap * 0.8);
        return d;
      } catch (e) {
        if (!/429|rate/i.test(String(e))) return null;
        gap = Math.min(2500, gap * 2);
      }
    }
    return null;
  };
  // lyrics.ovh, for songs lrclib doesn't have. text, '' when it has none, null if it didn't answer
  let ovhChain = Promise.resolve();
  const ovh = (artist, title) => {
    const t =
      title
        .replace(/\s*[([][^)\]]*[)\]]/g, '')
        .replace(/\s+-\s+.*$/, '')
        .trim() || title;
    const p = ovhChain
      .then(() => new Promise(r => setTimeout(r, 150)))
      .then(async () => {
        try {
          return (
            JSON.parse(
              await get(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(t)}`)
            ).lyrics || ''
          ).trim();
        } catch (e) {
          return /404|No lyrics found/i.test(String(e)) ? '' : null;
        }
      });
    ovhChain = p.catch(() => {});
    return p;
  };
  const load = k => {
    try {
      return JSON.parse(store?.getItem('deepcut:lyr:' + k) || 'null');
    } catch {
      return null;
    }
  };
  const keep = (k, v) => {
    try {
      store?.setItem('deepcut:lyr:' + k, JSON.stringify(v));
    } catch {}
  };
  // alt: another spelling of the artist and title (deezer's), tried when these miss
  return (artist, title, alt) => {
    const k = norm(artist) + '|' + norm(title);
    if (!cache.has(k)) {
      const saved = load(k);
      // a saved "none" from before the looser name matching gets one more full try
      cache.set(
        k,
        (saved && !(saved.none && saved.v !== 2)
          ? Promise.resolve(saved)
          : (async () => {
              let v = saved?.none ? null : saved;
              if (!v) {
                const d = await ask(LRC + new URLSearchParams({ artist_name: artist, track_name: title }));
                if (!Array.isArray(d)) {
                  cache.delete(k);
                  return null;
                } // try again next time
                let mine = d.filter(x => sameArtist(x.artistName, artist));
                let hit = mine.find(x => x.plainLyrics) || mine.find(x => x.instrumental);
                if (!hit) {
                  // lrclib matches names exactly; a free-text search finds other spellings
                  for (const [a, t] of [
                    [artist, title],
                    ...(alt?.artist ? [[alt.artist, alt.title || title]] : []),
                  ]) {
                    const q = await ask(LRC + new URLSearchParams({ q: `${a} ${t}` }));
                    mine = (Array.isArray(q) ? q : []).filter(
                      x => sameArtist(x.artistName, a) && sameTitle(x.trackName, t)
                    );
                    hit = mine.find(x => x.plainLyrics) || mine.find(x => x.instrumental);
                    if (hit) break;
                  }
                }
                v = !hit
                  ? { none: true }
                  : hit.instrumental
                    ? { instrumental: true }
                    : { text: hit.plainLyrics.slice(0, 4000), src: 'lrclib' };
              }
              if (v.none) {
                const o = await ovh(artist, title);
                if (o === null) {
                  cache.delete(k);
                  return v;
                } // lyrics.ovh didn't answer: ask again next time
                v = o ? { text: o.slice(0, 4000), src: 'lyrics.ovh' } : { none: true, v: 2 };
              }
              keep(k, v);
              return v;
            })()
        ).then(v => english(k, v))
      );
    }
    return cache.get(k);
  };
}

/* ---------- the playlist's profile ---------- */

// slurs and swearing say little about what a playlist is about; they're left
// out of the words shown (they still count in the matching)
const RUDE = /^(nigg|fuck|shit|bitch|fag|puss|dick|hoe|cunt|motherf)/;

// 24 songs spread across the playlist are enough to tell what it's about,
// and lrclib only takes a few requests a second
export const PL_SAMPLE = 24;
export async function playlistThemes(pl, lyrics, onProgress = () => {}) {
  let done = 0;
  const named = pl.tracks.filter(t => t.artists[0]),
    step = Math.max(1, named.length / PL_SAMPLE);
  const sample = Array.from(
    { length: Math.min(PL_SAMPLE, named.length) },
    (_, i) => named[Math.floor(i * step)]
  );
  const docs = (
    await Promise.all(
      sample.map(async t => {
        const l = await lyrics(t.artists[0], t.title);
        onProgress(++done / sample.length, t.title, done, sample.length);
        const r = readable(l);
        return r ? { ...analyse(r), title: t.title, text: r } : null;
      })
    )
  ).filter(d => d && d.n > 15);

  // words that turn up in several songs, weighted by how many
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const words = new Map();
  for (const d of docs)
    for (const [t, n] of d.tf)
      if (df.get(t) >= 2)
        words.set(t, (words.get(t) || 0) + (1 + Math.log(n)) * Math.log(1 + docs.length / df.get(t)));
  const th = new Map();
  for (const d of docs) for (const [k, v] of d.th) th.set(k, (th.get(k) || 0) + v / docs.length);
  // how many songs lean on each theme (it's a fair share of that song's themes)
  const songs = new Map();
  for (const d of docs) for (const [k, v] of d.th) if (v >= 0.3) songs.set(k, (songs.get(k) || 0) + 1);

  return {
    count: docs.length,
    total: sample.length,
    texts: docs.map(d => ({ title: d.title, text: d.text })),
    th: unit(th),
    words: unit(words),
    songs,
    // named in the order of how many songs lean on them, as the playlist page shows
    top: [...th]
      .sort((a, b) => (songs.get(b[0]) || 0) - (songs.get(a[0]) || 0) || b[1] - a[1])
      .slice(0, 6)
      .map(x => x[0]),
    topWords: [...df]
      .filter(([t, n]) => n >= 3 && t.length > 3 && !RUDE.test(t))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(x => x[0]),
  };
}

/* ---------- one song against the playlist ---------- */

export function themeMatch(profile, text) {
  const d = analyse(text);
  if (d.n < 15) return null;
  const w = new Map();
  for (const [t, n] of d.tf) if (profile.words.has(t)) w.set(t, 1 + Math.log(n));
  const wn = Math.hypot(...[...d.tf.values()].map(n => 1 + Math.log(n))) || 1;
  const wordSim = dot(w, profile.words) / wn;
  const themeSim = dot(d.th, profile.th);
  const shared = [...d.th]
    .map(([k, v]) => [k, v * (profile.th.get(k) || 0)])
    .filter(x => x[1] > 0.02)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(x => x[0]);
  const sharedWords = [...w.keys()]
    .sort((a, b) => (profile.words.get(b) || 0) - (profile.words.get(a) || 0))
    .slice(0, 3);
  return { sim: 0.7 * themeSim + 0.3 * Math.min(1, wordSim * 3), shared, sharedWords };
}

/* ---------- your own words ---------- */

// "rain, neon lights, machines" -> terms. a theme name from the list above
// counts any of its words; a phrase has to appear as written
export function parseWords(s) {
  return (s || '')
    .split(/[,\n]+/)
    .map(x => x.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12)
    .map(raw => {
      if (THEMES[raw]) return { raw, any: new Set(THEMES[raw].split(' ').map(stem)) };
      const parts = tokens(raw);
      if (/\s/.test(raw)) return { raw, phrase: raw.replace(/[’']/g, '') };
      return { raw, any: new Set(parts.length ? parts : [stem(raw)]) };
    });
}

// which of the terms a song's lyrics mention
export function wordHits(terms, text) {
  const toks = new Set(tokens(text));
  const flat = (text || '').toLowerCase().replace(/[’']/g, '');
  return terms
    .filter(t => (t.phrase ? flat.includes(t.phrase) : [...t.any].some(w => toks.has(w))))
    .map(t => t.raw);
}
