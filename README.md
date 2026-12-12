# Intelligent Warehouse Agent

A Microsoft Teams agent that reports equipment faults and throughput for automated warehouses. Ask it a question in plain English and it answers with an interactive card. It can also post fault alerts and scheduled summaries to a chat on its own.

It connects straight to each site's warehouse control system database (SQL Server). A web dashboard lets you drill into any summary, and an admin page lets you add a new site without touching code.

> The screenshots below use demo data. "Riverside" and "Northfield" are sample sites.

<p align="center">
  <img src="docs/images/overview.png" width="520" alt="Overview card: fault count, fault minutes, and moves by location">
</p>

## What it does

- **Plain-language questions.** "faults in riverside in the last hour", "pallets in depal yesterday", "how is riverside doing today". An LLM turns the question into a structured query (intent, site, time window, metric, locations), and the agent runs it against that site's database. Spelling mistakes and aliases are handled ("depal" becomes Depalletizing).
- **Follow-up questions.** The agent remembers your last question, so "what about the last 30 mins" or just "northfield" reuses everything else from it.
- **Fault summaries.** Counts and downtime minutes for each location. Tap a row to open that location's details.
- **Active faults.** What is faulted right now and how long it has been down.
- **Throughput.** Cases, pallets, or trays moved, broken down by location and line.
- **Overview.** Faults and throughput side by side for each location.
- **Root-cause answers.** Ask "why haven't we been closing loads today" and you get a short written answer built only from the real numbers: the worst location, its fault count and minutes, its most common fault, and what that location moved.
- **Alerts and subscriptions.** Subscribe a chat to a site and choose locations and a frequency (instant, every 30 min, hourly, or every 6 hours). Faults can also be pushed in through an authenticated webhook.
- **Detail dashboard.** Charts, filtering by location, sorting by count or duration, moves per fault, and export to PDF or CSV.
- **Admin settings.** Add sites, edit field mappings and SQL queries, store encrypted database credentials, test a connection, and roll back to an earlier version. Every save is versioned and logged.

## Screenshots

### In Teams

| Fault summary | Throughput |
| --- | --- |
| <img src="docs/images/faults.png" alt="Fault summary card"> | <img src="docs/images/throughput.png" alt="Throughput card"> |

| Active faults | Subscribe a chat |
| --- | --- |
| <img src="docs/images/active.png" alt="Active faults card, expanded"> | <img src="docs/images/subscribe.png" alt="Subscription card"> |

### Fault detail view

**Expand Details** on any card opens this view inside Teams, on desktop or in the browser.

<img src="docs/images/detail.png" alt="Fault detail dashboard with charts by location and top faults">

### Admin settings

<img src="docs/images/settings.png" alt="Site settings page">

<img src="docs/images/queries.png" alt="SQL query editor for a site">

## How it works

```
Teams chat ──> bot (Teams SDK) ──> parseQuery (LLM) ──> intent + site + window
                    │                                         │
                    │                                         v
                    │                             per-site SQL Server queries
                    │                                         │
                    └──────── adaptive card <─────────────────┘

Poller / WMS ──POST /api/fault──> webhook ──> instant alerts to subscribed chats
Scheduler (every minute) ──> interval summaries to subscribed chats
React tab (Vite) ──> dashboard API :3980 ──> detail view, CSV, admin settings
```

| Path | What it is |
| --- | --- |
| `bot/` | Message handlers, slash commands, and every adaptive card (`cards.ts`) |
| `parseQuery.ts` | Turns a question into `{ intent, site, minutes or from/to, metric, locations }` |
| `services/` | Fault and throughput queries, root-cause summaries, scheduler, subscriptions, config store, credential encryption |
| `routes/` | Detail and CSV endpoints, admin API (Entra ID protected) |
| `configs/` | One folder per site: field mappings, locations, team routing, SQL |
| `tab/` | React + Fluent UI front end: detail view, dashboard, admin settings |
| `IntelligentWarehouseAssistantDB/` | SQL project for the versioned site-config tables |
| `infra/`, `m365agents*.yml` | Azure provisioning and Microsoft 365 Agents Toolkit config |

### Adding a site

Every site is described by one `SiteConfig`. It holds a field map (which raw column means fault code, location, severity, and so on), the site's locations, severity labels, which team owns each location, and the fault and throughput SQL. You can drop a file into `configs/` and register it in `faults.config.ts` and `tp.config.ts`, or create the site from the admin settings page, which stores it in the config database with full version history.

## Commands

| Command | Does |
| --- | --- |
| `/fault <site> [current]` | Fault summary, or only active faults with `current` |
| `/tp <site> [metric] [location] [hours]` | Throughput; the arguments can go in any order |
| `/subscribe`, `/unsubscribe`, `/status` | Manage alerts for this chat |
| `/default <site>` | Set the site this chat uses when a question doesn't name one |
| `/dbping` | Check the database connection |
| `/help` | List everything |

## Running it

Prerequisites: Node.js 20 or 22, plus the [Microsoft 365 Agents Toolkit](https://aka.ms/teams-toolkit) for VS Code or its CLI.

1. `npm install` in the root folder and in `tab/`.
2. Create `env/.env.local` with the variables below.
3. In VS Code, open the Agents Toolkit and press F5 (**Debug in Microsoft 365 Agents Playground** works without a Teams tenant).
4. Run `npm run dev` in `tab/` to start the detail view and settings page.

| Variable | Purpose |
| --- | --- |
| `CLIENT_ID`, `CLIENT_PASSWORD`, `TENANT_ID` | Bot registration |
| `OPENROUTER_API_KEY` | LLM used for query parsing and root-cause answers |
| `<site>_db_host`, `_db_name`, `_db_user`, `_db_pass` | SQL Server connection for each site |
| `FAULT_WEBHOOK_SECRET` | Bearer token for `POST /api/fault` and `/api/fault-batch` |
| `CONFIG_DB_CONN` or `CONFIG_SQLITE_PATH` | Where the versioned site config is stored |
| `CONFIG_MASTER_KEY` | 64-character hex key that encrypts stored credentials (AES-256-GCM) |
| `AAD_CLIENT_ID`, `AAD_TENANT_ID`, `ADMIN_UPNS` | Sign-in and the allow-list for the admin page |

Ports: bot on `3978`, fault webhook on `3979`, dashboard API on `3980`.

## Built with

TypeScript, Microsoft Teams SDK, Adaptive Cards, Express, mssql / SQLite, React 19, Fluent UI, Recharts, jsPDF, Vite, OpenRouter, Azure Bicep.
