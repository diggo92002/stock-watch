// 讓同一個 Wi-Fi 的手機試用：node scripts/try-on-phone.mjs，按 Ctrl+C 結束
// 只提供網頁需要的檔案，其他一律 404；只在 Wi-Fi 位址開放，不對外網
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';

const FILES = { '/': 'index.html', '/index.html': 'index.html', '/sw.js': 'sw.js', '/icon-180.png': 'icon-180.png', '/data/stocks.json': 'data/stocks.json', '/data/dividends.json': 'data/dividends.json', '/data/etf.json': 'data/etf.json' };
const TYPE = { png: 'image/png', html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8' };
const ip = process.argv[2] || Object.entries(networkInterfaces()).filter(([n]) => /wi-?fi|無線/i.test(n)).flatMap(([, l]) => l).find(x => x.family === 'IPv4' && !x.internal)?.address;
if (!ip) { console.error('找不到 Wi-Fi 位址，請在後面加上這台電腦的區網 IP'); process.exit(1); }

createServer(async (req, res) => {
  const f = FILES[req.url.split('?')[0]];
  if (!f || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404); return res.end(); }
  const body = await readFile(new URL('../' + f, import.meta.url));
  res.writeHead(200, { 'Content-Type': TYPE[f.split('.').at(-1)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}).listen(5191, ip, () => console.log(`手機打開 http://${ip}:5191/`)).on('error', e => { console.error('開不起來：' + e.message); process.exit(1); });
