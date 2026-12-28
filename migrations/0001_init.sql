-- One row per bank login. Removed logins stay, because each one uses up a Plaid Trial slot for good.
CREATE TABLE items (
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
CREATE TABLE accounts (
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
CREATE TABLE transactions (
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
CREATE INDEX transactions_date ON transactions (date);

-- A daily copy of every balance. Plaid only gives current balances, so this is the net worth history.
CREATE TABLE balances (
  date TEXT NOT NULL,
  account_id TEXT NOT NULL,
  balance INTEGER NOT NULL,
  PRIMARY KEY (date, account_id)
) WITHOUT ROWID;

CREATE TABLE cards (
  account_id TEXT PRIMARY KEY,
  rates TEXT NOT NULL,                     -- JSON, category to percent
  cap_category TEXT,
  cap_amount INTEGER                       -- cents per calendar quarter
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
