# deepcut

finds more songs for a playlist you're making. paste a spotify or deezer playlist link, or start from genres (`darkwave, post-punk`) and a vibe in your own words (`driving home at 2am after a breakup`), with a song or two if you like, and press **find songs**. the vibe is read on your device by the same small model that reads lyrics: it picks the closest mood, moment and genre words (heartbroken, driving) and digs from those. runs as a small windows app or on the web: https://kysariin.github.io/deepcut/

## things to try

- `darkwave, cyberpunk`
- `rainy day, melancholy`
- `post-punk` with joy division – disorder as a song to steer by
- `dream pop` with lyrics about `ocean, summer, dreams`
- `shoegaze` with the slider pushed to obscure
- `house, disco`, keep a few, then order for mixing

## how it picks

uses last.fm, deezer, lrclib and lyrics.ovh (lyrics). i'll explain the ranking here later.

## key + bpm

camelot key and bpm from reccobeats, so you can see what mixes into what. songs reccobeats doesn't know get worked out from deezer's 30-second preview, right here (`src/listen.js`), and show as "about 8B, 125 BPM". checked against reccobeats on 33 songs: the tempo matched on 23 and was half or double on 7 more, and the key matched on about half and was one step off on the camelot wheel for most of the rest. spotify doesn't offer key or tempo to apps like this anymore. picks can be ordered by how they mix with your playlist, by tempo or by key. kept songs can be put in a set order (smoothest, build up, wind down) or moved around by hand. more on this later.

## your own words

type words into "lyrics about" and picks whose lyrics mention them go up. a word counts if the lyrics use it or if a part of them means something close ("ocean" finds "sailing to the sea"), and the row quotes that line.

## lyrics by meaning

lyrics are compared by meaning, not word lists. a small language model ([all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), 23 mb, in `src/models/`) runs on your device through onnx runtime (`src/vendor/`), so nothing gets sent anywhere and there's no key. each song's lyrics become a vector once and are saved. a pick's lyrics are scored against the playlist's as a whole, and each row says which song on the playlist they're closest to. themes on the playlist page come from matching lyrics against short descriptions in `src/meaning.js`, ranked by how much more the playlist is about each one than ordinary songs are (measured on 417 songs across 30 genres), so love and sadness don't win every time. if the model can't load, the old word lists in `src/themes.js` take over.

the mood line under a playlist's name ("melancholic, dreamy") comes from the tags people put on its songs on last.fm, but only tags that name a mood count, from a fixed list of about 45 (`src/vibes.js`). "sad" and "melancholy" both count as melancholic, and tags like "night drive" or "rainy day" go on a separate "for" line. last.fm keeps about ten tags a song, mostly genres, so when listeners tag fewer than two moods, the line fills in with the moods its genres usually carry (darkwave: dark, cold, brooding), and the playlist page says so.

## web version

the site is just `src/` on github pages. spotify links there need you to log in with spotify, and spotify only shares playlists you own or collaborate on. deezer links and pasted lists work for anyone.

## library

every dig is in the library: down the left on a wide window, its own tab on a phone. search it by name, by what you started from, or by a song you kept. opening a dig from it shows the same picks in the same order, straight away and without asking anyone again (they're kept on the device for 60 days; digging it again from the form fetches fresh ones). starting another dig, or opening one, while one is still loading drops the one that was loading. logged in to spotify, the library (with kept songs and settings) is the same on every device: the worker asks spotify whose login it is and keeps that account's library in cloudflare kv, under a hash of the account id.

## saving to spotify

kept songs can be saved as a new spotify playlist, or added to the one you're digging from. needs a spotify app client id in `src/config.js`. setup steps go here later.

## setup

needs a free last.fm api key (https://www.last.fm/api/account/create). the app asks for it on first run.

```
npm install
npm run dev
npm run build        # src-tauri\target\release\deepcut.exe
```

## todo

- explain the ranking properly
- screenshots
