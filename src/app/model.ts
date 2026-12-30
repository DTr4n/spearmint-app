import { categoryName, isSpend, SPEND_CATEGORIES, type SpendCategory } from '../shared/categories';
import { addDays, addMonths, daysBetween, daysInMonth } from '../shared/dates';
import { KINDS, type HoldingKind } from '../shared/holdings';
import type { Account, AppData, Card, Rates, Snapshot, Transaction } from '../shared/types';

/** The sums behind every screen. Nothing here touches the page, so it can all be tested. */

// ---- Words and numbers

export const usd = (cents: number, withCents = false) =>
  (Math.round(cents) < 0 && (withCents || Math.round(cents / 100) !== 0) ? '−' : '') +
  '$' +
  (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: withCents ? 2 : 0, maximumFractionDigits: withCents ? 2 : 0 });
const fmt = (date: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
export const monthName = (month: string) => fmt(month + '-01', { month: 'long' });
export const shortMonth = (month: string) => fmt(month + '-01', { month: 'short' });
export const shortDate = (date: string) => fmt(date, { month: 'short', day: 'numeric' });
export const dayLabel = (date: string, today: string) =>
  date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : fmt(date, { weekday: 'long', month: 'short', day: 'numeric' });
export const monthOf = (date: string) => date.slice(0, 7);
export const shiftMonth = (month: string, n: number) => monthOf(addMonths(month + '-01', n));

/** Round numbers for a chart's scale, covering a to b. Values are cents. */
export function ticks(a: number, b: number, n = 4) {
  if (b - a < 100) {
    const pad = Math.max(10000, Math.abs(b) * 0.05);
    a = a === 0 ? 0 : a - pad;
    b += pad;
  }
  const rough = (b - a) / n;
  const p = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= rough * 0.999)!;
  const lo = Math.floor(a / step) * step;
  const hi = Math.ceil(b / step) * step;
  return { lo, hi, at: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
}
export const axisLabel = (cents: number) => {
  const v = cents / 100;
  const s = Math.abs(v) >= 1e6 ? +(Math.abs(v) / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1000 ? +(Math.abs(v) / 1000).toFixed(1) + 'k' : String(Math.abs(Math.round(v)));
  return (v < 0 ? '−$' : '$') + s;
};

// ---- Splitting with other people

export const shareOf = (amount: number, people: number) => Math.round(amount / people);
/** What a transaction costs the person: their own share if they paid for a group. */
export const costOf = (t: Transaction) => t.split?.mine ?? t.amount;
export const paybacksFor = (tx: Transaction[], t: Transaction) => tx.filter((p) => p.paybackFor === t.id);
export const owedOn = (tx: Transaction[], t: Transaction) =>
  !t.split || t.split.settled ? 0 : Math.max(0, t.amount - t.split.mine + paybacksFor(tx, t).reduce((a, p) => a + p.amount, 0));
/** Split purchases that others haven't fully paid back, newest first. */
export const openSplits = (tx: Transaction[]) => tx.filter((t) => t.split && isSpend(t.category) && owedOn(tx, t) > 0);

const APP = /\b(venmo|zelle|cash ?app|paypal|apple cash)\b/i;
/** Money from people that arrived after a split, with amounts that fit the split first. */
export function likelyPaybacks(tx: Transaction[], t: Transaction, days = 60): (Transaction & { exact: boolean })[] {
  if (!t.split) return [];
  const owed = owedOn(tx, t);
  const each = (t.amount - t.split.mine) / (t.split.people - 1);
  return tx
    .filter((p) => p.amount < 0 && !p.paybackFor && !p.fromPay && p.date >= t.date && p.date <= addDays(t.date, days) && -p.amount <= owed + 100 && (p.unsure || APP.test(p.original ?? p.name)))
    .map((p) => {
      const shares = -p.amount / each;
      return { ...p, exact: Math.abs(-p.amount - owed) <= 100 || (Math.round(shares) >= 1 && Math.abs(-p.amount - Math.round(shares) * each) <= 100) };
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || (a.date < b.date ? -1 : 1))
    .slice(0, 4);
}

// ---- Cash flow

/** Some categories are too small to draw on their own. Gas and rides are drawn together as transport. */
export type Slice = Exclude<SpendCategory, 'transport' | 'health' | 'fun' | 'streaming' | 'drugstore'>;
export const SLICES: Slice[] = ['rent', 'online', 'groceries', 'dining', 'travel', 'bills', 'gas', 'other'];
export const sliceOf = (c: SpendCategory): Slice => (c === 'transport' ? 'gas' : (SLICES as SpendCategory[]).includes(c) ? (c as Slice) : 'other');
export type SliceKey = Slice | 'rest' | 'invest' | 'left';
export const sliceName = (k: SliceKey) => (k === 'left' ? 'Left over' : k === 'invest' ? 'Invested' : k === 'rest' ? 'All other' : k === 'other' ? 'Other' : k === 'gas' ? 'Transport' : categoryName(k));

export interface Flow {
  month: string;
  income: number;
  spent: number;
  invested: number;
  /** Income that was neither spent nor invested. */
  left: number;
  by: Record<Slice, number>;
}
export function flowOf(tx: Transaction[], month: string, throughDay = 31): Flow {
  const by = Object.fromEntries(SLICES.map((s) => [s, 0])) as Record<Slice, number>;
  let income = 0;
  let spent = 0;
  let invested = 0;
  for (const t of tx) {
    if (monthOf(t.date) !== month || +t.date.slice(8) > throughDay) continue;
    if (t.category === 'income') income -= t.amount;
    else if (t.category === 'invest') invested += t.amount;
    else if (isSpend(t.category)) {
      spent += costOf(t);
      by[sliceOf(t.category)] += costOf(t);
    }
  }
  return { month, income, spent, invested, left: income - spent - invested, by };
}
/** Investing more than was left after spending is not overspending. The rest came out of savings. */
export const leftName = (f: Flow) => (f.left >= 0 ? 'Left over' : f.spent <= f.income ? 'From savings' : 'Overspent');

export interface Part {
  key: SliceKey;
  value: number;
}
/** The month split up two ways: `ring` is the five biggest plus "All other", `full` is everything. */
export function partsOf(f: Flow) {
  const full: Part[] = SLICES.filter((k) => f.by[k] > 0)
    .map((key) => ({ key: key as SliceKey, value: f.by[key] }))
    .sort((a, b) => Number(a.key === 'other') - Number(b.key === 'other') || b.value - a.value);
  const small = full.slice(5);
  const rest = small.map((p) => p.key as Slice);
  const ring = small.length > 1 ? [...full.slice(0, 5), { key: 'rest' as const, value: small.reduce((a, p) => a + p.value, 0) }] : [...full];
  if (small.length < 2) rest.length = 0;
  if (f.invested > 0) {
    full.push({ key: 'invest', value: f.invested });
    ring.push({ key: 'invest', value: f.invested });
  }
  if (f.left > 0) {
    full.push({ key: 'left', value: f.left });
    ring.push({ key: 'left', value: f.left });
  }
  // Drawn parts always fill the circle. A refund bigger than a category's spending has no slice.
  const total = ring.reduce((a, p) => a + p.value, 0);
  return { ring, full, rest, total };
}
export const partValue = (f: Flow, key: SliceKey, rest: Slice[]) => (key === 'left' ? f.left : key === 'invest' ? f.invested : key === 'rest' ? rest.reduce((a, k) => a + f.by[k], 0) : f.by[key]);

/** Running total of spending for each day of a month. */
export function runningSpend(tx: Transaction[], month: string, days = daysInMonth(month)) {
  const out = new Array<number>(days).fill(0);
  for (const t of tx) if (monthOf(t.date) === month && isSpend(t.category)) for (let d = +t.date.slice(8); d <= days; d++) out[d - 1] += costOf(t);
  return out;
}

// ---- Best card

export const CARD_CATEGORIES: SpendCategory[] = ['groceries', 'dining', 'gas', 'transport', 'online', 'travel', 'drugstore', 'streaming', 'bills', 'other'];
export interface RatedCard extends Card {
  account: Account;
  ready: boolean;
  /** Cents left at the higher rate this quarter, or null when the card has no limit. */
  capLeft: number | null;
}
export const quarterStart = (date: string) => date.slice(0, 5) + String(Math.floor((+date.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, '0') + '-01';

export function ratedCards(data: AppData): RatedCard[] {
  const from = quarterStart(data.today);
  return data.accounts
    .filter((a) => a.group === 'card' && !a.closed)
    .map((account) => {
      const saved = data.cards.find((c) => c.accountId === account.id);
      const card: Card = saved ?? { accountId: account.id, rates: {}, capCategory: null, capAmount: null };
      let capLeft: number | null = null;
      if (card.capCategory && card.capAmount != null) {
        const used = data.transactions.reduce((a, t) => (t.accountId === account.id && t.date >= from && t.category === card.capCategory ? a + t.amount : a), 0);
        capLeft = Math.max(0, card.capAmount - used);
      }
      return { ...card, account, ready: !!saved, capLeft };
    });
}
export const listedRate = (rates: Rates, c: SpendCategory) => rates[c] ?? rates.other ?? 0;
/** What a card pays right now. Past its quarterly limit, a category falls back to the card's base rate. */
export const rateNow = (card: RatedCard, c: SpendCategory) => (card.capCategory === c && card.capLeft === 0 ? (card.rates.other ?? 0) : listedRate(card.rates, c));
export const rankCards = (cards: RatedCard[], c: SpendCategory) =>
  cards.filter((k) => k.ready).map((card) => ({ card, rate: rateNow(card, c) })).sort((a, b) => b.rate - a.rate);

export interface Missed {
  t: Transaction;
  best: RatedCard;
  extra: number;
}
/** Cash back for a month: what was earned, and what the best card each time would have earned. Estimates only. */
export function cashBack(data: AppData, cards: RatedCard[], month: string) {
  let earned = 0;
  const missed: Missed[] = [];
  for (const t of data.transactions) {
    if (monthOf(t.date) !== month || !isSpend(t.category)) continue;
    const used = cards.find((c) => c.accountId === t.accountId && c.ready);
    if (!used) continue;
    const rate = rateNow(used, t.category);
    earned += (t.amount * rate) / 100;
    const [top] = rankCards(cards, t.category);
    if (t.amount > 0 && top.rate > rate) missed.push({ t, best: top.card, extra: (t.amount * (top.rate - rate)) / 100 });
  }
  missed.sort((a, b) => b.extra - a.extra);
  return { earned, possible: earned + missed.reduce((a, m) => a + m.extra, 0), missed };
}

// ---- Coming up

export interface Upcoming {
  date: string;
  name: string;
  /** Cents. Negative is money coming in. */
  amount: number;
  accountId: string | null;
  kind: 'bill' | 'income' | 'card' | 'loan';
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** Finds bills and paychecks that repeat about monthly or every two weeks, and guesses the next date. */
export function findRepeating(tx: Transaction[], today: string): Upcoming[] {
  const groups = new Map<string, Transaction[]>();
  const from = addDays(today, -130);
  for (const t of tx) {
    if (t.date < from || t.category === 'transfer' || t.fromPay) continue;
    const key = t.accountId + '|' + (t.amount < 0) + '|' + t.name.toLowerCase().replace(/[^a-z ]/g, '').trim();
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: Upcoming[] = [];
  for (const g of groups.values()) {
    if (g.length < 3) continue;
    g.sort((a, b) => (a.date < b.date ? -1 : 1));
    const gaps = g.slice(1).map((t, i) => daysBetween(g[i].date, t.date));
    const gap = median(gaps);
    const monthly = gap >= 27 && gap <= 33;
    if (!(monthly || (gap >= 13 && gap <= 16)) || gaps.some((x) => Math.abs(x - gap) > 4)) continue;
    const typical = median(g.map((t) => t.amount));
    if (g.some((t) => Math.abs(t.amount - typical) > Math.abs(typical) * 0.45)) continue;
    const last = g[g.length - 1];
    let next = monthly ? addMonths(last.date, 1) : addDays(last.date, gap);
    if (next < addDays(today, -4)) continue; // It stopped.
    if (next < today) next = today;
    out.push({ date: next, name: last.name, amount: typical, accountId: last.accountId, kind: typical < 0 ? 'income' : 'bill' });
  }
  return out;
}

export function comingUp(data: AppData, days = 14) {
  const open = data.accounts.filter((a) => !a.closed);
  const isOpen = new Set(open.map((a) => a.id));
  const until = addDays(data.today, days);
  const due: Upcoming[] = open
    .filter((a) => a.dueDate && a.dueAmount && a.dueDate >= data.today)
    .map((a) => ({ date: a.dueDate!, name: a.name + ' payment', amount: a.dueAmount!, accountId: null, kind: a.group === 'card' ? 'card' : 'loan' }));
  // The bank's own due date beats a guess from past payments.
  const guesses = findRepeating(data.transactions, data.today).filter(
    (g) => isOpen.has(g.accountId!) && !due.some((d) => d.kind === 'loan' && Math.abs(d.amount - g.amount) < 100 && Math.abs(daysBetween(d.date, g.date)) <= 5),
  );
  const rows = [...due, ...guesses].filter((u) => u.date <= until).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));

  const checking = open.filter((a) => a.group === 'cash' && a.subtype === 'checking');
  const fromChecking = new Set(checking.map((a) => a.id));
  const payday = guesses.filter((g) => g.kind === 'income').sort((a, b) => (a.date < b.date ? -1 : 1))[0]?.date ?? null;
  const before = payday && payday <= until ? payday : null;
  const owed = rows.filter((u) => u.amount > 0 && (u.accountId === null || fromChecking.has(u.accountId)) && (!before || u.date < before)).reduce((a, u) => a + u.amount, 0);
  const balance = checking.reduce((a, c) => a + c.balance, 0);
  return { rows, owed, left: balance - owed, beforePayday: !!before, hasChecking: checking.length > 0 };
}

// ---- What it's all invested in

export interface Piece {
  key: string;
  name: string;
  ticker: string | null;
  kind: HoldingKind | 'unknown';
  value: number;
  /** Null when any part of it has no price paid. */
  cost: number | null;
  parts: { account: Account; value: number }[];
  securityId: string | null;
  /** The person can say what this account is in. */
  canMix: boolean;
}
/** Every investment, biggest first. The same investment in two accounts is one piece. */
export function allocation(data: AppData, withBank = false): Piece[] {
  const out = new Map<string, Piece>();
  const add = (account: Account, p: Omit<Piece, 'parts'>) => {
    const had = out.get(p.key);
    if (!had) return void out.set(p.key, { ...p, parts: [{ account, value: p.value }] });
    had.value += p.value;
    had.cost = had.cost != null && p.cost != null ? had.cost + p.cost : null;
    had.parts.push({ account, value: p.value });
  };
  const plain = { ticker: null, cost: null, securityId: null, canMix: false };
  for (const a of data.accounts) {
    if (a.closed) continue;
    if (withBank && a.group === 'cash' && a.balance > 0) add(a, { ...plain, key: 'bank-' + a.id, name: a.name, kind: 'cash', value: a.balance });
    if (a.group !== 'investment') continue;
    const held = data.holdings.filter((h) => h.accountId === a.id && h.value > 0);
    for (const h of held) add(a, { key: h.securityId, name: h.name, ticker: h.ticker, kind: h.kind, value: h.value, cost: h.cost, securityId: h.securityId, canMix: false });
    let left = a.balance - held.reduce((t, h) => t + h.value, 0);
    const mix = Object.entries((!held.length && data.mixes.find((m) => m.accountId === a.id)?.mix) || {}) as [HoldingKind, number][];
    for (const [kind, percent] of mix) {
      const value = Math.min(left, Math.round((a.balance * percent) / 100));
      if (value > 0) add(a, { ...plain, key: `mix-${a.id}-${kind}`, name: mix.length > 1 ? `${a.name}, ${KINDS[kind].toLowerCase()}` : a.name, kind, value, canMix: true });
      left -= value;
    }
    // Prices and balances update at different times, so a small gap means nothing.
    if (left > (held.length ? Math.max(500, a.balance * 0.01) : 0)) add(a, { ...plain, key: 'left-' + a.id, name: held.length ? 'Rest of ' + a.name : a.name, kind: 'unknown', value: left, canMix: !held.length });
  }
  return [...out.values()].sort((a, b) => b.value - a.value);
}

export type SplitBy = 'kind' | 'account' | 'holding';
export interface PieceGroup {
  key: string;
  name: string;
  value: number;
  kind: Piece['kind'];
  /** The pieces inside it. */
  keys: string[];
}
/** The pieces gathered for the circle. Past six, the small ones are drawn together. */
export function groupPieces(pieces: Piece[], by: SplitBy): PieceGroup[] {
  const groups = new Map<string, PieceGroup>();
  const put = (key: string, name: string, p: Piece, value: number) => {
    const g = groups.get(key) ?? { key, name, value: 0, kind: p.kind, keys: [] };
    g.value += value;
    g.keys.push(p.key);
    groups.set(key, g);
  };
  for (const p of pieces)
    if (by === 'account') for (const x of p.parts) put(x.account.id, x.account.name, p, x.value);
    else put(by === 'kind' ? p.kind : p.key, p.name, p, p.value);
  const all = [...groups.values()].sort((a, b) => Number(a.key === 'unknown') - Number(b.key === 'unknown') || b.value - a.value);
  if (by === 'kind' || all.length <= 7) return all;
  const small = all.slice(6);
  return [...all.slice(0, 6), { key: 'rest', name: 'All other', value: small.reduce((a, g) => a + g.value, 0), kind: 'other', keys: small.flatMap((g) => g.keys) }];
}

// ---- Net worth

export const totals = (accounts: Account[]) => {
  const open = accounts.filter((a) => !a.closed);
  const assets = open.reduce((a, x) => a + Math.max(0, x.balance), 0);
  const net = open.reduce((a, x) => a + x.balance, 0);
  return { net, assets, debts: assets - net };
};

/** Saved days within the last few months, always ending with today's live total. */
export function netHistory(snapshots: Snapshot[], today: string, net: number, months: number): Snapshot[] {
  const from = addMonths(today, -months);
  return [...snapshots.filter((s) => s.date >= from && s.date < today), { date: today, net }];
}

/** Purchases worth a quick look: new spending, and app payments that may or may not be spending. */
export const toReview = (tx: Transaction[]) => tx.filter((t) => !t.reviewed && (isSpend(t.category) || t.unsure)).sort((a, b) => Number(b.unsure) - Number(a.unsure));

export { SPEND_CATEGORIES };
