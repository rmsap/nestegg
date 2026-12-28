# Nestegg

Nestegg is a self-hosted personal finance app. It runs on your own machine, keeps its data in one SQLite file there, and syncs bank and card accounts through a provider you give your own keys to. Built with Next.js, TypeScript and Node's built-in SQLite.

## Run it

You need Node.js 22.14 or later.

```sh
npm install
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Both `npm start` and `npm run dev` listen on loopback only.

To look around with fictional data, run `npm run seed:demo` before starting, or connect Demo Bank under **Connections**. The seeded accounts and activity are centred on November 2026.

## What is in it

- **Overview**: the month at a glance, with widgets you can reorder or hide, a monthly review, and a command palette for search and navigation.
- **Accounts**: balances and their history, net worth over time, manual values for homes, vehicles, valuables and anything else, and loans linked to what secures them.
- **Transactions**: search and filters, splits, tags, bulk edits, change history, manual entries, and CSV export of what you are looking at.
- **Rules, categories and merchants**: rename, categorize, tag, hide, split or mark for review automatically.
- **Cash flow and Reports**: income and spending by category, group, merchant, account or tag, with a flow chart, trends, saved reports and CSV.
- **Budget**: category or flex budgeting, rollovers and a year view.
- **Recurring**: bills and income found in your history, as a list and a calendar.
- **Goals**: saving toward a target, repeating contributions such as a yearly retirement limit, and paying down debt.
- **Investments** and **Forecast**: holdings and performance, and a long-range net worth projection with events and scenarios.
- **Settings, Data**: export, one-time import of past records, and deleting all your data.

There are no email or push notifications yet, no installable app shell and no Docker image.

## Sign-in

A new instance is open to anyone who can reach it. Set a username and password under **Settings, Sign-in** before connecting a real bank. Sessions end after 30 days without use, and after 90 days in any case. The same screen changes the password and lists signed-in devices.

If you forget the password, run `npm run reset-password` on the server, or `npm run reset-password -- <username>` when there is more than one user. It asks for the new password on the terminal and signs every device out.

Each user's records, provider keys and settings are kept apart from every other's.

## Bank connections

Open **Connections**, enter your provider keys under the provider's settings, and add a connection. Plaid and the built-in Demo Bank are available. Enabled connections sync on the provider's interval while the server runs; `npm run sync` syncs them all once from the command line, and `NESTEGG_SCHEDULER=0` turns the timer off.

On Plaid's free plan, removing a connection does not give its slot back. Re-authorize a connection to fix a sign-in.

## Your data

Everything lives in `data/`, or in the directory named by `NESTEGG_DATA_DIR`:

- `nestegg.sqlite`, the database
- `secret.key`, the key that encrypts bank credentials and provider keys, created on first use

Back the two up together. Without the key the stored credentials cannot be read. `NESTEGG_SECRET_KEY` (base64 of 32 bytes) replaces the key file.

### Export

**Settings, Data** downloads transactions as CSV, balance history as CSV, or everything you own as JSON. Password hashes, sessions, bank credentials, provider settings and notification secrets are never included. Transactions can also be exported from the Transactions page with its current filters.

### Import history

**Settings, Data** reads a CSV of past transactions or balances from another app, once. It is a way to bring history with you, not to keep an account up to date; that is what connections do. You map the columns and accounts, see a preview with any problem rows and likely duplicates, and can undo the whole import afterwards. Files are limited to 10 MB and 50,000 rows and are not kept.

Dates you enter anywhere run from 1950 to ten years ahead.

## Deployment

Run it on a machine you control and reach it over your own network, for example with Tailscale Serve. Serve it over HTTPS so that the session cookie is marked Secure. The import screen sends the whole file in one request, so a proxy in front needs to allow bodies of 11 MB.

## Development

```sh
npm run dev
npm run typecheck
npm test
npm run lint
npm run format
npx playwright install chromium
npm run build && npm run test:e2e
```

Unit tests sit beside the code in `lib/`, `server/` and `scripts/`. Browser tests are in `tests/e2e/` and run the production build against a seeded temporary database on port 3100. CI runs types, tests, the build and the browser tests on each pull request, and lints the files it changes.

### Layout

- `app/`: pages and their form actions. Pages read the database while rendering.
- `components/`: shared controls in `ui/`, server-rendered SVG charts in `charts/`.
- `lib/`: pure calculations and input parsing.
- `server/`: queries and writes by feature, each taking the database and the user. `server/db/` holds the numbered migrations, `server/imports/` the provider adapters and sync engine, `server/data/` export and import.

### Adding a provider

`server/imports/transaction-provider.ts` defines the contract: begin and complete a connection, fetch accounts and transactions for a date window, and optionally disconnect. An adapter owns authentication, paging and sign conversion and never touches the database. It passes `server/imports/adapter-contract.mjs`, is registered in `server/imports/providers.ts` and gets a row in the `providers` table through a migration.

The original [project plan](docs/PROJECT_PLAN.md) and [interface mock](docs/UI_MOCKS.html) are kept for reference.
