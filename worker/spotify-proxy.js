// cloudflare worker for the web version. reads a public spotify playlist or
// album embed page (which a browser can't fetch itself) and passes it back.
// only those pages, nothing else
export default {
  async fetch(req) {
    const cors = { 'access-control-allow-origin': '*' };
    const url = new URL(req.url).searchParams.get('url') || '';
    if (!/^https:\/\/open\.spotify\.com\/embed\/(playlist|album)\/[A-Za-z0-9]{10,}$/.test(url))
      return new Response('not allowed', { status: 403, headers: cors });
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, cf: { cacheTtl: 600 } });
    return new Response(await r.text(), { status: r.status, headers: { ...cors, 'content-type': 'text/html; charset=utf-8' } });
  },
};
