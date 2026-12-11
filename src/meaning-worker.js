// runs the meaning model off the page, so reading lyrics doesn't freeze it.
// gets {id, texts}, answers {id, vecs} (one 384-number vector per text, unit
// length) or {id, error}

import * as ort from './vendor/ort.wasm.bundle.min.mjs';
import { makeTokenizer } from './bert.js';

const here = new URL('./', import.meta.url).href;
ort.env.wasm.wasmPaths = here + 'vendor/';
ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which github pages doesn't give

let loading;
const load = () =>
  (loading ??= (async () => {
    const [vocab, session] = await Promise.all([
      fetch(here + 'models/minilm/vocab.txt').then(r => {
        if (!r.ok) throw new Error('no vocab');
        return r.text();
      }),
      ort.InferenceSession.create(here + 'models/minilm/model_quantized.onnx', {
        executionProviders: ['wasm'],
      }),
    ]);
    return { tok: makeTokenizer(vocab), session };
  })());

// mean of the word vectors (padding left out), scaled to length 1
async function embed(texts) {
  const { tok, session } = await load();
  const ids = texts.map(t => tok(t, 128)),
    L = Math.max(...ids.map(x => x.length)),
    B = ids.length;
  const inp = new BigInt64Array(B * L),
    mask = new BigInt64Array(B * L),
    type = new BigInt64Array(B * L);
  ids.forEach((row, b) =>
    row.forEach((id, i) => {
      inp[b * L + i] = BigInt(id);
      mask[b * L + i] = 1n;
    })
  );
  const feeds = {
    input_ids: new ort.Tensor('int64', inp, [B, L]),
    attention_mask: new ort.Tensor('int64', mask, [B, L]),
  };
  if (session.inputNames.includes('token_type_ids'))
    feeds.token_type_ids = new ort.Tensor('int64', type, [B, L]);
  const out = await session.run(feeds);
  const h = out.last_hidden_state || out[session.outputNames[0]],
    D = h.dims[2],
    data = h.data;
  return ids.map((row, b) => {
    const v = new Float32Array(D);
    for (let i = 0; i < row.length; i++) for (let d = 0; d < D; d++) v[d] += data[(b * L + i) * D + d];
    let n = 0;
    for (let d = 0; d < D; d++) n += v[d] * v[d];
    n = Math.sqrt(n) || 1;
    for (let d = 0; d < D; d++) v[d] /= n;
    return v;
  });
}

// one batch at a time, in order
let chain = Promise.resolve();
self.onmessage = ({ data: { id, texts } }) => {
  chain = chain.then(async () => {
    try {
      const vecs = await embed(texts);
      self.postMessage(
        { id, vecs },
        vecs.map(v => v.buffer)
      );
    } catch (e) {
      self.postMessage({ id, error: String(e?.message || e) });
    }
  });
};
