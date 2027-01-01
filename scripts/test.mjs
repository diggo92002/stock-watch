// 執行：node --test scripts/test.mjs（不連網，用假資料）
import test from 'node:test';
import assert from 'node:assert/strict';
import { frequency, isoDate, mergeDividends, nextGuess, positive, rocDate, splitPair } from './rules.mjs';

const T = '2027-01-01', f = (...d) => frequency(d, T);

test('民國日期', () => {
  assert.equal(rocDate('116年01月22日'), '2027-01-22');
  assert.equal(rocDate('115/01/02'), '2026-01-02');
  assert.equal(rocDate('1151231'), '2026-12-31');
  for (const x of ['', null, '待公告', '115/13/01', '115/02/30']) assert.equal(rocDate(x), '');
});
test('金額：沒有資料就是 null，不當成 0', () => {
  assert.equal(positive('1,234.5'), 1234.5);
  for (const x of ['0.00000000', '', null, '----', '<p>待公告實際收益分配金額</p>']) assert.equal(positive(x), null);
});
test('雙幣別 ETF 拆成兩檔', () => {
  assert.deepEqual(splitPair('006205(新臺幣)<br>00625K(人民幣)', '富邦上証(新臺幣)<br>富邦上証+R(人民幣)'), [{ c: '006205', n: '富邦上証' }, { c: '00625K', n: '富邦上証+R' }]);
  assert.deepEqual(splitPair('0050', '元大台灣50'), [{ c: '0050', n: '元大台灣50' }]);
});
test('月配', () => {
  const d = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2025, 11 + i, 16)).toISOString().slice(0, 10));
  assert.deepEqual(f(...d), { kind: 'month', guess: false, cycle: 0 });
});
test('季配與月份組', () => {
  assert.deepEqual(f('2025-10-23', '2026-01-22', '2026-04-23', '2026-07-21', '2026-10-22'), { kind: 'quarter', guess: false, cycle: 1 });
  assert.equal(f('2025-12-19', '2026-03-20', '2026-06-22', '2026-09-21', '2026-12-21').cycle, 3);
});
test('季配有一次跨月，仍歸在原本那組', () => {
  assert.equal(f('2025-11-18', '2026-03-03', '2026-05-20', '2026-08-19', '2026-11-18').cycle, 2);
});
test('7、11 月各配一次是半年配，不是季配', () => {
  assert.equal(f('2025-07-16', '2025-11-18', '2026-07-16', '2026-11-17').kind, 'half');
});
test('一般半年配與年配', () => {
  assert.equal(f('2025-07-21', '2026-01-22', '2026-07-21').kind, 'half');
  assert.equal(f('2024-11-20', '2025-11-20', '2026-11-20').kind, 'year');
  assert.equal(f('2024-12-30', '2026-01-02', '2026-12-30').kind, 'year');
});
test('雙月配', () => {
  assert.equal(f('2025-12-23', '2026-02-25', '2026-04-23', '2026-06-24', '2026-08-25', '2026-10-27', '2026-12-23').kind, 'two');
});
test('中途由季配改成月配', () => {
  assert.equal(f('2025-09-20', '2025-12-20', '2026-03-20', '2026-06-20', '2026-09-20', '2026-10-20', '2026-11-20').kind, 'month');
});
test('上市未滿一年標推估；只有一次不猜；沒配過另外分', () => {
  assert.deepEqual(f('2026-10-16', '2026-11-17', '2026-12-16'), { kind: 'month', guess: true, cycle: 0 });
  assert.equal(f('2026-11-17').kind, 'few');
  assert.equal(f().kind, 'none');
});
test('超過一年沒配息，不沿用舊頻率', () => assert.equal(f('2025-01-20', '2025-07-20').kind, 'few'));
test('合併：實際結果加上公告的發放日', () => {
  assert.deepEqual(mergeDividends([{ d: '2026-10-22', v: 1.72, p: 40 }], [{ d: '2026-10-22', v: 1.72, pay: '2026-11-17' }, { d: '2027-01-22', v: null, pay: '2027-02-23' }], T),
    [{ d: '2026-10-22', v: 1.72, p: 40, pay: '2026-11-17' }, { d: '2027-01-22', v: null, pay: '2027-02-23', p: null }]);
});
test('合併：颱風假改期不會變成兩筆', () => {
  const r = mergeDividends([{ d: '2026-07-22', v: 1, p: 30 }], [{ d: '2026-07-21', v: 1, pay: '2026-08-10' }], T);
  assert.equal(r.length, 1); assert.equal(r[0].d, '2026-07-22'); assert.equal(r[0].pay, '2026-08-10');
});
const R = (...a) => a.map(([d, v]) => ({ d, v }));
test('推估下次除息：加上配息間隔，週末順延', () => {
  assert.deepEqual(nextGuess(R(['2026-08-18', 1.01], ['2026-11-17', 1.25]), 'quarter', T), { d: '2027-02-17', v: 1.25 });
  assert.deepEqual(nextGuess(R(['2026-12-16', 0.1]), 'month', T), { d: '2027-01-18', v: 0.1 }); // 1/16 是星期六
});
test('推估：7、11 月的半年配，下次是 7 月不是 5 月', () => {
  assert.deepEqual(nextGuess(R(['2026-07-16', 4.75], ['2026-11-17', 3.88]), 'half', T), { d: '2027-07-16', v: 3.88 });
});
test('推估：月底、太久沒配、金額不明', () => {
  assert.equal(nextGuess(R(['2026-12-31', 1]), 'two', T).d, '2027-03-01'); // 2/28 是星期日
  assert.equal(nextGuess(R(['2026-11-17', 1]), 'few', T), null);
  assert.equal(nextGuess(R(['2026-06-16', 1], ['2026-12-16', null]), 'quarter', T).v, 1);
});

test('上市日期：三種寫法都要看得懂，看不懂回傳空字串', () => {
  assert.equal(isoDate('2003.06.30'), '2003-06-30');
  assert.equal(isoDate('2026/08/26'), '2026-08-26');
  assert.equal(isoDate('2016.08.08(人民幣)'), '2016-08-08');
  assert.equal(isoDate('待公告'), '');
  assert.equal(isoDate(undefined), '');
});
