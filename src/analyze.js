// a playlist on its own: its sides, how it feels, when it's from, how well
// known it is and who's on it. each part is painted as soon as it's in, since
// looking up every song (not just the 40 a dig samples) takes a while

import { features } from './mix.js';
import { lookupTrack, sidesOf } from './engine.js';

// paint(a, part) is called as parts arrive: 'sides', 'artists', 'mood', 'years'
export async function analyze(pl, client, paint) {
  const a = { pl, songs: pl.tracks.map(t => ({ t, f: null, year: t.year || null })), done: 0 };

  const sides = sidesOf(pl, client).then(
    s => {
      a.sides = s;
      paint(a, 'sides');
    },
    () => {}
  );

  // the artists, and how many people listen to each (last.fm)
  const artists = (async () => {
    const count = new Map();
    for (const t of pl.tracks) if (t.artists[0]) count.set(t.artists[0], (count.get(t.artists[0]) || 0) + 1);
    a.artists = [...count].sort((x, y) => y[1] - x[1]).map(([name, n]) => ({ name, n, listeners: null }));
    await Promise.all(
      a.artists.slice(0, 150).map(async x => {
        const d = await client.lfm('artist.getinfo', { artist: x.name }).catch(() => null);
        x.listeners = +d?.artist?.stats?.listeners || null;
      })
    );
    paint(a, 'artists');
  })();

  // how each song feels (reccobeats, 40 songs a request), then its year
  // (deezer: one request a song by isrc, or a search for ones without)
  const songs = (async () => {
    const idOf = t => t.isrc || (t.uri || '').split(':')[2];
    const got = await features(client, pl.tracks.map(idOf).filter(Boolean)).catch(() => new Map());
    for (const s of a.songs) s.f = got.get(idOf(s.t)) || null;
    paint(a, 'mood');
    await Promise.all(
      a.songs.map(async s => {
        try {
          const isrc = s.t.isrc || s.f?.isrc;
          let d = s.t.dzId
            ? await client.dz('track/' + s.t.dzId, {}, true)
            : isrc
              ? await client.dz('track/isrc:' + isrc, {}, true)
              : null;
          if (!d?.id && s.t.artists[0]) {
            const info = await lookupTrack(client.low, s.t.artists[0], s.t.title);
            if (info?.deezerId) d = await client.dz('track/' + info.deezerId, {}, true);
          }
          if (!s.year && d?.release_date) s.year = +d.release_date.slice(0, 4) || null;
          if (d?.isrc) s.isrc = d.isrc;
          if (!s.f?.bpm && d?.bpm > 0) s.bpm = Math.round(d.bpm);
        } catch {}
        if (++a.done % 10 === 0 || a.done === a.songs.length) paint(a, 'years');
      })
    );
    // songs reccobeats couldn't place by spotify id, now that deezer gave an isrc
    const miss = a.songs.filter(s => !s.f && s.isrc);
    if (miss.length) {
      const g = await features(
        client,
        miss.map(s => s.isrc)
      ).catch(() => new Map());
      for (const s of miss) s.f = g.get(s.isrc) || null;
      paint(a, 'mood');
    }
  })();

  await Promise.all([sides, artists, songs]);
  return a;
}

const median = l => {
  const s = [...l].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : null;
};

// how it feels: each measure's middle, and the songs at either end
export const MOODS = [
  { k: 'energy', name: 'Energy', lo: 'calm', hi: 'intense', top: 'Most intense', bottom: 'Calmest' },
  {
    k: 'valence',
    name: 'Mood',
    lo: 'dark or sad',
    hi: 'bright or happy',
    top: 'Brightest',
    bottom: 'Saddest-sounding',
  },
  {
    k: 'dance',
    name: 'Dance',
    lo: 'hard to dance to',
    hi: 'danceable',
    top: 'Most danceable',
    bottom: 'Least danceable',
  },
  {
    k: 'acoustic',
    name: 'Acoustic',
    lo: 'electric or electronic',
    hi: 'acoustic',
    top: 'Most acoustic',
    bottom: null,
  },
];
export function moodOf(a) {
  const have = a.songs.filter(s => s.f && s.f.energy != null);
  if (have.length < 3) return null;
  return {
    n: have.length,
    rows: MOODS.map(m => {
      const v = have.map(s => s.f[m.k]).filter(x => x != null),
        sorted = [...have].sort((x, y) => y.f[m.k] - x.f[m.k]);
      return { ...m, mid: median(v), values: v, top1: sorted[0], bottom1: sorted.at(-1) };
    }),
  };
}

export function yearsOf(a) {
  const have = a.songs.filter(s => s.year > 1900);
  if (!have.length) return null;
  const dec = new Map();
  for (const s of have) {
    const d = Math.floor(s.year / 10) * 10;
    dec.set(d, (dec.get(d) || 0) + 1);
  }
  const byYear = [...have].sort((x, y) => x.year - y.year);
  return {
    n: have.length,
    decades: [...dec].sort((x, y) => x[0] - y[0]),
    oldest: byYear[0],
    newest: byYear.at(-1),
    mid: median(have.map(s => s.year)),
  };
}

// how known: the middle artist listener count, song by song (an artist with
// five songs counts five times), sorted into four bands, and the slider
// setting that aims there
export function knownOf(a) {
  const lis = new Map(a.artists?.filter(x => x.listeners).map(x => [x.name, x.listeners]) || []);
  const per = a.songs.map(s => lis.get(s.t.artists[0])).filter(Boolean);
  if (per.length < 3) return null;
  const bands = [
    { name: 'household names', min: 2e6 },
    { name: 'well known', min: 5e5 },
    { name: 'mid-sized', min: 5e4 },
    { name: 'deep cuts', min: 0 },
  ].map(b => ({ ...b, n: 0 }));
  for (const l of per) bands.find(b => l >= b.min).n++;
  const mid = median(per);
  // aimListeners(niche) = 10^(6.2 - 2.2 niche), turned around
  const niche = Math.max(0, Math.min(1, (6.2 - Math.log10(mid)) / 2.2));
  return { n: per.length, mid, bands, niche };
}
