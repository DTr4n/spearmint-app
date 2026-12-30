import { isCategory, isSpend } from '../shared/categories';
import { isEvery } from '../shared/contributions';
import { isKind } from '../shared/holdings';
import { addDays, addMonths, isTimeZone, todayIn } from '../shared/dates';
import { signedIn } from './access';
import { open, seal } from './crypto';
import type { Env } from './env';
import { breakMockLogin, MOCK_BANKS } from './mockPlaid';
import { prepareDatabase } from './schema';
import { plaid, PlaidError, type PlaidAccount } from './plaid';
import { getToday, postContributions, saveAccounts, snapshot, syncNext, syncStep, type ItemRow } from './sync';

class Refused extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const json = (value: unknown, status = 200) => raw(JSON.stringify(value), status);
const raw = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Cloudflare Access must have signed the person in. Without it every request is refused. */
async function checkAccess(req: Request, env: Env) {
  const host = new URL(req.url).hostname;
  if (env.DEV_OPEN === '1' && (host === 'localhost' || host === '127.0.0.1')) return;
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) throw new Refused(403, 'Turn on Cloudflare Access for this app first.');
  const who = await signedIn(req, env);
  if (!who) throw new Refused(403, 'Sign in again to open Spearmint.');
  if (env.ALLOWED_EMAIL && who.email?.toLowerCase() !== env.ALLOWED_EMAIL.toLowerCase()) throw new Refused(403, 'This app is private.');
}

/** Refuses changes sent by other websites the person has open. */
function checkSameSite(req: Request) {
  const site = req.headers.get('sec-fetch-site');
  if ((site && site !== 'same-origin') || !req.headers.get('content-type')?.startsWith('application/json'))
    throw new Refused(403, 'That request did not come from Spearmint.');
}

type Body = Record<string, unknown>;
const text = (v: unknown, name: string, max = 200) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Refused(400, `Check the ${name}.`);
  return v.trim();
};
const amount = (v: unknown, name: string) => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || Math.abs(v) > 1e12) throw new Refused(400, `Check the ${name}.`);
  return v;
};
const getItem = async (env: Env, id: string) => {
  const item = await env.DB.prepare("SELECT * FROM items WHERE id = ?1 AND status != 'removed'").bind(id).first<ItemRow>();
  if (!item) throw new Refused(404, 'That bank is not connected.');
  return item;
};

/** Everything the screens need. The database builds the JSON, which costs the server almost nothing. */
async function getData(env: Env) {
  const tz = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<string>('value')) ?? 'UTC';
  const today = todayIn(tz);
  await postContributions(env, today);
  const list = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args);
  const parts = await env.DB.batch<{ j: string }>([
    list(`SELECT json_group_array(json_object('id', id, 'kind', kind, 'institutionId', institution_id, 'name', institution_name, 'status', status,
            'error', error, 'historyReady', json(iif(history_ready, 'true', 'false')), 'syncedAt', synced_at,
            'logo', nullif(logo, ''), 'color', color)) j
          FROM (SELECT * FROM items WHERE status != 'removed' ORDER BY created_on, institution_name)`),
    list(`SELECT json_group_array(json_object('id', id, 'itemId', item_id, 'name', name, 'mask', mask, 'group', grp, 'subtype', subtype, 'balance', balance,
            'available', available, 'limit', credit_limit, 'apr', apr, 'dueDate', due_date, 'dueAmount', due_amount, 'minDue', min_due,
            'closed', json(iif(closed, 'true', 'false')))) j FROM accounts`),
    list(
      // A loan or card also lists the payments it receives. The money already counted when it left checking,
      // so those rows are transfers, whatever Plaid calls them. The same goes for moves inside an investment account.
      // What the person said about one purchase comes first, then what they said about every purchase from there.
      `SELECT json_group_array(json_array(id, account_id, date, coalesce(user_name, rule_name, name), amount,
              iif(paid_for IS NOT NULL, 'transfer', coalesce(user_category, iif(own, 'transfer', coalesce(rule_category, category)))), pending, max(reviewed, rule_category IS NOT NULL),
              paid_for IS NULL AND user_category IS NULL AND rule_category IS NULL AND NOT own AND (category = 'other' OR coalesce(plaid_category, '') LIKE '%\\_FROM\\_APPS' ESCAPE '\\'),
              iif(coalesce(user_name, rule_name) IS NULL, NULL, name), rule_category IS NOT NULL,
              people, my_share, settled, paid_for)) j
       FROM (SELECT t.*, s.id paid_for, r.name rule_name, r.category rule_category,
                    coalesce(a.grp = 'loan' OR (a.grp = 'investment' AND t.category = 'invest') OR (a.grp = 'card' AND t.plaid_category LIKE 'LOAN\\_PAYMENTS%' ESCAPE '\\'), 0) own
             FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN rules r ON r.merchant = t.merchant
                  LEFT JOIN transactions s ON s.id = t.payback_for AND s.people IS NOT NULL
             WHERE t.date >= ?1 ORDER BY t.date DESC, t.id)`,
      addMonths(today, -12).slice(0, 8) + '01',
    ),
    // Before an account was added, count it at its first known balance. Otherwise adding one looks like a sudden gain or loss.
    list(
      `WITH firsts AS (SELECT account_id, min(date) d, balance FROM balances GROUP BY account_id)
       SELECT json_group_array(json_object('date', date, 'net', net)) j FROM (
         SELECT date, sum(balance) + coalesce((SELECT sum(f.balance) FROM firsts f WHERE f.d > b.date), 0) net
         FROM balances b WHERE date >= ?1 GROUP BY date ORDER BY date)`,
      addMonths(today, -24),
    ),
    list(`SELECT json_group_array(json_object('accountId', account_id, 'rates', json(rates), 'capCategory', cap_category, 'capAmount', cap_amount)) j FROM cards`),
    list('SELECT CAST(count(*) AS TEXT) j FROM items'),
    list(`SELECT json_group_array(json_object('id', id, 'name', name, 'accountId', account_id, 'amount', amount, 'match', employer, 'every', every,
            'anchor', anchor, 'startOn', start_on, 'endOn', end_on)) j FROM (SELECT * FROM contributions ORDER BY end_on IS NOT NULL, start_on)`),
    list(`SELECT json_group_array(json_object('accountId', h.account_id, 'securityId', h.security_id, 'name', h.name, 'ticker', h.ticker, 'kind', coalesce(k.kind, h.kind),
            'quantity', h.quantity, 'value', h.value, 'cost', h.cost)) j
          FROM holdings h JOIN accounts a ON a.id = h.account_id AND a.closed = 0 LEFT JOIN security_kinds k ON k.security_id = h.security_id`),
    list(`SELECT json_group_array(json_object('accountId', account_id, 'mix', json(mix))) j FROM mixes`),
  ]);
  const [items, accounts, transactions, snapshots, cards, slots, contributions, holdings, mixes] = parts.map((p) => p.results[0].j);
  return raw(
    `{"env":${JSON.stringify(env.PLAID_ENV)},"today":"${today}","timezone":${JSON.stringify(tz)},"slotsUsed":${slots},"items":${items},` +
      `"accounts":${accounts},"transactions":${transactions},"snapshots":${snapshots},"cards":${cards},"contributions":${contributions},"holdings":${holdings},"mixes":${mixes}}`,
  );
}

async function linkToken(env: Env, b: Body) {
  const common = {
    client_name: 'Spearmint',
    language: 'en',
    country_codes: ['US'],
    user: { client_user_id: 'owner' },
    ...(env.PLAID_REDIRECT_URI ? { redirect_uri: env.PLAID_REDIRECT_URI } : {}),
  };
  if (b.itemId) {
    // Update mode repairs a login in place. Adding the bank again would use another Trial slot.
    const item = await getItem(env, text(b.itemId, 'bank'));
    const access_token = await open(env.TOKEN_KEY, item.id, item.access_token);
    return plaid<{ link_token: string }>(env, '/link/token/create', { ...common, access_token });
  }
  return plaid<{ link_token: string }>(env, '/link/token/create', {
    ...common,
    ...(b.kind === 'investments'
      ? { products: ['investments'] }
      : { products: ['transactions'], optional_products: ['liabilities', 'investments'], transactions: { days_requested: 730 } }),
  });
}

async function connect(env: Env, b: Body) {
  const kind = b.kind === 'investments' ? 'investments' : 'bank';
  const public_token = text(b.publicToken, 'bank sign-in', 500);
  const name = text(b.institutionName || 'Bank', 'bank name');
  const today = await getToday(env);
  // Find out about a missing or broken key now, not after Plaid has handed over a token that then can't be saved.
  await seal(env.TOKEN_KEY, 'check', 'check');
  const { access_token, item_id } = await plaid<{ access_token: string; item_id: string }>(env, '/item/public_token/exchange', { public_token });
  // Save the token before anything else can fail. A lost token is a wasted Trial slot.
  await env.DB.prepare(
    `INSERT INTO items (id, kind, institution_id, institution_name, access_token, history_ready, created_on) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (id) DO UPDATE SET access_token = excluded.access_token, status = 'ok', error = NULL, cursor = NULL, page_cursor = NULL, sync_day = NULL`,
  )
    .bind(
      item_id, kind, typeof b.institutionId === 'string' ? b.institutionId : null,
      name, await seal(env.TOKEN_KEY, item_id, access_token), kind === 'investments' ? 1 : 0, today,
    )
    .run();
  const { accounts } = await plaid<{ accounts: PlaidAccount[] }>(env, '/accounts/get', { access_token }).catch(() => ({ accounts: [] }));
  if (accounts.length) await saveAccounts(env, item_id, accounts).run();
  return item_id;
}

async function disconnect(env: Env, id: string) {
  const item = await getItem(env, id);
  const access_token = await open(env.TOKEN_KEY, item.id, item.access_token);
  await plaid(env, '/item/remove', { access_token }).catch((e) => {
    if (!(e instanceof PlaidError && ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN'].includes(e.code))) throw e;
  });
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET status = 'removed', access_token = '' WHERE id = ?1").bind(id),
    env.DB.prepare('DELETE FROM holdings WHERE account_id IN (SELECT id FROM accounts WHERE item_id = ?1)').bind(id),
    env.DB.prepare('UPDATE accounts SET closed = 1 WHERE item_id = ?1').bind(id),
    ...snapshot(env, await getToday(env)),
  ]);
}

/** Mock mode only: connects every sample bank and makes up two years of balances. */
async function loadSample(env: Env) {
  const today = await getToday(env);
  for (const [key, bank] of Object.entries(MOCK_BANKS))
    await connect(env, { publicToken: 'mock-public-' + key, kind: bank.kind, institutionId: key, institutionName: bank.name });
  const { results } = await env.DB.prepare('SELECT id, balance FROM accounts WHERE item_id IS NOT NULL').all<{ id: string; balance: number }>();
  const rows: unknown[][] = [];
  for (let n = 728; n > 0; n -= 4)
    for (const a of results) {
      const wave = 1 + Math.sin(n / 23) * 0.025 + Math.sin(n / 7) * 0.006;
      rows.push([addDays(today, -n), a.id, Math.round(a.balance * (1 + (a.balance < 0 ? n / 1100 : -n / 1900)) * wave)]);
    }
  const rates: [string, object, string | null, number | null][] = [
    ['everyday', { other: 2 }, null, null],
    ['table', { other: 1, groceries: 3, dining: 4, streaming: 3 }, null, null],
    ['quarter', { other: 1, online: 5, drugstore: 3 }, 'online', 150000],
  ];
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO balances (date, account_id, balance) SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?1)').bind(JSON.stringify(rows)),
    env.DB.prepare("INSERT OR IGNORE INTO contributions (id, name, account_id, amount, employer, every, anchor, start_on, posted_to) VALUES ('sample', '401(k)', '401k', 25000, 10000, '2weeks', '2025-01-09', ?1, ?2)").bind(addMonths(today, -12).slice(0, 8) + '01', today),
    ...rates.map((r) => env.DB.prepare('INSERT OR IGNORE INTO cards (account_id, rates, cap_category, cap_amount) VALUES (?1, ?2, ?3, ?4)').bind(r[0], JSON.stringify(r[1]), r[2], r[3])),
  ]);
}

const GONE = 'That transaction has changed. Refresh and try again.';
async function getMerchant(env: Env, id: string) {
  const t = await env.DB.prepare(
    `SELECT t.merchant, t.amount, t.user_category, t.user_name, t.reviewed, t.people, t.my_share, t.settled, t.payback_for, r.name rule_name, r.category rule_category
     FROM transactions t LEFT JOIN rules r ON r.merchant = t.merchant WHERE t.id = ?1`,
  )
    .bind(id)
    .first<{ merchant: string; amount: number; people: number | null; my_share: number | null; settled: number; payback_for: string | null; user_category: string | null; user_name: string | null; reviewed: number; rule_name: string | null; rule_category: string | null }>();
  if (!t) throw new Refused(404, GONE);
  return t;
}

async function handle(req: Request, env: Env): Promise<Response> {
  const path = new URL(req.url).pathname.slice('/api/'.length);
  const [area, rawId] = path.split('/');
  const id = rawId ? decodeURIComponent(rawId) : '';
  const route = req.method + ' ' + area + (id ? '/:id' : '');
  if (route === 'GET data') return getData(env);
  if (req.method === 'GET') throw new Refused(404, 'Not found.');
  checkSameSite(req);
  const b = ((await req.json().catch(() => null)) ?? {}) as Body;

  switch (route) {
    case 'POST link-token':
      return json({ linkToken: (await linkToken(env, b)).link_token });
    case 'POST items':
      return json({ id: await connect(env, b) });
    case 'DELETE items/:id':
      await disconnect(env, id);
      return json({});
    case 'POST sync/:id':
      return json({ more: await syncStep(env, await getItem(env, id), await getToday(env)) });
    case 'PATCH transactions/:id': {
      if ('category' in b && b.category !== null && !isCategory(b.category)) throw new Refused(400, 'Check the category.');
      const was = await getMerchant(env, id);
      const split = b.split as { people?: unknown; share?: unknown } | null | undefined;
      if (split) {
        const { people, share } = split;
        if (was.amount <= 0) throw new Refused(400, 'Only a purchase can be split.');
        if (!Number.isInteger(people) || (people as number) < 2 || (people as number) > 50) throw new Refused(400, 'Check how many people.');
        if (share != null && !(amount(share, 'share') >= 0 && (share as number) <= was.amount)) throw new Refused(400, 'Your share has to be between zero and the full price.');
      }
      const payback = b.paybackFor == null ? null : text(b.paybackFor, 'purchase');
      if (payback && (was.amount >= 0 || !(await env.DB.prepare('SELECT 1 FROM transactions WHERE id = ?1 AND people IS NOT NULL').bind(payback).first())))
        throw new Refused(400, 'That can only be matched to a purchase you split.');
      await env.DB.prepare(
        `UPDATE transactions SET user_category = iif(?2, ?3, user_category), user_name = iif(?4, ?5, user_name), reviewed = coalesce(?6, reviewed),
           people = iif(?7, ?8, people), my_share = iif(?7, ?9, my_share), settled = coalesce(?10, iif(?7, 0, settled)), payback_for = iif(?11, ?12, payback_for) WHERE id = ?1`,
      )
        .bind(
          id, 'category' in b ? 1 : 0, (b.category as string) ?? null,
          'name' in b ? 1 : 0, b.name == null ? null : text(b.name, 'name', 80), typeof b.reviewed === 'boolean' ? +b.reviewed : null,
          'split' in b ? 1 : 0, (split?.people as number) ?? null, (split?.share as number) ?? null, typeof b.settled === 'boolean' ? +b.settled : null,
          'paybackFor' in b ? 1 : 0, payback,
        )
        .run();
      return json({
        before: {
          category: was.user_category, name: was.user_name, reviewed: !!was.reviewed,
          ...('split' in b || 'settled' in b ? { split: was.people ? { people: was.people, share: was.my_share } : null, settled: !!was.settled } : {}),
          ...('paybackFor' in b ? { paybackFor: was.payback_for } : {}),
        },
      });
    }
    case 'PUT rules/:id': {
      // The id is any purchase from that place. Answers with how things were, so the person can undo it.
      if (!isCategory(b.category)) throw new Refused(400, 'Check the category.');
      const t = await getMerchant(env, id);
      if (!t.merchant) throw new Refused(400, "The bank's text is only numbers, so Spearmint can't recognize the next one.");
      await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO rules (merchant, name, category) VALUES (?1, ?2, ?3)').bind(t.merchant, b.name == null ? null : text(b.name, 'name', 80), b.category),
        env.DB.prepare('UPDATE transactions SET user_category = NULL, user_name = NULL, reviewed = 1 WHERE id = ?1').bind(id),
      ]);
      return json({
        transaction: { category: t.user_category, name: t.user_name, reviewed: !!t.reviewed },
        rule: t.rule_category ? { category: t.rule_category, name: t.rule_name } : null,
      });
    }
    case 'DELETE rules/:id':
      await env.DB.prepare('DELETE FROM rules WHERE merchant = ?1').bind((await getMerchant(env, id)).merchant).run();
      return json({});
    case 'POST accounts': {
      const newId = 'manual-' + crypto.randomUUID();
      const grp = b.group === 'loan' || b.group === 'investment' ? b.group : 'other';
      const value = Math.abs(amount(b.balance, 'amount'));
      await env.DB.batch([
        env.DB.prepare('INSERT INTO accounts (id, name, grp, balance) VALUES (?1, ?2, ?3, ?4)').bind(newId, text(b.name, 'name', 60), grp, grp === 'loan' ? -value : value),
        ...snapshot(env, await getToday(env)),
      ]);
      return json({ id: newId });
    }
    case 'PATCH accounts/:id': {
      const value = Math.abs(amount(b.balance, 'amount'));
      const [r] = await env.DB.batch([
        env.DB.prepare("UPDATE accounts SET balance = iif(grp = 'loan', -?2, ?2) WHERE id = ?1 AND item_id IS NULL").bind(id, value),
        ...snapshot(env, await getToday(env)),
      ]);
      if (!r.meta.changes) throw new Refused(404, 'Only accounts you typed in can be edited.');
      return json({});
    }
    case 'PUT kinds/:id':
      if (!isKind(b.kind)) throw new Refused(400, 'Check the type.');
      await env.DB.prepare('INSERT OR REPLACE INTO security_kinds (security_id, kind) VALUES (?1, ?2)').bind(id, b.kind).run();
      return json({});
    case 'PUT mixes/:id': {
      const mix = Object.entries((b.mix ?? {}) as object);
      if (mix.some(([k, v]) => !isKind(k) || !Number.isInteger(v) || v <= 0) || mix.reduce((a, [, v]) => a + v, 0) > 100) throw new Refused(400, 'Check the percentages.');
      if (!(await env.DB.prepare("SELECT 1 FROM accounts WHERE id = ?1 AND closed = 0 AND grp = 'investment'").bind(id).first())) throw new Refused(404, 'That account is gone.');
      await (mix.length
        ? env.DB.prepare('INSERT OR REPLACE INTO mixes (account_id, mix) VALUES (?1, ?2)').bind(id, JSON.stringify(Object.fromEntries(mix)))
        : env.DB.prepare('DELETE FROM mixes WHERE account_id = ?1').bind(id)
      ).run();
      return json({});
    }
    case 'POST contributions': {
      const today = await getToday(env);
      const { every, anchor, since } = b;
      const each = amount(b.amount, 'amount');
      const employer = amount(b.match ?? 0, "employer's amount");
      if (each <= 0 || employer < 0) throw new Refused(400, 'Check the amount.');
      if (!isEvery(every)) throw new Refused(400, 'Check how often it happens.');
      if (typeof anchor !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(anchor) || Number.isNaN(Date.parse(anchor)) || addDays(anchor, 0) !== anchor || anchor > addDays(today, 1) || anchor < addMonths(today, -24))
        throw new Refused(400, 'Pick a payday from the last two years.');
      const into = b.accountId == null ? null : text(b.accountId, 'account');
      if (into && !(await env.DB.prepare("SELECT 1 FROM accounts WHERE id = ?1 AND closed = 0 AND grp = 'investment'").bind(into).first())) throw new Refused(400, 'Check the account.');
      const start = since === 'year' ? addMonths(today, -12).slice(0, 8) + '01' : since === 'next' ? addDays(today, 1) : today.slice(0, 8) + '01';
      const newId = crypto.randomUUID();
      // The balance the person typed in already holds everything up to today.
      await env.DB.prepare('INSERT INTO contributions (id, name, account_id, amount, employer, every, anchor, start_on, posted_to) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
        .bind(newId, text(b.name, 'name', 60), into, each, employer, every, anchor, start, today)
        .run();
      return json({ id: newId });
    }
    case 'PATCH contributions/:id': {
      if (b.stop !== true) throw new Refused(400, 'Nothing to change.');
      await env.DB.prepare('UPDATE contributions SET end_on = ?2 WHERE id = ?1 AND end_on IS NULL').bind(id, await getToday(env)).run();
      return json({});
    }
    case 'DELETE contributions/:id':
      await env.DB.prepare('DELETE FROM contributions WHERE id = ?1').bind(id).run();
      return json({});
    case 'DELETE accounts/:id':
      await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET closed = 1 WHERE id = ?1 AND item_id IS NULL').bind(id),
        ...snapshot(env, await getToday(env)),
      ]);
      return json({});
    case 'PUT cards/:id': {
      const rates: Record<string, number> = {};
      for (const [k, v] of Object.entries((b.rates ?? {}) as object)) {
        if (!isSpend(k) || typeof v !== 'number' || !(v >= 0 && v <= 100)) throw new Refused(400, 'Check the rates.');
        rates[k] = v;
      }
      const cap = b.capCategory != null && b.capAmount != null;
      if (cap && !isSpend(String(b.capCategory))) throw new Refused(400, 'Check the limit.');
      await env.DB.prepare('INSERT OR REPLACE INTO cards (account_id, rates, cap_category, cap_amount) VALUES (?1, ?2, ?3, ?4)')
        .bind(id, JSON.stringify(rates), cap ? String(b.capCategory) : null, cap ? Math.abs(amount(b.capAmount, 'limit')) : null)
        .run();
      return json({});
    }
    case 'PUT settings':
      if (!isTimeZone(b.timezone)) throw new Refused(400, 'Check the time zone.');
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('timezone', ?1)").bind(b.timezone).run();
      return json({});
    case 'POST sample':
      if (env.PLAID_ENV !== 'mock') break;
      await loadSample(env);
      return json({});
    case 'POST break-login/:id': {
      // For testing the "Sign in again" path. Never available with real banks.
      if (env.PLAID_ENV === 'production') break;
      const item = await getItem(env, id);
      const access_token = await open(env.TOKEN_KEY, item.id, item.access_token);
      if (env.PLAID_ENV === 'mock') breakMockLogin(access_token);
      else await plaid(env, '/sandbox/item/reset_login', { access_token });
      return json({});
    }
  }
  throw new Refused(404, 'Not found.');
}

export default {
  async fetch(req, env, ctx) {
    try {
      await checkAccess(req, env);
      await prepareDatabase(env.DB);
      return await handle(req, env);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      if (e instanceof PlaidError) return json({ error: e.message, code: e.code }, 502);
      console.error(e instanceof Error ? e.message : 'Unknown error');
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  },
  async scheduled(_event, env) {
    await prepareDatabase(env.DB)
      .then(() => syncNext(env))
      .catch((e) => console.error('Sync failed:', e instanceof PlaidError ? e.code : e instanceof Error ? e.message : e));
  },
} satisfies ExportedHandler<Env>;
