import { sortOut } from '../shared/categories';
import { datesOf, type Every } from '../shared/contributions';
import { kindOf } from '../shared/holdings';
import { addDays, todayIn } from '../shared/dates';
import type { Group } from '../shared/types';
import { open } from './crypto';
import type { Env } from './env';
import { plaid, PlaidError, type HoldingsResponse, type Liabilities, type PlaidAccount, type PlaidTransaction, type SyncResponse } from './plaid';

/** Small pages keep each run inside the free plan's computing limit. */
const PAGE = 100;

export interface ItemRow {
  id: string;
  kind: 'bank' | 'investments';
  access_token: string;
  cursor: string | null;
  page_cursor: string | null;
  history_ready: number;
  created_on: string;
  institution_id: string | null;
  logo: string | null;
}

const cents = (v: number) => Math.round(v * 100);
const maybe = (v: number | null | undefined) => (v == null ? null : cents(v));

export async function getToday(env: Env) {
  const tz = await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<string>('value');
  return todayIn(tz ?? 'UTC');
}

function group(type: string): Group {
  if (type === 'depository') return 'cash';
  if (type === 'credit') return 'card';
  if (type === 'loan') return 'loan';
  if (type === 'investment' || type === 'brokerage') return 'investment';
  return 'other';
}

/** Rows go in as one JSON value, so any number of them is a single statement. */
export function saveAccounts(env: Env, itemId: string, accounts: PlaidAccount[]) {
  const rows = accounts.map((a) => {
    const g = group(a.type);
    const sign = g === 'card' || g === 'loan' ? -1 : 1;
    const b = a.balances;
    // Plaid leaves out the current balance at some banks. Null keeps the balance saved before.
    const now = b.current ?? (g === 'cash' ? b.available : null);
    return [a.account_id, a.name, a.mask, g, a.subtype, now == null ? null : sign * cents(now), maybe(b.available), maybe(b.limit)];
  });
  return env.DB.prepare(
    `INSERT INTO accounts (id, item_id, name, mask, grp, subtype, balance, available, credit_limit)
     SELECT r.value ->> 0, ?1, r.value ->> 1, r.value ->> 2, r.value ->> 3, r.value ->> 4,
            coalesce(r.value ->> 5, (SELECT balance FROM accounts WHERE id = r.value ->> 0), 0), r.value ->> 6, r.value ->> 7
     FROM json_each(?2) r WHERE true
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, mask = excluded.mask, balance = excluded.balance,
       available = excluded.available, credit_limit = excluded.credit_limit, closed = 0`,
  ).bind(itemId, JSON.stringify(rows));
}

/** Saves one page of changes. Running it twice with the same page gives the same result. */
export function saveTransactions(env: Env, page: Pick<SyncResponse, 'added' | 'modified' | 'removed'>, reviewFrom: string) {
  const rows = [...page.added, ...page.modified].map((t: PlaidTransaction) => {
    const detailed = t.personal_finance_category?.detailed ?? null;
    const name = t.merchant_name || t.name;
    return [
      t.transaction_id, t.account_id, t.date, name, cents(t.amount),
      sortOut(detailed, name + ' ' + t.name, t.amount), detailed, t.pending ? 1 : 0, t.date < reviewFrom ? 1 : 0, t.pending_transaction_id,
    ];
  });
  const statements: D1PreparedStatement[] = [];
  // When a pending purchase settles it gets a new id, so carry over what the person set on the old one.
  if (rows.length)
    statements.push(
      env.DB.prepare(
        `INSERT INTO transactions (id, account_id, date, name, amount, category, plaid_category, pending, reviewed, user_category, user_name, people, my_share, settled, payback_for)
         SELECT r.value ->> 0, r.value ->> 1, r.value ->> 2, r.value ->> 3, r.value ->> 4, r.value ->> 5, r.value ->> 6, r.value ->> 7,
                max(r.value ->> 8, coalesce(p.reviewed, 0)), p.user_category, p.user_name, p.people, p.my_share, coalesce(p.settled, 0), p.payback_for
         FROM json_each(?1) r LEFT JOIN transactions p ON p.id = r.value ->> 9 WHERE true
         ON CONFLICT (id) DO UPDATE SET account_id = excluded.account_id, date = excluded.date, name = excluded.name,
           amount = excluded.amount, category = excluded.category, plaid_category = excluded.plaid_category, pending = excluded.pending`,
      ).bind(JSON.stringify(rows)),
      env.DB.prepare(
        `UPDATE transactions SET payback_for = r.value ->> 0 FROM json_each(?1) r
         WHERE transactions.payback_for = r.value ->> 9`,
      ).bind(JSON.stringify(rows)),
      env.DB.prepare('DELETE FROM transactions WHERE id IN (SELECT value ->> 9 FROM json_each(?1))').bind(JSON.stringify(rows)),
    );
  if (page.removed.length)
    statements.push(
      env.DB.prepare('DELETE FROM transactions WHERE id IN (SELECT value FROM json_each(?1))').bind(
        JSON.stringify(page.removed.map((r) => r.transaction_id)),
      ),
    );
  return statements;
}

function saveLiabilities(env: Env, l: Liabilities) {
  const rows: unknown[][] = [];
  for (const c of l.credit ?? []) {
    const paid = c.last_payment_date && c.last_statement_issue_date && c.last_payment_date >= c.last_statement_issue_date ? (c.last_payment_amount ?? 0) : 0;
    const due = c.last_statement_balance == null ? null : Math.max(0, cents(c.last_statement_balance) - cents(paid));
    const apr = c.aprs?.find((a) => a.apr_type === 'purchase_apr')?.apr_percentage ?? null;
    rows.push([c.account_id, apr, c.next_payment_due_date, due, maybe(c.minimum_payment_amount)]);
  }
  for (const m of l.mortgage ?? []) rows.push([m.account_id, m.interest_rate?.percentage ?? null, m.next_payment_due_date, maybe(m.next_monthly_payment), null]);
  for (const o of [...(l.loan ?? []), ...(l.line_of_credit ?? [])])
    rows.push([o.account_id, o.interest_rate?.percentage ?? null, o.next_payment_due_date, maybe(o.next_payment_amount), null]);
  for (const s of l.student ?? []) rows.push([s.account_id, s.interest_rate_percentage, s.next_payment_due_date, maybe(s.minimum_payment_amount), null]);
  return env.DB.prepare(
    `UPDATE accounts SET apr = r.value ->> 1, due_date = r.value ->> 2, due_amount = r.value ->> 3, min_due = r.value ->> 4
     FROM json_each(?1) r WHERE accounts.id = r.value ->> 0`,
  ).bind(JSON.stringify(rows));
}

/** Replaces everything one login holds. The same investment bought at different times is added together. */
export function saveHoldings(env: Env, itemId: string, h: HoldingsResponse) {
  const securities = new Map(h.securities.map((s) => [s.security_id, s]));
  const rows = new Map<string, { of: unknown[]; quantity: number; value: number; cost: number | null }>();
  for (const x of h.holdings) {
    const s = securities.get(x.security_id);
    const value = cents(x.vested_value ?? x.institution_value ?? 0);
    if (!value) continue;
    // The cost covers unvested shares too, so it can't be compared with the vested part.
    const cost = x.vested_value == null && x.cost_basis && x.cost_basis > 0 ? cents(x.cost_basis) : null;
    const key = x.account_id + '|' + x.security_id;
    const had = rows.get(key);
    const ticker = s?.ticker_symbol && !s.ticker_symbol.startsWith('CUR:') ? s.ticker_symbol : null;
    const name = s?.type === 'cash' ? 'Cash' : (s?.name ?? ticker ?? 'Unnamed investment');
    rows.set(key, {
      of: [x.account_id, x.security_id, name.slice(0, 200), ticker, kindOf(s?.type ?? null, name, !!s?.is_cash_equivalent)],
      quantity: (had?.quantity ?? 0) + (x.vested_quantity ?? x.quantity ?? 0),
      value: (had?.value ?? 0) + value,
      cost: had ? (had.cost != null && cost != null ? had.cost + cost : null) : cost,
    });
  }
  return [
    env.DB.prepare('DELETE FROM holdings WHERE account_id IN (SELECT id FROM accounts WHERE item_id = ?1)').bind(itemId),
    env.DB.prepare(
      `INSERT OR REPLACE INTO holdings (account_id, security_id, name, ticker, kind, quantity, value, cost)
       SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, value ->> 7 FROM json_each(?1)`,
    ).bind(JSON.stringify([...rows.values()].map((r) => [...r.of, r.quantity, r.value, r.cost]))),
  ];
}

/** Asks Plaid for a bank's logo and color, once. They are only decoration, so a failure waits for the next sync. */
async function bankLook(env: Env, itemId: string, institution_id: string) {
  const r = await plaid<{ institution?: { logo?: string | null; primary_color?: string | null } }>(env, '/institutions/get_by_id', {
    institution_id,
    country_codes: ['US'],
    options: { include_optional_metadata: true },
  }).catch(() => null);
  if (!r?.institution) return [];
  const { logo, primary_color: color } = r.institution;
  return [
    env.DB.prepare('UPDATE items SET logo = ?2, color = ?3 WHERE id = ?1').bind(
      itemId,
      logo && logo.length < 100_000 && /^[A-Za-z0-9+/=]+$/.test(logo) ? logo : '',
      color && /^#[0-9a-f]{6}$/i.test(color) ? color : null,
    ),
  ];
}

/** Copies every open account's balance into today's history. */
export const snapshot = (env: Env, today: string) => [
  env.DB.prepare('DELETE FROM balances WHERE date = ?1').bind(today),
  env.DB.prepare('INSERT INTO balances (date, account_id, balance) SELECT ?1, id, balance FROM accounts WHERE closed = 0').bind(today),
];

/**
 * Does one small piece of syncing for one login: a page of transactions, or the balances at the end.
 * Returns true while there is more to do.
 */
export async function syncStep(env: Env, item: ItemRow, today: string): Promise<boolean> {
  const db = env.DB;
  await db.prepare('UPDATE items SET tried_at = ?2 WHERE id = ?1').bind(item.id, new Date().toISOString()).run();
  try {
    const access_token = await open(env.TOKEN_KEY, item.id, item.access_token);
    let ready = true;
    const finish: D1PreparedStatement[] = [];
    if (item.kind === 'bank') {
      const from = item.page_cursor ?? item.cursor;
      const page = await plaid<SyncResponse>(env, '/transactions/sync', {
        access_token,
        ...(from ? { cursor: from } : {}),
        count: PAGE,
        options: { personal_finance_category_version: 'v2' },
      });
      const save = saveTransactions(env, page, addDays(item.created_on, -7));
      if (page.has_more) {
        await db.batch([...save, db.prepare('UPDATE items SET page_cursor = ?2 WHERE id = ?1').bind(item.id, page.next_cursor)]);
        return true;
      }
      // Just after connecting, Plaid can say it is finished while the cursor is still empty and rows are on the way.
      ready = !!page.next_cursor && !['NOT_READY', 'INITIAL_UPDATE_COMPLETE'].includes(page.transactions_update_status ?? '');
      finish.push(...save, db.prepare('UPDATE items SET cursor = ?2, page_cursor = NULL WHERE id = ?1').bind(item.id, page.next_cursor || null));
    }
    const { accounts } = await plaid<{ accounts: PlaidAccount[] }>(env, '/accounts/get', { access_token });
    finish.push(saveAccounts(env, item.id, accounts));
    if (item.kind === 'bank' && accounts.some((a) => a.type === 'credit' || a.type === 'loan')) {
      // Due dates are a bonus. Many banks don't share them, so a refusal here is not a failed sync.
      const l = await plaid<{ liabilities: Liabilities }>(env, '/liabilities/get', { access_token }).catch((e) => {
        if (e instanceof PlaidError && e.code !== 'ITEM_LOGIN_REQUIRED') return null;
        throw e;
      });
      if (l) finish.push(saveLiabilities(env, l.liabilities));
    }
    if (accounts.some((a) => group(a.type) === 'investment')) {
      // Some brokerages share only a balance. Keep whatever was saved before if this one won't answer.
      let refusal: string | null = null;
      const h = await plaid<HoldingsResponse>(env, '/investments/holdings/get', { access_token }).catch((e) => {
        if (e instanceof PlaidError && e.code !== 'ITEM_LOGIN_REQUIRED') {
          refusal = e.code;
          return null;
        }
        throw e;
      });
      if (h) finish.push(...saveHoldings(env, item.id, h));
      finish.push(db.prepare('UPDATE items SET holdings_error = ?2 WHERE id = ?1').bind(item.id, refusal));
    }
    if (item.institution_id && item.logo == null) finish.push(...(await bankLook(env, item.id, item.institution_id)));
    await db.batch([
      ...finish,
      db
        .prepare("UPDATE items SET status = 'ok', error = NULL, history_ready = ?2, synced_at = ?3, sync_day = ?4 WHERE id = ?1 AND status != 'removed'")
        .bind(item.id, ready ? 1 : 0, new Date().toISOString(), today),
      ...snapshot(env, today),
    ]);
    return false;
  } catch (e) {
    const code = e instanceof PlaidError ? e.code : 'SYNC_FAILED';
    if (code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') {
      // The bank's data changed part-way through. Plaid says to start this update over.
      await db.prepare('UPDATE items SET page_cursor = NULL WHERE id = ?1').bind(item.id).run();
      return true;
    }
    const login = code === 'ITEM_LOGIN_REQUIRED';
    // A broken login is tried once a day, in case the bank fixes itself. Other errors are tried again on the next run.
    await db
      .prepare("UPDATE items SET error = ?2, status = CASE WHEN ?3 THEN 'login_required' ELSE status END, sync_day = CASE WHEN ?3 THEN ?4 ELSE sync_day END WHERE id = ?1 AND status != 'removed'")
      .bind(item.id, code, login ? 1 : 0, today)
      .run();
    throw e;
  }
}

/** Adds contributions that have come due to accounts the person typed in. A synced account already has them in its balance. */
export async function postContributions(env: Env, today: string) {
  const { results } = await env.DB.prepare(
    `SELECT c.* FROM contributions c JOIN accounts a ON a.id = c.account_id
     WHERE a.item_id IS NULL AND a.closed = 0 AND c.posted_to < ?1 AND (c.end_on IS NULL OR c.end_on > c.posted_to)`,
  )
    .bind(today)
    .all<{ id: string; account_id: string; amount: number; employer: number; every: Every; anchor: string; start_on: string; end_on: string | null; posted_to: string }>();
  if (!results.length) return;
  await env.DB.batch([
    ...results.flatMap((c) => {
      const after = addDays(c.posted_to, 1);
      const n = datesOf(c.every, c.anchor, c.start_on > after ? c.start_on : after, c.end_on && c.end_on < today ? c.end_on : today).length;
      return [
        // Checking posted_to again means two runs at once can't add the same money twice.
        env.DB.prepare('UPDATE accounts SET balance = balance + ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM contributions WHERE id = ?3 AND posted_to = ?4)').bind(c.account_id, n * (c.amount + c.employer), c.id, c.posted_to),
        env.DB.prepare('UPDATE contributions SET posted_to = ?2 WHERE id = ?1 AND posted_to = ?3').bind(c.id, today, c.posted_to),
      ];
    }),
    ...snapshot(env, today),
  ]);
}

/** The scheduled job: one step for whichever login has waited longest. */
export async function syncNext(env: Env) {
  const today = await getToday(env);
  await postContributions(env, today);
  const item = await env.DB.prepare(
    `SELECT * FROM items WHERE status != 'removed'
       AND (sync_day IS NULL OR sync_day < ?1 OR (status = 'ok' AND (page_cursor IS NOT NULL OR history_ready = 0)))
     ORDER BY page_cursor IS NULL, tried_at LIMIT 1`,
  )
    .bind(today)
    .first<ItemRow>();
  if (item) await syncStep(env, item, today);
  else if (!(await env.DB.prepare('SELECT 1 FROM balances WHERE date = ?1 LIMIT 1').bind(today).first())) await env.DB.batch(snapshot(env, today));
}
