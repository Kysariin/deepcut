// how a playlist feels: the tags people put on its songs on last.fm, but
// only the ones that name a mood, from the list below. "sad", "melancholy"
// and "depressing" all count as melancholic. tags for when to play it
// ("night drive", "rainy day") are kept apart. anything else (genres, tv
// shows, in-jokes) is ignored

import { norm } from './engine.js';
import { embed, ready, cos } from './meaning.js';
import { CACHE_URL } from './config.js';

// mood -> the tags that mean it, the one to search by first. the words are
// allmusic's and rym's, kept only where last.fm listeners actually tag songs
// with them (a few hundred tracks at least), and never one that's also a
// genre or a band there ("doom", "grime", "journey")
const MOODS = {
  melancholic: [
    'melancholic',
    'melancholy',
    'melancholia',
    'sad',
    'sadness',
    'sad songs',
    'sorrow',
    'sorrowful',
    'mournful',
    'depressing',
    'depressive',
    'tearjerker',
    'crying',
    'depression',
    'depressed',
    'sad but beautiful',
  ],
  bittersweet: ['bittersweet'],
  wistful: ['wistful', 'longing', 'yearning', 'sehnsucht'],
  nostalgic: ['nostalgic', 'nostalgia', 'memories', 'reminiscent'],
  lonely: ['lonely', 'loneliness', 'alone', 'isolation', 'solitude', 'lonesome'],
  heartbroken: [
    'heartbreak',
    'heartbroken',
    'broken heart',
    'breakup',
    'break up',
    'breakup songs',
    'heartache',
  ],
  grieving: ['loss', 'grief', 'mourning', 'elegy', 'funeral', 'requiem'],
  regretful: ['regret', 'guilt'],
  hopeless: ['despair', 'hopeless', 'desperate', 'desperation', 'hopelessness', 'nihilistic', 'nihilism'],
  numb: ['numb', 'apathy', 'empty', 'emptiness', 'hollow'],
  vulnerable: ['fragile', 'vulnerable', 'raw emotion', 'confessional'],
  dreamy: ['dreamy', 'dreamlike', 'dream', 'hazy', 'haze', 'floaty', 'floating', 'daydream'],
  ethereal: ['ethereal', 'angelic', 'otherworldly', 'heavenly', 'celestial'],
  atmospheric: ['atmospheric', 'atmosphere', 'soundscape', 'ambience'],
  hypnotic: ['hypnotic', 'mesmerizing', 'mesmerising', 'trancey', 'repetitive', 'droning'],
  trippy: ['trippy', 'surreal', 'druggy', 'woozy', 'hallucinogenic'],
  spacey: ['spacey', 'spacy', 'space', 'cosmic', 'spaced out', 'astral', 'interstellar'],
  weightless: ['airy', 'weightless'],
  drowsy: ['sleepy', 'slow motion'],
  meditative: ['meditative', 'meditation', 'mantra', 'zen', 'contemplation'],
  dark: ['dark', 'darkness', 'gloomy', 'bleak', 'grim', 'dark mood'],
  brooding: ['brooding', 'moody', 'sombre', 'somber'],
  haunting: ['haunting', 'haunted', 'ghostly', 'spectral'],
  eerie: ['eerie', 'creepy', 'spooky', 'unsettling', 'uncanny', 'disturbing'],
  ominous: ['ominous', 'foreboding', 'sinister', 'doom'],
  menacing: ['menacing', 'threatening', 'evil', 'villain'],
  cold: ['cold', 'icy', 'frozen', 'frosty', 'detached', 'clinical', 'sterile'],
  nocturnal: ['nocturnal', 'night', 'nighttime', 'midnight', 'nightlife'],
  gothic: ['gothic', 'macabre', 'morbid', 'funereal'],
  apocalyptic: ['apocalyptic', 'post apocalyptic', 'end of the world', 'dystopian', 'dystopia', 'doomsday'],
  occult: ['occult', 'ritual', 'ritualistic', 'witchy', 'witchcraft', 'pagan', 'esoteric'],
  decadent: ['sleazy', 'decadent', 'hedonistic'],
  aggressive: ['aggressive', 'angry', 'anger', 'rage', 'furious', 'violent', 'hostile', 'pissed off'],
  intense: ['intense', 'powerful', 'heavy', 'explosive', 'crushing', 'relentless'],
  brutal: ['brutal', 'savage', 'ferocious'],
  chaotic: ['chaotic', 'chaos', 'frantic', 'manic', 'mania'],
  anxious: ['anxiety', 'anxious', 'tense', 'paranoid', 'nervous', 'panic', 'uneasy'],
  angsty: ['angsty', 'angst', 'teen angst', 'bitter'],
  rebellious: ['rebellious', 'defiant', 'rebel', 'rebellion', 'protest'],
  confrontational: ['abrasive', 'confrontational', 'harsh', 'caustic'],
  vengeful: ['revenge', 'vengeance'],
  cathartic: ['cathartic', 'catharsis', 'release', 'primal scream', 'screaming'],
  romantic: ['romantic', 'romance', 'love songs', 'in love', 'love', 'lovesick'],
  sensual: ['sensual', 'sexy', 'seductive', 'sultry', 'steamy', 'erotic', 'sex'],
  tender: ['tender', 'gentle', 'soft', 'delicate', 'tenderness'],
  intimate: ['intimate', 'intimacy', 'close', 'personal', 'whisper'],
  warm: ['warm', 'cozy', 'cosy', 'comforting', 'comfort', 'warmth'],
  sentimental: ['sentimental', 'heartfelt', 'touching', 'moving', 'sappy'],
  flirty: ['flirty', 'coy', 'cheeky'],
  mellow: ['mellow', 'chill', 'chilled', 'laid back', 'laidback', 'easygoing', 'lazy', 'easy listening'],
  calm: ['calm', 'peaceful', 'serene', 'soothing', 'relaxing', 'relaxed', 'tranquil', 'tranquility'],
  introspective: ['introspective', 'reflective', 'contemplative', 'thoughtful', 'pensive'],
  pastoral: ['pastoral', 'rural', 'countryside', 'rustic'],
  hushed: ['quiet', 'still', 'stillness', 'silence', 'subdued'],
  sophisticated: ['sophisticated', 'elegant', 'classy', 'refined', 'posh', 'luxurious'],
  hopeful: ['hopeful', 'uplifting', 'inspiring', 'inspirational', 'optimistic', 'optimism', 'hope'],
  empowering: ['empowering', 'empowerment', 'motivational', 'motivation'],
  happy: ['happy', 'cheerful', 'joyful', 'joyous', 'feel good', 'feelgood', 'happiness', 'good mood'],
  sunny: ['sunny', 'sunshine', 'bright'],
  carefree: ['carefree', 'youthful', 'reckless'],
  playful: ['playful', 'whimsical', 'cute', 'silly', 'goofy', 'fun', 'fun songs'],
  quirky: ['quirky', 'weird', 'strange', 'odd', 'eccentric', 'offbeat', 'wacky'],
  euphoric: ['euphoric', 'euphoria', 'ecstatic', 'blissful', 'bliss', 'rapture'],
  energetic: [
    'energetic',
    'energy',
    'high energy',
    'upbeat',
    'lively',
    'hype',
    'hyped',
    'pumped',
    'adrenaline',
  ],
  triumphant: ['glorious', 'triumphant', 'victorious', 'victory', 'celebratory', 'celebration'],
  anthemic: ['anthemic', 'anthem', 'anthems', 'sing along', 'singalong', 'stadium'],
  epic: ['epic', 'majestic', 'grandiose', 'grand', 'monumental', 'soaring'],
  cinematic: ['cinematic', 'filmic'],
  adventurous: ['adventure', 'adventurous', 'journey', 'quest', 'wanderlust', 'exploration'],
  glamorous: ['glam', 'glamorous', 'glamour', 'glitter', 'sparkly', 'fabulous'],
  absurd: ['absurd', 'absurdist', 'bizarre'],
  confident: ['confident', 'swagger', 'cocky', 'badass'],
  groovy: ['groovy', 'groove', 'funky', 'bouncy', 'swinging'],
  smooth: ['smooth', 'silky', 'sleek'],
  lush: ['lush', 'sweeping', 'rich', 'luscious'],
  raw: ['raw', 'gritty', 'rough', 'stripped down'],
  futuristic: ['futuristic', 'future', 'sci fi', 'science fiction', 'cyber', 'robotic', 'mechanical'],
  retro: ['retro', 'vintage', 'throwback', 'old school'],
  tropical: ['tropical', 'island', 'caribbean', 'beachy', 'exotic', 'paradise'],
  cerebral: ['cerebral', 'intellectual', 'thought provoking', 'complex', 'challenging'],
  mysterious: ['mysterious', 'mystical', 'mystic', 'enigmatic', 'mystery', 'cryptic'],
  philosophical: ['philosophical', 'existential', 'existentialism'],
  spiritual: ['spiritual', 'spirituality', 'enlightenment', 'awakening', 'soulful'],
  theatrical: ['theatrical', 'operatic', 'stage', 'vaudeville'],
};
// when or where to play it, the same way
const MOMENTS = {
  'late nights': [
    'late night',
    'late nights',
    'night time',
    '3am',
    'after hours',
    'insomnia',
    'sleepless',
    'sleepless nights',
  ],
  'night drives': ['night driving', 'night drive', 'driving at night'],
  driving: ['driving', 'drive', 'road trip', 'roadtrip', 'car music', 'highway', 'cruising'],
  'rainy days': ['rainy days', 'rain', 'rainy', 'rainy day', 'thunderstorm', 'storm'],
  summer: ['summer', 'summery', 'summertime', 'beach', 'summer nights', 'summer vibes', 'pool party'],
  spring: ['spring', 'springtime', 'flowers'],
  winter: ['winter', 'wintery', 'wintry', 'snow', 'snowy'],
  autumn: ['autumn', 'fall', 'autumnal', 'october'],
  christmas: ['christmas', 'xmas', 'holiday', 'holidays', 'christmas songs'],
  halloween: ['halloween'],
  'coffee shops': ['coffee', 'coffee shop', 'cafe', 'coffeehouse'],
  studying: ['study', 'studying', 'focus', 'concentration', 'reading', 'study music', 'homework'],
  working: ['focus', 'working', 'work', 'work music', 'office', 'coding', 'programming'],
  sleep: ['sleep', 'sleeping', 'falling asleep', 'lullaby', 'bedtime', 'sleep music'],
  'working out': ['workout', 'gym', 'training', 'gym music', 'pump up'],
  running: ['running', 'run', 'jogging', 'running music'],
  lounges: ['lounge', 'cocktail'],
  parties: ['party', 'parties', 'partying', 'house party', 'party music'],
  clubbing: ['clubbing', 'club', 'club music', 'rave', 'warehouse', 'afterparty', 'after party'],
  dancing: ['danceable', 'dancing', 'dance floor', 'dancefloor', 'dance', 'dancing queen'],
  mornings: ['morning', 'sunday morning', 'wake up', 'sunrise', 'early morning', 'breakfast'],
  sunsets: ['sunset', 'dusk', 'twilight', 'evening'],
  nature: ['nature', 'forest', 'woods', 'mountains', 'camping', 'outdoors', 'wilderness'],
  cities: ['neon', 'cities', 'city lights', 'downtown'],
  travel: ['travel', 'traveling', 'travelling', 'airport', 'flight', 'train'],
  gaming: ['video games', 'gaming', 'video game', 'game', 'gamer'],
  festivals: ['festival', 'festivals'],
  weddings: ['wedding', 'first dance', 'wedding songs'],
  sundays: ['sunday', 'sundays', 'lazy sunday', 'weekend'],
  fridays: ['friday', 'friday night', 'saturday night'],
  commuting: ['walking', 'subway', 'metro', 'walk'],
  stargazing: ['moonlight', 'stargazing', 'stars', 'moon', 'full moon'],
};
// what a genre usually sounds like, for when listeners haven't tagged any
// moods (last.fm keeps about ten tags a song, mostly genres). "indie" or
// "rock" alone don't say much, so they're not here
const GENRE_MOODS = {
  darkwave: ['dark', 'cold', 'brooding'],
  coldwave: ['cold', 'brooding', 'melancholic'],
  'minimal wave': ['cold', 'hypnotic'],
  'post punk': ['brooding', 'dark', 'anxious'],
  'gothic rock': ['dark', 'brooding', 'haunting'],
  gothic: ['dark', 'haunting'],
  goth: ['dark', 'haunting'],
  deathrock: ['dark', 'menacing'],
  ebm: ['aggressive', 'menacing', 'hypnotic'],
  industrial: ['aggressive', 'menacing', 'dark'],
  aggrotech: ['aggressive', 'menacing'],
  'witch house': ['eerie', 'dark', 'hypnotic'],
  synthpop: ['nostalgic', 'romantic'],
  'new wave': ['nostalgic', 'playful'],
  synthwave: ['nostalgic', 'nocturnal'],
  darksynth: ['menacing', 'nocturnal'],
  vaporwave: ['nostalgic', 'dreamy', 'trippy'],
  shoegaze: ['dreamy', 'lush', 'ethereal'],
  'dream pop': ['dreamy', 'ethereal', 'wistful'],
  'ethereal wave': ['ethereal', 'haunting'],
  slowcore: ['melancholic', 'lonely', 'introspective'],
  sadcore: ['melancholic', 'lonely'],
  ambient: ['calm', 'atmospheric'],
  'dark ambient': ['eerie', 'dark', 'atmospheric'],
  drone: ['hypnotic', 'atmospheric'],
  'post rock': ['cinematic', 'atmospheric', 'epic'],
  'trip hop': ['nocturnal', 'brooding', 'sensual'],
  downtempo: ['mellow', 'nocturnal'],
  'lo fi': ['mellow', 'nostalgic'],
  chillwave: ['nostalgic', 'dreamy', 'mellow'],
  emo: ['cathartic', 'angsty', 'heartbroken'],
  'midwest emo': ['cathartic', 'nostalgic', 'wistful'],
  screamo: ['intense', 'cathartic'],
  'pop punk': ['energetic', 'angsty', 'rebellious'],
  punk: ['rebellious', 'raw', 'energetic'],
  hardcore: ['aggressive', 'intense'],
  'black metal': ['dark', 'cold', 'aggressive'],
  'doom metal': ['dark', 'intense', 'brooding'],
  'death metal': ['aggressive', 'menacing'],
  sludge: ['intense', 'menacing'],
  grunge: ['angsty', 'raw'],
  phonk: ['menacing', 'aggressive', 'nocturnal'],
  drill: ['menacing', 'confident'],
  trap: ['confident', 'menacing'],
  'cloud rap': ['dreamy', 'melancholic', 'nocturnal'],
  hyperpop: ['euphoric', 'playful', 'energetic'],
  'drum and bass': ['energetic', 'intense'],
  'liquid funk': ['euphoric', 'mellow'],
  dubstep: ['aggressive', 'intense'],
  edm: ['euphoric', 'energetic'],
  'big room': ['euphoric', 'energetic'],
  trance: ['euphoric', 'hypnotic'],
  techno: ['hypnotic', 'energetic'],
  house: ['groovy', 'euphoric'],
  'deep house': ['groovy', 'mellow', 'nocturnal'],
  disco: ['groovy', 'happy'],
  'italo disco': ['nostalgic', 'playful'],
  'neo soul': ['smooth', 'sensual', 'warm'],
  soul: ['warm', 'cathartic'],
  'r and b': ['sensual', 'smooth'],
  rnb: ['sensual', 'smooth'],
  funk: ['groovy', 'playful'],
  folk: ['warm', 'introspective'],
  'indie folk': ['wistful', 'warm', 'introspective'],
  'singer songwriter': ['introspective', 'tender'],
  americana: ['warm', 'nostalgic'],
  'bedroom pop': ['tender', 'wistful', 'dreamy'],
  'bossa nova': ['mellow', 'romantic'],
  lounge: ['smooth', 'mellow', 'sensual'],
  'nu jazz': ['smooth', 'groovy'],
  chillout: ['mellow', 'calm'],
  jazz: ['smooth', 'mellow'],
  blues: ['melancholic', 'raw'],
  classical: ['calm', 'cathartic'],
  soundtrack: ['cinematic', 'epic'],
  'city pop': ['nostalgic', 'happy', 'smooth'],
};
// sound profile (genre -> weight, biggest first) -> up to three moods, most shared first
export function genreMoods(profile) {
  const score = new Map();
  for (const [g, w] of [...profile].slice(0, 8))
    for (const [i, m] of (GENRE_MOODS[g] || []).entries())
      score.set(m, (score.get(m) || 0) + (+w || 1) * (1 - i * 0.2));
  return [...score]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(x => x[0]);
}

const lookup = new Map();
for (const [kind, table] of [
  ['mood', MOODS],
  ['moment', MOMENTS],
])
  for (const [word, tags] of Object.entries(table))
    for (const t of [word, ...tags]) if (!lookup.has(t)) lookup.set(t, { kind, word });

// a tag -> { kind: 'mood' | 'moment', word } or null
export const moodOf = t => lookup.get(t) || null;

// pl.tracks -> { moods: [[word, songs]], moments: [[word, songs]], read }:
// the moods its songs are tagged with, most common first. a song's own tags
// count fully, its artist's half (last.fm keeps about ten tags a song, mostly
// genres, so the artist's fill in). a song counts once per mood however many
// of that mood's tags it has
const listOf = d => (Array.isArray(d?.toptags?.tag) ? d.toptags.tag : d?.toptags?.tag ? [d.toptags.tag] : []);
export async function vibesOf(pl, client, { sample = 40 } = {}) {
  const ts = pl.tracks.filter(t => t.artists?.[0] && t.title);
  const step = Math.max(1, ts.length / sample),
    pick = [];
  for (let i = 0; i < ts.length && pick.length < sample; i += step) pick.push(ts[Math.floor(i)]);
  const score = new Map(),
    songs = new Map(),
    kindOf = new Map();
  let read = 0;
  const artistTags = new Map();
  const ofArtist = a => {
    if (!artistTags.has(a))
      artistTags.set(
        a,
        client.lfm('artist.gettoptags', { artist: a }).then(listOf, () => [])
      );
    return artistTags.get(a);
  };
  await Promise.all(
    pick.map(async t => {
      const [own, art] = await Promise.all([
        client.lfm('track.gettoptags', { artist: t.artists[0], track: t.title }).then(listOf, () => []),
        ofArtist(t.artists[0]),
      ]);
      if (!own.length && !art.length) return;
      read++;
      const mine = new Map();
      for (const [list, w] of [
        [own, 1],
        [art, 0.5],
      ])
        for (const x of list.slice(0, 30)) {
          const m = moodOf(norm(x.name)),
            c = Math.min(100, +x.count || 0) / 100;
          if (!m || c < 0.02) continue;
          kindOf.set(m.word, m.kind);
          mine.set(m.word, Math.max(mine.get(m.word) || 0, w * Math.sqrt(c)));
        }
      for (const [n, v] of mine) {
        score.set(n, (score.get(n) || 0) + v);
        songs.set(n, (songs.get(n) || 0) + 1);
      }
    })
  );
  const min = read >= 10 ? 2 : 1;
  const all = [...score]
    .filter(([n]) => songs.get(n) >= min)
    .sort((a, b) => b[1] - a[1])
    .map(([n]) => [n, songs.get(n)]);
  return {
    moods: all.filter(([n]) => kindOf.get(n) === 'mood'),
    moments: all.filter(([n]) => kindOf.get(n) === 'moment'),
    read,
  };
}

// a vibe in your own words ("driving home at 2am after a breakup") -> the
// mood, moment and genre words it's closest to in meaning, read by the small
// model in meaning.js. each word is compared as itself and as each of its
// first few tags, so "sad" lands on melancholic
let vibeWordsP;
function vibeVocab() {
  return (vibeWordsP ??= (async () => {
    const items = [
      ...Object.entries(MOODS).map(([w, tags]) => ({
        kind: 'mood',
        word: w,
        tag: tags[0],
        texts: [w, ...tags.slice(0, 6)],
      })),
      // a moment is searched by its most used tag ("night drive", not "night drives")
      ...Object.entries(MOMENTS).map(([w, tags]) => ({
        kind: 'moment',
        word: w,
        tag: tags[0],
        texts: [w, ...tags.slice(0, 6)],
      })),
      ...Object.keys(GENRE_MOODS).map(g => ({ kind: 'genre', word: g, tag: g, texts: [`${g} music`] })),
    ];
    const flat = items.flatMap(x => x.texts),
      vs = await embed(flat);
    let k = 0;
    for (const x of items) x.vs = x.texts.map(() => vs[k++]);
    return items;
  })());
}
// a sentence and its pieces: "driving home at 2am after a breakup" is also
// "driving home", "a breakup", "2am" and so on, which each match more sharply
const STOP = new Set([
  'a',
  'an',
  'the',
  'it',
  'my',
  'me',
  'i',
  'to',
  'of',
  'some',
  'like',
  'just',
  'kind',
  'stuff',
  'music',
  'songs',
  'vibes',
  'vibe',
]);
const piecesOf = s => {
  const parts = s.split(/,|\b(?:after|while|with|and|in|at|on|for|during|when|but|or)\b/).map(p => p.trim());
  const words = s.split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
  return [...new Set([s, ...parts.filter(p => p && p.split(/\s+/).some(w => !STOP.has(w))), ...words])];
};
// how close a word has to come to count, and how many of each to take.
// genres need a closer match: "gym" shouldn't turn into a genre by accident
const TAKE = { mood: [0.55, 2], moment: [0.45, 2], genre: [0.58, 1] };
// first by cloudflare's text model through the shared cache (worker/index.js),
// which understands a whole sentence; then, if that can't answer (no cache,
// or its free daily allowance is used up), by the small model on this device.
// [{ kind, word, tag }], or null when neither can run
export async function readVibe(sentence) {
  const got = (await readVibeRemote(sentence)) || (await readVibeHere(sentence));
  // a moment you actually typed ("marathon", "treadmill") beats the one the
  // model guessed: it likes "working out" for anything sporty
  const said = saidMoments(sentence);
  if (!said.length) return got;
  // ...unless the guess is a closer version of it: "night drives" for "driving"
  const stems = w =>
    norm(w)
      .split(' ')
      .map(x => x.slice(0, 4));
  const near = (a, b) => stems(a).some(x => x.length === 4 && stems(b).includes(x));
  const guessed = (got || []).filter(x => x.kind === 'moment');
  const moments = said.map(m => guessed.find(g => g.word !== m.word && near(g.word, m.word)) || m);
  return [...moments, ...(got || []).filter(x => x.kind !== 'moment')];
}
function saidMoments(sentence) {
  const text = ` ${norm(sentence)} `;
  return Object.entries(MOMENTS)
    .filter(([w, tags]) => [w, ...tags].some(t => text.includes(` ${norm(t)} `)))
    .map(([w, tags]) => ({ kind: 'moment', word: w, tag: tags[0] }));
}
async function readVibeRemote(sentence) {
  if (!CACHE_URL) return null;
  try {
    const r = await fetch(CACHE_URL + 'vibe', {
      method: 'POST',
      body: JSON.stringify({
        text: sentence,
        moods: Object.keys(MOODS),
        moments: Object.keys(MOMENTS),
        genres: Object.keys(GENRE_MOODS),
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const got = [
      ...(j.moods || []).map(w => ({ kind: 'mood', word: w, tag: MOODS[w]?.[0] || w })),
      ...(j.moments || []).map(w => ({ kind: 'moment', word: w, tag: MOMENTS[w]?.[0] || w })),
      ...(j.genres || []).map(w => ({ kind: 'genre', word: w, tag: w })),
    ];
    return got.length ? got : null;
  } catch {
    return null;
  }
}
// on this device: up to two moods, two moments and a genre, each only if
// it's a fair match. null when the model can't run here
async function readVibeHere(sentence) {
  if (!(await ready())) return null;
  const vs = await embed(piecesOf(sentence.toLowerCase()));
  const scored = (await vibeVocab())
    .map(x => ({ ...x, s: Math.max(...vs.flatMap(v => x.vs.map(w => cos(v, w)))) }))
    .sort((a, b) => b.s - a.s);
  return Object.entries(TAKE)
    .flatMap(([kind, [min, n]]) => {
      const own = scored.filter(x => x.kind === kind);
      return own.filter(x => x.s >= min && x.s >= own[0].s - 0.06).slice(0, n);
    })
    .map(({ kind, word, tag }) => ({ kind, word, tag }));
}
