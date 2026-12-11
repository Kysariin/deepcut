// browser preview without tauri: serves src/ and stands in for the rust
// http_get command. LASTFM_API_KEY must be set in the environment.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const key = process.env.LASTFM_API_KEY || '';
const HOSTS = [
  'ws.audioscrobbler.com',
  'api.deezer.com',
  'open.spotify.com',
  'lrclib.net',
  'api.reccobeats.com',
  'api.lyrics.ovh',
  'music.apple.com',
];
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};
const root = new URL('../src/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');

createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/status') return res.end(JSON.stringify({ has_key: !!key }));
    if (u.pathname === '/get') {
      const t = new URL(u.searchParams.get('url'));
      if (t.protocol !== 'https:' || !HOSTS.includes(t.host)) {
        res.writeHead(403);
        return res.end('not allowed');
      }
      if (t.host === 'ws.audioscrobbler.com') {
        t.searchParams.set('api_key', key);
        t.searchParams.set('format', 'json');
      }
      const r = await fetch(t, { headers: { 'user-agent': 'Mozilla/5.0 deepcut/0.1' } });
      if (!r.ok) console.log(r.status, t.host, t.search.slice(0, 80));
      res.writeHead(r.status);
      return res.end(await r.text());
    }
    const p = normalize(join(root, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname)));
    if (!p.startsWith(normalize(root))) {
      res.writeHead(403);
      return res.end();
    }
    const body = await readFile(p);
    res.writeHead(200, {
      'content-type': TYPES[extname(p)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(body);
  } catch (e) {
    console.log('fail', u.searchParams.get('url')?.slice(0, 90), e.cause?.code || e.message);
    res.writeHead(500);
    res.end(String(e.message || e));
  }
}).listen(process.env.PORT || 8791, () =>
  console.log('deepcut preview on http://localhost:' + (process.env.PORT || 8791))
);
