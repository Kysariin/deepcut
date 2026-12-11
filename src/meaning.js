// what lyrics are about, by meaning rather than by word lists. a small
// language model (all-MiniLM-L6-v2, in meaning-worker.js) turns text into a
// vector, and texts that mean similar things get vectors that point the same
// way: "the tide is coming in" sits near "ocean" without sharing a word.
// everything runs on this device; vectors are kept in indexeddb so a song is
// only read once. if the model can't load, callers fall back to themes.js

import { cacheGet, cacheSet } from './cache.js';

// what lyrics can be about. each is named the way the page shows it and
// described in a few plain words, which the model matches far better than a
// single abstract word ("rain and grey weather" over "rain")
export const LABELS = [
  ['heartbreak', 'someone left me and my heart is broken'],
  ['missing someone', 'I miss you and wish you were here'],
  ['falling in love', 'falling in love with you, butterflies'],
  ['longing', 'wanting someone I can never have'],
  ['desire', 'wanting your body, touch and kiss me'],
  ['sex', 'sex, bodies and nights in bed'],
  ['devotion', 'I will always love you, forever yours'],
  ['a toxic relationship', 'you hurt me but I keep coming back'],
  ['jealousy', 'jealous of who you are with'],
  ['cheating', 'you lied and cheated on me'],
  ['an ex', 'my ex, texting you again after we broke up'],
  ['loneliness', 'alone and lonely, nobody around'],
  ['feeling numb', 'numb and empty, I feel nothing'],
  ['sadness', 'crying, tears and feeling sad'],
  ['depression', 'I can not get out of bed, everything is grey and heavy'],
  ['anxiety', 'anxious, nervous, my mind racing and panicking'],
  ['self-destruction', 'destroying myself on purpose'],
  ['self-hate', 'I hate myself and what I see in the mirror'],
  ['madness', 'losing my mind, going insane'],
  ['grief', 'mourning someone who died'],
  ['death', 'dying, graves and the dead'],
  ['suicide', 'wanting to end my life'],
  ['ghosts and haunting', 'ghosts and haunted houses'],
  ['violence', 'fighting, guns, blood and killing'],
  ['war', 'soldiers, war and bombs'],
  ['revenge', 'getting revenge on those who hurt me'],
  ['anger', 'rage, screaming and fury'],
  ['rebellion', 'rebelling against the rules and the system'],
  ['politics', 'the government, protest and power'],
  ['control and power', 'control, obedience, masters and chains'],
  ['money and fame', 'money, fame, cars and diamonds'],
  ['bragging', 'I am the best, better than you, look at me'],
  ['confidence', 'confident, unstoppable and proud'],
  ['empowerment', 'standing up for myself, strong and free'],
  ['self-love', 'loving myself the way I am'],
  ['partying', 'partying, drinking and dancing in the club'],
  ['dancing', 'dancing all night on the dance floor'],
  ['drinking', 'drinking, whiskey, wine and getting drunk'],
  ['drugs', 'getting high on drugs and pills'],
  ['escape', 'running away from it all, escaping this place'],
  ['freedom', 'free, open road and no chains'],
  ['driving at night', 'driving on the highway at night'],
  ['the city', 'city streets, neon lights and traffic'],
  ['small towns', 'a small town where nothing happens'],
  ['home', 'going back home, my family and where I grew up'],
  ['growing up', 'growing up, being young and getting older'],
  ['nostalgia', 'remembering the old days, the past'],
  ['childhood', 'when we were kids, childhood memories'],
  ['youth', 'being young, wild and reckless teenagers'],
  ['summer', 'summer days, sunshine and heat'],
  ['winter', 'winter, snow and the cold'],
  ['rain', 'rain and grey weather'],
  ['the sea', 'the ocean and waves'],
  ['nature', 'trees, forests, flowers and rivers'],
  ['the sky and stars', 'the night sky, stars and the moon'],
  ['space', 'outer space, planets and the universe'],
  ['night', 'late at night, midnight, darkness'],
  ['dreams', 'dreaming and sleeping'],
  ['the future', 'the future and what is coming'],
  ['the end of the world', 'the apocalypse, the world ending'],
  ['technology', 'machines, wires, computers and robots'],
  ['the internet', 'phones, screens, social media and the internet'],
  ['faith', 'praying to god, faith and heaven'],
  ['sin', 'sin, hell, the devil and temptation'],
  ['the body', 'skin, flesh, blood and bones'],
  ['beauty', 'beauty, looks and being pretty'],
  ['fashion', 'clothes, style and fashion'],
  ['fantasy', 'magic, fairy tales, kings and queens'],
  ['travel', 'travelling to far away places'],
  ['leaving', 'leaving town and saying goodbye'],
  ['waiting', 'waiting for you, waiting for something'],
  ['hope', 'hope that things will get better'],
  ['happiness', 'happy, joyful, smiling'],
  ['friendship', 'my friends, the people I love'],
  ['family', 'my mother, my father, my family'],
  ['regret', 'I regret what I did, I am sorry'],
  ['lies and secrets', 'lies, secrets and things we never said'],
  ['identity', 'who I am, finding myself'],
  ['fame and its cost', 'the cost of being famous'],
  ['work', 'working a job, nine to five, bills'],
  ['street life', 'the streets, hustling and the block'],
  ['crime', 'crime, robbing and running from the police'],
  ['obsession', 'obsessed with you, can not stop thinking about you'],
  ['innocence', 'innocent, pure and soft'],
  ['transformation', 'changing, becoming someone new'],
];

// how close an ordinary song's lyrics come to each label, as [average,
// spread], measured on 417 songs: last.fm's top 100 plus the top songs of 30
// genres. love and sadness are close to almost everything, so a playlist is
// described by what it's about more than songs usually are
// prettier-ignore
export const PRIOR = {"heartbreak":[0.311,0.1],"missing someone":[0.31,0.087],"falling in love":[0.362,0.089],"longing":[0.271,0.089],"desire":[0.353,0.092],"sex":[0.222,0.07],"devotion":[0.313,0.085],"a toxic relationship":[0.337,0.082],"jealousy":[0.229,0.079],"cheating":[0.259,0.064],"an ex":[0.3,0.085],"loneliness":[0.333,0.073],"feeling numb":[0.312,0.085],"sadness":[0.359,0.082],"depression":[0.196,0.072],"anxiety":[0.204,0.075],"self-destruction":[0.267,0.077],"self-hate":[0.242,0.072],"madness":[0.275,0.069],"grief":[0.174,0.076],"death":[0.172,0.088],"suicide":[0.244,0.075],"ghosts and haunting":[0.114,0.079],"violence":[0.226,0.071],"war":[0.184,0.067],"revenge":[0.258,0.077],"anger":[0.27,0.077],"rebellion":[0.133,0.065],"politics":[0.154,0.06],"control and power":[0.105,0.065],"money and fame":[0.169,0.073],"bragging":[0.233,0.064],"confidence":[0.239,0.059],"empowerment":[0.28,0.064],"self-love":[0.309,0.074],"partying":[0.2,0.073],"dancing":[0.249,0.075],"drinking":[0.245,0.072],"drugs":[0.157,0.067],"escape":[0.296,0.077],"freedom":[0.161,0.062],"driving at night":[0.155,0.073],"the city":[0.106,0.067],"small towns":[0.159,0.065],"home":[0.25,0.087],"growing up":[0.214,0.065],"nostalgia":[0.2,0.086],"childhood":[0.229,0.081],"youth":[0.223,0.065],"summer":[0.229,0.075],"winter":[0.239,0.064],"rain":[0.097,0.056],"the sea":[0.171,0.057],"nature":[0.11,0.064],"the sky and stars":[0.239,0.078],"space":[0.154,0.055],"night":[0.241,0.067],"dreams":[0.264,0.069],"the future":[0.162,0.062],"the end of the world":[0.219,0.074],"technology":[0.059,0.051],"the internet":[0.124,0.054],"faith":[0.236,0.077],"sin":[0.256,0.079],"the body":[0.147,0.065],"beauty":[0.18,0.063],"fashion":[0.092,0.073],"fantasy":[0.14,0.061],"travel":[0.129,0.069],"leaving":[0.311,0.077],"waiting":[0.295,0.065],"hope":[0.172,0.065],"happiness":[0.272,0.061],"friendship":[0.259,0.061],"family":[0.203,0.059],"regret":[0.22,0.077],"lies and secrets":[0.235,0.073],"identity":[0.3,0.072],"fame and its cost":[0.105,0.066],"work":[0.108,0.059],"street life":[0.235,0.066],"crime":[0.146,0.068],"obsession":[0.304,0.077],"innocence":[0.23,0.057],"transformation":[0.236,0.063]};
// how far above an ordinary song a score is, in spreads
export const lift = (name, score) => {
  const p = PRIOR[name];
  return p ? (score - p[0]) / Math.max(0.03, p[1]) : 0;
};

let worker = null,
  broken = false,
  seq = 0;
const waiting = new Map();
function start() {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL('./meaning-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      if (!w) return;
      waiting.delete(data.id);
      data.error ? w.no(new Error(data.error)) : w.ok(data.vecs);
    };
    worker.onerror = e => {
      broken = true;
      for (const w of waiting.values()) w.no(e);
      waiting.clear();
    };
  } catch {
    broken = true;
  }
  return worker;
}
// texts -> unit vectors, or an error if the model isn't there
export const embed = texts =>
  texts.length
    ? new Promise((ok, no) => {
        if (!start()) return no(new Error('no model'));
        const id = ++seq;
        waiting.set(id, { ok, no });
        worker.postMessage({ id, texts });
      })
    : Promise.resolve([]);

export const cos = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
export function average(vs) {
  if (!vs.length) return null;
  const v = new Float32Array(vs[0].length);
  for (const x of vs) for (let i = 0; i < v.length; i++) v[i] += x[i];
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

// the model can't load (no worker, no webassembly): say so once
let okP;
export const ready = () =>
  (okP ??= embed(['test']).then(
    () => true,
    () => false
  ));

// lyrics -> short passages, each read on its own: lines in fours, a
// repeated line (a chorus) only once, at most 16 passages
function passages(text) {
  const seen = new Set(),
    lines = [];
  for (const raw of (text || '').split('\n')) {
    const l = raw.trim();
    if (!l || /^\[.*\]$/.test(l) || /^\(.*\)$/.test(l)) continue;
    const k = l
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    lines.push(l);
  }
  const out = [];
  for (let i = 0; i < lines.length && out.length < 16; i += 4) out.push(lines.slice(i, i + 4));
  return out;
}

const hash = s => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + s.length;
};

let labelVecs = null;
async function labels() {
  if (labelVecs) return labelVecs;
  const key = 'mean:labels:' + hash(LABELS.map(x => x[1]).join('|'));
  let vs = await cacheGet(key);
  if (!vs) {
    vs = await embed(LABELS.map(x => x[1]));
    cacheSet(key, vs, 365 * 864e5);
  }
  return (labelVecs = vs);
}

// a song's lyrics -> { v: the whole song, parts: [{ v, line }], labels: [[name, score]] }
// or null if the model isn't there
const songs = new Map();
export function readSong(text) {
  if (!text) return Promise.resolve(null);
  const key = 'mean:song2:' + hash(text);
  if (!songs.has(key))
    songs.set(
      key,
      (async () => {
        if (!(await ready())) return null;
        let d = await cacheGet(key);
        if (!d) {
          const ps = passages(text);
          if (!ps.length) return null;
          const vs = await embed(ps.map(p => p.join(' / ')));
          d = { v: average(vs), parts: vs.map((v, i) => ({ v, lines: ps[i] })) };
          cacheSet(key, d, 180 * 864e5);
        }
        const lv = await labels();
        d.labels = lv.map((v, i) => [LABELS[i][0], cos(d.v, v)]).sort((a, b) => b[1] - a[1]);
        return d;
      })().catch(() => null)
    );
  return songs.get(key);
}

// your own words as vectors (kept for the session)
const words = new Map();
export async function readWords(raws) {
  if (!(await ready())) return null;
  const want = raws.filter(r => !words.has(r));
  if (want.length) (await embed(want)).forEach((v, i) => words.set(want[i], v));
  return new Map(raws.map(r => [r, words.get(r)]));
}

// how close a song comes to a word: its closest passage. 0.36 and up reads
// as being about it (concrete words land 0.45-0.65, unrelated passages
// mostly under 0.3)
export const ABOUT = 0.36;
export function closest(song, v) {
  let best = { s: -1, part: null };
  for (const p of song.parts) {
    const s = cos(p.v, v);
    if (s > best.s) best = { s, part: p };
  }
  return { s: best.s, part: best.part, line: best.part?.lines[0] || '' };
}
// the one line of a passage that comes closest to a word, to quote
const lineVecs = new Map();
export async function bestLine(part, v) {
  if (!part?.lines?.length) return '';
  if (part.lines.length === 1) return part.lines[0];
  const k = part.lines.join('\n');
  if (!lineVecs.has(k))
    lineVecs.set(
      k,
      embed(part.lines).catch(() => null)
    );
  const vs = await lineVecs.get(k);
  if (!vs) return part.lines[0];
  let bi = 0,
    bs = -2;
  vs.forEach((x, i) => {
    const sc = cos(x, v);
    if (sc > bs) {
      bs = sc;
      bi = i;
    }
  });
  return part.lines[bi];
}

// a song's labels by how far above an ordinary song they are, those at
// least one spread above and close enough to be about it at all
export const distinct = labels =>
  labels
    .map(([n, sc]) => [n, lift(n, sc), sc])
    .filter(x => x[1] >= 1 && x[2] >= 0.2)
    .sort((a, b) => b[1] - a[1]);

// a playlist's lyrics as a whole: the average song, and which labels
// its songs lean on (each song's top three, if they're clearly about them)
export function profile(read) {
  const ok = read.filter(x => x.song);
  const v = average(ok.map(x => x.song.v));
  const counts = new Map();
  // each song's three themes furthest above the ordinary, if clearly so
  for (const { song } of ok)
    for (const [name] of distinct(song.labels).slice(0, 3)) counts.set(name, (counts.get(name) || 0) + 1);
  // some songs (plain love songs) sit close to everything; how close each
  // usually is, so a match can be judged against that
  const songsOut = ok.map(x => ({
    title: x.title,
    v: x.song.v,
    usual: ok.reduce((t, y) => t + (y === x ? 0 : cos(x.song.v, y.song.v)), 0) / Math.max(1, ok.length - 1),
  }));
  return { v, songs: songsOut, labels: [...counts].sort((a, b) => b[1] - a[1]), count: ok.length };
}
