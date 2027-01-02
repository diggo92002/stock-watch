// 執行：node --test scripts/test-web.mjs　抽出 index.html 的「純計算」段落測試，全部用假數字
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const code = html.slice(html.indexOf('/* ==== 純計算 開始'), html.indexOf('/* ==== 純計算 結束'));
const W = new Function(code + ';return {feeOf,taxOf,position,oversold,unrealized,dayGain,nextDividend,pastYear,tidy,reached,yearAgo,total,isNew,onceYield,sortNum,planOrder,planCost,tradingDays}')();
let id = 0;
const t = (side, date, shares, price, fee = 0, tax = 0, c = '00AA') => ({ id: ++id, c, side, date, shares, price, fee, tax });

test('手續費：0.1425%、最低 20 元、小數捨去', () => {
  assert.equal(W.feeOf(10000), 20);       // 14.25 → 最低 20
  assert.equal(W.feeOf(100000), 142);     // 142.5 → 142
  assert.equal(W.feeOf(409140), 583);
  assert.equal(W.feeOf(0), 0);
});
test('交易稅：股票 0.3%、ETF 0.1%', () => {
  assert.equal(W.taxOf('2330', 100000, '2027-01-04'), 300);
  assert.equal(W.taxOf('0056', 100000, '2027-01-04'), 100);
  assert.equal(W.taxOf('00400A', 100000, '2027-01-04'), 100);
});
test('債券 ETF 交易稅依賣出日期', () => {
  assert.equal(W.taxOf('00679B', 100000, '2026-12-31'), 0);
  assert.equal(W.taxOf('00679B', 100000, '2036-12-31'), 0);
  assert.equal(W.taxOf('00679B', 100000, '2037-01-01'), 100);
  assert.equal(W.taxOf('00981D', 100000, '2026-12-31'), 100); // 主動式 2027 才開始免稅
  assert.equal(W.taxOf('00981D', 100000, '2027-01-01'), 0);
  assert.equal(W.taxOf('00680L', 100000, '2027-01-04'), 100); // 槓桿型不免稅
});
test('買兩次、賣一次：均價、已實現、未實現', () => {
  // 1 張 20 元＋費 28；1 張 30 元＋費 42 → 含費成本 50,070，均價 25
  const l = [t('buy', '2026-01-05', 1000, 20, 28), t('buy', '2026-02-05', 1000, 30, 42)];
  let p = W.position(l, '00AA');
  assert.deepEqual([p.n, p.avg, p.cost], [2000, 25, 50070]);
  // 賣 1 張 28 元，費 39、稅 28 → 28,000－67－25,035＝2,898
  p = W.position([...l, t('sell', '2026-03-05', 1000, 28, 39, 28)], '00AA');
  assert.deepEqual([p.n, p.avg, p.cost, p.real], [1000, 25, 25035, 2898]);
  // 現價 30：30,000－25,035－費 42－稅 30＝4,893
  assert.equal(W.unrealized('00AA', p, 30, '2027-01-04'), 4893);
});
test('全部賣光後再買，均價重新算', () => {
  const p = W.position([t('buy', '2026-01-05', 1000, 20), t('sell', '2026-02-05', 1000, 25), t('buy', '2026-03-05', 500, 40)], '00AA');
  assert.deepEqual([p.n, p.avg, p.real], [500, 40, 5000]);
});
test('配股：價格填 0 會增加股數、降低均價', () => assert.equal(W.position([t('buy', '2026-01-05', 1000, 22), t('buy', '2026-08-05', 100, 0)], '00AA').avg, 20));
test('賣出不可超過持有，包含補記較早的賣出', () => {
  const b = t('buy', '2026-02-05', 1000, 20);
  assert.equal(W.oversold([b, t('sell', '2026-02-05', 1000, 21)]), null);
  assert.ok(W.oversold([b, t('sell', '2026-02-06', 1001, 21)]));
  assert.ok(W.oversold([b, t('sell', '2026-02-04', 1, 21)]));
});
test('當日損益：舊持股比昨收，當天買的比成交價', () => {
  const l = [t('buy', '2026-12-01', 1000, 20), t('buy', '2026-12-31', 1000, 24.5)];
  assert.equal(W.dayGain(l, '00AA', { v: 25, chg: 1, date: '2026-12-31' }), 1500);
  assert.equal(W.dayGain(l, '00AA', { v: 25, chg: null, date: '2026-12-31' }), null);
});
test('股利：除息日當天買的領不到', () => {
  const l = [t('buy', '2026-10-21', 1000, 20), t('buy', '2026-10-22', 5000, 20)];
  const r = W.pastYear('00AA', { rows: { '00AA': [['2025-12-01', 9, '', 20], ['2026-10-22', 0.5, '', 20]] } }, l, '2027-01-01');
  assert.equal(r.length, 1); assert.equal(r[0].got, 500);
});
test('下次除息：公告優先，金額未公告用上次並標推估，都沒有就不編', () => {
  const div = { rows: { A: [['2026-10-22', 1.72, '', 1], ['2027-01-22', null, '2027-02-23', null]], B: [['2026-10-22', 1, '', 1]], C: [['2027-01-04', 0.138, '', null]] }, next: { B: ['2027-01-22', 1] } };
  assert.deepEqual(W.nextDividend('A', div, '2027-01-01'), { c: 'A', d: '2027-01-22', pay: '2027-02-23', v: 1.72, sure: false, dated: true });
  assert.equal(W.nextDividend('B', div, '2027-01-01').dated, false);
  assert.equal(W.nextDividend('B', div, '2027-02-01'), null);
  assert.equal(W.nextDividend('C', div, '2027-01-01').sure, true);
  assert.equal(W.nextDividend('D', div, '2027-01-01'), null);
});
test('提醒：剛好等於也算到價', () => {
  assert.equal(W.reached({ dir: 'low', price: 20 }, 20), true);
  assert.equal(W.reached({ dir: 'low', price: 20 }, 20.01), false);
  assert.equal(W.reached({ dir: 'high', price: 30 }, 30), true);
  assert.equal(W.reached({ dir: 'low', price: 20 }, undefined), false);
});
test('匯入：壞紀錄丟掉並計數，不是備份檔就拒絕', () => {
  const r = W.tidy({ trades: [t('buy', '2026-01-05', 1000, 20), { c: '<img>', side: 'buy' }, t('buy', '2026-02-30', 1, 1)], watch: ['0056', '0056', 'x"'], alerts: [{ c: '0056', dir: 'low', price: 20 }, { c: '0056', dir: 'up', price: 1 }] });
  assert.equal(r.data.trades.length, 1); assert.deepEqual(r.data.watch, ['0056']); assert.equal(r.data.alerts.length, 1); assert.equal(r.bad, 4);
  assert.throws(() => W.tidy({ accounts: [] })); assert.throws(() => W.tidy(null));
  assert.deepEqual(W.tidy(r.data).data, r.data);
});
test('紀錄編號：讀取後不變，重複或缺少才補新的', () => {
  const a = { ...t('buy', '2026-01-05', 1000, 20), id: 7 }, b = { ...a, id: 3 };
  assert.deepEqual(W.tidy({ trades: [a, b], watch: [] }).data.trades.map(x => x.id), [7, 3]);
  assert.deepEqual(W.tidy({ trades: [a, a, { ...a, id: undefined }], watch: [] }).data.trades.map(x => x.id), [7, 8, 9]);
});
test('合計：不明的金額不可當成 0', () => {
  assert.deepEqual(W.total([1, 2]), { v: 3, part: false });
  assert.deepEqual(W.total([1, null]), { v: 1, part: true });
  assert.deepEqual(W.total([null]), { v: null, part: false });
  assert.deepEqual(W.total([]), { v: 0, part: false });
});
test('上市未滿一年：剛好滿一年不標，查不到日期不標', () => {
  assert.equal(W.isNew('2026-01-02', '2027-01-01'), true);
  assert.equal(W.isNew('2026-01-01', '2027-01-01'), false);
  assert.equal(W.isNew('', '2027-01-01'), false);
  assert.equal(W.isNew(undefined, '2027-01-01'), false);
});
test('當次殖利率：每股股利 ÷ 除息前收盤價，缺資料不算', () => {
  assert.equal(W.onceYield(0.12, 10), 1.2);
  assert.equal(W.onceYield(null, 10), null);
  assert.equal(W.onceYield(0.12, null), null);
});
test('排序：沒有數值的不論方向都排最後，同值維持原順序', () => {
  const list = [['a', 2], ['b', null], ['c', 5], ['d', 2], ['e', 0]], go = dir => W.sortNum(list, x => x[1], dir).map(x => x[0]).join('');
  assert.equal(go(-1), 'cadeb');
  assert.equal(go(1), 'eadcb');
  assert.equal(list[0][0], 'a');
});
test('預計買進：舊備份沒有欄位、壞紀錄丟掉、編號不重複、約需金額', () => {
  assert.deepEqual(W.tidy({ trades: [], watch: [] }).data.plans, []);
  const p = { c: '0056', date: '2027-01-08', shares: 2000 };
  const r = W.tidy({ trades: [t('buy', '2026-01-05', 1000, 20)], watch: [], plans: [p, p, { ...p, shares: 0 }, { ...p, date: '' }] });
  assert.equal(r.data.plans.length, 2); assert.equal(r.bad, 2);
  assert.equal(new Set([...r.data.plans, ...r.data.trades].map(x => x.id)).size, 3);
  assert.deepEqual([{ ...p, id: 1, date: '2027-02-01' }, { ...p, id: 2 }].sort(W.planOrder).map(x => x.id), [2, 1]);
  assert.equal(W.planCost(30, 2000), 60085);
  assert.equal(W.planCost(undefined, 2000), null);
});
test('除息倒數：只算交易日，跳過週末與休市日，沒有休市表的年度不算', () => {
  assert.equal(W.tradingDays('2027-01-02', '2027-01-04'), 1);
  assert.equal(W.tradingDays('2027-01-04', '2027-01-04'), 0);
  assert.equal(W.tradingDays('2027-02-01', '2027-02-11'), 1); // 春節
  assert.equal(W.tradingDays('2027-01-02', '2027-01-22'), 15);
  assert.equal(W.tradingDays('2027-12-30', '2028-01-05'), null);
  assert.equal(W.tradingDays('2027-01-05', '2027-01-04'), null);
});
