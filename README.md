# Crab

Crab is an operator desk for Solana. It watches the long tail, ranks a name against safety and execution quality, and lets an agent enter and exit through Jupiter only inside a risk policy the desk has set. The user's Phantom wallet proves identity. A separate session wallet, created and encrypted on the server, is the only key that can sign a swap. The agent cannot spend more SOL than that wallet holds, and a buy that fails policy never reaches Jupiter.

Dry-run is the default. Live trading is an explicit cutover. An optional vault program can cap how much SOL the agent is allowed to pull before a buy. Trading RPC and vault RPC are separate on purpose.

Public repository: [github.com/Samped/crab](https://github.com/Samped/crab)

| | |
|---|---|
| Identity | Phantom signature, 14-day server session |
| Custody | Per-desk session wallet, AES-256-GCM at rest |
| Market data | CoinGecko API, with GeckoTerminal for on-chain pools |
| Execution | Jupiter on the trading cluster |
| Risk | Policy gate on every buy; sells remain available under kill |
| Ledger | Orders, fills, append-only audit, CSV export |
| Chain program | `programs/crab-vault`, enforced only when configured |

Deeper material lives in [docs/](docs/README.md): [architecture](docs/architecture.md), [HTTP API](docs/api.md), [operations](docs/operations.md), and [security](docs/security.md).

## Who operates it

Crab is built for a person or a small desk that wants one place to research a Solana name, bound the size, and either click the trade or leave an agent armed. It is not a retail swap widget and it is not a promise of return.

A viewer can read the book. A trader can change policy, arm the agent, tick, and flatten. An admin can also invite wallets and mint or revoke desk API keys. Keys are stored as a hash. Route handlers still authenticate with the session token, not with those keys. See [Security](#security).

## Operating model

One tick is the unit of work. The dashboard, the desk buttons, the in-process scheduler, and `POST /api/worker/tick` all call the same function.

1. **Find.** Search accepts a mint, a symbol, or a name. The tape is CoinGecko on-chain data, with DexScreener only as a backup after impersonator and spoofed-liquidity filters. A pool that prints liquidity next to market cap, or a token pretending to be SOL, does not get a rank.
2. **Judge.** Hunt mode buckets names from low cap to high cap and attaches safety, execution quality, and a reason. Research mode writes a brief for one query. The ladder checks on a selected name are visible: safety, exec, edge, urgency, size, exit.
3. **Size.** Auto-size uses live equity, which is session-wallet SOL times the CoinGecko SOL price. There is no paper bankroll. If that price is missing, the desk does not invent one.
4. **Gate.** A buy must pass position size, open count, daily loss, drawdown, mint denylist, venue allowlist, mode flags, cooloff, and the kill switch. A sell is an exit. Kill, cooloff, and the denylist do not trap an open position.
5. **Execute.** In dry-run the order is written and nothing is broadcast. In live mode the server quotes Jupiter and signs with the session wallet. The signature is stored on the order and the fill.
6. **Account.** Marks update from CoinGecko. The audit log records policy and agent changes. The dashboard exports the audit and the position book as CSV.

The scheduler starts with the Node server unless `CRAB_AGENT_SCHEDULER=0`. Run one scheduler. A second Next.js process with the scheduler left on will tick the same desk twice.

## Surfaces

| Surface | Path | Role |
|---|---|---|
| Landing | `/` | What the desk is, and the way in |
| Hunt desk | `/app` | Tape, screener, chart, policy, and the execution card |
| Dashboard | `/app/dashboard` | Status, session wallet, open book, ledger, arm, tick, flatten, kill |
| Documentation | `/docs` | Architecture, API, operations, and security, rendered from `docs/` |

The hunt desk has three tape modes.

- **All** browses Solana with market-cap, volume, buy-pressure, and sort controls.
- **Hunt** ranks a profit ladder and shows why a name is on it.
- **Research** builds a brief for one query.

The config row on that desk is **Filter**, **Agent**, **Policy**, **Hunt**, and **Scalp**. Filter, Agent, Policy, and Hunt set how the desk searches and how the general agent trades. Scalp is a separate order: one coin, with the prices the operator typed. The dashboard can send SOL out of the agent wallet or the connected Phantom wallet, and it lists each agent action with the Solana signature when one exists.

The header shows two balances once a session exists. **Agent** is the session wallet marked in USD. **Wallet** is the on-chain SOL balance. Both stay blank until sign-in.

Sign-in creates the user, a personal desk, a default risk policy, and an agent row. The session wallet keypair is generated on the server the first time the desk needs it.

## Risk controls

Defaults come from the Prisma schema: 0.2 SOL maximum position, 0.5 SOL maximum daily loss, 25% maximum drawdown, five open positions, scalp / swing / hold allowed, kill off, venue allowlist `["jupiter"]`.

| Control | Effect on a new buy | Effect on a sell |
|---|---|---|
| Kill switch | Blocked | Allowed |
| Agent paused | Blocked | Allowed |
| Cooloff after consecutive losers | Blocked | Allowed |
| Mint denylist | Blocked | Allowed, so a toxic bag can be exited |
| Venue not on the allowlist | Blocked | Allowed |
| Mode disabled | Blocked | Allowed |
| Size, open count, daily loss, drawdown | Blocked | Allowed |

Policy changes are written to the audit log. They are not timelocked. An admin or a trader can widen a cap in one request. Treat that as an operator privilege, not a delay.

The vault, when enforcement is on, is a second gate. `halt_entries` on the program blocks new pulls and still allows returns and owner withdraw. The in-app kill switch does not flip the on-chain flag by itself.

## Custody

Phantom signs a login message. The server checks the ed25519 signature and stores only the SHA-256 of the session token. The cookie is `crab_session`, httpOnly, SameSite lax, 14 days. The same token is accepted as `Authorization: Bearer`.

The trading key is not the Phantom key. `src/lib/session-wallet.ts` generates a Solana keypair. `src/lib/crypto.ts` seals the secret with AES-256-GCM. The key is `scrypt(CRAB_SESSION_SECRET, "crab-session-salt", 32)`. The salt is fixed, so the secret's entropy is the security of every stored wallet. Set a unique `CRAB_SESSION_SECRET` before the first wallet is created. Rotating it does not rewrite old ciphertext. Wallets created under the development fallback string in code should be treated as compromised if that build is public.

Anyone who can read the database and the session secret can spend the session budget. Database backups are custody material.

## Market data

CoinGecko is the source of the figures the desk acts on. A configured `COINGECKO_API_KEY` uses the Pro host and the `x-cg-pro-api-key` header only. The client does not send a demo header at the same time.

| Decision | Data |
|---|---|
| Session equity and SOL/USD | CoinGecko `simple/price`, then on-chain WSOL |
| Search, browse, hunt tape | CoinGecko search and on-chain token data |
| Chart | On-chain pool OHLCV. `/api/chart` returns an error instead of drawing stand-in candles when the key is missing |
| Marks, sell sizing, exit trails | CoinGecko token price |

Screens that show those figures include **Data provided by CoinGecko** and **On-chain data provided by GeckoTerminal**, each linked, in the page footer. Radar and token JSON carry the same credit. The wording follows CoinGecko's attribution guide. Crab does not claim a partnership, endorsement, or data-resale right.

## Execution modes

Both flags must allow a broadcast. `CRAB_DRY_RUN=1` wins even if the browser flag is on.

| | Dry-run (default) | Live |
|---|---|---|
| `CRAB_DRY_RUN` | `1` | `0` |
| `NEXT_PUBLIC_CRAB_LIVE` | `0` | `1` |
| Jupiter | Quoted only if a path asks for a quote | Quote, sign, submit |
| Ledger | Order row, no chain signature required | Fill stores the signature |
| SOL required | No | Yes, in the session wallet |

`NEXT_PUBLIC_*` values are compiled into the client. Change them and restart `next dev`, or rebuild, before judging the UI.

## Scalp watch

Scalp is for one coin the operator already chose. Look the coin up by name, symbol, or contract, then set the order:

| Field | What the agent does with it |
|---|---|
| Buy at or below (USD) | Buys only when the mark is at or under this price |
| Size (SOL) | Order size, still subject to the risk policy |
| Watch for entry (hours) | How long to wait for that buy price. After the window, the watch expires and nothing is bought |
| Stop loss % | Sells the position when the loss from entry reaches this percent |
| Take profits | Up to five prices. Each row is a USD price and the percent of the remaining position to sell there |

**Start buy watch** saves the plan, turns the agent on, and sets the mode to scalp. Each tick checks that coin. A buy that fails policy is not sent. Once the position is open, the agent sells on those take-profit prices and at the stop, and it does not apply the normal hunt exits to that mint. **Stop** cancels a watch that is still waiting or still live. The desk keeps up to twelve plans.

A buy price above the current mark can fill on the next tick. A stop sells the whole remaining position. Take-profit percents apply to what is still held, not to the original size. None of this makes a profit certain. The same kill switch, pause, size, and loss caps still apply to the buy.

Trading uses `NEXT_PUBLIC_SOLANA_RPC_URL`. The public mainnet endpoint will rate-limit a desk that ticks every 8 to 12 seconds. Put a dedicated RPC there before leaving an agent armed.

## Roles

| Role | Read the book | Change policy, arm, tick, flatten | Invite members, mint and revoke API keys |
|---|---|---|---|
| `ADMIN` | Yes | Yes | Yes |
| `TRADER` | Yes | Yes | No |
| `VIEWER` | Yes | No | No |

The first member of a new desk is `ADMIN`. An invite upserts a user by wallet address even if that wallet has not signed in yet.

Desk API keys (`POST /api/enterprise/keys`) return a `crab_…` secret once. The database keeps a SHA-256 and a prefix. Revocation sets `revokedAt`. No handler currently accepts the key as a credential. Automation should use a session bearer token, or `x-crab-worker-secret` on the worker route.

## Repository layout

```
src/app/                  pages and route handlers
src/components/           landing, hunt desk, dashboard, chart
src/lib/research/         hunt, scoring, council, cap ladder
src/lib/agent/            tick, exits, marks, scheduler
src/lib/cg-client.ts      CoinGecko HTTP
src/lib/jupiter.ts        quote and swap transaction
src/lib/risk.ts           policy gate
src/lib/session-wallet.ts custody
src/lib/vault/            optional on-chain caps
programs/crab-vault/      Anchor program
prisma/                   schema and migrations
docs/                     architecture, API, operations, security
```

## Requirements

- Node.js 20 or newer, and npm
- A CoinGecko API key for real prices and candles
- Phantom, for sign-in
- Solana CLI and `cargo build-sbf`, only if you build or deploy the vault

## Configuration

Copy the example and edit the local file. `.env` and `.env.local` are gitignored.

```bash
cp .env.example .env.local
```

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres URL. Use this for migrations. |
| `COINGECKO_API_KEY` | yes for real data | Pro or Analyst key. Never commit it. |
| `CRAB_SESSION_SECRET` | yes outside a private laptop | Passphrase for session-wallet encryption. |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | yes | Cluster for balances, safety reads, and swaps. |
| `CRAB_DRY_RUN` | yes | `1` blocks broadcast. |
| `NEXT_PUBLIC_CRAB_LIVE` | yes | `1` shows live state and allows broadcast when dry-run is off. |
| `CRAB_WORKER_SECRET` | yes if the port is reachable | Required header on `POST /api/worker/tick`. An empty value leaves that route open. |
| `CRAB_AGENT_SCHEDULER` | no | `0` disables the in-process loop. |
| `CRAB_VAULT_RPC_URL` | only with a vault | Not the trading RPC. The example points at devnet. |
| `NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID` | only with your own deploy | Overrides the id in source. |
| `CRAB_VAULT_ENFORCE` | no | `1` pulls from the vault before a live buy. |
| `CRAB_VAULT_OWNER` | only when enforcing | Owner pubkey the client uses. |
| `DATABASE_URL_POOLED` | on a pooled host | App traffic. The server uses this when it is set, and `DATABASE_URL` otherwise. |

The Prisma datasource is Postgres. The baseline migration is `20261215190000_postgres_init`. `20261218120000_scalp_watch` adds `AgentState.scalpWatchJson` for the Scalp tab. A file URL does not work with this schema.

## Run

```bash
npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

1. Connect Phantom and sign the login message.
2. Open the hunt desk. Search a mint, symbol, or name, or leave All / Hunt to load the tape.
3. Read the session wallet address on the dashboard before sending SOL.
4. Set size, daily loss, and open-count caps before arming anything.
5. Run a tick in dry-run and confirm an order row with no signature.
6. Arm the agent, use Tick now / Buy / Sell on a selected name, or open Scalp and start a buy watch on one coin.

`npm run db:seed` inserts the public Alpha bucket. `postinstall` runs `prisma generate`.

| Command | What it does |
|---|---|
| `npm run dev` | Next.js development server |
| `npm run build` / `npm start` | Production build and serve |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:seed` | Public Alpha bucket |
| `npm run worker` | External tick loop |
| `npm run vault:build` | `cargo build-sbf` in `programs/crab-vault` |
| `npm run vault:deploy` | Deploy helper in `scripts/deploy-vault.mjs` |

On a host that should not open an interactive migrate, use `npx prisma migrate deploy`.

## Live cutover

1. Leave both flags in the dry-run column and complete a tick.
2. Fund the session wallet with an amount you can lose.
3. Tighten policy below that amount.
4. Set `CRAB_DRY_RUN=0` and `NEXT_PUBLIC_CRAB_LIVE=1`. Restart so the client bundle picks up the public flag.
5. Place one small buy. Confirm the signature on Solscan and a `Fill` row.
6. Turn the kill switch on. Confirm new buys stop and a sell of an open position still passes the gate.

The full sequence, failure table, and backup notes are in [docs/operations.md](docs/operations.md).

## Worker

```bash
curl -sS -X POST http://127.0.0.1:3000/api/worker/tick \
  -H "x-crab-worker-secret: $CRAB_WORKER_SECRET"
```

The route ticks every desk with the agent enabled, and every desk that still has an open position, so an exit can run after disarm. Desks are processed one after another. Overlapping crons can submit two buys before either fill is recorded. If you run more than one web process, set `CRAB_AGENT_SCHEDULER=0` on all but one of them, or on all of them and use this worker as the only clock.

## Vault

The program in `programs/crab-vault` keeps per-pull, per-day, outstanding, and daily pull-count caps. The id in source is `DV7c5f5QPeTUVw78BzGsXoC84rDKgjVb7gMDaKCEznjq`. `Anchor.toml` targets devnet and `~/.config/solana/id.json`.

Live Jupiter trading does not require the vault. Turn on `CRAB_VAULT_ENFORCE` only after you have deployed the program, initialized a vault, set the agent authority to the session wallet, deposited SOL, and pointed `CRAB_VAULT_RPC_URL` at that cluster. Enforcement against an undeployed or wrong program blocks buys. A mainnet vault is a new deployment and a new program id. Do not enforce a devnet vault while swapping on mainnet.

## Security

Read [docs/security.md](docs/security.md) before funding a wallet. The short form:

- The server is custodian of the session budget. Phantom is only the login.
- Set `CRAB_SESSION_SECRET` and `CRAB_WORKER_SECRET` before the process is reachable.
- Do not commit `.env`, `.env.local`, a database dump, or a CoinGecko key. `.gitignore` already excludes `.env*` and `prisma/dev.db`.
- Audit rows are inserts. They are not a tamper-evident log. A database operator can still edit the rows.
- CSV export is available to every member of the desk, including viewers.
- The agent can lose the entire session budget. Caps and the kill switch bound new risk. They do not create profit. Research can be wrong.

## Limits

- Login nonces are `LoginNonce` rows and expire after five minutes. Sessions are rows and survive restarts.
- Postgres is the store. A local file URL will not migrate or tick.
- Desk API keys are issued and revocable, and they are not yet a second authentication scheme.
- There is no HSM or external KMS adapter. The session secret is ciphertext in Postgres.
- One project, one scheduler.

## Long Tail submission record

This section is the checklist for the CoinGecko × Superteam Long Tail track **Trading & Financial Markets**. The product above is the submission. The track's example builds (a survivorship-free backtester, an LP planner, a funding monitor, an execution-quality report, a tokenized-asset premium tracker) are prompts on the listing, not a second product. Crab finds, sizes, executes, and manages a Solana position with the risk on screen. It does not publish invented backtest curves or RWA premiums.

### How CoinGecko API is used

The API is on the decision path, not a badge.

- SOL/USD and the agent equity figure come from CoinGecko `simple/price` and on-chain WSOL.
- Search, browse, and the hunt tape use CoinGecko search and on-chain token data. DexScreener is a filtered backup.
- Charts use on-chain pool OHLCV and fail closed when `COINGECKO_API_KEY` is absent.
- Marks, sell token amounts, and exit trails use the CoinGecko price.

`src/lib/cg-client.ts` sends a Pro key only as `x-cg-pro-api-key` to the Pro host. Public screens attribute the data as "Data provided by CoinGecko" and "On-chain data provided by GeckoTerminal", with links. Copy `.env.example` and set `COINGECKO_API_KEY` locally. The example file contains an empty key.

### How Solana is used

- A user connects Phantom and signs a login message. The server verifies it and opens a desk session.
- The desk spends from a server-held session wallet. Jupiter swaps are signed by that wallet after `evaluateRisk` in `src/lib/risk.ts` accepts the order.
- Fill signatures are stored and can be opened on a Solana explorer.
- On-chain safety reads use the trading RPC.
- The optional Anchor program caps vault pulls. Its checked-in deployment target is devnet. Mainnet trading uses Jupiter and does not depend on that program.

### What was built from 1 December 2026

The repository was created inside the hackathon window. `88a3790` on 12 December 2026 is the Next.js scaffold. The desk database, Phantom sign-in, CoinGecko market path, hunt ladder, policy-gated Jupiter execution, vault program, landing, hunt desk, and dashboard were committed on 15 December 2026. There is no pre-hackathon application in this history.

### Run from this README

```bash
cp .env.example .env.local
npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

Leave `CRAB_DRY_RUN=1` and `NEXT_PUBLIC_CRAB_LIVE=0` for a first run. A judge can sign in, load the tape, and tick without broadcasting. Live mode is the cutover in [Live cutover](#live-cutover).

### Screenshots

The three surfaces a reviewer opens:

1. Landing, `/`, the public entry.
2. Hunt desk, `/app`, tape, the Scalp tab, attribution line, agent equity, and wallet SOL.
3. Dashboard, `/app/dashboard`, command view after Phantom sign-in, including withdrawals and receipts.
4. Docs, `/docs`, architecture, API, operations, and security.

Capture those four after `npm run dev` with a CoinGecko key in `.env.local`. Do not commit the key, and do not commit a database that holds a funded session wallet.
