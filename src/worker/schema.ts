/**
 * The database tables. The app sets these up itself the first time it runs, so hosting needs no extra step.
 * To change a table later, add a new entry at the end. Never edit one that has already run.
 */
const MERCHANT = `iif(name LIKE 'amazon%' OR name LIKE 'amzn%', 'amazon', ${[...'0123456789 *#/._,:&-', "''"].reduce((sql, c) => `replace(${sql}, '${c}', '')`, 'lower(name)')})`;

const MIGRATIONS = [
  `
-- One row per bank login. Removed logins stay, because each one uses up a Plaid Trial slot for good.
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                      -- 'bank' or 'investments'
  institution_id TEXT,
  institution_name TEXT NOT NULL,
  access_token TEXT NOT NULL,              -- encrypted
  cursor TEXT,                             -- last finished transaction sync
  page_cursor TEXT,                        -- set while a sync is part-way through its pages
  history_ready INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',       -- 'ok', 'login_required' or 'removed'
  error TEXT,
  created_on TEXT NOT NULL,
  synced_at TEXT,
  sync_day TEXT,                           -- last day a sync finished, or needed a sign-in
  tried_at TEXT
);

-- Money is whole cents. Balances are signed: debts are negative.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  item_id TEXT,                            -- null for accounts typed in by hand
  name TEXT NOT NULL,
  mask TEXT,
  grp TEXT NOT NULL,                       -- 'cash', 'card', 'investment', 'loan' or 'other'
  subtype TEXT,
  balance INTEGER NOT NULL,
  available INTEGER,
  credit_limit INTEGER,
  apr REAL,
  due_date TEXT,
  due_amount INTEGER,
  min_due INTEGER,
  closed INTEGER NOT NULL DEFAULT 0
);

-- Amounts follow Plaid: positive is money out, negative is money in.
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  category TEXT NOT NULL,
  user_category TEXT,
  plaid_category TEXT,
  pending INTEGER NOT NULL DEFAULT 0,
  reviewed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS transactions_date ON transactions (date);

-- A daily copy of every balance. Plaid only gives current balances, so this is the net worth history.
CREATE TABLE IF NOT EXISTS balances (
  date TEXT NOT NULL,
  account_id TEXT NOT NULL,
  balance INTEGER NOT NULL,
  PRIMARY KEY (date, account_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS cards (
  account_id TEXT PRIMARY KEY,
  rates TEXT NOT NULL,                     -- JSON, category to percent
  cap_category TEXT,
  cap_amount INTEGER                       -- cents per calendar quarter
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  `
-- What the person calls a purchase, and what they want done with every purchase from the same place.
ALTER TABLE transactions ADD COLUMN user_name TEXT;
ALTER TABLE transactions ADD COLUMN merchant TEXT GENERATED ALWAYS AS (${MERCHANT}) VIRTUAL;
CREATE TABLE IF NOT EXISTS rules (
  merchant TEXT PRIMARY KEY,
  name TEXT,
  category TEXT NOT NULL
);
-- Sort purchases that were already saved into the newer, more exact categories.
UPDATE transactions SET category = CASE
  WHEN plaid_category LIKE 'TRANSPORTATION%' OR plaid_category = 'GENERAL_SERVICES_AUTOMOTIVE' THEN 'transport'
  WHEN plaid_category LIKE 'MEDICAL%' OR plaid_category LIKE 'PERSONAL_CARE%' THEN 'health'
  WHEN plaid_category LIKE 'ENTERTAINMENT%' THEN 'fun'
  WHEN plaid_category LIKE 'HOME_IMPROVEMENT%' THEN 'rent'
  WHEN plaid_category LIKE 'BANK_FEES%' OR plaid_category IN ('GENERAL_SERVICES_STORAGE', 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT') THEN 'bills'
  ELSE category END
WHERE category = 'other';
`,
  `
ALTER TABLE items ADD COLUMN logo TEXT;   -- null: not asked yet, empty: Plaid has none
ALTER TABLE items ADD COLUMN color TEXT;
`,
  `
-- Money invested straight from pay, which no bank account ever sees.
CREATE TABLE IF NOT EXISTS contributions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_id TEXT,
  amount INTEGER NOT NULL,                 -- cents each time, from the person's pay
  employer INTEGER NOT NULL DEFAULT 0,     -- cents each time, added by the employer
  every TEXT NOT NULL,                     -- 'week', '2weeks', 'twice' or 'month'
  anchor TEXT NOT NULL,                    -- any day it happened, which sets the rhythm
  start_on TEXT NOT NULL,
  end_on TEXT,
  posted_to TEXT NOT NULL                  -- the last day already added to a typed-in account
);
-- Transfers to a brokerage used to be sorted with every other transfer.
UPDATE transactions SET category = 'invest'
WHERE amount > 0 AND category = 'transfer' AND (plaid_category = 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS'
  OR (plaid_category IN ('TRANSFER_OUT_ACCOUNT_TRANSFER', 'TRANSFER_OUT_OTHER_TRANSFER_OUT') AND (
    name LIKE '%e*trade%' OR name LIKE '%etrade%' OR name LIKE '%e trade%' OR name LIKE '%morgan stanley%' OR name LIKE '%fidelity%' OR name LIKE '%schwab%' OR name LIKE '%vanguard%' OR name LIKE '%robinhood%' OR name LIKE '%betterment%'
    OR name LIKE '%wealthfront%' OR name LIKE '%acorns%' OR name LIKE '%merrill%' OR name LIKE '%m1 finance%' OR name LIKE '%webull%' OR name LIKE '%interactive brokers%' OR name LIKE '%tiaa%')));
`,
  `
-- A purchase paid for a group, and the deposits that pay it back.
ALTER TABLE transactions ADD COLUMN people INTEGER;                       -- null: not split
ALTER TABLE transactions ADD COLUMN my_share INTEGER;                     -- cents, null: split evenly
ALTER TABLE transactions ADD COLUMN settled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN payback_for TEXT;
`,
  `
-- What each investment account holds, replaced at every sync.
CREATE TABLE IF NOT EXISTS holdings (
  account_id TEXT NOT NULL,
  security_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ticker TEXT,
  kind TEXT NOT NULL,
  quantity REAL NOT NULL,
  value INTEGER NOT NULL,
  cost INTEGER,
  PRIMARY KEY (account_id, security_id)
) WITHOUT ROWID;
-- The person's own answers: what a holding counts as, and what an account without holdings is in.
CREATE TABLE IF NOT EXISTS security_kinds (security_id TEXT PRIMARY KEY, kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mixes (account_id TEXT PRIMARY KEY, mix TEXT NOT NULL);
-- Sync brokerages again soon, to fetch what they hold.
UPDATE items SET sync_day = NULL WHERE status = 'ok' AND id IN (SELECT item_id FROM accounts WHERE grp = 'investment');
`,
  `
-- Plaid's reason when a brokerage doesn't share what it holds, so it can be seen without reading logs.
ALTER TABLE items ADD COLUMN holdings_error TEXT;
UPDATE items SET sync_day = NULL WHERE status = 'ok' AND id IN (SELECT item_id FROM accounts WHERE grp = 'investment' AND id NOT IN (SELECT account_id FROM holdings));
`,
];

let ready = false;
export async function prepareDatabase(db: D1Database) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)').run();
  const done = (await db.prepare('SELECT max(version) v FROM schema_version').first<number>('v')) ?? 0;
  for (let v = done; v < MIGRATIONS.length; v++) {
    const statements = MIGRATIONS[v].replace(/--.*$/gm, '').split(';').filter((s) => s.trim());
    // One batch either finishes completely or changes nothing.
    try {
      await db.batch([...statements.map((s) => db.prepare(s)), db.prepare('INSERT INTO schema_version (version) VALUES (?1)').bind(v + 1)]);
    } catch (e) {
      // Two requests can arrive at once after an update. If the other one finished this step, carry on.
      if (((await db.prepare('SELECT max(version) v FROM schema_version').first<number>('v')) ?? 0) <= v) throw e;
    }
  }
  ready = true;
}
