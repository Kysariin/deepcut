// how a playlist feels, in listeners' own words: the tags people put on its
// songs on last.fm ("melancholic", "night drive", "ethereal"), with genre
// names, places and filler left out. genres are on the playlist page already

import { norm, NOT_MUSIC } from './engine.js';

// tags that name a genre, a scene, a format or who's singing, not a feeling.
// genre words often end a tag ("shoegaze", "darkwave"), so those match anywhere
const GENRE_END = /(rock|pop|punk|metal|core|wave|gazer?|hop|step|house|techno|tronica|folk|jazz|soul|funk|goth|gothic|synth|noise|beats?|trap|drill|grind|doom|drone|tronic|bass|disco|dub|gospel|blues|grunge|emo|ska)\b/;
const GENRE = /\b(rap|trance|dnb|edm|electro\w*|indie|alternative|alt|country|r ?and ?b|rnb|reggae\w*|industrial|ebm|ambient|experimental|psych\w*|classical|soundtrack|score|singer|songwriter|spoken word|acoustic|instrumental|garage|lo ?fi|minimal|idm|breakbeat|jungle|grime|afro\w*|latin\w*|anime|game|cover|covers|live|remix\w*|band|duo|vocal\w*|rapper|producer|dj|underground|mainstream|classic|oldies|new|post|neo|proto|avant|art|chamber|baroque|orchestral|opera|choral|christian|worship|world|celtic|medieval|cabaret|musical|broadway|swing|lounge|bossa|samba|tango|salsa|cumbia|dancehall|downtempo|trip|chill ?out|club|dance|eurodance|italo|hardstyle|gabber|breaks|glitch|bit|chiptune|cyberpunk|kraut\w*|stoner|sludge|black|death|thrash|hardcore|screamo|math|midwest|twee|madchester|baggy|jangle|surf|rockabilly|motown|northern|ballad\w*|tagged|spotify|youtube|tiktok|viral|soundcloud|bandcamp|albums?|songs?|tracks?|single|ep|debut|favou?rites?|best|top|great|good|awesome|amazing|perfect|catchy|bangers?|loved?|love it|cool|nice|beautiful|check|seen|heard|my|i|me|own|playlist|radio|wishlist|to listen|female|male|girl|boy|women|men|sovietwave|phonk|hyperpop|nightcore|bubblegum|breakcore|jersey club|amapiano|reggaeton|kpop|jpop)\b/;
const PLACE = /\b(american|british|english|scottish|irish|welsh|german\w*|french|france|italian|italy|spanish|spain|swed\w*|norw\w*|danish|denmark|finn\w*|iceland\w*|dutch|belgi\w*|pol\w*|russia\w*|ukrain\w*|belarus\w*|soviet\w*|czech|greek|greece|turk\w*|japan\w*|korea\w*|chin\w*|brazil\w*|mexic\w*|argentin\w*|chile\w*|colombia\w*|canad\w*|australia\w*|kiwi|usa|uk|us|nyc|london|berlin|tokyo|manchester|seattle|la|california\w*|texas|detroit|chicago|portland|brooklyn|montreal|toronto|melbourne|paris|scandinavia\w*|nordic|europe\w*|asia\w*|africa\w*)\b/;

export const isVibe = (t, names = new Set()) => !!t && t.length > 2 && t.length < 26 && !/\d/.test(t) && !GENRE_END.test(t) && !GENRE.test(t) && !PLACE.test(t) && !NOT_MUSIC.test(t) && !names.has(t);

// pl.tracks -> { tags: [[tag, songs]], read, of }: the feelings its songs
// are tagged with, most common first. a song's own tags count fully, its
// artist's half (last.fm keeps about ten tags a song, mostly genres, so the
// artist's fill in)
const listOf = d => Array.isArray(d?.toptags?.tag) ? d.toptags.tag : d?.toptags?.tag ? [d.toptags.tag] : [];
export async function vibesOf(pl, client, { sample = 40 } = {}) {
  const ts = pl.tracks.filter(t => t.artists?.[0] && t.title);
  const step = Math.max(1, ts.length / sample), pick = [];
  for (let i = 0; i < ts.length && pick.length < sample; i += step) pick.push(ts[Math.floor(i)]);
  const names = new Set(ts.flatMap(t => t.artists.map(norm)));
  const score = new Map(), songs = new Map(); let read = 0;
  const artistTags = new Map();
  const ofArtist = a => { if (!artistTags.has(a)) artistTags.set(a, client.lfm('artist.gettoptags', { artist: a }).then(listOf, () => [])); return artistTags.get(a) };
  await Promise.all(pick.map(async t => {
    const [own, art] = await Promise.all([client.lfm('track.gettoptags', { artist: t.artists[0], track: t.title }).then(listOf, () => []), ofArtist(t.artists[0])]);
    if (!own.length && !art.length) return;
    read++;
    const mine = new Map();
    for (const [list, w] of [[own, 1], [art, 0.5]]) for (const x of list.slice(0, 20)) {
      const n = norm(x.name), c = Math.min(100, +x.count || 0) / 100;
      if (c < 0.02 || !isVibe(n, names)) continue;
      mine.set(n, Math.max(mine.get(n) || 0, w * Math.sqrt(c)));
    }
    for (const [n, v] of mine) { score.set(n, (score.get(n) || 0) + v); songs.set(n, (songs.get(n) || 0) + 1) }
  }));
  const min = read >= 10 ? 2 : 1;
  const tags = [...score].filter(([n]) => songs.get(n) >= min).sort((a, b) => b[1] - a[1]).map(([n]) => [n, songs.get(n)]);
  return { tags, read, of: pick.length };
}
