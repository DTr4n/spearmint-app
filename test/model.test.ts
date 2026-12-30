import { expect, test } from 'vitest';
import * as m from '../src/app/model';
import type { Category } from '../src/shared/categories';
import { asTransactions, datesOf, nextDate } from '../src/shared/contributions';
import { kindOf } from '../src/shared/holdings';
import { addMonths, todayIn } from '../src/shared/dates';
import type { Account, AppData, Contribution, Transaction } from '../src/shared/types';

let n = 0;
const tx = (date: string, amount: number, category: Category, name = 'Shop', accountId = 'card'): Transaction => ({ id: 't' + n++, accountId, date, name, amount, category, pending: false, reviewed: true, unsure: false, original: null, remembered: false, split: null, paybackFor: null });
const acct = (o: Partial<Account>): Account => ({ id: 'card', itemId: 'i', name: 'Card', mask: null, group: 'card', subtype: null, balance: 0, available: null, limit: null, apr: null, dueDate: null, dueAmount: null, minDue: null, closed: false, ...o });
const data = (o: Partial<AppData>): AppData => ({ env: 'mock', today: '2026-12-28', timezone: 'UTC', slotsUsed: 0, items: [], accounts: [], transactions: [], snapshots: [], cards: [], contributions: [], holdings: [], mixes: [], ...o });

test('cash flow leaves out transfers and subtracts refunds', () => {
  const f = m.flowOf([tx('2026-12-01', -300000, 'income'), tx('2026-12-02', 10000, 'groceries'), tx('2026-12-03', -2500, 'groceries'), tx('2026-12-04', 90000, 'transfer'), tx('2026-12-05', 1500, 'streaming'), tx('2026-11-05', 9, 'gas')], '2026-12');
  expect(f).toMatchObject({ income: 300000, spent: 9000, left: 291000 });
  expect(f.by).toMatchObject({ groceries: 7500, other: 1500, gas: 0 });
  expect(m.flowOf([tx('2026-12-20', 5, 'gas')], '2026-12', 19).spent).toBe(0);
});

test('the circle always adds up', () => {
  const cats: Category[] = ['rent', 'online', 'groceries', 'dining', 'travel', 'bills', 'gas'];
  const spend = cats.map((c, i) => tx('2026-12-02', 1000 * (i + 1), c));
  const p = m.partsOf(m.flowOf([tx('2026-12-01', -100000, 'income'), ...spend], '2026-12'));
  expect(p.ring.map((x) => x.key)).toEqual(['gas', 'bills', 'travel', 'dining', 'groceries', 'rest', 'left']);
  expect(p.rest).toEqual(['online', 'rent']);
  expect(p.total).toBe(100000);
  const over = m.partsOf(m.flowOf(spend, '2026-12'));
  expect(over.ring.some((x) => x.key === 'left')).toBe(false);
  expect(over.total).toBe(28000);
  expect(m.partsOf(m.flowOf([], '2026-12')).total).toBe(0);
});

test('running spend matches the month total', () => {
  const r = m.runningSpend([tx('2026-12-02', 500, 'gas'), tx('2026-12-10', 700, 'dining'), tx('2026-12-11', -9, 'income')], '2026-12', 28);
  expect([r[0], r[1], r[9], r[27], r.length]).toEqual([0, 500, 1200, 1200, 28]);
});

test('best card respects a used-up quarterly limit', () => {
  const accounts = [acct({ id: 'flat', name: 'Flat' }), acct({ id: 'cap', name: 'Cap' }), acct({ id: 'new', name: 'New' })];
  const cards = [{ accountId: 'flat', rates: { other: 2 }, capCategory: null, capAmount: null }, { accountId: 'cap', rates: { other: 1, online: 5 }, capCategory: 'online' as const, capAmount: 150000 }];
  const top = (spent: number, date = '2026-10-02') => m.rankCards(m.ratedCards(data({ accounts, cards, transactions: [tx(date, spent, 'online', 'S', 'cap')] })), 'online')[0].card.accountId;
  expect(top(149999)).toBe('cap');
  expect(top(150000)).toBe('flat');
  expect(top(150000, '2026-09-30')).toBe('cap');
  // A card with no rates typed in yet is never recommended.
  expect(m.rankCards(m.ratedCards(data({ accounts, cards })), 'gas').map((r) => r.card.accountId)).toEqual(['flat', 'cap']);
});

test('cash back counts what the better card would have added', () => {
  const accounts = [acct({ id: 'a' }), acct({ id: 'b' })];
  const cards = [{ accountId: 'a', rates: { other: 1 }, capCategory: null, capAmount: null }, { accountId: 'b', rates: { other: 1, dining: 4 }, capCategory: null, capAmount: null }];
  const d = data({ accounts, cards, transactions: [tx('2026-12-01', 10000, 'dining', 'x', 'a'), tx('2026-12-01', 10000, 'dining', 'x', 'b'), tx('2026-12-01', 5000, 'gas', 'x', 'checking')] });
  const c = m.cashBack(d, m.ratedCards(d), '2026-12');
  expect([c.earned, c.possible, c.missed.length]).toEqual([500, 800, 1]);
});

test('finds repeating bills and paychecks, not weekly shopping or bills that stopped', () => {
  const today = '2026-12-28';
  const t: Transaction[] = [];
  for (const mo of ['09', '10', '11', '12']) t.push(tx(`2026-${mo}-01`, 145000, 'rent', 'Rent', 'chk'));
  for (const d of ['2026-11-12', '2026-11-26', '2026-12-10', '2026-12-24']) t.push(tx(d, -218540, 'income', 'Pay', 'chk'));
  for (const d of ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27']) t.push(tx(d, 6000, 'groceries', 'Market', 'chk'));
  for (const mo of ['08', '09', '10']) t.push(tx(`2026-${mo}-20`, 999, 'streaming', 'Old', 'chk'));
  expect(m.findRepeating(t, today).map((u) => [u.name, u.date, u.amount])).toEqual([['Rent', '2027-01-01', 145000], ['Pay', '2027-01-07', -218540]]);
  const up = m.comingUp(data({ today, transactions: t, accounts: [acct({ id: 'chk', group: 'cash', subtype: 'checking', balance: 400000 }), acct({ dueDate: '2027-01-09', dueAmount: 51640 })] }));
  expect(up.rows.map((r) => r.name)).toEqual(['Rent', 'Pay', 'Card payment']);
  expect([up.owed, up.left, up.beforePayday]).toEqual([145000, 255000, true]);
});

test('net worth history ends with today and works on day one', () => {
  expect(m.netHistory([], '2026-12-28', 5, 12)).toEqual([{ date: '2026-12-28', net: 5 }]);
  expect(m.netHistory([{ date: '2025-01-01', net: 1 }, { date: '2026-12-01', net: 2 }, { date: '2026-12-28', net: 3 }], '2026-12-28', 4, 6).map((s) => s.net)).toEqual([2, 4]);
  expect(m.totals([acct({ balance: -500 }), acct({ balance: 2000 }), acct({ balance: 9, closed: true })])).toEqual({ net: 1500, assets: 2000, debts: 500 });
});

test('chart scales are sane for flat, empty and negative data', () => {
  for (const [a, b] of [[0, 0], [500000, 500000], [-20000, 90000], [0, 123456], [-500000, -500000]]) {
    const t = m.ticks(a, b);
    expect(t.lo).toBeLessThanOrEqual(a);
    expect(t.hi).toBeGreaterThanOrEqual(b);
    expect(t.hi).toBeGreaterThan(t.lo);
    expect(t.at.length).toBeLessThan(9);
  }
});

test('money and dates read correctly', () => {
  expect(m.usd(-123456)).toBe('−$1,235');
  expect(m.usd(-20)).toBe('$0');
  expect(m.usd(-20, true)).toBe('−$0.20');
  expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  expect(todayIn('America/Los_Angeles', new Date('2026-12-29T03:00:00Z'))).toBe('2026-12-28');
  expect(m.quarterStart('2026-12-28')).toBe('2026-10-01');
});

test('contributions fall on the right days', () => {
  expect(datesOf('2weeks', '2026-12-11', '2026-11-01', '2026-12-31')).toEqual(['2026-11-13', '2026-11-27', '2026-12-11', '2026-12-25']);
  expect(datesOf('week', '2026-12-28', '2026-12-28', '2026-12-28')).toEqual(['2026-12-28']);
  expect(datesOf('month', '2026-01-31', '2026-01-15', '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  expect(datesOf('twice', '2026-12-01', '2026-02-10', '2026-03-15')).toEqual(['2026-02-15', '2026-02-28', '2026-03-15']);
  expect(datesOf('month', '2026-12-05', '2026-12-06', '2026-12-01')).toEqual([]);
});

test('money from pay counts once as income and once as invested', () => {
  const c: Contribution = { id: 'c', name: '401(k)', accountId: null, amount: 25000, match: 10000, every: '2weeks', anchor: '2026-12-11', startOn: '2026-12-01', endOn: null };
  const bank = [tx('2026-12-11', -200000, 'income'), tx('2026-12-12', 50000, 'gas'), tx('2026-12-15', 15000, 'invest')];
  const f = m.flowOf([...bank, ...asTransactions([c], '2025-01-01', '2026-12-28')], '2026-12');
  expect(f).toMatchObject({ income: 270000, spent: 50000, invested: 85000, left: 135000 });
  const p = m.partsOf(f);
  expect(p.ring.slice(-2).map((x) => x.key)).toEqual(['invest', 'left']);
  expect(p.total).toBe(f.income);
  expect(asTransactions([{ ...c, endOn: '2026-12-20' }], '2025-01-01', '2026-12-28')).toHaveLength(2);
  expect(nextDate(c, '2026-12-28')).toBe('2027-01-08');
  expect(nextDate({ ...c, endOn: '2026-12-20' }, '2026-12-28')).toBeNull();
  // A made-up paycheck must not be mistaken for a real payday.
  expect(m.findRepeating(asTransactions([{ ...c, startOn: '2026-06-01' }], '2025-01-01', '2026-12-28'), '2026-12-28')).toEqual([]);
  expect(m.leftName(m.flowOf([tx('2026-12-01', -100, 'income'), tx('2026-12-02', 500, 'invest')], '2026-12'))).toBe('From savings');
});

test('only your share of a group purchase counts, and paybacks bring down what is owed', () => {
  const dinner: Transaction = { ...tx('2026-12-10', 16800, 'dining', 'Harbor Grill'), split: { people: 4, mine: m.shareOf(16800, 4), exact: false, settled: false } };
  const sam = { ...tx('2026-12-12', -4200, 'transfer', 'Venmo'), unsure: true };
  const others = [tx('2026-12-13', -20000, 'transfer', 'From savings'), { ...tx('2026-12-09', -4200, 'transfer', 'Venmo') }, tx('2026-12-14', -1500, 'income', 'Zelle from Lee')];
  const all = [dinner, sam, ...others];
  expect(m.flowOf(all, '2026-12')).toMatchObject({ spent: 4200, income: 1500 });
  expect(m.runningSpend(all, '2026-12')[30]).toBe(4200);
  expect(m.owedOn(all, dinner)).toBe(12600);
  expect(m.likelyPaybacks(all, dinner).map((p) => [p.name, p.exact])).toEqual([['Venmo', true], ['Zelle from Lee', false]]);
  const paid = [dinner, { ...sam, paybackFor: dinner.id }];
  expect(m.owedOn(paid, dinner)).toBe(8400);
  expect(m.openSplits(paid)).toHaveLength(1);
  expect(m.openSplits([{ ...dinner, split: { ...dinner.split!, settled: true } }])).toHaveLength(0);
});

test('investments add up across accounts, with or without a list of holdings', () => {
  const inv = (id: string, balance: number) => acct({ id, name: id, group: 'investment', balance });
  const hold = (accountId: string, securityId: string, value: number, kind: 'fund' | 'stock' = 'fund', cost: number | null = null) => ({ accountId, securityId, name: securityId, ticker: null, kind, quantity: 1, value, cost });
  const d = data({
    accounts: [inv('ira', 100000), inv('brk', 50000), inv('fid', 20000), inv('new', 7000), inv('old', 0), acct({ id: 'chk', name: 'chk', group: 'cash', balance: 30000 })],
    holdings: [hold('ira', 'VTI', 99900, 'fund', 80000), hold('brk', 'VTI', 30000, 'fund', 20000), hold('brk', 'ACME', 10000, 'stock')],
    mixes: [{ accountId: 'fid', mix: { mixed: 75 } }],
  });
  const all = m.allocation(d);
  expect(all.map((p) => [p.key, p.value])).toEqual([['VTI', 129900], ['mix-fid-mixed', 15000], ['ACME', 10000], ['left-brk', 10000], ['left-new', 7000], ['left-fid', 5000]]);
  expect(all[0]).toMatchObject({ cost: 100000, parts: [{ value: 99900 }, { value: 30000 }] });
  expect(m.groupPieces(all, 'kind').map((g) => [g.key, g.value])).toEqual([['fund', 129900], ['mixed', 15000], ['stock', 10000], ['unknown', 22000]]);
  expect(m.groupPieces(all, 'account').map((g) => [g.key, g.value])).toEqual([['ira', 99900], ['brk', 50000], ['fid', 20000], ['new', 7000]]);
  expect(m.allocation(d, true).find((p) => p.key === 'bank-chk')).toMatchObject({ kind: 'cash', value: 30000 });
  const many = m.groupPieces(Array.from({ length: 9 }, (_, i) => ({ ...all[0], key: 'k' + i, value: 100 - i })), 'holding');
  expect([many.length, many[6].key, many[6].value]).toEqual([7, 'rest', 94 + 93 + 92]);
});

test('funds are sorted by what is inside them', () => {
  const k = (type: string | null, name: string, cash = false) => kindOf(type, name, cash);
  expect([k('etf', 'Vanguard Total Stock Market ETF'), k('mutual fund', 'DoubleLine Total Return Bond Fund'), k('mutual fund', 'Fidelity Freedom Index 2055'), k('mutual fund', 'Vanguard Federal Money Market Fund')]).toEqual(['fund', 'bond', 'mixed', 'cash']);
  expect([k('equity', 'Gold Bond Co'), k('cryptocurrency', 'Bitcoin', true), k('fixed income', 'US Treas Bills'), k('mutual fund', 'T. Rowe Price Equity Income'), k(null, 'Mystery Trust'), k('derivative', 'NFLX Call')]).toEqual(['stock', 'crypto', 'bond', 'fund', 'other', 'other']);
});
