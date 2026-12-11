// key and tempo, for mixing. reccobeats.com still serves the audio features
// spotify closed off (key, mode, tempo) and takes a spotify track id or an
// isrc. no key needed.

import { cacheGet, cacheSet, ttlOf } from './cache.js';

const RB = 'https://api.reccobeats.com/v1/audio-features?ids=';

// spotify key numbers (0 = C) and mode (1 = major) to the camelot wheel
export function camelot(key, mode) {
  if (key == null || key < 0) return null;
  const n = (7 * key + (mode ? 8 : 5)) % 12 || 12;
  return { n, l: mode ? 'B' : 'A', code: n + (mode ? 'B' : 'A') };
}

// key and tempo, plus how it feels (0..1 each, for the playlist analysis) and its isrc
const r2 = x => (x == null ? null : Math.round(x * 100) / 100);
const tidy = f =>
  f && {
    cam: camelot(f.key, f.mode),
    bpm: f.tempo ? Math.round(f.tempo) : null,
    spotify: f.href || '',
    isrc: f.isrc || '',
    energy: r2(f.energy),
    dance: r2(f.danceability),
    valence: r2(f.valence),
    acoustic: r2(f.acousticness),
    speech: r2(f.speechiness),
    instrumental: r2(f.instrumentalness),
    live: r2(f.liveness),
    loud: f.loudness == null ? null : Math.round(f.loudness * 10) / 10,
  };

// ids -> Map(id -> {cam, bpm, spotify}); ids are spotify ids or isrcs.
// each song is saved on its own (a song reccobeats doesn't have is
// remembered for a week), and only the unknown ones are asked for, 40 at a time
export async function features(client, ids) {
  const out = new Map(),
    ask = [];
  await Promise.all(
    [...new Set(ids)].map(async id => {
      const v = await cacheGet('rb3:' + id);
      if (v === undefined) ask.push(id);
      else if (v) out.set(id, v);
    })
  );
  await Promise.all(
    Array.from({ length: Math.ceil(ask.length / 40) }, (_, i) => ask.slice(i * 40, i * 40 + 40)).map(
      async chunk => {
        let d;
        try {
          d = JSON.parse(await client.get(RB + chunk.join(',')));
        } catch {
          return;
        } // not answered: ask again next time
        const got = new Set();
        for (const f of d?.content || []) {
          const t = tidy(f),
            sp = (f.href || '').split('/').pop();
          for (const id of [sp, f.isrc])
            if (id && chunk.includes(id)) {
              out.set(id, t);
              got.add(id);
              cacheSet('rb3:' + id, t, ttlOf(RB));
            }
        }
        for (const id of chunk) if (!got.has(id)) cacheSet('rb3:' + id, null, 7 * 864e5);
      }
    )
  );
  return out;
}

// one song at a time, but sent together: calls in the same moment share a request
export function featureBatcher(client) {
  let waiting = new Map(),
    timer = null;
  return id =>
    new Promise(ok => {
      if (!id) return ok(null);
      (waiting.get(id) || waiting.set(id, []).get(id)).push(ok);
      // songs come in one by one as their deezer lookups finish: wait a moment
      // to gather more (one request for many), but send at once when it's full
      const flush = async () => {
        clearTimeout(timer);
        timer = null;
        const batch = waiting;
        waiting = new Map();
        const got = await features(client, [...batch.keys()]).catch(() => new Map());
        for (const [k, oks] of batch) for (const f of oks) f(got.get(k) || null);
      };
      if (waiting.size >= 40) flush();
      else if (!timer) timer = setTimeout(flush, 250);
    });
}

// next to each other on the wheel, or the relative major/minor
export const keysMix = (a, b) =>
  !!a && !!b && (a.n === b.n || (a.l === b.l && [1, 11].includes((a.n - b.n + 12) % 12)));
// within 6%, counting double and half time
export const tempoMix = (a, b) => !!a && !!b && [1, 2, 0.5].some(m => Math.abs((a * m) / b - 1) <= 0.06);
export const mixes = (a, b) => keysMix(a.cam, b.cam) && tempoMix(a.bpm, b.bpm);

// how far apart two songs are for a transition: steps round the wheel (a
// letter change counts one) plus tempo gap in 6% steps. 1 or less mixes cleanly
const tempoGap = (a, b) => Math.min(...[1, 2, 0.5].map(m => Math.abs((a * m) / b - 1)));
export function distance(a, b) {
  if (!a.cam || !b.cam || !a.bpm || !b.bpm) return Infinity;
  const d = Math.abs(a.cam.n - b.cam.n) % 12;
  return Math.min(d, 12 - d) + (a.cam.l !== b.cam.l) + tempoGap(a.bpm, b.bpm) / 0.06;
}

// worked out from the preview: said as "about"
export const label = f =>
  (f?.heard ? 'about ' : '') + [f?.cam?.code, f?.bpm && f.bpm + ' BPM'].filter(Boolean).join(', ');
