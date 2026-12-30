# Spearmint

A small, private money app for one person: cash flow, net worth, account balances, upcoming bills, and which card earns the most cash back for each purchase.

Bank data comes from [Plaid](https://plaid.com). It runs on Cloudflare's free plan.

## Try it on your computer

You need [Node.js](https://nodejs.org) 22 or newer. This uses made-up banks, so no accounts or keys are needed.

```sh
npm install
cp .dev.vars.example .dev.vars
echo "TOKEN_KEY=$(openssl rand -base64 32)" >> .dev.vars
npm run dev
```

Open http://localhost:8787 and choose **Load sample data**.

## Use Plaid's fake banks

1. Get a client ID and **Sandbox** secret from the [Plaid dashboard](https://dashboard.plaid.com).
2. In `.dev.vars`, set `PLAID_ENV=sandbox`, `PLAID_CLIENT_ID` and `PLAID_SECRET`.
3. Run `npm run dev`, choose **Add an account**, and sign in as `user_transactions_dynamic` with any password.

Made-up and Sandbox data share one local database. Delete the `.wrangler` folder to start empty.

## Put it online

The app refuses every data request until Cloudflare Access is in front of it, so nothing is exposed part-way through.

1. `npx wrangler login`
2. `npx wrangler d1 create spearmint`, then put the id it prints in `wrangler.jsonc`.
3. `npm run deploy`
4. Add each secret with `npx wrangler secret put NAME`: `PLAID_CLIENT_ID`, `PLAID_SECRET`, `TOKEN_KEY`, and `ALLOWED_EMAIL` (your email, as a second check).
5. In the Cloudflare dashboard, open the Worker's **Access** tab, protect all traffic, and allow only your email. If there is no Access tab, use **Settings → Domains & Routes → workers.dev → Enable Cloudflare Access**.
6. In `wrangler.jsonc`, set `ACCESS_TEAM` to your team's address (`https://NAME.cloudflareaccess.com`) and `ACCESS_AUD` to the app's audience tag, then deploy again. Neither is secret. The app uses them to check Cloudflare's signature on every request.

Keep a copy of `TOKEN_KEY` in a password manager. If it is lost, every bank has to be connected again, and that uses up more of Plaid's logins.

### Real banks

Do this only after everything works in Sandbox. Plaid's Trial plan allows **10 bank logins ever**, and removing one does not give it back.

1. Get approved for the Trial plan in the Plaid dashboard.
2. Set `PLAID_ENV` to `production` in `wrangler.jsonc`, set `PLAID_SECRET` to the production secret, and deploy to an empty database.
3. To connect banks that sign in on their own site from a phone, add the app's address to the allowed redirect URIs in Plaid, and set it as `PLAID_REDIRECT_URI`.

## How it works

| Part | Where |
| --- | --- |
| Screens (React) | `src/app` |
| Sums behind the screens | `src/app/model.ts` |
| Server (Cloudflare Worker) | `src/worker` |
| Syncing | `src/worker/sync.ts` |
| Made-up banks | `src/worker/mockPlaid.ts` |
| Database tables, set up by the app on first use | `src/worker/schema.ts` |

- **Investing** is its own part of cash flow. Bank transfers to a brokerage count by themselves. Money invested straight from pay, such as a 401(k), is set up once on the Net worth screen and counts as both income and invested.
- **Splitting** a purchase counts only your share as spending. Deposits matched as paybacks don't count as income.
- **Investments** come from Plaid's holdings, sorted into types by `src/shared/holdings.ts`. For an account without holdings, the person says roughly what it's in.
- **Syncing** runs every 10 minutes, but each run does one small step for one bank, and each bank finishes once a day. That keeps it inside the free plan's limits.
- **Net worth history** is a copy of every balance, saved daily. Plaid only shares current balances, so the line starts the day you connect. An account added later counts at its first known balance for earlier days.
- **Transfers and card payments** never count as income or spending.
- **Cash back rates** are typed in, because Plaid doesn't have them. Results are estimates.
- **Bank tokens** are encrypted before they are saved, and never reach the browser. Bank passwords never reach this app at all.

## Tests

```sh
npm test
npm run check
```
