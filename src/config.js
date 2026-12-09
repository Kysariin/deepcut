// spotify app client id (developer.spotify.com/dashboard). it isn't a secret.
// redirect uris to add there: https://kysariin.github.io/deepcut/,
// http://127.0.0.1:8791/ and http://127.0.0.1:8793/callback
export const SPOTIFY_CLIENT_ID = 'f975b30fa7a545b0a83b4817b205326f';

// a last.fm key for the web version, so visitors don't have to paste one.
// anything here is readable by anyone who opens the site. empty means the
// site asks each visitor for their own
export const LASTFM_KEY = '';

// deepcut's shared cache (worker/), a cloudflare worker in front of last.fm,
// deezer, reccobeats and the lyrics sites. the web version asks it first, so a
// genre someone already dug comes back quickly, and goes direct if it's down.
// empty means always direct
export const CACHE_URL = 'https://deepcut-cache.kysariin.workers.dev/';
