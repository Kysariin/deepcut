# deepcut

a small windows app that finds more songs for a playlist you're making. paste a spotify playlist or album link (or lines of `artist – title`) and press **dig**.

briefly: it reads the track list, asks last.fm and deezer which artists sound close, and ranks them by how many of your artists point to them, how well their tags match, and how obscure you want to go. lyrics from lrclib.net can nudge the order. i'll explain this properly later.

## setup

needs a free last.fm api key (https://www.last.fm/api/account/create). the app asks for it on first run.

```
npm install
npm run dev
npm run build        # src-tauri\target\release\deepcut.exe
```
