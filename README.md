# deepcut

a small windows app that finds more songs for a playlist you're making. paste a spotify playlist or album link (or lines of `artist – title`) and press **dig**.

## how it picks

uses last.fm, deezer and lrclib (lyrics). i'll explain the ranking here later.

## key + bpm

camelot key and bpm from reccobeats, so you can see what mixes into what. more on this later.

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
- web version?
