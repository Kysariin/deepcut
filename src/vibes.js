// how a playlist feels: the tags people put on its songs on last.fm, but
// only the ones that name a mood, from the list below. "sad", "melancholy"
// and "depressing" all count as melancholic. tags for when to play it
// ("night drive", "rainy day") are kept apart. anything else (genres, tv
// shows, in-jokes) is ignored

import { norm } from './engine.js';

// mood -> the tags that mean it. the moods are allmusic's and rym's words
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
  ],
  bittersweet: ['bittersweet'],
  wistful: ['wistful', 'longing', 'yearning', 'sehnsucht'],
  nostalgic: ['nostalgic', 'nostalgia'],
  dreamy: ['dreamy', 'dreamlike', 'dream', 'hazy', 'floaty', 'floating'],
  ethereal: ['ethereal', 'angelic', 'otherworldly', 'heavenly'],
  atmospheric: ['atmospheric', 'atmosphere', 'soundscape'],
  dark: ['dark', 'darkness', 'gloomy', 'bleak', 'grim'],
  brooding: ['brooding', 'moody', 'sombre', 'somber'],
  haunting: ['haunting', 'haunted', 'ghostly', 'spectral'],
  eerie: ['eerie', 'creepy', 'spooky', 'unsettling', 'sinister', 'ominous'],
  cold: ['cold', 'icy', 'frozen', 'frosty', 'detached'],
  nocturnal: ['nocturnal', 'night', 'nighttime', 'midnight'],
  hypnotic: ['hypnotic', 'mesmerizing', 'mesmerising', 'trance like', 'trancey', 'repetitive'],
  trippy: ['trippy', 'surreal', 'druggy', 'woozy'],
  spacey: ['spacey', 'spacy', 'space', 'cosmic', 'spaced out'],
  cinematic: ['cinematic', 'filmic'],
  epic: ['epic', 'anthemic', 'anthem', 'triumphant', 'majestic', 'grandiose'],
  mysterious: ['mysterious', 'mystical', 'mystic', 'enigmatic'],
  romantic: ['romantic', 'romance', 'love songs'],
  sensual: ['sensual', 'sexy', 'seductive', 'sultry', 'steamy'],
  tender: ['tender', 'gentle', 'soft', 'delicate', 'intimate'],
  warm: ['warm', 'cozy', 'cosy', 'comforting'],
  mellow: ['mellow', 'chill', 'chilled', 'laid back', 'laidback', 'easygoing', 'lazy'],
  calm: ['calm', 'peaceful', 'serene', 'soothing', 'relaxing', 'relaxed', 'tranquil', 'meditative'],
  introspective: ['introspective', 'reflective', 'contemplative', 'thoughtful', 'pensive'],
  lonely: ['lonely', 'loneliness', 'alone', 'isolation', 'isolated', 'solitude'],
  heartbroken: ['heartbreak', 'heartbroken', 'broken heart', 'breakup', 'break up'],
  emotional: ['emotional', 'emotive', 'moving', 'touching', 'cathartic', 'catharsis'],
  hopeful: ['hopeful', 'uplifting', 'inspiring', 'inspirational', 'optimistic', 'empowering'],
  happy: ['happy', 'cheerful', 'joyful', 'joyous', 'feel good', 'feelgood', 'sunny', 'carefree'],
  playful: ['playful', 'whimsical', 'cute', 'silly', 'goofy', 'fun'],
  quirky: ['quirky', 'weird', 'strange', 'odd', 'eccentric'],
  euphoric: ['euphoric', 'euphoria', 'ecstatic', 'blissful', 'bliss'],
  energetic: ['energetic', 'energy', 'high energy', 'upbeat', 'lively', 'hype', 'hyped', 'pumped'],
  intense: ['intense', 'powerful', 'heavy', 'explosive'],
  aggressive: ['aggressive', 'angry', 'anger', 'rage', 'furious', 'violent', 'brutal', 'hostile'],
  menacing: ['menacing', 'threatening', 'evil'],
  anxious: ['anxious', 'anxiety', 'tense', 'paranoid', 'nervous', 'claustrophobic', 'frantic'],
  angsty: ['angst', 'angsty', 'teen angst', 'bitter'],
  rebellious: ['rebellious', 'defiant', 'rebel'],
  confident: ['confident', 'swagger', 'cocky', 'badass', 'boastful'],
  groovy: ['groovy', 'groove', 'funky'],
  smooth: ['smooth', 'silky', 'velvety', 'sleek'],
  lush: ['lush', 'sweeping'],
  raw: ['raw', 'gritty', 'rough'],
};
// when or where to play it
const MOMENTS = {
  'late nights': ['late night', 'late nights', 'night time', '3am', 'after hours', 'insomnia', 'sleepless'],
  'night drives': ['night drive', 'night driving', 'driving at night', 'midnight drive'],
  driving: ['driving', 'drive', 'road trip', 'roadtrip', 'car music', 'windows down'],
  'rainy days': ['rain', 'rainy', 'rainy day', 'rainy days', 'rainy night'],
  summer: ['summer', 'summery', 'summertime', 'beach', 'sunshine'],
  winter: ['winter', 'wintery', 'wintry', 'snow'],
  autumn: ['autumn', 'fall', 'autumnal'],
  studying: ['study', 'studying', 'focus', 'concentration', 'reading'],
  sleep: ['sleep', 'sleeping', 'falling asleep', 'lullaby', 'bedtime'],
  'working out': ['workout', 'gym', 'running', 'training', 'cardio'],
  parties: ['party', 'partying', 'club night', 'pregame'],
  dancing: ['dance floor', 'dancefloor', 'danceable', 'dancing'],
  mornings: ['morning', 'sunday morning', 'wake up'],
  sunsets: ['sunset', 'golden hour', 'dusk'],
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
  emo: ['emotional', 'angsty', 'heartbroken'],
  'midwest emo': ['emotional', 'nostalgic', 'wistful'],
  screamo: ['intense', 'emotional'],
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
  soul: ['warm', 'emotional'],
  'r and b': ['sensual', 'smooth'],
  rnb: ['sensual', 'smooth'],
  funk: ['groovy', 'playful'],
  folk: ['warm', 'introspective'],
  'indie folk': ['wistful', 'warm', 'introspective'],
  'singer songwriter': ['introspective', 'tender'],
  americana: ['warm', 'nostalgic'],
  'bedroom pop': ['tender', 'wistful', 'dreamy'],
  'bossa nova': ['mellow', 'romantic'],
  jazz: ['smooth', 'mellow'],
  blues: ['melancholic', 'raw'],
  classical: ['calm', 'emotional'],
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
