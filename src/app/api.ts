import { asTransactions } from '../shared/contributions';
import { shareOf } from './model';
import type { AppData, Kind, Transaction, TransactionRow } from '../shared/types';

export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    // "manual" stops an expired sign-in from turning into a confusing cross-site error.
    res = await fetch('/api/' + path, {
      method,
      redirect: 'manual',
      ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ApiError("Can't reach Spearmint. Check your connection.");
  }
  if (res.type === 'opaqueredirect') {
    location.reload();
    throw new ApiError('Your sign-in ran out. Reloading.');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new ApiError(json.error ?? 'Something went wrong. Try again.', json.code);
  return json as T;
}

export async function loadData(): Promise<AppData> {
  const d = await api<Omit<AppData, 'transactions'> & { transactions: TransactionRow[] }>('GET', 'data');
  const oldest = d.transactions.reduce((a, t) => (t[2] < a ? t[2] : a), d.today);
  return {
    ...d,
    transactions: d.transactions.map(([id, accountId, date, name, amount, category, pending, reviewed, unsure, original, remembered, people, share, settled, paybackFor]): Transaction => ({
      id, accountId, date, name, amount, category, pending: !!pending, reviewed: !!reviewed, unsure: !!unsure, original, remembered: !!remembered, paybackFor,
      split: people ? { people, mine: share == null ? shareOf(amount, people) : Math.min(amount, share), exact: share != null, settled: !!settled } : null,
    })).concat(asTransactions(d.contributions, oldest.slice(0, 8) + '01', d.today)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
  };
}

/** Runs one bank's sync to the end, a small step at a time. */
export async function syncItem(id: string, onStep?: (n: number) => void) {
  for (let n = 1; n <= 300; n++) {
    onStep?.(n);
    if (!(await api<{ more: boolean }>('POST', 'sync/' + encodeURIComponent(id))).more) return;
  }
}

// ---- Plaid's own sign-in window

interface LinkMetadata {
  institution: { institution_id: string; name: string } | null;
}
interface LinkHandler {
  open(): void;
  destroy(): void;
}
declare global {
  interface Window {
    Plaid?: {
      create(o: {
        token: string;
        receivedRedirectUri?: string;
        onSuccess(publicToken: string, m: LinkMetadata): void;
        onExit(err: { display_message?: string | null; error_message?: string } | null): void;
      }): LinkHandler;
    };
  }
}
export interface LinkResult {
  publicToken: string;
  institutionId: string | null;
  institutionName: string;
}
export interface LinkRequest {
  kind: Kind;
  itemId?: string;
}
const SAVED = 'spearmint-link';

const loadPlaid = () =>
  new Promise<void>((done, fail) => {
    if (window.Plaid) return done();
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.onload = () => done();
    s.onerror = () => fail(new ApiError("Can't load Plaid's sign-in window. Check your connection or ad blocker."));
    document.head.appendChild(s);
  });

/** Opens Plaid's window. Resolves to null when the person closes it. */
export async function openLink(req: LinkRequest, resume?: { token: string }): Promise<LinkResult | null> {
  const token = resume?.token ?? (await api<{ linkToken: string }>('POST', 'link-token', req)).linkToken;
  await loadPlaid();
  // Some banks send the person to their own site and back, which reloads this page.
  localStorage.setItem(SAVED, JSON.stringify({ token, req }));
  return new Promise((done, fail) => {
    const h = window.Plaid!.create({
      token,
      ...(resume ? { receivedRedirectUri: location.href } : {}),
      onSuccess: (publicToken, m) => {
        localStorage.removeItem(SAVED);
        h.destroy();
        done({ publicToken, institutionId: m.institution?.institution_id ?? null, institutionName: m.institution?.name ?? 'Bank' });
      },
      onExit: (err) => {
        localStorage.removeItem(SAVED);
        h.destroy();
        if (err) fail(new ApiError(err.display_message || err.error_message || 'The bank sign-in did not finish.'));
        else done(null);
      },
    });
    h.open();
  });
}
/** What was being connected, when a bank has just sent the person back here. */
export function returningFromBank(): { token: string; req: LinkRequest } | null {
  if (!new URLSearchParams(location.search).has('oauth_state_id')) return null;
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? 'null');
  } catch {
    return null;
  }
}
