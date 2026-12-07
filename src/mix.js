// key and tempo, for mixing. reccobeats.com still serves the audio features
// spotify closed off (key, mode, tempo) and takes a spotify track id or an
// isrc. no key needed.

const RB = 'https://api.reccobeats.com/v1/audio-features?ids=';

// spotify key numbers (0 = C) and mode (1 = major) to the camelot wheel
export function camelot(key, mode) {
  if (key == null || key < 0) return null;
  const n = ((7 * key + (mode ? 8 : 5)) % 12) || 12;
  return { n, l: mode ? 'B' : 'A', code: n + (mode ? 'B' : 'A') };
}

const tidy = f => f && ({ cam: camelot(f.key, f.mode), bpm: f.tempo ? Math.round(f.tempo) : null, spotify: f.href || '' });

// ids -> Map(id -> {cam, bpm, spotify}); ids are spotify ids or isrcs
export async function features(client, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const d = await client.json(RB + chunk.join(','));
    for (const f of d?.content || []) {
      const t = tidy(f), sp = (f.href || '').split('/').pop();
      if (chunk.includes(sp)) out.set(sp, t);
      if (f.isrc && chunk.includes(f.isrc)) out.set(f.isrc, t);
    }
  }
  return out;
}

// next to each other on the wheel, or the relative major/minor
export const keysMix = (a, b) => !!a && !!b && (a.n === b.n || (a.l === b.l && [1, 11].includes((a.n - b.n + 12) % 12)));
// within 6%, counting double and half time
export const tempoMix = (a, b) => !!a && !!b && [1, 2, .5].some(m => Math.abs(a * m / b - 1) <= 0.06);
export const mixes = (a, b) => keysMix(a.cam, b.cam) && tempoMix(a.bpm, b.bpm);

// how far apart two songs are for a transition: steps round the wheel (a
// letter change counts one) plus tempo gap in 6% steps. 1 or less mixes cleanly
const tempoGap = (a, b) => Math.min(...[1, 2, .5].map(m => Math.abs(a * m / b - 1)));
export function distance(a, b) {
  if (!a.cam || !b.cam || !a.bpm || !b.bpm) return Infinity;
  const d = Math.abs(a.cam.n - b.cam.n) % 12;
  return Math.min(d, 12 - d) + (a.cam.l !== b.cam.l) + tempoGap(a.bpm, b.bpm) / 0.06;
}

export const label = f => [f?.cam?.code, f?.bpm && f.bpm + ' BPM'].filter(Boolean).join(', ');
