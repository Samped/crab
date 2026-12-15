# Security

Crab holds a hot key that can sign Jupiter swaps. The controls below are what the code actually does. They are not a promise that a desk cannot lose funds.

## Trust boundary

The browser never receives the session secret. Phantom proves control of the login wallet. The server then creates a separate keypair, encrypts the secret, and signs swaps itself. Anyone who can read the database and `CRAB_SESSION_SECRET` can spend the session wallet. Anyone who can call an unlocked `/api/worker/tick` can move desks that are armed.

Treat the host as a custodian for the session budget, not for the user's Phantom wallet. The Phantom wallet is not the trading key.

## Sign-in

`POST /api/auth/nonce` issues a random nonce for five minutes in process memory. `POST /api/auth/login` checks that the client message contains that nonce and wallet, then verifies an ed25519 signature with tweetnacl.

Sessions store `sha256(token)` only. The cookie is `httpOnly`, `sameSite=lax`, path `/`. Bearer tokens are the same secret. Logout in the product clears the client copy; server rows expire after 14 days and are not listed in a revocation UI. To kill a session immediately, delete the `AuthSession` row.

Nonces are not shared across instances. That is a reliability limit, not a second factor.

## Session wallet

`src/lib/crypto.ts` derives a 32-byte key with `scrypt(CRAB_SESSION_SECRET, "crab-session-salt", 32)` and seals the base58 secret with AES-256-GCM. The stored blob is `iv || tag || ciphertext`, base64.

The salt is fixed. Security of stored keys is the entropy of `CRAB_SESSION_SECRET`. The development fallback string in code is used when the variable is unset. A deployed desk must set a unique secret before the first wallet is created. Wallets created under the fallback are compromised if that build is public.

Rotating the secret does not rewrite ciphertext. Export or sweep SOL first, then create new wallets under the new secret.

The session key is generated on the server (`src/lib/session-wallet.ts`). It is not a user-supplied key. There is no HSM or Turnkey adapter in this repository; the column is ciphertext in SQLite.

## Risk policy

`evaluateRisk` runs before an order is sent.

Buys fail when any of these are true:

- No policy row
- Kill switch on
- Agent disabled
- Cooloff still in the future
- Mint on `mintDenylistJson`
- Venue not on `venueAllowlistJson` (default venue is Jupiter)
- Mode not allowed (`allowScalp`, `allowSwing`, `allowHold`)
- Size above `maxPositionSol`
- Open count at `maxOpenPositions`
- Daily loss or drawdown beyond the policy and the bankroll stage

Sells skip kill, pause, cooloff, denylist, and the size caps so an open position can be closed. A sell still needs a working RPC, a quote, and inventory the session wallet can move.

Policy edits are audited as `policy.updated`. They are not timelocked. An admin or trader session can widen caps in one request.

## Kill switch

`RiskPolicy.killSwitch` blocks new buys in `evaluateRisk`. The dashboard and desk both toggle it through `PATCH /api/desk/policy`. Open positions remain. Flatten or a normal sell is how risk comes off.

The vault's `halt_entries` is a second switch and only matters when `CRAB_VAULT_ENFORCE=1`. The in-app kill does not flip the on-chain flag by itself.

## API keys

Admins can mint `crab_…` keys. The plaintext is returned once. The database keeps SHA-256 and a prefix. Revocation sets `revokedAt`.

No route looks up `ApiKey` during authorization. A leaked key cannot call the API until that check exists, and a revoked key is not a control on current traffic. Do not describe these keys as production credentials in a security review. Use session tokens and the worker secret.

## Worker

If `CRAB_WORKER_SECRET` is empty, `POST /api/worker/tick` runs every armed desk and every desk with an open position. On a public host that is remote control of the agent. Set a long secret and send it only in `x-crab-worker-secret`.

The comparison is a plain string equality. Prefer a network policy that allows the worker from one address as well.

## CoinGecko and quotes

Prices drive size, marks, and sell token amounts. The browse path filters known classes of fake Solana markets (impersonators, liquidity printed next to market cap). That filter is not a guarantee against a new pool. The agent can still buy a token that later goes to zero. Policy caps the SOL, not the outcome.

Charts refuse to render invented candles when the API key is missing.

## Vault

On-chain caps apply only to `agent_pull`. They do not see Jupiter slippage. A pull can succeed and the swap can still fail or fill worse than the quote; outstanding lamports stay until `agent_return`.

Owner instructions (`set_agent`, `set_cap`, `set_limits`, `set_paused`, `set_halt_entries`, `withdraw`) require the vault owner signature. The agent authority can pull and return, not change caps. Deploy the program yourself if you do not trust the checked-in devnet id. Verify the id in `declare_id!` against the account you funded.

## Data to protect

| Asset | Where | If lost or leaked |
|---|---|---|
| `CRAB_SESSION_SECRET` | env | With the database, spends every session wallet |
| `prisma/dev.db` | disk | Ledger, ciphertext, session hashes |
| `COINGECKO_API_KEY` | env | Quota theft |
| `CRAB_WORKER_SECRET` | env | Remote ticks |
| Deployer key `~/.config/solana/id.json` | operator machine | Vault owner, if that key initialized the vault |
| Session bearer / cookie | browser | Acts as the user until expiry |

Backups of the database are copies of the custody material. Encrypt them and store them with the same care as the secret.

## Application notes

- Audit rows are inserts. There is no update API. They are not a tamper-evident log; a database admin can change them.
- Enterprise CSV export is available to any member of the desk, including `VIEWER`.
- `sameSite=lax` cookies are sent on top-level navigations. Do not embed the desk in a third-party site.
- Dependencies include a hot-wallet signing path. Review `src/lib/agent/executor.ts` and `src/lib/jupiter.ts` before raising size caps.
- Public RPC endpoints see every balance and swap request from this host.

## Before real size

1. Unique `CRAB_SESSION_SECRET`, set before any wallet exists.
2. `CRAB_WORKER_SECRET` set, scheduler limited to one process.
3. Private RPC.
4. Caps you can afford to lose, then a kill-switch drill.
5. Vault enforcement only against a program you deployed and an owner key you control.
6. Database backups stored as secrets.
7. No `.env` in git. `git check-ignore .env.local prisma/dev.db` should print both paths.
