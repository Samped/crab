# Operations

This runbook is for someone standing up Crab, turning on live trading, and recovering a desk. Defaults in `.env.example` do not broadcast swaps.

## Install

Requirements: Node.js 20 or newer, npm, and a CoinGecko API key. Vault build also needs the Solana platform tools (`cargo build-sbf`) and a funded deployer key. Trading itself does not need the vault toolchain.

```bash
cp .env.example .env.local
npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

`postinstall` runs `prisma generate`. The SQLite file path is `DATABASE_URL`. With `file:./dev.db`, Prisma resolves it relative to the `prisma/` directory.

Do not commit `.env`, `.env.local`, or `prisma/dev.db`. `.gitignore` already excludes them. The database contains encrypted session secrets and the order ledger.

## Environment

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | SQLite URL. The schema provider is `sqlite`. |
| `COINGECKO_API_KEY` | yes for real data | Pro key. Sent only as `x-cg-pro-api-key` to the Pro host. |
| `CRAB_SESSION_SECRET` | yes in any shared deploy | Passphrase for AES-256-GCM. Long and random. Changing it strands existing session wallets. |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | yes | Cluster for quotes, swaps, and wallet balance. Use a private mainnet RPC before live size. |
| `CRAB_DRY_RUN` | yes | `1` blocks broadcast. `0` allows it when the public live flag is also on. |
| `NEXT_PUBLIC_CRAB_LIVE` | yes | `1` shows live state in the UI and allows broadcast. Baked in at build time. |
| `CRAB_WORKER_SECRET` | strongly yes if the port is reachable | Header `x-crab-worker-secret` on `/api/worker/tick`. |
| `CRAB_AGENT_SCHEDULER` | no | `0` disables the in-process loop. |
| `CRAB_VAULT_RPC_URL` | only with a vault | Devnet in the example. Not the trading RPC. |
| `NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID` | only with a vault | Override the id in source if you deploy your own. |
| `CRAB_VAULT_ENFORCE` | no | `1` pulls from the vault before a live buy. |
| `CRAB_VAULT_OWNER` | only when enforcing | Owner pubkey the client uses for vault accounts. |

`NEXT_PUBLIC_*` values are compiled into the client. Change them and rebuild. A running `next dev` server picks them up on restart.

## Dry-run, then live

1. Leave `CRAB_DRY_RUN=1` and `NEXT_PUBLIC_CRAB_LIVE=0`.
2. Sign in, confirm a session wallet address appears, and run a tick. Orders should land as proposals without a mainnet signature.
3. Fund that address with a small amount of SOL on the trading cluster.
4. Set policy tighter than you think you need: `maxPositionSol`, `maxDailyLossSol`, `maxOpenPositions`.
5. Set `CRAB_DRY_RUN=0` and `NEXT_PUBLIC_CRAB_LIVE=1`. Restart the process so the browser bundle sees the public flag.
6. Arm the agent or send one manual buy. Confirm a signature on Solscan and a `Fill` row.
7. Hit kill and confirm new buys stop and a sell of an open position still passes risk.

Public mainnet RPC (`api.mainnet-beta.solana.com`) will rate-limit a desk that ticks every 8–12 seconds. Put a dedicated RPC in `NEXT_PUBLIC_SOLANA_RPC_URL` before leaving the agent armed.

## Worker

The dev server already ticks armed desks when the scheduler is on. Use the worker when the Next process should not be the only clock, or when you disable the scheduler to avoid double ticks.

```bash
# .env.local loaded by the script if present
npm run worker
```

Or one shot:

```bash
curl -X POST http://127.0.0.1:3000/api/worker/tick \
  -H "x-crab-worker-secret: $CRAB_WORKER_SECRET"
```

The handler walks desks sequentially. A slow CoinGecko or Jupiter call delays the next desk. Run a single worker. Overlapping crons can submit two buys before either fill is recorded.

Set `CRAB_AGENT_SCHEDULER=0` on every extra web instance.

## Vault

The program source is `programs/crab-vault`. The id declared in the crate is `DV7c5f5QPeTUVw78BzGsXoC84rDKgjVb7gMDaKCEznjq`. `Anchor.toml` points the provider at devnet and the keypair at `~/.config/solana/id.json`.

```bash
npm run vault:build
npm run vault:deploy
```

Deploy needs SOL on the deployer and the Agave/Solana platform tools. After deploy:

1. Initialize a vault PDA with per-pull, per-day, outstanding, and daily pull-count caps.
2. `set_agent` to the session wallet pubkey.
3. Deposit SOL.
4. Set `CRAB_VAULT_OWNER`, `CRAB_VAULT_RPC_URL`, and `CRAB_VAULT_ENFORCE=1`.
5. Store the vault pubkey on `AgentState.vaultPubkey` for that desk.

`halt_entries` is the on-chain twin of the kill switch for new pulls. `paused` also blocks deposits. Owner `withdraw` and `agent_return` are how SOL leaves the outstanding bucket. The app policy and the vault caps are both enforced when the flag is on; either one can reject a buy.

This program is not what signs Jupiter swaps. Swaps stay on the trading RPC. A mainnet vault is a new deployment, a new program id, and a mainnet `CRAB_VAULT_RPC_URL`. Do not point enforcement at devnet while sending mainnet swaps.

## Database

Migrations:

- `20261212185154_init` — users, desks, policy, wallet, orders, fills, buckets, audit.
- `20261215110000_scalp_partial_cooloff` — partial exits, cooloff, scalp config, screener JSON.

Apply with `npx prisma migrate deploy` on a host that should not open an interactive migrate. `npm run db:migrate` is `prisma migrate dev` and is for local schema work.

Backup the SQLite file while writes are quiet, or use SQLite's backup API. Copying `dev.db` during a tick can tear a transaction. The file plus `CRAB_SESSION_SECRET` together are the desk. One without the other cannot spend or cannot decrypt.

Production on more than one app server needs a server database and `provider = "postgresql"` (or another Prisma engine), a fresh migration, and a single scheduler. The current repository does not ship that provider.

## Export and audit

Signed-in admins and traders can download:

- `GET /api/enterprise/export?kind=audit`
- `GET /api/enterprise/export?kind=pnl`

Keep the CSV. The audit log is append-only in application code; nothing in the UI deletes it. A database operator can still edit the file.

## Failure modes

| Symptom | Look at |
|---|---|
| Empty tape, chart errors | `COINGECKO_API_KEY`, Pro quota, outbound HTTPS |
| Tick does nothing visible | Agent disabled, kill switch, cooloff, dry-run flags |
| Buy rejected, sell works | Expected under kill, denylist, daily loss, or max positions |
| Live flag on, no signature | `CRAB_DRY_RUN` still `1`, or session wallet has no SOL |
| Vault errors on buy | Wrong RPC, program not deployed, caps, `halt_entries`, or owner mismatch |
| Login nonce fails after restart | Nonces are in memory. Request a new nonce. |
| Second server double-buys | Disable scheduler on all but one process |

## Shutdown

Disarm the agent (`enabled: false`) and turn the kill switch on before stopping the process if positions are open. The worker will still tick desks with open positions so exits can finish. To freeze everything, stop the worker and the web process after flatten, or pause the vault and set the kill switch.

Flatten is `POST /api/desk/agent` with `{ "action": "flatten" }`. It needs a trader or admin session and a path that is allowed to broadcast if you want real exits.
