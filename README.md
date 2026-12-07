# deepcut

a small windows app that digs up more songs for a playlist you're already making. paste a spotify playlist or album link (or lines of `artist – title`) and press **dig**.

## how it picks

1. it reads the track list from spotify's public embed page, so it needs no spotify login or developer app. this only works for public playlists, and the embed page may cap very long playlists at their first 100 or so tracks
2. for each artist on the playlist it asks last.fm for similar artists and their top tags, and asks deezer for related artists. for each song it asks last.fm for similar tracks
3. every candidate artist gets a score. it goes up with how many of your artists point to it and how strongly, with how well its last.fm tags match the playlist's tag profile (listed under **details**), and with what you've kept. the **known / obscure** slider sets the listener count it aims for, from about 1.6m listeners at **known** to about 10k at **obscure**, and artists score lower the further they are from it
4. each artist gets one song: one last.fm pairs with a song already on the playlist if there is one, otherwise one of its top tracks that isn't already on the playlist (with the slider near obscure it skips the most-played one)

5. lyrics, from lrclib.net (free, no key). each song's lyrics are matched against a small hand-written theme list in `src/themes.js` ("the body", "sin and faith", "machines"...) and against words that recur across the playlist. themes are weighted by how unusual they are in songs generally, so a playlist full of love songs only reads as one if it's unusually so. **details** lists the playlist's themes and recurring words, and each pick says which themes it shares. the **lyrics** checkbox turns this on or off, and **how much lyrics count** under details sets how much it reorders picks. it only reorders artists that already sound close; it never finds songs by lyrics alone. word matching is rough: pop songs about heartbreak can score about as well as industrial songs about flesh and machines

lrclib only allows a few requests a second, so lyrics are read after the list is already up, and kept in the app's storage so each song is only fetched once. if the lyric pass finishes late, a **re-sort by lyrics** button appears instead of the list moving on its own.

no ai model is involved; it's counting and weighting.

**keep** collects a song under **kept** and nudges similar-tagged picks up. **not this** drops the artist and nudges similar-tagged picks down. **another song** swaps in a different track by the same artist. the play button plays deezer's 30 second preview. kept songs export as a plain list or as spotify search links; there's no automatic adding to spotify, since that would need a spotify developer app and login.

kept and dismissed picks are remembered per playlist.

## setup

needs a free last.fm api key (https://www.last.fm/api/account/create). the app asks for it on first run and stores it in `%APPDATA%\com.kysariin.deepcut\config.json`. the key is added to requests in the rust side and only sent to last.fm.

```
npm install
npm run build        # src-tauri\target\release\deepcut.exe
npm run installer    # nsis installer
```

`node --env-file=<file with LASTFM_API_KEY> scripts/preview.mjs` serves the same ui in a normal browser on port 8791, with a small local proxy standing in for the rust fetcher.

## files

- `src/engine.js`: reading playlists, gathering candidates, ranking. no ui code, and every request goes through one `get(url)` function
- `src/index.html`: the ui
- `src-tauri/src/main.rs`: config, an `http_get` limited to spotify/last.fm/deezer, and opening links
