import type { Contribution, Transaction } from './types';
import { addDays, addMonths, daysBetween, daysInMonth } from './dates';

/** Money that goes into investing before it reaches the bank, such as a 401(k) taken out of each paycheck. */
export const EVERY = { week: 'Every week', '2weeks': 'Every two weeks', twice: 'Twice a month (15th and last day)', month: 'Once a month' } as const;
export type Every = keyof typeof EVERY;
export const isEvery = (v: unknown): v is Every => typeof v === 'string' && Object.hasOwn(EVERY, v);

/** Every date a contribution falls on, from one day to another, counting both. */
export function datesOf(every: Every, anchor: string, from: string, to: string) {
  const out: string[] = [];
  if (from > to) return out;
  if (every === 'week' || every === '2weeks') {
    const step = every === 'week' ? 7 : 14;
    const behind = daysBetween(anchor, from);
    for (let d = addDays(anchor, Math.ceil(behind / step) * step); d <= to; d = addDays(d, step)) out.push(d);
  } else if (every === 'twice') {
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m + '-01', 1).slice(0, 7))
      for (const d of [m + '-15', m + '-' + daysInMonth(m)]) if (d >= from && d <= to) out.push(d);
  } else {
    const months = (d: string) => +d.slice(0, 4) * 12 + +d.slice(5, 7);
    // Always count from the first date, so the 31st doesn't turn into the 28th for good after February.
    for (let n = months(from) - months(anchor); n <= months(to) - months(anchor); n++) {
      const d = addMonths(anchor, n);
      if (d >= from && d <= to) out.push(d);
    }
  }
  return out;
}
export const nextDate = (c: Contribution, today: string) => (c.endOn ? null : (datesOf(c.every, c.anchor, today < c.startOn ? c.startOn : addDays(today, 1), addDays(today, 70))[0] ?? null));

/** Each contribution as money in and money invested, so it takes part in every total without touching what the bank reported. */
export function asTransactions(list: Contribution[], from: string, today: string): Transaction[] {
  const row = { pending: false, reviewed: true, unsure: false, original: null, remembered: false, split: null, paybackFor: null, fromPay: true };
  return list.flatMap((c) => {
    const start = c.startOn > from ? c.startOn : from;
    const end = c.endOn && c.endOn < today ? c.endOn : today;
    const amount = c.amount + c.match;
    return datesOf(c.every, c.anchor, start, end).flatMap((date): Transaction[] => [
      { ...row, id: `pay-${c.id}-${date}`, accountId: c.accountId ?? '', date, name: `${c.name} from your pay`, amount: -amount, category: 'income' },
      { ...row, id: `put-${c.id}-${date}`, accountId: c.accountId ?? '', date, name: c.name, amount, category: 'invest' },
    ]);
  });
}
