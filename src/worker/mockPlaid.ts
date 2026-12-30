import { addDays, todayIn } from '../shared/dates';
import { PlaidError, type Liabilities, type PlaidAccount, type PlaidTransaction } from './plaid';

/** A stand-in for Plaid with made-up banks, so the app runs with no keys and no internet. */

const START = '2025-01-01';
type Acct = [id: string, name: string, type: string, subtype: string, balance: number, limit?: number];
interface Bank {
  name: string;
  kind: 'bank' | 'investments';
  accounts: Acct[];
}
export const MOCK_BANKS: Record<string, Bank> = {
  harbor: {
    name: 'Harbor Bank',
    kind: 'bank',
    accounts: [
      ['chk', 'Checking', 'depository', 'checking', 4218.36],
      ['sav', 'Savings', 'depository', 'savings', 18650],
      ['everyday', 'Everyday Card', 'credit', 'credit card', 842.17, 9000],
      ['car', 'Car loan', 'loan', 'auto', 7385.5],
    ],
  },
  northline: { name: 'Northline', kind: 'bank', accounts: [['table', 'Table Card', 'credit', 'credit card', 516.4, 6500]] },
  pinecrest: { name: 'Pinecrest', kind: 'bank', accounts: [['quarter', 'Quarterly Card', 'credit', 'credit card', 288.95, 5000]] },
  federal: { name: 'Federal Servicer', kind: 'bank', accounts: [['stu', 'Student loan', 'loan', 'student', 11240]] },
  summit: { name: 'Summit Retirement', kind: 'investments', accounts: [['401k', '401(k)', 'investment', '401k', 52480.12]] },
  lakeview: {
    name: 'Lakeview Invest',
    kind: 'investments',
    accounts: [
      ['roth', 'Roth IRA', 'investment', 'roth', 19342.6],
      ['brk', 'Brokerage', 'investment', 'brokerage', 7915.08],
    ],
  },
};
const MASKS: Record<string, string> = { chk: '1180', sav: '1192', everyday: '4021', table: '7718', quarter: '3390' };
const broken = new Set<string>();

let cache: { today: string; all: (PlaidTransaction & { bank: string })[] } | undefined;
/** Grows forward from a fixed day, so yesterday's transactions are the same when asked again today. */
function history(today: string) {
  if (cache?.today === today) return cache.all;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const from = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const all: (PlaidTransaction & { bank: string })[] = [];
  const bankOf = (acct: string) => Object.keys(MOCK_BANKS).find((b) => MOCK_BANKS[b].accounts.some((a) => a[0] === acct))!;
  const add = (date: string, name: string, detailed: string, amount: number, acct: string) =>
    all.push({
      bank: bankOf(acct),
      transaction_id: `mock-${all.length}`,
      account_id: acct,
      date,
      name: name.toUpperCase(),
      merchant_name: name,
      amount: Math.round(amount * 100) / 100,
      pending: date === today,
      pending_transaction_id: null,
      personal_finance_category: { primary: null, detailed },
    });
  for (let date = START, n = 0; date <= today; date = addDays(date, 1), n++) {
    const d = +date.slice(8);
    const w = new Date(date + 'T00:00:00Z').getUTCDay();
    if (d === 1) add(date, 'Maple Court Rent', 'RENT_AND_UTILITIES_RENT', 1450, 'chk');
    if (d === 4) add(date, 'City Power & Water', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', 88 + rnd() * 45, 'chk');
    if (d === 5) add(date, 'Federal Servicer', 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT', 180, 'chk');
    if (d === 5) add(date, 'Payment received', 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT', -180, 'stu');
    if (d === 28) add(date, 'Interest charge', 'BANK_FEES_INTEREST_CHARGE', 42, 'stu');
    if (d === 6) add(date, 'Neighborhood Gym', 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS', 39, 'everyday');
    if (d === 8) add(date, 'Fiber Internet', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE', 60, 'everyday');
    if (d === 11) add(date, 'Movie Streaming', 'ENTERTAINMENT_TV_AND_MOVIES', 15.49, 'everyday');
    if (d === 14) {
      add(date, 'Everyday Card payment', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', 640, 'chk');
      add(date, 'Payment thank you', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', -640, 'everyday');
    }
    if (d === 15) add(date, 'Lakeview Invest deposit', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS', 150, 'chk');
    // A dinner paid for four people, and one of them paying back.
    if (d === 18) add(date, 'Harbor Grill', 'FOOD_AND_DRINK_RESTAURANT', 168, 'table');
    if (d === 20) add(date, 'Venmo from Sam', 'TRANSFER_IN_TRANSFER_IN_FROM_APPS', -42, 'chk');
    if (d === 16) add(date, 'Phone Plan', 'RENT_AND_UTILITIES_TELEPHONE', 45, 'everyday');
    if (d === 19) add(date, 'Music Streaming', 'ENTERTAINMENT_MUSIC_AND_AUDIO', 11.99, 'table');
    if (d === 22) {
      add(date, 'Transfer to savings', 'TRANSFER_OUT_ACCOUNT_TRANSFER', 200, 'chk');
      add(date, 'Transfer from checking', 'TRANSFER_IN_ACCOUNT_TRANSFER', -200, 'sav');
    }
    if (n % 14 === 8) add(date, 'Paycheck', 'INCOME_SALARY', -2185.4, 'chk');
    if (w === 0) add(date, from(['Corner Market', 'Green Basket Grocery']), 'FOOD_AND_DRINK_GROCERIES', 62 + rnd() * 48, from(['table', 'table', 'everyday']));
    if (w === 3) add(date, 'Corner Market', 'FOOD_AND_DRINK_GROCERIES', 14 + rnd() * 22, from(['table', 'everyday']));
    if (w === 5 || (w === 2 && rnd() > 0.4))
      add(date, from(['Noodle House', 'Taqueria Luna', 'Blue Door Cafe', 'Slice Shop']), 'FOOD_AND_DRINK_RESTAURANT', 13 + rnd() * 34, from(['table', 'table', 'everyday']));
    if (w === 6 && d % 2 === 0) add(date, 'Route 9 Gas', 'TRANSPORTATION_GAS', 31 + rnd() * 14, 'everyday');
    if (rnd() > 0.87) add(date, from(['Parcel Online Store', 'Home Goods Online']), 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES', 18 + rnd() * 70, from(['quarter', 'quarter', 'everyday']));
    if (rnd() > 0.95) add(date, 'Main St Pharmacy', 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS', 9 + rnd() * 24, from(['quarter', 'everyday']));
    if (rnd() > 0.95) add(date, from(['Hardware Depot', 'Haircut', 'Bookshop']), 'GENERAL_SERVICES_OTHER_GENERAL_SERVICES', 16 + rnd() * 40, 'everyday');
    if (rnd() > 0.985) add(date, from(['Coastal Airlines', 'Harborview Hotel']), 'TRAVEL_FLIGHTS', 220 + rnd() * 120, 'everyday');
    // Purchases the bank can't explain, as real banks also send.
    if (n % 17 === 5) add(date, `SQ *MKV ${1000 + n} PORTLAND`, 'OTHER_OTHER', 14 + (n % 9), 'everyday');
    if (n % 41 === 9) add(date, `POS PUR ${7000 + n} LB TRADING CO`, 'OTHER_OTHER', 38 + (n % 23), 'table');
    if (n % 11 === 3) add(date, 'City Rides', 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', 11 + (n % 8), 'everyday');
    if (n % 45 === 20) add(date, 'Orpheum Theater', 'ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS', 46, 'table');
    if (rnd() > 0.98) add(date, 'Sent to Sam', 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS', 12 + rnd() * 30, 'chk');
  }
  cache = { today, all };
  return all;
}

export function breakMockLogin(accessToken: string) {
  broken.add(accessToken);
}

export function mockPlaid(path: string, body: Record<string, unknown>): unknown {
  const today = todayIn('UTC');
  const token = String(body.access_token ?? '');
  if (path === '/link/token/create') {
    if (token) broken.delete(token);
    return { link_token: 'mock-link-token' };
  }
  if (path === '/item/public_token/exchange') {
    const bank = String(body.public_token).replace('mock-public-', '');
    if (!Object.hasOwn(MOCK_BANKS, bank)) throw new PlaidError('INVALID_PUBLIC_TOKEN', 'Unknown sample bank.');
    return { access_token: 'mock-access-' + bank, item_id: 'mock-item-' + bank };
  }
  if (path === '/institutions/get_by_id') {
    const colors: Record<string, string> = { harbor: '#1f5fa8', northline: '#b3402a', pinecrest: '#2f6b3c', federal: '#4a4f63', summit: '#6b4a9c', lakeview: '#0f7f8c' };
    return { institution: { logo: null, primary_color: colors[String(body.institution_id)] ?? null } };
  }
  const id = token.replace('mock-access-', '');
  const bank = MOCK_BANKS[id];
  if (!bank) throw new PlaidError('INVALID_ACCESS_TOKEN', 'Unknown sample bank.');
  if (path === '/item/remove') return {};
  if (broken.has(token)) throw new PlaidError('ITEM_LOGIN_REQUIRED', 'The login details of this item have changed.');

  if (path === '/accounts/get') {
    const accounts: PlaidAccount[] = bank.accounts.map(([account_id, name, type, subtype, current, limit]) => ({
      account_id,
      name,
      official_name: null,
      mask: MASKS[account_id] ?? null,
      type,
      subtype,
      balances: { current, available: type === 'depository' ? current : null, limit: limit ?? null },
    }));
    return { accounts };
  }
  if (path === '/transactions/sync') {
    const all = history(today).filter((t) => t.bank === id);
    const start = Number(body.cursor ?? 0);
    const end = Math.min(all.length, start + Number(body.count ?? 100));
    const strip = ({ bank: _, ...t }: (typeof all)[number]) => t;
    const settled = start ? all.slice(Math.max(0, start - 10), start).filter((t) => !t.pending) : [];
    return {
      added: all.slice(start, end).map(strip),
      modified: settled.map(strip),
      removed: [],
      next_cursor: String(end),
      has_more: end < all.length,
      transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
    };
  }
  if (path === '/investments/holdings/get') {
    // [account, name, ticker, type, value, cost]. The brokerage account leaves some of its balance unexplained, as real ones can.
    const rows: [string, string, string | null, string, number, number | null][] = [
      ['401k', 'Summit Target Retirement 2055 Trust', null, 'mutual fund', 36736.08, null],
      ['401k', 'Summit Large Company Index', 'SMLCX', 'mutual fund', 15744.04, 12100],
      ['roth', 'Lakeview Total Market ETF', 'LVTM', 'etf', 12850.6, 9800],
      ['roth', 'Lakeview Total Bond Market ETF', 'LVBD', 'etf', 4210, 4390],
      ['roth', 'US Dollar', 'CUR:USD', 'cash', 2282, 2282],
      ['brk', 'Lakeview Total Market ETF', 'LVTM', 'etf', 3120.4, 2700],
      ['brk', 'Fernhill Computing Inc.', 'FRNH', 'equity', 2480.5, 1650],
      ['brk', 'Oakline Foods Co.', 'OAKF', 'equity', 1264.18, 1400],
      ['brk', 'Bitcoin', 'BTC', 'cryptocurrency', 650, 420],
    ];
    const mine = rows.filter((r) => bank.accounts.some((a) => a[0] === r[0]));
    return {
      holdings: mine.map(([account_id, name, , , institution_value, cost_basis]) => ({ account_id, security_id: 'sec-' + name, quantity: Math.round(institution_value) / 100, institution_value, cost_basis })),
      securities: mine.map(([, name, ticker_symbol, type]) => ({ security_id: 'sec-' + name, name, ticker_symbol, type, is_cash_equivalent: type === 'cash' })),
    };
  }
  if (path === '/liabilities/get') {
    const due = (day: number) => {
      const d = today.slice(0, 8) + String(day).padStart(2, '0');
      return d >= today ? d : addDays(today.slice(0, 8) + '28', 4).slice(0, 8) + String(day).padStart(2, '0');
    };
    const day: Record<string, number> = { everyday: 14, table: 9, quarter: 20 };
    const liabilities: Liabilities = {
      credit: bank.accounts
        .filter((a) => a[2] === 'credit')
        .map((a) => ({
          account_id: a[0],
          aprs: [{ apr_percentage: 22.9, apr_type: 'purchase_apr' }],
          last_payment_amount: null,
          last_payment_date: null,
          last_statement_issue_date: addDays(today, -12),
          last_statement_balance: Math.round(a[4] * 80) / 100,
          minimum_payment_amount: 35,
          next_payment_due_date: due(day[a[0]]),
        })),
      student: bank.accounts
        .filter((a) => a[3] === 'student')
        .map((a) => ({ account_id: a[0], interest_rate_percentage: 4.5, minimum_payment_amount: 180, next_payment_due_date: due(5) })),
      mortgage: [],
    };
    return { liabilities };
  }
  throw new PlaidError('NOT_FOUND', 'The sample bank does not support ' + path);
}
