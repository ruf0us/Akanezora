import { unzipSync } from 'fflate';
const r = await fetch('https://www.aozora.gr.jp/cards/000009/files/8_ruby_31219.zip', { headers: { 'user-agent': 'akanezora-probe' } });
const buf = new Uint8Array(await r.arrayBuffer());
console.log('zip', r.status, buf.length, 'ACAO', r.headers.get('access-control-allow-origin'));
const files = unzipSync(buf);
for (const [name, data] of Object.entries(files)) console.log(name, data.length);
// official HTML for same work? card page has XHTML? (maybe not listed via *.html anchor). Check card8 for html link
const card = await (await fetch('https://www.aozora.gr.jp/cards/000009/card8.html')).text();
console.log('card links', [...new Set([...card.matchAll(/href="([^"]+)"/g)].map(m => m[1]))].filter(h => h.includes('files/') || h.includes('fig')));
// try likely image URLs
for (const u of [
  'https://www.aozora.gr.jp/cards/000009/files/fig8_01.png',
  'https://www.aozora.gr.jp/cards/000009/files/img/fig8_01.png',
  'https://www.aozora.gr.jp/cards/000009/files/8_ruby_31219/fig8_01.png',
]) {
  const ir = await fetch(u, { method: 'HEAD' });
  console.log(u, ir.status, ir.headers.get('content-type'));
}
