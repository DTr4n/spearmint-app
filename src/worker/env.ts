export interface Env {
  DB: D1Database;
  PLAID_ENV: 'mock' | 'sandbox' | 'production';
  PLAID_CLIENT_ID?: string;
  PLAID_SECRET?: string;
  /** Set this in Plaid's dashboard too. Needed for banks that sign in on their own site on a phone. */
  PLAID_REDIRECT_URI?: string;
  /** 32 random bytes in base64. Losing it means signing in to every bank again. */
  TOKEN_KEY?: string;
  /** Cloudflare Access sign-in: the team's address (https://name.cloudflareaccess.com) and this app's audience tag. Not secret. */
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  /** Optional second check on top of the Cloudflare Access policy. */
  ALLOWED_EMAIL?: string;
  DEV_OPEN?: string;
}
