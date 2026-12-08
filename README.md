# deepcut

finds more songs for a playlist you're making. paste a spotify or deezer playlist link, or start from genres and vibes (`darkwave, rainy day`) with a song or two as `artist – title`, and press **dig**. runs as a small windows app or on the web: https://kysariin.github.io/deepcut/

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

camelot key and bpm from reccobeats, so you can see what mixes into what. picks can be ordered by how they mix with your playlist, by tempo or by key. kept songs can be put in a set order (smoothest, build up, wind down) or moved around by hand. more on this later.

## your own words

type words into "lyrics about" and picks whose lyrics mention them go up. i'll write more about this.

## web version

the site is just `src/` on github pages. spotify links there need you to log in with spotify, and spotify only shares playlists you own or collaborate on. deezer links and pasted lists work for anyone.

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
