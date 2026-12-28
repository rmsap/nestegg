<p align="center">
  <img src="app/icon.svg" alt="Nestegg logo" width="88">
</p>

<h1 align="center">Nestegg</h1>

<p align="center">
  A self-hosted personal finance app. Your accounts, budget, goals and net worth in one place, on a machine you own.
</p>

<p align="center">
  <a href="https://github.com/rmsap/nestegg/releases/latest"><img src="https://img.shields.io/github/v/release/rmsap/nestegg?label=release&color=245e49" alt="Latest release"></a>
  <a href="https://github.com/rmsap/nestegg/pkgs/container/nestegg"><img src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-2496ed?logo=docker&logoColor=white" alt="Docker image for amd64 and arm64"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/overview-dark.png">
    <img src="screenshots/overview.png" alt="The overview: this month's spending against last month, what needs attention, the budget and recent transactions" width="900">
  </picture>
</p>

<p align="center"><sub>Every screenshot shows fictional demo data.</sub></p>

## Features

- **Net worth over time** - Bank, card, loan and investment accounts together, plus homes, vehicles and anything else you value by hand
- **Transactions that sort themselves** - Merchants are cleaned up and categorized as they sync, and your own changes are never overwritten
- **Rules** - Rename, categorize, tag, split or hide automatically, with a preview before anything changes
- **Budgets that fit how you spend** - By category, or one flexible number, with rollovers and a year view
- **Goals of three kinds**:
  - Save up for something by a date
  - Contribute every month, quarter or year, such as to a retirement or education account
  - Pay down debt, and see what an extra payment saves
- **Recurring bills** - Subscriptions, bills and paychecks found in your history, on a calendar
- **Cash flow and reports** - See where every dollar went, then click any part of a chart for the transactions behind it
- **Investments and forecast** - Holdings, performance without contributions, and a long-range projection you can test decisions against
- **Yours** - One database file on your machine, private to each user, exportable at any time

## Screenshots

### Know where you stand

| Net worth, with history from before your first sync | A home valued by hand, less its loan |
|---|---|
| ![Accounts and net worth over a year](screenshots/accounts.png) | ![A home's value, equity and value history](screenshots/home.png) |

### See where it goes

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/reports-dark.png">
    <img src="screenshots/reports.png" alt="A flow chart from income through groups to categories and savings" width="900">
  </picture>
</p>

| Cash flow by month | Spending by group |
|---|---|
| ![Income, expenses and net by month](screenshots/cash-flow.png) | ![A donut and table of spending by group](screenshots/spending.png) |

### Keep it tidy

| Transactions | Notes, tags, splits and history |
|---|---|
| ![Transactions grouped by day](screenshots/transactions.png) | ![One transaction open in a side panel](screenshots/transaction.png) |

| Rules | Find anything with Cmd or Ctrl K |
|---|---|
| ![A list of rules written as if and then](screenshots/rules.png) | ![The command palette over the overview](screenshots/search.png) |

### Plan ahead

| Budget | Recurring bills and income |
|---|---|
| ![A monthly budget with a marker for today](screenshots/budget.png) | ![A calendar of bills and paychecks](screenshots/recurring.png) |

| A yearly contribution goal | Paying down debt |
|---|---|
| ![Progress on a yearly retirement contribution](screenshots/goals.png) | ![Payoff date and interest saved with an extra payment](screenshots/pay-down.png) |

| Investments | Forecast |
|---|---|
| ![Holdings, gains and movers](screenshots/investments.png) | ![Projected net worth over thirty years](screenshots/forecast.png) |

### On your phone

| Overview | Transactions | Budget | Goals |
|---|---|---|---|
| ![Overview on a phone](screenshots/phone-overview.png) | ![Transactions on a phone](screenshots/phone-transactions.png) | ![Budget on a phone](screenshots/phone-budget.png) | ![Goals on a phone](screenshots/phone-goals.png) |

## Install

You need [Docker](https://docs.docker.com/get-docker/). It runs on a Raspberry Pi 4 or newer, a Proxmox VM, a mini PC or your laptop.

```bash
mkdir nestegg && cd nestegg
curl -fLO https://github.com/rmsap/nestegg/releases/latest/download/compose.yaml
```

Set `TZ` in `compose.yaml` to your time zone, so that an evening purchase lands on the right day. Then start it:

```bash
docker compose up -d
```

Open `http://<your-server>:3000` and create your sign-in. Do this right away: until you do, the first person to open the page can.

### Update

```bash
docker compose pull && docker compose up -d
```

Nestegg says on the overview and under **Settings** when there is a new version. It never installs one itself.

Nestegg copies your database to `backups` in its data volume before upgrading it, and does not upgrade if the copy fails. See what changed on the [Releases](https://github.com/rmsap/nestegg/releases) page.

### Back up

Your data lives in the `nestegg_data` volume: the database and `secret.key`, which decrypts your bank credentials. Keep the two together.

```bash
docker compose stop
docker run --rm -v nestegg_data:/data:ro -v "$PWD":/backup alpine tar czf /backup/nestegg-backup.tar.gz -C /data .
docker compose start
```

To restore it, on the same machine or a new one:

```bash
docker compose down
docker run --rm -v nestegg_data:/data -v "$PWD":/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/nestegg-backup.tar.gz -C /data"
docker compose up -d
```

### Forgot your password?

```bash
docker compose exec nestegg npm run reset-password
```

## Connecting a bank

Open **Connections**, add your provider's keys in its settings, and connect. Accounts then sync on a schedule.

| Provider | What it covers | Cost |
|---|---|---|
| [Plaid](https://plaid.com/docs/account/billing/) | US banks, cards, loans and investments | Its free Trial plan allows 10 connections. Removing one does not free its slot |
| Demo Bank | Fictional data, to try things out | Free |

You use your own Plaid account and keys, so nobody sits between you and your bank data. No bank account to connect? Add accounts by hand, or bring past transactions from another app once as a CSV under **Settings, Data**.

## How It Works

One Node.js process serves the app, syncs your accounts and keeps everything in a single SQLite file.

- **Sync** - Each provider is a small adapter behind a common contract, so the rest of the app never knows which bank or service data came from
- **Classification** - Your own choice always wins, then your rules, then the merchant's usual category, then the provider's guess
- **One definition of a transaction** - Every total reads the same view of the data, so the budget, reports and lists agree to the cent
- **Exact money** - Amounts are whole cents, never floating point

Built with [Next.js](https://nextjs.org), TypeScript, Tailwind CSS and Node's built-in SQLite. Five runtime dependencies, no bank SDKs and no chart library.

## Privacy and Security

- **No telemetry** - Nestegg talks to the provider you connect, and once a day to GitHub to see if there is a newer version, which you can turn off under **Settings**
- **Encrypted credentials** - Bank tokens and provider keys are encrypted on disk with a key that stays on your machine
- **Password required** - The Docker image shows nothing until you create a sign-in. Guessing is slowed down, and you can sign out any device
- **Take it with you** - Export everything as JSON or CSV, or delete it all, under **Settings, Data**

Serve it over HTTPS on your own network, for example with [Tailscale Serve](https://tailscale.com/kb/1312/serve), rather than opening it to the internet.

## Building from Source

### Requirements
- Node.js 22.14 or later

### Run
```bash
git clone https://github.com/rmsap/nestegg.git
cd nestegg
npm install
npm run seed:demo   # optional: fictional data to look around with
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Your data is kept in `data/`.

### Test
```bash
npm run typecheck
npm test
npx playwright install chromium
npm run build && npm run test:e2e
```

`npm run screenshots` retakes every picture above from demo data.

### Add a provider

Write one adapter against `server/imports/transaction-provider.ts`, register it in `server/imports/providers.ts`, and make it pass `server/imports/adapter-contract.mjs`. An adapter handles sign-in, paging and signs, and never touches the database.

## License

MIT License - see [LICENSE](LICENSE) for details.

---

Made with 🥚 by [Jack Fetzer](https://github.com/FetzerJack) and [Ryan Saperstein](https://github.com/rmsap)

