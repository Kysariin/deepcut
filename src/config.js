// for the web version only. spotify's playlist pages can't be read straight
// from a web page, so they go through a small proxy (worker/spotify-proxy.js).
// put its address here once it's deployed. leave it empty and spotify links
// just won't work on the web; deezer links and pasted lists still do
export const SPOTIFY_PROXY = '';
