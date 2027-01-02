import { makeOnce } from '../once.js';

/** The player for music at home: what is on each speaker, its picture, and its buttons. All of it is in src/music.js. */
function make({ db, config }) {
  const { music } = makeOnce({ db, config });
  async function art(req, res, url) {
    const { type, body, same } = await music.art(url.searchParams.get('on'), url.searchParams.get('v'));
    res.writeHead(200, { 'content-type': type, 'content-length': body.length, 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'cache-control': same ? 'private, max-age=86400' : 'no-store' }); res.end(body);
  }
  return { api: { 'GET /api/music': () => music.now(), 'POST /api/music/do': (b) => music.control(b) }, raw: { 'GET /api/music/art': art } };
}
export default { name: 'music', css: true, make };
