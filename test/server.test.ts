import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { BROKERS, fromPlaid, merchantOf, sortOut } from '../src/shared/categories';
import type { AppData, TransactionRow } from '../src/shared/types';
import { open, seal } from '../src/worker/crypto';
import type { Env } from '../src/worker/env';
import app from '../src/worker/index';
import { addDays, todayIn } from '../src/shared/dates';
import { postContributions, saveHoldings, saveTransactions, syncNext } from '../src/worker/sync';

type Data = Omit<AppData, 'transactions'> & { transactions: TransactionRow[] };
let env: Env;
let stop: () => Promise<void>;
const KEY = btoa('k'.repeat(32));

beforeAll(async () => {
  const p = await getPlatformProxy<Env>({ persist: false });
  stop = p.dispose;
  env = { DB: p.env.DB, PLAID_ENV: 'mock', TOKEN_KEY: KEY, DEV_OPEN: '1' };
  // The first request on an empty database sets up its own tables.
  expect((await send('GET', 'data')).status).toBe(200);
});
afterAll(() => stop());
beforeEach(async () => {
  vi.unstubAllGlobals();
  env.PLAID_ENV = 'mock';
  await env.DB.batch(['items', 'accounts', 'transactions', 'balances', 'cards', 'settings', 'rules', 'contributions', 'holdings', 'security_kinds', 'mixes'].map((t) => env.DB.prepare('DELETE FROM ' + t)));
});

const send = (method: string, path: string, body?: unknown, opts: { host?: string; headers?: object; env?: Partial<Env> } = {}) =>
  app.fetch!(
    new Request(`http://${opts.host ?? 'localhost'}/api/${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...opts.headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    }) as never,
    { ...env, ...opts.env },
    { waitUntil() {}, passThroughOnException() {} } as never,
  );
const call = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown) => {
  const r = await send(method, path, body);
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()) as T;
};
const connect = (bank: string, kind = 'bank') => call<{ id: string }>('POST', 'items', { publicToken: 'mock-public-' + bank, kind, institutionId: bank, institutionName: bank });
const syncAll = async (id: string) => {
  let steps = 1;
  while ((await call<{ more: boolean }>('POST', 'sync/' + id)).more) steps++;
  return steps;
};
const data = () => call<Data>('GET', 'data');

test('refuses everyone who has not come through Cloudflare Access', async () => {
  expect((await send('GET', 'data', undefined, { host: 'spearmint.example.workers.dev' })).status).toBe(403);
  expect((await send('GET', 'data', undefined, { env: { DEV_OPEN: undefined } })).status).toBe(403);

  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const pair = () => crypto.subtle.generateKey({ ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
  const [real, fake] = await Promise.all([pair(), pair()]);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', real.publicKey) as JsonWebKey), kid: 'k1' };
  const loads = vi.fn(async () => Response.json({ keys: [jwk] }));
  vi.stubGlobal('fetch', loads);
  const team = 'https://team.cloudflareaccess.com';
  const b64 = (b: ArrayBuffer | string) => Buffer.from(b as string).toString('base64url');
  const token = async (claims = {}, head = {}, key = real.privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    const t = b64(JSON.stringify({ alg: 'RS256', kid: 'k1', ...head })) + '.' + b64(JSON.stringify({ iss: team, aud: ['app'], email: 'Me@example.com', exp: now + 600, nbf: now, ...claims }));
    return t + '.' + b64(await crypto.subtle.sign(rsa, key, new TextEncoder().encode(t)));
  };
  const at = async (jwt?: string, more: Partial<Env> = {}) =>
    (await send('GET', 'data', undefined, { host: 'spearmint.example.workers.dev', headers: jwt ? { 'cf-access-jwt-assertion': jwt } : {}, env: { ACCESS_TEAM: team, ACCESS_AUD: 'app', ...more } })).status;
  const good = await token();
  expect(await at(good)).toBe(200);
  expect(await at(good, { ALLOWED_EMAIL: 'me@example.com' })).toBe(200);
  expect(await at(good, { ALLOWED_EMAIL: 'someone@example.com' })).toBe(403);
  expect(await at(good, { ACCESS_AUD: undefined })).toBe(403);
  expect(await at()).toBe(403);
  expect(await at('nonsense')).toBe(403);
  expect(await at(await token({}, {}, fake.privateKey))).toBe(403);
  expect(await at(await token({ aud: ['other'] }))).toBe(403);
  expect(await at(await token({ iss: 'https://evil.cloudflareaccess.com' }))).toBe(403);
  expect(await at(await token({ exp: Math.floor(Date.now() / 1000) - 5 }))).toBe(403);
  expect(await at(await token({}, { alg: 'none' }))).toBe(403);
  expect(await at(await token({}, { kid: 'k2' }))).toBe(403);
  const [h, , sig] = good.split('.');
  expect(await at(`${h}.${b64(JSON.stringify({ iss: team, aud: ['app'], exp: 9e9 }))}.${sig}`)).toBe(403);
  // The keys are kept, so bad requests don't make the app fetch them each time.
  expect(loads).toHaveBeenCalledTimes(1);
});

test('refuses changes sent from another website', async () => {
  expect((await send('PUT', 'settings', { timezone: 'UTC' }, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
  expect((await send('PUT', 'settings', { timezone: 'UTC' }, { headers: { 'content-type': 'text/plain' } })).status).toBe(403);
});

test('bank tokens are encrypted, tied to their bank, and never sent to the browser', async () => {
  const sealed = await seal(KEY, 'a', 'secret');
  expect(sealed).not.toContain('secret');
  expect(await open(KEY, 'a', sealed)).toBe('secret');
  await expect(open(KEY, 'b', sealed)).rejects.toThrow();
  await expect(seal(undefined, 'a', 'x')).rejects.toThrow('TOKEN_KEY');
  await connect('harbor');
  const row = await env.DB.prepare('SELECT access_token t FROM items').first<{ t: string }>();
  expect(row!.t).not.toContain('mock-access');
  const body = await (await send('GET', 'data')).text();
  expect(body).not.toContain('mock-access');
  expect(body).not.toContain(row!.t);
});

test('imports history in small steps, and a second sync adds nothing twice', async () => {
  const { id } = await connect('harbor');
  expect(await syncAll(id)).toBeGreaterThan(2);
  const first = await env.DB.prepare('SELECT count(*) n, sum(amount) s FROM transactions').first();
  await syncAll(id);
  expect(await env.DB.prepare('SELECT count(*) n, sum(amount) s FROM transactions').first()).toEqual(first);
  const d = await data();
  expect(d.accounts.find((a) => a.name === 'Checking')!.balance).toBe(421836);
  expect(d.accounts.find((a) => a.name === 'Everyday Card')!.balance).toBe(-84217);
  expect(d.snapshots.at(-1)!.net).toBe(421836 + 1865000 - 84217 - 738550);
  // Old purchases don't flood the review list.
  expect(d.transactions.filter((t) => !t[7]).every((t) => t[2] >= d.today.slice(0, 4))).toBe(true);
  expect(d.transactions.filter((t) => !t[7]).length).toBeLessThan(40);
});

test('a settled purchase replaces its pending copy and keeps what the person set', async () => {
  const t = { account_id: 'a', date: '2026-12-01', name: 'SHOP', amount: 12.34, pending: true, pending_transaction_id: null, personal_finance_category: { primary: null, detailed: 'FOOD_AND_DRINK_COFFEE' } };
  await env.DB.batch(saveTransactions(env, { added: [{ ...t, transaction_id: 'p' }], modified: [], removed: [] }, '2026-01-01'));
  await call('PATCH', 'transactions/p', { category: 'groceries', reviewed: true });
  const settled = { added: [{ ...t, transaction_id: 's', amount: 15, pending: false, pending_transaction_id: 'p' }], modified: [], removed: [{ transaction_id: 'p' }] };
  await env.DB.batch(saveTransactions(env, settled, '2026-01-01'));
  await env.DB.batch(saveTransactions(env, settled, '2026-01-01'));
  const { results } = await env.DB.prepare('SELECT id, amount, category, user_category, reviewed FROM transactions').all();
  expect(results).toEqual([{ id: 's', amount: 1500, category: 'dining', user_category: 'groceries', reviewed: 1 }]);
});

test('undo puts back the category Plaid gave', async () => {
  const { id } = await connect('northline');
  await syncAll(id);
  const t = (await data()).transactions[0];
  const now = async () => (await data()).transactions.find((x) => x[0] === t[0])![5];
  await call('PATCH', 'transactions/' + t[0], { category: 'travel' });
  expect(await now()).toBe('travel');
  await call('PATCH', 'transactions/' + t[0], { category: null });
  expect(await now()).toBe(t[5]);
  expect((await send('PATCH', 'transactions/' + t[0], { category: 'constructor' })).status).toBe(400);
});

test('a broken login is flagged, repaired in place, and uses no extra slot', async () => {
  const { id } = await connect('pinecrest');
  await syncAll(id);
  await call('POST', 'break-login/' + id);
  expect((await send('POST', 'sync/' + id)).status).toBe(502);
  expect((await data()).items[0]).toMatchObject({ status: 'login_required', error: 'ITEM_LOGIN_REQUIRED' });
  await call('POST', 'link-token', { itemId: id });
  await syncAll(id);
  const d = await data();
  expect(d.items[0]).toMatchObject({ status: 'ok', error: null });
  expect(d.slotsUsed).toBe(1);
});

test('disconnecting keeps past transactions and net worth, and the slot stays used', async () => {
  const { id } = await connect('harbor');
  await syncAll(id);
  await env.DB.prepare("INSERT INTO balances VALUES ('2026-01-01', 'chk', 5000)").run();
  const before = (await data()).transactions.length;
  await call('DELETE', 'items/' + id);
  const d = await data();
  expect(d.items).toEqual([]);
  expect(d.slotsUsed).toBe(1);
  expect(d.transactions.length).toBe(before);
  expect(d.accounts.every((a) => a.closed)).toBe(true);
  expect((await env.DB.prepare('SELECT access_token t FROM items').first<{ t: string }>())!.t).toBe('');
});

test('the scheduled job finishes every bank, then stays quiet until tomorrow', async () => {
  await connect('harbor');
  await connect('northline');
  await connect('summit', 'investments');
  for (let i = 0; i < 40; i++) await syncNext(env);
  const d = await data();
  expect(d.items.every((i) => i.syncedAt)).toBe(true);
  const tried = () => env.DB.prepare('SELECT max(tried_at) t FROM items').first('t');
  const t = await tried();
  await syncNext(env);
  expect(await tried()).toBe(t);
});

test('starts an update over when the bank data changes part-way through', async () => {
  const { id } = await connect('harbor');
  await call('POST', 'sync/' + id);
  env.PLAID_ENV = 'sandbox';
  Object.assign(env, { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret' });
  const seen: Request[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    seen.push(new Request(url, init));
    return Response.json({ error_code: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION', error_message: 'x' }, { status: 400 });
  });
  expect(await call('POST', 'sync/' + id)).toEqual({ more: true });
  expect(seen[0].url).toBe('https://sandbox.plaid.com/transactions/sync');
  expect(((await seen[0].json()) as { cursor: string }).cursor).toBe('100');
  expect(await env.DB.prepare('SELECT page_cursor FROM items').first('page_cursor')).toBeNull();
});

test('a bank that hides due dates still syncs', async () => {
  const { id } = await connect('northline');
  env.PLAID_ENV = 'sandbox';
  Object.assign(env, { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret' });
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/transactions/sync')) return Response.json({ added: [], modified: [], removed: [], next_cursor: '', has_more: false, transactions_update_status: 'NOT_READY' });
    if (url.endsWith('/accounts/get'))
      return Response.json({ accounts: [{ account_id: 'table', name: 'Table Card', official_name: null, mask: '1', type: 'credit', subtype: 'credit card', balances: { current: null, available: null, limit: null } }] });
    return Response.json({ error_code: 'NO_LIABILITY_ACCOUNTS', error_message: 'x' }, { status: 400 });
  });
  expect(await call('POST', 'sync/' + id)).toEqual({ more: false });
  const d = await data();
  expect(d.items[0]).toMatchObject({ status: 'ok', historyReady: false });
  // The bank sent no balance, so the last known one stays.
  expect(d.accounts[0].balance).toBe(-51640);
});

test("a loan or card's own side of a payment is not spending or income", async () => {
  const acct = (id: string, grp: string) => env.DB.prepare('INSERT INTO accounts (id, name, grp, balance) VALUES (?1, ?1, ?2, 0)').bind(id, grp);
  await env.DB.batch([acct('loan', 'loan'), acct('card', 'card'), acct('chk', 'cash')]);
  const today = new Date().toISOString().slice(0, 10);
  const row = (id: string, account_id: string, amount: number, detailed: string) => ({ transaction_id: id, account_id, date: today, name: id, amount, pending: false, pending_transaction_id: null, personal_finance_category: { primary: null, detailed } });
  const added = [
    row('received', 'loan', -900, 'LOAN_PAYMENTS_MORTGAGE_PAYMENT'), row('interest', 'loan', 40, 'BANK_FEES_INTEREST_CHARGE'),
    row('thanks', 'card', -300, 'LOAN_PAYMENTS_OTHER_PAYMENT'), row('fee', 'card', 5, 'BANK_FEES_LATE_FEES'), row('paid', 'chk', 900, 'LOAN_PAYMENTS_MORTGAGE_PAYMENT'),
  ];
  await env.DB.batch(saveTransactions(env, { added, modified: [], removed: [] }, today));
  const by = Object.fromEntries((await data()).transactions.map((t) => [t[0], t[5]]));
  expect(by).toEqual({ received: 'transfer', interest: 'transfer', thanks: 'transfer', fee: 'bills', paid: 'rent' });
  await call('PATCH', 'transactions/interest', { category: 'bills' });
  expect((await data()).transactions.find((t) => t[0] === 'interest')![5]).toBe('bills');
});

test('an empty cursor means the history is still on its way, and other loans get due dates', async () => {
  const { id } = await connect('harbor');
  env.PLAID_ENV = 'sandbox';
  Object.assign(env, { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret' });
  let next_cursor = '';
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/transactions/sync')) return Response.json({ added: [], modified: [], removed: [], next_cursor, has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE' });
    if (url.endsWith('/accounts/get'))
      return Response.json({ accounts: ['car', 'line'].map((account_id) => ({ account_id, name: account_id, official_name: null, mask: null, type: 'loan', subtype: 'auto', balances: { current: 100, available: null, limit: null } })) });
    const loan = (account_id: string) => ({ account_id, interest_rate: { percentage: 5.2 }, next_payment_amount: 265, next_payment_due_date: '2027-01-12' });
    return Response.json({ liabilities: { credit: null, loan: [loan('car')], line_of_credit: [loan('line')] } });
  });
  await call('POST', 'sync/' + id);
  let d = await data();
  expect(d.items[0].historyReady).toBe(false);
  for (const a of ['car', 'line']) expect(d.accounts.find((x) => x.id === a)).toMatchObject({ apr: 5.2, dueDate: '2027-01-12', dueAmount: 26500 });
  next_cursor = 'abc';
  await syncNext(env);
  d = await data();
  expect(d.items[0].historyReady).toBe(true);
});

test('typed-in accounts count toward net worth and can be changed or removed', async () => {
  const { id } = await call<{ id: string }>('POST', 'accounts', { name: 'Car', balance: 900000 });
  await call('POST', 'accounts', { name: 'Loan from family', balance: 100000, group: 'loan' });
  expect((await data()).snapshots.at(-1)!.net).toBe(800000);
  await call('PATCH', 'accounts/' + id, { balance: 850000 });
  expect((await data()).snapshots.at(-1)!.net).toBe(750000);
  await call('DELETE', 'accounts/' + id);
  expect((await data()).snapshots.at(-1)!.net).toBe(-100000);
  expect((await send('POST', 'accounts', { name: 'x', balance: 'lots' })).status).toBe(400);
});

test('adding an account does not look like a sudden gain', async () => {
  await env.DB.prepare("INSERT INTO balances VALUES (date('now', '-90 days'), 'old', 5000), (date('now', '-89 days'), 'old', 6000)").run();
  await env.DB.prepare("INSERT INTO accounts (id, name, grp, balance) VALUES ('old', 'Old', 'cash', 6000)").run();
  await call('POST', 'accounts', { name: 'Car', balance: 900000 });
  expect((await data()).snapshots.map((s) => s.net)).toEqual([905000, 906000, 906000]);
});

test('test-only actions are off with real banks', async () => {
  const { id } = await connect('harbor');
  expect((await send('POST', 'break-login/' + id, {}, { env: { PLAID_ENV: 'production' } })).status).toBe(404);
  expect((await send('POST', 'sample', {}, { env: { PLAID_ENV: 'sandbox' } })).status).toBe(404);
});

test('card payments and moves between accounts never count as spending', () => {
  expect(fromPlaid('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')).toBe('transfer');
  expect(fromPlaid('TRANSFER_OUT_ACCOUNT_TRANSFER')).toBe('transfer');
  expect(fromPlaid('LOAN_PAYMENTS_MORTGAGE_PAYMENT')).toBe('rent');
  expect(fromPlaid('LOAN_PAYMENTS_CAR_PAYMENT')).toBe('bills');
  expect(fromPlaid('INCOME_SALARY')).toBe('income');
  expect(fromPlaid('SOMETHING_NEW')).toBe('other');
  expect(fromPlaid(null)).toBe('other');
});

test('a mystery purchase can be named once and remembered for every one like it', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const row = (id: string, name: string, detailed: string | null = 'OTHER_OTHER') => ({ transaction_id: id, account_id: 'a', date: today, name, amount: 12, pending: false, pending_transaction_id: null, personal_finance_category: { primary: null, detailed } });
  const save = (...added: ReturnType<typeof row>[]) => env.DB.batch(saveTransactions(env, { added, modified: [], removed: [] }, today));
  await save(row('1', 'SQ *MKV 1001 PORTLAND'), row('2', 'SQ *MKV 2002 PORTLAND'), row('3', 'Bus', 'TRANSPORTATION_PUBLIC_TRANSIT'), row('4', '1234 #5'));
  const show = async () => Object.fromEntries((await data()).transactions.map((t) => [t[0], [t[3], t[5], t[7], t[8], t[9], t[10]]]));
  const fresh = await show();
  expect(fresh['1']).toEqual(['SQ *MKV 1001 PORTLAND', 'other', 0, 1, null, 0]);
  expect(fresh['3']).toEqual(['Bus', 'transport', 0, 0, null, 0]);

  // Just this one.
  await call('PATCH', 'transactions/1', { name: 'Coffee cart', category: 'dining', reviewed: true });
  expect((await show())['1']).toEqual(['Coffee cart', 'dining', 1, 0, 'SQ *MKV 1001 PORTLAND', 0]);
  expect((await show())['2']).toEqual(fresh['2']);

  // Every one, now and later.
  const before = await call<{ transaction: object; rule: null }>('PUT', 'rules/2', { name: 'Coffee cart', category: 'dining' });
  expect(before).toEqual({ transaction: { category: null, name: null, reviewed: false }, rule: null });
  await save(row('5', 'SQ *MKV 9 PORTLAND'));
  expect((await show())['5']).toEqual(['Coffee cart', 'dining', 1, 0, 'SQ *MKV 9 PORTLAND', 1]);
  // One purchase can still be different.
  await call('PATCH', 'transactions/5', { category: 'groceries' });
  expect((await show())['5'][1]).toBe('groceries');
  await call('PATCH', 'transactions/5', { category: null });

  // Undo.
  await call('DELETE', 'rules/2');
  await call('PATCH', 'transactions/2', before.transaction);
  expect((await show())['2']).toEqual(fresh['2']);

  expect((await send('PUT', 'rules/4', { category: 'dining' })).status).toBe(400);
  expect((await send('PUT', 'rules/2', { category: 'nope' })).status).toBe(400);
  expect((await send('PUT', 'rules/none', { category: 'dining' })).status).toBe(404);
});

test('the app and the database agree on which purchases are from the same place', async () => {
  const names = ["DENNY'S 366992 #6", 'AMAZON MKTPL*BPXHXXXJX', 'Amazon.com*BDX', 'TST*AMBAR - CLARENDON', 'AT&T, INC_1:2', 'Café Olé 12', '60904 09/21', "Trader Joe's"];
  for (const [i, n] of names.entries())
    await env.DB.prepare("INSERT INTO transactions (id, account_id, date, name, amount, category) VALUES (?1, 'a', '2026-01-01', ?2, 1, 'other')").bind('m' + i, n).run();
  const { results } = await env.DB.prepare('SELECT name, merchant FROM transactions').all<{ name: string; merchant: string }>();
  for (const r of results) expect(merchantOf(r.name)).toBe(r.merchant);
  expect(merchantOf(names[1])).toBe(merchantOf(names[2]));
});

test('an older database is brought up to date without losing anything', async () => {
  const { prepareDatabase } = await import('../src/worker/schema?again' as string);
  await env.DB.batch(
    ['DROP TABLE transactions', 'DROP TABLE rules', 'DROP TABLE contributions', 'ALTER TABLE items DROP COLUMN logo', 'ALTER TABLE items DROP COLUMN color', 'ALTER TABLE items DROP COLUMN holdings_error', 'DELETE FROM schema_version WHERE version > 1',
      "CREATE TABLE transactions (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, date TEXT NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL, category TEXT NOT NULL, user_category TEXT, plaid_category TEXT, pending INTEGER NOT NULL DEFAULT 0, reviewed INTEGER NOT NULL DEFAULT 0)",
      "INSERT INTO transactions VALUES ('e', 'a', '2026-12-02', 'E*TRADE ACH', 5000, 'transfer', NULL, 'TRANSFER_OUT_ACCOUNT_TRANSFER', 0, 1)",
      "INSERT INTO transactions VALUES ('u', 'a', '2026-12-01', 'Uber', 540, 'other', 'travel', 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', 0, 1)"].map((s) => env.DB.prepare(s)),
  );
  await prepareDatabase(env.DB);
  expect(await env.DB.prepare("SELECT category, user_category, user_name, merchant, reviewed FROM transactions WHERE id = 'u'").first()).toEqual({ category: 'transport', user_category: 'travel', user_name: null, merchant: 'uber', reviewed: 1 });
  expect(await env.DB.prepare("SELECT category FROM transactions WHERE id = 'e'").first('category')).toBe('invest');
});

test("a bank's logo is asked for once, and bad ones are ignored", async () => {
  const { id } = await connect('summit', 'investments');
  env.PLAID_ENV = 'sandbox';
  Object.assign(env, { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret' });
  let asked = 0;
  let institution: object | null = null;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/accounts/get')) return Response.json({ accounts: [] });
    asked++;
    return institution ? Response.json({ institution }) : Response.json({ error_code: 'INTERNAL_SERVER_ERROR', error_message: 'x' }, { status: 500 });
  });
  const look = async () => {
    await call('POST', 'sync/' + id);
    const { logo, color, status } = (await data()).items[0];
    return { logo, color, status };
  };
  expect(await look()).toEqual({ logo: null, color: null, status: 'ok' });
  institution = { logo: 'iVBORw0K', primary_color: '#E31837' };
  expect(await look()).toEqual({ logo: 'iVBORw0K', color: '#E31837', status: 'ok' });
  await look();
  expect(asked).toBe(2);
  await env.DB.prepare('UPDATE items SET logo = NULL').run();
  institution = { logo: '"><script>', primary_color: 'red;x' };
  expect(await look()).toEqual({ logo: null, color: null, status: 'ok' });
});

test('a bank sign-in is not used up when the token could not be saved', async () => {
  env.PLAID_ENV = 'sandbox';
  Object.assign(env, { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret', TOKEN_KEY: 'short' });
  let asked = 0;
  vi.stubGlobal('fetch', async () => (asked++, Response.json({ access_token: 'a', item_id: 'i' })));
  expect((await send('POST', 'items', { publicToken: 'p', institutionName: 'Bank' })).status).toBe(500);
  env.TOKEN_KEY = btoa('x'.repeat(32));
  expect((await send('POST', 'items', { publicToken: 'p', institutionName: 'B'.repeat(300) })).status).toBe(400);
  expect(asked).toBe(0);
});

test('contributions are added to a typed-in account once, and never to a synced one', async () => {
  const today = todayIn('UTC');
  const { id: typed } = await call<{ id: string }>('POST', 'accounts', { name: 'Fidelity 401(k)', balance: 1000000, group: 'investment' });
  await connect('summit', 'investments');
  const plan = { name: '401(k)', amount: 25000, match: 10000, every: 'week', anchor: today, since: 'year' };
  const { id } = await call<{ id: string }>('POST', 'contributions', { ...plan, accountId: typed });
  await call('POST', 'contributions', { ...plan, accountId: '401k' });
  const balances = async () => Object.fromEntries((await data()).accounts.map((a) => [a.id, a.balance]));
  expect(await balances()).toEqual({ [typed]: 1000000, '401k': 5248012 });
  const later = addDays(today, 15);
  await Promise.all([postContributions(env, later), postContributions(env, later)]);
  await postContributions(env, later);
  expect(await balances()).toEqual({ [typed]: 1070000, '401k': 5248012 });
  await call('PATCH', 'contributions/' + id, { stop: true });
  await postContributions(env, addDays(today, 60));
  expect((await balances())[typed]).toBe(1070000);
  expect((await data()).contributions.find((c) => c.id === id)).toMatchObject({ amount: 25000, match: 10000, endOn: today });
  await call('DELETE', 'contributions/' + id);
  expect((await data()).contributions).toHaveLength(1);
  for (const bad of [{ amount: 0 }, { every: 'daily' }, { anchor: '2026-02-31' }, { accountId: 'nope' }, { match: -5 }]) expect((await send('POST', 'contributions', { ...plan, ...bad })).status).toBe(400);
});

test('deposits to a brokerage count as investing, in new and old data', async () => {
  expect(sortOut('TRANSFER_OUT_ACCOUNT_TRANSFER', 'E*TRADE ACH TRNSFR', 50)).toBe('invest');
  expect(sortOut('TRANSFER_OUT_ACCOUNT_TRANSFER', 'To savings', 50)).toBe('transfer');
  expect(sortOut('TRANSFER_IN_ACCOUNT_TRANSFER', 'E*TRADE ACH TRNSFR', -50)).toBe('transfer');
  expect(sortOut('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', 'Fidelity card', 50)).toBe('transfer');
  const { default: sql } = (await import('../src/worker/schema.ts?raw' as string)) as { default: string };
  for (const b of BROKERS) expect(sql).toContain(`'%${b}%'`);
});

test('splitting a purchase and matching a payback, with undo', async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO accounts (id, name, grp, balance) VALUES ('a', 'Checking', 'cash', 0)"),
    env.DB.prepare("INSERT INTO transactions (id, account_id, date, name, amount, category, plaid_category, pending) VALUES ('din', 'a', ?1, 'Grill', 10000, 'dining', 'FOOD_AND_DRINK_RESTAURANT', 1), ('ven', 'a', ?1, 'Venmo', -5000, 'income', 'TRANSFER_IN_DEPOSIT', 0)").bind(todayIn('UTC')),
  ]);
  const row = async (id: string) => (await data()).transactions.find((t) => t[0] === id)!;
  const patch = async (id: string, body: object) => (await call<{ before: object }>('PATCH', 'transactions/' + id, body)).before;
  expect((await send('PATCH', 'transactions/ven', { paybackFor: 'din' })).status).toBe(400);
  for (const split of [{ people: 1 }, { people: 2.5 }, { people: 2, share: 10001 }, { people: 2, share: -1 }]) expect((await send('PATCH', 'transactions/din', { split })).status).toBe(400);
  expect((await send('PATCH', 'transactions/ven', { split: { people: 2 } })).status).toBe(400);
  await patch('din', { split: { people: 2, share: null } });
  expect((await row('din')).slice(11)).toEqual([2, null, 0, null]);
  const undoPay = await patch('ven', { paybackFor: 'din', reviewed: true });
  expect(await row('ven')).toMatchObject({ 5: 'transfer', 8: 0, 14: 'din' });

  // The pending dinner settles with a tip and a new id. The split and the payback follow it.
  const settled = { transaction_id: 'din2', account_id: 'a', date: todayIn('UTC'), name: 'Grill', amount: 120, pending: false, pending_transaction_id: 'din', personal_finance_category: { primary: null, detailed: 'FOOD_AND_DRINK_RESTAURANT' } };
  await env.DB.batch(saveTransactions(env, { added: [settled], modified: [], removed: [] }, '2020-01-01'));
  expect((await row('din2')).slice(4, 5).concat((await row('din2')).slice(11))).toEqual([12000, 2, null, 0, null]);
  expect((await row('ven'))[14]).toBe('din2');

  const undoSplit = await patch('din2', { split: null });
  expect(await row('ven')).toMatchObject({ 5: 'income', 14: null });
  await patch('din2', undoSplit);
  expect((await row('ven'))[14]).toBe('din2');
  const undoSettled = await patch('din2', { settled: true });
  expect((await row('din2'))[13]).toBe(1);
  await patch('din2', undoSettled);
  expect((await row('din2')).slice(11, 14)).toEqual([2, null, 0]);
  await patch('ven', undoPay);
  expect(await row('ven')).toMatchObject({ 5: 'income', 7: 0, 14: null });
});

test('holdings are replaced at each sync, and the person can correct them', async () => {
  const { id } = await connect('lakeview', 'investments');
  await syncAll(id);
  let d = await data();
  expect(d.holdings).toHaveLength(7);
  expect(d.holdings.find((h) => h.accountId === 'roth' && h.ticker === 'LVBD')).toMatchObject({ kind: 'bond', value: 421000, cost: 439000 });
  expect(d.holdings.find((h) => h.name === 'Cash')).toMatchObject({ ticker: null, kind: 'cash' });
  await env.DB.prepare("INSERT INTO holdings VALUES ('roth', 'sold', 'Sold', NULL, 'stock', 1, 1, NULL)").run();
  const sec = d.holdings.find((h) => h.ticker === 'LVTM')!.securityId;
  await call('PUT', 'kinds/' + encodeURIComponent(sec), { kind: 'mixed' });
  await syncAll(id);
  d = await data();
  expect(d.holdings).toHaveLength(7);
  expect(d.holdings.filter((h) => h.securityId === sec).map((h) => h.kind)).toEqual(['mixed', 'mixed']);
  await call('PUT', 'mixes/brk', { mix: { fund: 60, bond: 40 } });
  expect((await data()).mixes).toEqual([{ accountId: 'brk', mix: { fund: 60, bond: 40 } }]);
  await call('PUT', 'mixes/brk', { mix: {} });
  expect((await data()).mixes).toEqual([]);
  for (const mix of [{ fund: 60, bond: 41 }, { gold: 5 }, { fund: -5 }, { fund: 1.5 }]) expect((await send('PUT', 'mixes/brk', { mix })).status).toBe(400);
  expect((await send('PUT', 'kinds/x', { kind: 'nope' })).status).toBe(400);
  await call('DELETE', 'items/' + id);
  expect((await data()).holdings).toEqual([]);
});

test('the same investment bought twice is added up, and unvested shares are left out', async () => {
  await env.DB.prepare("INSERT INTO accounts (id, item_id, name, grp, balance) VALUES ('p', 'i', 'Plan', 'investment', 0)").run();
  const h = { account_id: 'p', security_id: 's', quantity: 1, institution_value: 10, cost_basis: 6 };
  await env.DB.batch(saveHoldings(env, 'i', {
    holdings: [h, { ...h, institution_value: 5, cost_basis: 2 }, { ...h, security_id: 'r', quantity: 10, institution_value: 1000, vested_quantity: 4, vested_value: 400 }],
    securities: [{ security_id: 's', name: 'Acme', ticker_symbol: 'ACME', type: 'equity', is_cash_equivalent: false }],
  }));
  expect((await data()).holdings).toMatchObject([{ securityId: 'r', name: 'Unnamed investment', value: 40000, quantity: 4, cost: null }, { securityId: 's', value: 1500, cost: 800, quantity: 2 }]);
});
