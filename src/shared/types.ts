import type { Category, SpendCategory } from './categories';
import type { Every } from './contributions';
import type { HoldingKind } from './holdings';

export type Group = 'cash' | 'card' | 'investment' | 'loan' | 'other';
export type Kind = 'bank' | 'investments';

export interface Item {
  id: string;
  kind: Kind;
  institutionId: string | null;
  name: string;
  status: 'ok' | 'login_required';
  error: string | null;
  historyReady: boolean;
  syncedAt: string | null;
  /** A base64 PNG from Plaid, and the bank's main color. Null when Plaid has none. */
  logo: string | null;
  color: string | null;
}
export interface Account {
  id: string;
  itemId: string | null;
  name: string;
  mask: string | null;
  group: Group;
  subtype: string | null;
  /** Cents. Debts are negative. */
  balance: number;
  available: number | null;
  limit: number | null;
  apr: number | null;
  dueDate: string | null;
  dueAmount: number | null;
  minDue: number | null;
  closed: boolean;
}
export interface Transaction {
  id: string;
  accountId: string;
  /** YYYY-MM-DD */
  date: string;
  name: string;
  /** Cents. Positive is money out, negative is money in. */
  amount: number;
  category: Category;
  pending: boolean;
  reviewed: boolean;
  /** Nobody knows what this is yet: the bank couldn't say, or it went through an app such as Venmo. */
  unsure: boolean;
  /** The bank's own text, when the person has given it a better name. */
  original: string | null;
  /** The person asked for every purchase from here to be treated this way. */
  remembered: boolean;
  /** Paid for a group: only `mine` counts as the person's spending. Null when it wasn't split. */
  split: Split | null;
  /** For a deposit, the split purchase it pays back. */
  paybackFor: string | null;
  /** Worked out from a contribution the person set up. No bank reported it. */
  fromPay?: boolean;
}
export interface Split {
  people: number;
  /** Cents. */
  mine: number;
  /** The person typed their share, so it isn't an even split. */
  exact: boolean;
  /** Everyone has paid, whether or not the bank saw it. */
  settled: boolean;
}
export interface Holding {
  accountId: string;
  securityId: string;
  name: string;
  ticker: string | null;
  kind: HoldingKind;
  quantity: number;
  /** Cents. */
  value: number;
  /** What was paid for it in all, when the brokerage says. */
  cost: number | null;
}
/** Percentages the person gave for an account that has no list of holdings. */
export interface Mix {
  accountId: string;
  mix: Partial<Record<HoldingKind, number>>;
}
export interface Contribution {
  id: string;
  name: string;
  accountId: string | null;
  /** Cents each time: from the person's pay, and added by their employer. */
  amount: number;
  match: number;
  every: Every;
  /** Any day it happened, which sets the rhythm. */
  anchor: string;
  startOn: string;
  endOn: string | null;
}
export type Rates = Partial<Record<SpendCategory, number>>;
export interface Card {
  accountId: string;
  rates: Rates;
  capCategory: SpendCategory | null;
  capAmount: number | null;
}
export interface Snapshot {
  date: string;
  net: number;
}
export interface AppData {
  env: 'mock' | 'sandbox' | 'production';
  today: string;
  timezone: string;
  slotsUsed: number;
  items: Item[];
  accounts: Account[];
  transactions: Transaction[];
  snapshots: Snapshot[];
  cards: Card[];
  contributions: Contribution[];
  holdings: Holding[];
  mixes: Mix[];
}
/** What the server sends: rows as arrays, which is smaller and quicker for the server to make. */
export type TransactionRow = [string, string, string, string, number, Category, 0 | 1, 0 | 1, 0 | 1, string | null, 0 | 1, number | null, number | null, 0 | 1, string | null];
