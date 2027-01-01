// 每天整理一次公開資料，產生 data/stocks.json、data/dividends.json、data/etf.json
// 執行：node scripts/build-data.mjs
// 任何一個來源失敗或資料明顯不完整，就不寫檔並以錯誤結束，網頁繼續用上一次的資料。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { addDays, frequency, isoDate, mergeDividends, nextGuess, positive, rocDate, splitPair } from './rules.mjs';

const OUT = new URL(process.env.OUT_DIR ? `file:///${process.env.OUT_DIR.replace(/\\/g, '/').replace(/\/?$/, '/')}` : '../data/', import.meta.url);
const TWSE = process.env.TWSE_BASE || 'https://www.twse.com.tw/rwd/zh/';
const TPEX = process.env.TPEX_BASE || 'https://www.tpex.org.tw/';
const ISIN = process.env.ISIN_BASE || 'https://isin.twse.com.tw/isin/';
const WAIT = process.env.RETRY_MS ? +process.env.RETRY_MS : 5000;

const taipei = (o = {}) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', dateStyle: 'short', ...o }).format(new Date());
const today = taipei(), year = +today.slice(0, 4), years = [year - 2, year - 1, year];

async function get(name, url, parse, charset = 'utf-8') {
  let error;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, WAIT * i));
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return parse(new TextDecoder(charset).decode(await res.arrayBuffer()));
    } catch (e) { error = e; }
  }
  throw new Error(`${name}：${error.message}`);
}

// 依欄位名稱取值，來源改版（欄位不見）時直接報錯，不會默默抓錯欄
function picker(fields, names) {
  const at = names.map(n => fields.findIndex(f => String(f).includes(n)));
  const miss = names.filter((_, i) => at[i] < 0);
  if (miss.length) throw new Error('欄位改版，找不到 ' + miss.join('、'));
  return row => at.map(i => row[i]);
}
const list = (x, min) => { if (!Array.isArray(x) || x.length < min) throw new Error(`資料筆數不足（${x?.length ?? 0}）`); return x; };
const CODE = /^[0-9A-Z]{4,7}$/;
const csvRow = line => [...line.matchAll(/"([^"]*)"|([^,]+)/g)].map(m => (m[1] ?? m[2]).trim());

/* ---- 來源 ---- */
const sources = {
  twseDay: () => get('證交所收盤', TWSE + 'afterTrading/STOCK_DAY_ALL?response=json', t => {
    const rows = list(t.trim().split(/\r?\n/).map(csvRow), 800), pick = picker(rows[0], ['日期', '證券代號', '證券名稱', '收盤價']);
    return rows.slice(1).map(pick).map(([d, c, n, p]) => ({ c, n, d: rocDate(d), p: positive(p), m: 'twse' }));
  }),
  tpexDay: () => get('櫃買收盤', TPEX + 'openapi/v1/tpex_mainboard_quotes', t =>
    list(JSON.parse(t), 500).map(x => ({ c: x.SecuritiesCompanyCode.trim(), n: x.CompanyName.trim(), d: rocDate(x.Date), p: positive(x.Close), m: 'tpex' }))),
  etfList: () => get('證交所 ETF 名單', TWSE + 'ETF/list?response=json', t => {
    const j = JSON.parse(t), pick = picker(j.fields, ['證券代號', '證券簡稱', '上市日期']);
    const rows = list(j.data, 100).map(pick).flatMap(([c, n, l]) => splitPair(c, n).map((x, i) => ({ ...x, l: isoDate(String(l).split(/<br\s*\/?>/i)[i] ?? l) }))), odd = rows.filter(x => !CODE.test(x.c));
    if (odd.length) throw new Error('看不懂的代號 ' + odd.map(x => x.c).join('、'));
    return rows;
  }),
  etfDiv: () => get('證交所 ETF 配息', `${TWSE}ETF/etfDiv?response=json&startDate=${years[0]}0101&endDate=${year + 1}1231`, t => {
    const j = JSON.parse(t), pick = picker(j.fields, ['證券代號', '除息交易日', '發放日', '分配金額']);
    return list(j.data, 100).map(pick).flatMap(([c, d, pay, v]) => splitPair(c, c).map(x => ({ c: x.c, d: rocDate(d), pay: rocDate(pay), v: positive(v) }))).filter(x => x.d);
  }),
  // 未來的除權息預告；只有「息」或「權息」才有現金股利
  twseNotice: () => get('證交所除息預告', TWSE + 'exRight/TWT48U?response=json', t => {
    const j = JSON.parse(t), pick = picker(j.fields, ['除權除息日期', '股票代號', '除權息', '現金股利']), kind = j.fields.indexOf('除權息');
    return list(j.data, 0).filter(r => String(r[kind]).includes('息')).map(pick).map(([d, c, , v]) => ({ c: c.trim(), d: rocDate(d), v: positive(v) })).filter(x => x.d);
  }),
  tpexNotice: () => get('櫃買除息預告', TPEX + 'openapi/v1/tpex_exright_prepost', t =>
    list(JSON.parse(t), 0).filter(x => x.ExRrightsExDividend.includes('息')).map(x => ({ c: x.SecuritiesCompanyCode.trim(), d: rocDate(x.ExRrightsExDividendDate), v: positive(x.CashDividend) })).filter(x => x.d)),
};
// 上櫃 ETF 的上櫃日期，只用來標「未滿一年」；抓不到就沿用上一次的，不擋其他資料
const tpexListed = () => get('上櫃日期', ISIN + 'C_public.jsp?strMode=4', t =>
  list([...t.matchAll(/<td[^>]*>(00[0-9A-Z]{2,5})[\s\u3000][^<]*<\/td>\s*<td[^>]*>[^<]*<\/td>\s*<td[^>]*>(\d{4}\/\d\d\/\d\d)</g)], 50).map(m => [m[1], isoDate(m[2])]), 'big5');
// 除權息結果一次查一年。今年剛開始時可能還沒有資料，所以只有往年要求筆數
const twseResult = y => get(`證交所除權息 ${y}`, `${TWSE}exRight/TWT49U?response=json&startDate=${y}0101&endDate=${y}1231`, t => {
  const j = JSON.parse(t);
  if (y === year && !j.data?.length) return [];
  const pick = picker(j.fields, ['資料日期', '股票代號', '除權息前收盤價', '權值+息值', '權/息']);
  // 「權息」同一天發生時，來源只給權值加息值的合計，分不出現金股利，所以留空
  return list(j.data, y === year ? 0 : 500).map(pick).filter(r => String(r[4]).includes('息'))
    .map(([d, c, p, v, k]) => ({ c: c.trim(), d: rocDate(d), p: positive(p), v: k.trim() === '息' ? positive(v) : null })).filter(x => x.d);
});
const tpexResult = y => get(`櫃買除權息 ${y}`, `${TPEX}www/zh-tw/bulletin/exDailyQ?startDate=${y}/01/01&endDate=${y}/12/31&response=json`, t => {
  const b = JSON.parse(t).tables?.[0];
  if (y === year && !b?.data?.length) return [];
  const pick = picker(b.fields, ['除權息日期', '代號', '除權息前收盤價', '現金股利', '權/息']);
  return list(b.data, y === year ? 0 : 500).map(pick).filter(r => String(r[4]).includes('息'))
    .map(([d, c, p, v]) => ({ c: c.trim(), d: rocDate(d), p: positive(p), v: positive(v) })).filter(x => x.d);
});

/* ---- 整理 ---- */
async function old(name) { try { return JSON.parse(await readFile(new URL(name, OUT), 'utf8')); } catch { return null; } }

async function main() {
  const names = Object.keys(sources), otc = tpexListed().catch(e => { console.warn('上櫃日期抓不到，沿用上一次的：' + e.message); return []; });
  const jobs = await Promise.allSettled([...names.map(n => sources[n]()), ...years.map(twseResult), ...years.map(tpexResult)]);
  const bad = jobs.filter(j => j.status === 'rejected').map(j => j.reason.message);
  if (bad.length) throw new Error('來源失敗，沿用上一次的資料\n  ' + bad.join('\n  '));
  const all = jobs.map(j => j.value), S = Object.fromEntries(names.map((n, i) => [n, all[i]]));
  const results = all.slice(names.length).flat(), before = { stocks: await old('stocks.json'), dividends: await old('dividends.json') };

  const stocks = {};
  for (const x of [...S.twseDay, ...S.tpexDay]) if (CODE.test(x.c)) stocks[x.c] = { n: x.n, m: x.m, p: x.p, d: x.p ? x.d : '' };
  // 上市 ETF 用官方名單；上櫃 ETF 沒有獨立名單，代號都是 00 開頭
  const etfs = new Map(S.etfList.map(x => [x.c, x.n]));
  S.etfList.forEach(x => { stocks[x.c] ??= { n: x.n, m: 'twse', p: null, d: '' }; });
  S.tpexDay.filter(x => /^00\d{2,4}[A-Z]?$/.test(x.c)).forEach(x => etfs.set(x.c, x.n));
  for (const c of etfs.keys()) stocks[c].e = 1;

  const listed = new Map([...((await old('etf.json'))?.rows || []).map(x => [x.c, x.l]), ...await otc, ...S.etfList.map(x => [x.c, x.l])].filter(x => x[1]));

  const group = rows => { const m = new Map(); rows.forEach(({ c, ...x }) => m.set(c, [...(m.get(c) || []), x])); return m; };
  const done = group(results), told = group([...S.twseNotice, ...S.tpexNotice, ...S.etfDiv]);
  // 發行公司公告過的現金股利先留著：權息同一天的，除息後來源就分不出來了
  const saved = before.dividends?.rows || {};
  const from = addDays(today, -400), rows = {}, kinds = {}, next = {}, etf = [];
  for (const c of Object.keys(stocks).sort()) {
    const merged = mergeDividends(done.get(c) || [], told.get(c) || [], today);
    for (const x of merged) if (x.v == null) x.v = saved[c]?.find(o => o[0] === x.d)?.[1] ?? null;
    const keep = merged.filter(x => x.d >= from);
    // [除息日, 每股股利, 發放日, 除息前收盤價]；沒有的資料是 null 或空字串
    if (keep.length) rows[c] = keep.map(x => [x.d, x.v ?? null, x.pay || '', x.p ?? null]);
    const f = frequency(merged.map(x => x.d), today);
    if (keep.length) kinds[c] = f.kind;
    // 已經有公告的不推估
    const g = keep.length && !merged.some(x => x.d >= today) && nextGuess(merged, f.kind, today);
    if (g) next[c] = [g.d, g.v];
    if (!etfs.has(c)) continue;
    const past = merged.filter(x => x.d <= today).at(-1);
    etf.push({ c, n: stocks[c].n, m: stocks[c].m, k: f.kind, q: f.cycle, g: f.guess ? 1 : 0, d: past?.d || '', v: past?.v ?? null, l: listed.get(c) || '' });
  }

  const count = { stocks: Object.keys(stocks).length, dividends: Object.keys(rows).length };
  for (const [k, n] of Object.entries(count)) {
    const had = k === 'stocks' ? Object.keys(before.stocks?.rows || {}).length : Object.keys(before.dividends?.rows || {}).length;
    if (n < had * 0.9) throw new Error(`${k} 從 ${had} 檔變成 ${n} 檔，少太多，沿用上一次的資料`);
  }

  const updated = taipei({ timeStyle: 'short' }), close = [...S.twseDay, ...S.tpexDay].map(x => x.d).sort().at(-1);
  await mkdir(OUT, { recursive: true });
  const files = { 'stocks.json': { updated, close, rows: stocks }, 'dividends.json': { updated, rows, kinds, next }, 'etf.json': { updated, rows: etf } };
  // 先全部寫成暫存檔再換名，中途中斷不會留下壞檔
  for (const [f, v] of Object.entries(files)) await writeFile(new URL(f + '.tmp', OUT), JSON.stringify(v), 'utf8');
  for (const f of Object.keys(files)) await rename(new URL(f + '.tmp', OUT), new URL(f, OUT));
  console.log(`完成 ${updated}｜收盤 ${close}｜股票 ${count.stocks}｜有配息 ${count.dividends}｜ETF ${etf.length}`);
}
main().catch(e => { console.error('失敗：' + e.message); process.exitCode = 1; });
