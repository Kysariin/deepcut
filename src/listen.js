// tempo and key from a song's 30-second preview, worked out on this device,
// for songs reccobeats doesn't know. tempo from how regularly the sound
// changes (where the beats land), key from which notes ring out most, matched
// against how often each note shows up in major and minor keys. an estimate:
// it can land on half or double the tempo, or on a closely related key

import { camelot } from './mix.js';
import { cacheGet, cacheSet } from './cache.js';

const SR = 22050;

// in-place fft on re/im arrays (length a power of two)
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len,
      wr = Math.cos(a),
      wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const k = i + j,
          l = k + len / 2;
        const tr = re[l] * cr - im[l] * ci,
          ti = re[l] * ci + im[l] * cr;
        re[l] = re[k] - tr;
        im[l] = im[k] - ti;
        re[k] += tr;
        im[k] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}
const hann = n => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

// magnitude spectra of overlapping windows
function frames(x, size, hop, each) {
  const w = hann(size),
    re = new Float32Array(size),
    im = new Float32Array(size),
    mag = new Float32Array(size / 2);
  for (let s = 0; s + size <= x.length; s += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = x[s + i] * w[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    each(mag);
  }
}

export function tempoOf(x) {
  const size = 1024,
    hop = 256,
    fps = SR / hop;
  // spectral flux: how much louder each frequency got since the last window
  const env = [];
  let prev = null;
  frames(x, size, hop, mag => {
    const cur = Float32Array.from(mag, m => Math.log1p(100 * m));
    let f = 0;
    if (prev)
      for (let k = 1; k < cur.length; k++) {
        const d = cur[k] - prev[k];
        if (d > 0) f += d;
      }
    env.push(f);
    prev = cur;
  });
  // minus its local average, so only the jumps are left
  const n = env.length,
    o = new Float32Array(n),
    W = 16;
  for (let i = 0; i < n; i++) {
    let s = 0,
      c = 0;
    for (let j = Math.max(0, i - W); j < Math.min(n, i + W); j++) {
      s += env[j];
      c++;
    }
    o[i] = Math.max(0, env[i] - s / c);
  }
  // how well the jumps line up with themselves at each beat length, leaning
  // toward 120 bpm, with half and double the length counting too
  const ac = lag => {
    let s = 0;
    for (let i = lag; i < n; i++) s += o[i] * o[i - lag];
    return s / (n - lag);
  };
  const lo = Math.floor((fps * 60) / 200),
    hi = Math.ceil((fps * 60) / 60);
  const A = new Float32Array(2 * hi + 2);
  for (let l = 1; l < A.length; l++) A[l] = ac(l);
  let best = 0,
    bl = 0;
  for (let l = lo; l <= hi; l++) {
    const bpm = (60 * fps) / l,
      prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const sc = (A[l] + 0.5 * A[2 * l] + 0.25 * (A[Math.round(l / 2)] || 0)) * prior;
    if (sc > best) {
      best = sc;
      bl = l;
    }
  }
  if (!bl) return null;
  // between whole windows: fit a curve through the peak and its neighbours
  const a = A[bl - 1],
    b = A[bl],
    c = A[bl + 1],
    d = a - 2 * b + c,
    off = d ? (0.5 * (a - c)) / d : 0;
  return Math.round((60 * fps) / (bl + Math.max(-0.5, Math.min(0.5, off))));
}

// how often each note (C first) turns up in major and minor keys (Temperley)
const MAJOR = [5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4];
const MINOR = [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4];
const corr = (a, b) => {
  const ma = a.reduce((s, x) => s + x, 0) / 12,
    mb = b.reduce((s, x) => s + x, 0) / 12;
  let t = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < 12; i++) {
    t += (a[i] - ma) * (b[i] - mb);
    x += (a[i] - ma) ** 2;
    y += (b[i] - mb) ** 2;
  }
  return t / Math.sqrt(x * y || 1);
};
export function keyOf(x) {
  const size = 8192,
    chroma = new Float32Array(12);
  const pcOf = new Int8Array(size / 2).fill(-1);
  for (let k = 1; k < size / 2; k++) {
    const f = (k * SR) / size;
    if (f >= 55 && f <= 1800) pcOf[k] = (((Math.round(12 * Math.log2(f / 440)) + 69) % 12) + 12) % 12;
  }
  frames(x, size, 4096, mag => {
    const c = new Float32Array(12);
    for (let k = 1; k < mag.length; k++) if (pcOf[k] >= 0) c[pcOf[k]] += mag[k] * mag[k];
    const m = Math.max(...c);
    if (m > 0) for (let i = 0; i < 12; i++) chroma[i] += Math.sqrt(c[i] / m);
  });
  let best = -2,
    key = 0,
    mode = 1;
  for (let k = 0; k < 12; k++)
    for (const [md, prof] of [
      [1, MAJOR],
      [0, MINOR],
    ]) {
      const r = corr(
        Array.from(chroma),
        prof.map((_, i) => prof[(i - k + 12) % 12])
      );
      if (r > best) {
        best = r;
        key = k;
        mode = md;
      }
    }
  return { key, mode, sure: best };
}

// an mp3 preview -> { bpm, key, mode } (spotify's numbering: key 0 = C,
// mode 1 = major), or null if it can't be fetched or decoded
export async function listen(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    const ctx = new OfflineAudioContext(1, SR, SR);
    const a = await ctx.decodeAudioData(buf);
    let x = a.getChannelData(0);
    if (a.numberOfChannels > 1) {
      const y = a.getChannelData(1);
      x = Float32Array.from(x, (v, i) => (v + y[i]) / 2);
    }
    if (x.length < SR * 8) return null;
    const k = keyOf(x);
    return { bpm: tempoOf(x), key: k.key, mode: k.mode };
  } catch {
    return null;
  }
}

// a deezer song -> { cam, bpm, heard: true } from its preview, saved for
// months; one at a time, since decoding and listening take a moment.
// get(url) is the app's raw fetch (deezer's preview links expire, so the
// song is asked for fresh each time)
let line = Promise.resolve();
export function heard(get, deezerId) {
  if (!deezerId) return Promise.resolve(null);
  const key = 'heard1:' + deezerId;
  return cacheGet(key).then(v =>
    v !== undefined
      ? v
      : (line = line
          .then(async () => {
            const t = await get(`https://api.deezer.com/track/${deezerId}?fresh=${Date.now()}`)
              .then(JSON.parse)
              .catch(() => null);
            const r = t?.preview ? await listen(t.preview) : null;
            const out = r ? { cam: camelot(r.key, r.mode), bpm: r.bpm, heard: true } : null;
            // a song with no preview stays unknown for a week, then is tried again
            if (out || t) cacheSet(key, out, out ? 180 * 864e5 : 7 * 864e5);
            return out;
          })
          .catch(() => null))
  );
}
