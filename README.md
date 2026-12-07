# deepcut

finds more songs for a playlist you're making. paste a spotify or deezer playlist link (or lines of `artist – title`) and press **dig**. runs as a small windows app or on the web: https://kysariin.github.io/deepcut/

## how it picks

uses last.fm, deezer and lrclib (lyrics). i'll explain the ranking here later.

## key + bpm

camelot key and bpm from reccobeats, so you can see what mixes into what. more on this later.

## your own words

type words into "lyrics about" and picks whose lyrics mention them go up. i'll write more about this.

## web version

the site is just `src/` on github pages. spotify links need `worker/spotify-proxy.js` deployed on cloudflare, with its address in `src/config.js`. until then the site takes deezer links and pasted lists. setup steps go here later.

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
- deploy the spotify proxy
