import type { Env } from './env';
import { mockPlaid } from './mockPlaid';

export class PlaidError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface PlaidAccount {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: { current: number | null; available: number | null; limit: number | null };
}
export interface PlaidTransaction {
  transaction_id: string;
  account_id: string;
  date: string;
  authorized_date?: string | null;
  name: string;
  merchant_name?: string | null;
  amount: number;
  pending: boolean;
  pending_transaction_id: string | null;
  personal_finance_category: { primary: string | null; detailed: string | null } | null;
}
export interface SyncResponse {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
}
interface OtherLoan {
  account_id: string | null;
  interest_rate?: { percentage: number | null } | null;
  next_payment_amount: number | null;
  next_payment_due_date: string | null;
}
export interface Liabilities {
  credit?:
    | {
        account_id: string | null;
        aprs?: { apr_percentage: number; apr_type: string }[];
        last_payment_amount: number | null;
        last_payment_date: string | null;
        last_statement_issue_date: string | null;
        last_statement_balance: number | null;
        minimum_payment_amount: number | null;
        next_payment_due_date: string | null;
      }[]
    | null;
  mortgage?:
    | {
        account_id: string;
        interest_rate?: { percentage: number | null };
        next_monthly_payment: number | null;
        next_payment_due_date: string | null;
      }[]
    | null;
  loan?: OtherLoan[] | null;
  line_of_credit?: OtherLoan[] | null;
  student?:
    | {
        account_id: string | null;
        interest_rate_percentage: number;
        minimum_payment_amount: number | null;
        next_payment_due_date: string | null;
      }[]
    | null;
}

export interface HoldingsResponse {
  holdings: {
    account_id: string;
    security_id: string;
    quantity: number;
    institution_value: number;
    /** For stock grants, only the part that is the person's to keep. */
    vested_quantity?: number | null;
    vested_value?: number | null;
    cost_basis: number | null;
  }[];
  securities: { security_id: string; name: string | null; ticker_symbol: string | null; type: string | null; is_cash_equivalent: boolean | null }[];
}

/** Calls Plaid. In mock mode the answers come from this app, in the same shape. */
export async function plaid<T>(env: Env, path: string, body: Record<string, unknown>): Promise<T> {
  if (env.PLAID_ENV === 'mock') return mockPlaid(path, body) as T;
  if (!env.PLAID_CLIENT_ID || !env.PLAID_SECRET) throw new PlaidError('NO_KEYS', 'Plaid keys are not set yet.');
  const host = env.PLAID_ENV === 'production' ? 'production.plaid.com' : 'sandbox.plaid.com';
  const res = await fetch(`https://${host}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'plaid-client-id': env.PLAID_CLIENT_ID,
      'plaid-secret': env.PLAID_SECRET,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error_code?: string; error_message?: string };
  if (!res.ok) throw new PlaidError(json.error_code ?? 'HTTP_' + res.status, json.error_message ?? 'Plaid did not answer.');
  return json as T;
}
