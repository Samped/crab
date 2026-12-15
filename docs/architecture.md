# Architecture

Crab is one Next.js process. The browser talks to App Router pages and route handlers. Handlers call TypeScript libraries that read CoinGecko, Jupiter, and Solana RPC, then write Prisma models. An in-process scheduler ticks armed desks unless `CRAB_AGENT_SCHEDULER=0`. An external worker can tick the same path through `/api/worker/tick`.

```
Phantom ──sign-in──► /api/auth ──► User + Desk + RiskPolicy + AgentState
                                         │
Hunt UI ──► /api/research, /api/solana/tokens, /api/chart
                                         │
                                    CoinGecko (+ Dex filters)
                                         │
Dashboard / desk ──► /api/desk/agent ──► orchestrator
                                         │
                         risk.ts ──pass──► Jupiter quote + session wallet sign
                                         │
                                    Order + Fill + AuditLog
                                         │
                         optional vault (devnet) pull before a live buy
```

## Surfaces

**Landing (`src/components/Landing.tsx`).** Static product page. It does not read the desk.

**Hunt desk (`src/components/ResearchDesk.tsx`, `/app`).** Three modes:

- **All** browses Solana tokens with screener filters (market cap, volume, buy pressure, sort).
- **Hunt** runs the profit hunt and shows a cap ladder from low to high, with reasons.
- **Research** builds a deeper brief for a query (mint, symbol, or name).

The right-hand card arms the agent, sets mode, size, buy, and sell. Filter, Agent, Policy, and Hunt open from the header. On a narrow screen that panel is a bottom sheet and the tape list scrolls inside the rail.

**Dashboard (`src/components/AgentDashboard.tsx`, `/app/dashboard`).** Requires a session. Shows armed / paused / killed, wallet SOL, day PnL, open positions, the order ledger, tick, flatten, and kill. Open positions render as cards on small screens.

`AppShell` is an earlier trade layout. The live `/app` route renders `ResearchDesk`.

## Libraries

| Path | Responsibility |
|---|---|
| `src/lib/cg-client.ts`, `coingecko.ts`, `sol-price.ts` | CoinGecko HTTP. Pro key uses the Pro host and one header. |
| `src/lib/solana/browse.ts`, `resolve-search.ts`, `known-mints.ts` | Tape browse and search. Drops fake Solana and spoofed pools. |
| `src/lib/chart.ts` | OHLCV for the desk chart. |
| `src/lib/research/*` | Hunt, scoring, council, blindspot, cap ladder, microstructure, outcomes. |
| `src/lib/radar/*` | Gem radar scores for `/api/radar`. |
| `src/lib/agent/orchestrator.ts` | Tick: mark, exit, maybe enter. Decides dry-run vs broadcast. |
| `src/lib/agent/executor.ts`, `exit-intelligence.ts`, `marks.ts` | Swap submission, exit rules, price marks. |
| `src/lib/risk.ts` | Policy gate. Buys are strict. Sells are allowed through kill, cooloff, and denylist. |
| `src/lib/jupiter.ts` | Quote and swap transaction. |
| `src/lib/session-wallet.ts`, `crypto.ts` | Generate, encrypt, and load the desk key. |
| `src/lib/vault/*` | Read and enforce the on-chain vault when configured. |
| `src/lib/buckets/service.ts` | Public alpha feed, votes, send-to-agent. |
| `src/lib/agent/scheduler.ts` | `setInterval` loop started from `src/instrumentation.ts`. |

## Desk record

Sign-in upserts a `User` by wallet and ensures one membership. The first desk is named Personal Desk with role `ADMIN`, an empty `RiskPolicy` (schema defaults), and an `AgentState`.

| Model | Holds |
|---|---|
| `RiskPolicy` | Size, daily loss, drawdown, open count, mode flags, kill, mint denylist, venue allowlist |
| `SessionWallet` | Public key and AES-GCM ciphertext of the secret |
| `AgentState` | Armed flag, mode, equity USD, tick interval, cooloff, vault pubkey, last tick JSON, screener JSON, scalp config JSON |
| `Position` | Open or closed inventory, entry, mark, peak, partial flag, thesis |
| `Order` / `Fill` | Proposal through fill, including the Solana signature when one exists |
| `AuditLog` | Append-only action strings |
| `ApiKey` | SHA-256 of a `crab_…` secret, prefix, revoke time |
| `GemSnapshot` / `ResearchOutcome` | Stored radar rows and forward labels for calibration |
| `Bucket` / `Post` / `Vote` | Alpha feed |

`equityUsd` on the agent is overwritten from live SOL balance times the CoinGecko SOL price when both are known. A zero or missing price does not invent a bankroll.

## Tick

`runExecutionTick` is the single execution entry. The dashboard, the desk buttons, the in-process scheduler, and `/api/worker/tick` all call it.

On a tick the orchestrator:

- Refreshes marks from CoinGecko-backed prices.
- Applies exit rules (stops, targets, trail, partial).
- Considers a new entry from the hunt only if the agent is enabled and risk returns ok.
- Builds a Jupiter transaction when `NEXT_PUBLIC_CRAB_LIVE=1` and `CRAB_DRY_RUN` is not `1`.
- If `CRAB_VAULT_ENFORCE=1`, asks the vault client to pull lamports before that buy. A failed pull fails the buy.

The scheduler does not start on the Edge runtime, and it stays off when `CRAB_AGENT_SCHEDULER=0`. One Node process means one scheduler. Running several Next.js instances without disabling the scheduler will double-tick. Prefer one scheduler, or disable it and use the worker with a single cron.

## Vault boundary

Trading and the vault do not share an RPC on purpose.

- Swaps and wallet balance use `NEXT_PUBLIC_SOLANA_RPC_URL`.
- Vault instructions use `CRAB_VAULT_RPC_URL`.

The program in `programs/crab-vault` keeps per-pull, per-day, outstanding, and pull-count caps. `halt_entries` blocks `agent_pull` and still allows `agent_return` and owner withdraw. `paused` blocks deposit and pull. The checked-in program id targets devnet. Mainnet trading does not require the vault. Turning enforcement on against an undeployed or wrong program will block live buys.

## What is in memory

Login nonces live in a `Map` on the server for five minutes. A restart or a second instance drops them. Sessions themselves are rows in `AuthSession` (token hash only) and survive restarts.

## Process and data

```
browser
  └─ Next.js (pages + /api)
        ├─ Prisma → SQLite file (DATABASE_URL)
        ├─ CoinGecko HTTPS
        ├─ Jupiter HTTPS
        ├─ Solana RPC (trading)
        └─ Solana RPC (vault, optional)
```

There is no separate queue. Tick latency is the HTTP and RPC time of one desk, then the next desk, inside the worker loop. SQLite is the right local store and a poor multi-writer production store. See [operations.md](operations.md).
