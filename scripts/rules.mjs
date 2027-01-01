// 純計算規則，不連網；測試在 scripts/test.mjs

const DAY = 86400000;
export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);

// 民國日期轉西元：「116年01月22日」「115/01/02」「1151231」都可以；看不懂回傳空字串
export function rocDate(text) {
  const s = String(text ?? '').trim();
  const m = s.match(/^(\d{2,3})\D+(\d{1,2})\D+(\d{1,2})\D*$/) || s.match(/^(\d{3})(\d{2})(\d{2})$/);
  if (!m) return '';
  const d = `${+m[1] + 1911}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const t = new Date(d + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().startsWith(d) ? d : '';
}

// 西元日期統一成 YYYY-MM-DD：「2003.06.30」「2026/08/26」「2016.08.08(人民幣)」；看不懂回傳空字串
export const isoDate = text => String(text ?? '').trim().match(/^(\d{4})[./-](\d\d)[./-](\d\d)(?:[(（][^)）]*[)）])?$/)?.slice(1).join('-') ?? '';

// 大於 0 的數字才算數；「待公告」、空白、0 一律當作沒有資料，不補假數字
export function positive(text) {
  const s = String(text ?? '').replace(/,/g, '').trim();
  return /^\d+(\.\d+)?$/.test(s) && +s > 0 ? +s : null;
}

// 雙幣別 ETF 的代號與名稱擠在同一格：「006205(新臺幣)<br>00625K(人民幣)」，拆成一檔一筆
export function splitPair(codes, names) {
  const cut = t => String(t).split(/<br\s*\/?>/i).map(x => x.replace(/<[^>]*>/g, '').replace(/[(（](新臺幣|人民幣|美元|日圓|港幣|歐元)[)）]/g, '').trim()).filter(Boolean);
  const n = cut(names);
  return cut(codes).map((c, i) => ({ c, n: n[i] ?? n[0] ?? c }));
}

const median = list => {
  const a = [...list].sort((x, y) => x - y), k = a.length >> 1;
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
};

export const KINDS = { month: '月配', two: '雙月配', quarter: '季配', half: '半年配', year: '年配', few: '次數不足', none: '無配息紀錄' };

// 依除息日判斷配息頻率。dates：由舊到新、至少涵蓋近兩年；today：YYYY-MM-DD
// 回傳 kind、guess（上市未滿一年，只能推估）、cycle（季配的月份組：1＝1/4/7/10、2＝2/5/8/11、3＝3/6/9/12）
export function frequency(dates, today) {
  const all = [...new Set(dates)].sort();
  if (!all.length) return { kind: 'none', guess: false, cycle: 0 };
  // 已公告但還沒到的除息日也算進來，新上市的才能早點判斷
  const end = all.at(-1) > today ? all.at(-1) : today;
  const year = all.filter(d => d > addDays(end, -366));
  const full = days(all[0], end) >= 366;
  if (!year.length) return { kind: 'few', guess: false, cycle: 0 };
  const near = all.slice(-Math.max(year.length, 2));
  const gaps = near.slice(1).map((d, i) => days(near[i], d));
  if (!gaps.length) return { kind: 'few', guess: !full, cycle: 0 };
  const gap = median(gaps), last = gaps.slice(-2);
  let kind;
  // 中途改成月配的，以最近兩次間隔為準
  if (last.length === 2 && last.every(g => g <= 45)) kind = 'month';
  else if (gap <= 45) kind = 'month';
  else if (gap <= 75) kind = 'two';
  // 滿一年的要同時看次數：一年只有兩次、間隔約四個月的是半年配（例如 7、11 月），不是季配
  else if (full && year.length === 1) kind = gap > 270 ? 'year' : 'half';
  else if (full && year.length === 2) kind = gap > 300 ? 'year' : 'half';
  else if (gap <= 135) kind = 'quarter';
  else if (gap <= 270) kind = 'half';
  else kind = 'year';
  return { kind, guess: !full, cycle: kind === 'quarter' ? cycleOf(year) : 0 };
}

// 季配月份組取多數決：除息日偶爾提早或延後跨月；平手時以最近一次為準
export function cycleOf(dates) {
  const of = d => (+d.slice(5, 7) - 1) % 3 + 1, n = { 1: 0, 2: 0, 3: 0 };
  dates.forEach(d => n[of(d)]++);
  const top = Math.max(...Object.values(n));
  return of([...dates].reverse().find(d => n[of(d)] === top));
}

// 合併同一檔的配息紀錄。results：實際除權息結果；notices：公告（含發放日與未來的除息日）
// 已除息的日期以實際結果為準：公告日期和結果差 10 天內又對不上，視為改期，把發放日與金額併到實際那天
export function mergeDividends(results, notices, today) {
  const map = new Map(results.map(r => [r.d, { ...r }]));
  for (const n of notices) {
    let hit = map.get(n.d);
    if (!hit && n.d <= today) {
      const near = results.filter(r => Math.abs(days(r.d, n.d)) <= 10);
      if (near.length === 1 && !notices.some(x => x.d === near[0].d)) hit = map.get(near[0].d);
    }
    if (hit) { hit.v = n.v ?? hit.v ?? null; hit.pay = n.pay || hit.pay || ''; }
    else map.set(n.d, { d: n.d, v: n.v ?? null, pay: n.pay || '', p: null });
  }
  return [...map.values()].sort((a, b) => a.d.localeCompare(b.d));
}

// 月份相加，遇到月底自動縮到當月最後一天；落在週末就順延到星期一
function addMonths(d, n) {
  const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
}
const weekday = d => { const w = new Date(d).getUTCDay(); return w === 6 ? addDays(d, 2) : w === 0 ? addDays(d, 1) : d; };

// 推估下一次除息：日期＝上次除息日＋配息間隔，金額＝上次每股股利。看不出頻率就回傳 null，不硬猜
// 半年配的間隔常常不固定（例如 7、11 月），改用去年同一次的月份
export function nextGuess(rows, kind, today) {
  const past = rows.filter(r => r.d <= today), last = past.at(-1), step = { month: 1, two: 2, quarter: 3, half: 6, year: 12 }[kind];
  if (!last || !step) return null;
  const v = past.filter(r => r.v != null).at(-1)?.v ?? null;
  if (kind === 'half') {
    const d = past.filter(r => r.d > addDays(today, -366)).map(r => weekday(addMonths(r.d, 12))).filter(d => d > today).sort();
    if (d.length > 1) return { d: d[0], v };
  }
  let k = 1;
  while (weekday(addMonths(last.d, step * k)) <= today) k++;
  return { d: weekday(addMonths(last.d, step * k)), v };
}
