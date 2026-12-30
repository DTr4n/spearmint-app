import { createContext, useContext } from 'react';
import type { Category } from '../shared/categories';
import type { AppData, Card, Transaction } from '../shared/types';
import type { LinkRequest } from './api';
import type { RatedCard, SliceKey } from './model';

export type View = 'home' | 'spending' | 'worth' | 'invest' | 'cards';
export type DialogName = { name: 'add' } | { name: 'manual' } | { name: 'contribution' };

export interface Store {
  data: AppData;
  cards: RatedCard[];
  month: string;
  /** The oldest month with any transactions. */
  firstMonth: string;
  slice: SliceKey | null;
  setMonth(month: string): void;
  setSlice(s: SliceKey | null): void;
  view: View;
  go(view: View, focus?: string): void;
  /** An account or card to show opened, after jumping from another screen. */
  focus: string | null;
  /** Marks a purchase as looked at. */
  approve(t: Transaction): void;
  /** Saves what the person says a purchase is. Resolves to false if it could not be saved. */
  identify(t: Transaction, as: { name: string | null; category: Category; always: boolean }): Promise<boolean>;
  /** Saves a split or a payback, with an undo. Resolves to false if it could not be saved. */
  change(t: Transaction, body: { split?: { people: number; share: number | null } | null; settled?: boolean; paybackFor?: string | null; reviewed?: boolean }, done: string): Promise<boolean>;
  /** Stops treating every purchase from this place the same way. */
  forget(t: Transaction): void;
  saveCard(card: Card): void;
  run(work: () => Promise<unknown>, done?: string): Promise<boolean>;
  connect(req: LinkRequest): void;
  syncAll(): void;
  syncing: string | null;
  open(d: DialogName | null): void;
}
export const StoreContext = createContext<Store | null>(null);
export const useStore = () => useContext(StoreContext)!;
