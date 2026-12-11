// the tokenizer for the meaning model (all-MiniLM-L6-v2, a lowercase bert
// vocabulary): text -> word pieces -> ids. it's what the model was trained
// with, written out here so the app doesn't need a 2 MB library for it

const isPunct = c => /[\p{P}\p{S}]/u.test(c) || /[!-\/:-@\[-`{-~]/.test(c);
const isCjk = cp =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

export function makeTokenizer(vocabText) {
  const list = vocabText.split('\n'),
    vocab = new Map(list.map((w, i) => [w, i]));
  const UNK = vocab.get('[UNK]'),
    CLS = vocab.get('[CLS]'),
    SEP = vocab.get('[SEP]');

  // lowercase, accents off, control characters out, spaces around chinese
  // characters and punctuation, then split on spaces
  function words(text) {
    let s = '';
    for (const ch of String(text || '')) {
      const cp = ch.codePointAt(0);
      if (cp === 0 || cp === 0xfffd || (/\p{Cc}|\p{Cf}/u.test(ch) && !/\s/.test(ch))) continue;
      s += isCjk(cp) ? ` ${ch} ` : /\s/.test(ch) ? ' ' : ch;
    }
    s = s
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{Mn}/gu, '');
    const out = [];
    for (const w of s.split(' ')) {
      if (!w) continue;
      let cur = '';
      for (const ch of w) {
        if (isPunct(ch)) {
          if (cur) out.push(cur);
          out.push(ch);
          cur = '';
        } else cur += ch;
      }
      if (cur) out.push(cur);
    }
    return out;
  }

  // longest piece first, the rest of the word continues with "##"
  function pieces(word) {
    if ([...word].length > 100) return [UNK];
    const ids = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length,
        id;
      while (start < end) {
        const sub = (start ? '##' : '') + word.slice(start, end);
        if (vocab.has(sub)) {
          id = vocab.get(sub);
          break;
        }
        end--;
      }
      if (id === undefined) return [UNK];
      ids.push(id);
      start = end;
    }
    return ids;
  }

  // [CLS] pieces [SEP], at most max ids
  return (text, max = 128) => {
    const ids = [CLS];
    for (const w of words(text)) {
      for (const id of pieces(w)) {
        if (ids.length >= max - 1) break;
        ids.push(id);
      }
      if (ids.length >= max - 1) break;
    }
    ids.push(SEP);
    return ids;
  };
}
