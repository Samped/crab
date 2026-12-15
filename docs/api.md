# HTTP API

Base URL is the Next.js origin, for example `http://localhost:3000`. Authenticated routes expect either the `crab_session` cookie set by login or:

```
Authorization: Bearer <session token>
```

The token is returned once from `POST /api/auth/login`. The server stores only its SHA-256. Sessions last 14 days.

Desk API keys (`POST /api/enterprise/keys`) are created, hashed, and revocable. Route handlers do not accept them as credentials yet. Automation should use a session bearer token, or the worker secret on `/api/worker/tick`.

Errors are JSON `{ "error": "<message>" }` with status 400, 401, 403, or 500. `UNAUTHORIZED` and a missing session are 401. `VIEWER` on a mutating desk route is 403. Enterprise member and key mutations require `ADMIN`.

## Auth

### `POST /api/auth/nonce`

Body: `{ "wallet": "<base58 pubkey>" }`.

Response: `{ "nonce", "message" }`. The message starts with `Crab Alpha Desk wants you to sign in.` The nonce expires in five minutes and is kept in process memory.

### `POST /api/auth/login`

Body: `{ "wallet", "signature", "nonce", "message" }`.

`signature` is the Phantom signature in base58. The message must contain the nonce and the wallet. On success the response is the session object (`token`, `expiresAt`, `user`, `desk`) and a `Set-Cookie` for `crab_session`.

The first login creates the user, Personal Desk, default policy, and agent state.

## Markets and research

These routes are not session-gated. They call CoinGecko and can be slow or rate-limited.

### `GET /api/solana/tokens`

Browse and search the Solana tape. Query string is forwarded to the browse layer (mint, symbol, or name, plus screener fields the desk sends).

### `GET /api/tokens`

CoinGecko-backed token lookup used by the earlier token surfaces.

### `GET /api/chart`

OHLCV for a mint. Requires `COINGECKO_API_KEY`. Missing key returns an error that real candles are required.

### `GET /api/radar`

- `?q=` scans a gem list.
- `?id=` runs `analyzeSymbol` for one id.

Response includes `attribution: "Market data provided by CoinGecko"`.

### `GET /api/research`

| Query | Meaning |
|---|---|
| `mode=hunt` (default) | Profit hunt brief and opportunities |
| `mode=research` | Single-name research brief |
| `q` | Mint, symbol, or name |
| `equityUsd` | Sizing context. `0` or omitted does not invent a bankroll |

### `POST /api/quote`

Body: `{ "inputMint", "outputMint", "amount" }` as the Jupiter helper expects. Returns a quote, not a signed transaction.

### `POST /api/swap`

Body: `{ "side": "buy" \| "sell", "mint", "amountSol", "userPublicKey" }`.

Sells also need `priceUsd`, `solUsd`, and optional `decimals` (default 6) so the token amount can be sized from CoinGecko prices. This builds a Jupiter transaction for `userPublicKey`. The desk agent path signs with the session wallet inside the orchestrator; this route does not take the session secret from the client.

## Desk

All routes below use the caller's first desk membership.

### `GET /api/desk`

Desk, policy, agent, and session wallet public key for the signed-in user.

### `PATCH /api/desk/policy`

`VIEWER` is forbidden. Body may include any of:

`maxPositionSol`, `maxDailyLossSol`, `maxDrawdownPct`, `maxOpenPositions`, `allowScalp`, `allowSwing`, `allowHold`, `killSwitch`, `mintDenylistJson`, `venueAllowlistJson`.

Denylist and allowlist are JSON strings. Default allowlist is `["jupiter"]`. Writes an audit row `policy.updated`.

### `GET /api/desk/agent`

Portfolio snapshot: agent, positions, recent orders, policy, session wallet public key, on-chain SOL balance, SOL/USD, live equity, open SOL, unrealized and realized PnL, last tick JSON, `live`, and `dryRun`.

When balance and SOL price are both known, `AgentState.equityUsd` is updated to `balanceSol * solUsd`.

### `PATCH /api/desk/agent`

`VIEWER` is forbidden. Fields:

| Field | Constraint |
|---|---|
| `enabled` | boolean |
| `mode` | `SCALP`, `SWING`, or `HOLD` |
| `equityUsd` | number ≥ 0 |
| `tickMs` | clamped to 8000–120000 |
| `maxConcurrent` | `null` or integer 1–10 |
| `screenerJson` | object or string, or `null` |
| `scalpConfigJson` | object or string, or `null` |

Audit action: `agent.updated`.

### `POST /api/desk/agent`

`VIEWER` is forbidden.

| `action` | Effect |
|---|---|
| `tick` | Runs one execution tick. Optional `equityUsd` is written first. |
| `trade` | Manual order. `side` is `SELL` or anything else (treated as `BUY`). Also `mint`, `symbol`, `amountSol`, optional `mode`, `reason`, `priceUsd`, `solUsd`, `coingeckoId`, `dryRun`. |
| `flatten` | Sells every open position. Optional `mint` limits it to one token. |

The tick response is the orchestrator result (proposals, rejects, fills or dry-run notes).

### `POST /api/agent`

Alternate entry that proposes and maybe executes a single intent. Prefer `/api/desk/agent` from new clients.

## Worker

### `POST /api/worker/tick`

Ticks every desk with `AgentState.enabled = true`, plus desks that still have an open position (so exits can run after disarm).

If `CRAB_WORKER_SECRET` is set, the header `x-crab-worker-secret` must match. If the variable is empty, the route is open. Set the secret anywhere this process is reachable.

Response: `{ "results": [ { "deskId", "ok", ... } ] }`.

## Enterprise

### `GET /api/enterprise/members`

Members of the desk and the caller's role.

### `POST /api/enterprise/members`

`ADMIN` only. Body: `{ "wallet": "<base58>", "role": "ADMIN" \| "TRADER" \| "VIEWER" }`. Unknown role becomes `TRADER`. Upserts the user and the membership. Audit: `member.upserted`.

### `GET /api/enterprise/keys`

Active keys: `id`, `name`, `prefix`, `createdAt`, `lastUsedAt`. Secrets are not returned again.

### `POST /api/enterprise/keys`

`ADMIN` only. Body: `{ "name": "optional" }`. Response includes `secret` exactly once (`crab_` plus random data). Only the SHA-256 and a 12-character prefix are stored.

### `DELETE /api/enterprise/keys?id=<id>`

`ADMIN` only. Sets `revokedAt`. Does not delete the row.

### `GET /api/enterprise/export?kind=audit`

CSV of audit rows: `createdAt,action,detail`.

### `GET /api/enterprise/export?kind=pnl`

CSV of positions: `id,symbol,mint,status,mode,entrySol,entryPriceUsd,realizedPnl,openedAt,closedAt`. Default kind is `audit`.

## Buckets

### `GET /api/buckets`

- `?leaderboards=1` returns leaderboards.
- otherwise `?slug=` (default `public-alpha`) returns that bucket's feed.

### `POST /api/buckets`

| `action` | Auth | Body |
|---|---|---|
| `upvote` | optional | `postId`, optional `voterKind` (`HUMAN` or `AGENT`), optional `weight` |
| `send_to_agent` | session required | post id fields the service expects; submits through `proposeAndMaybeExecute` |
| create post | session required | bucket post fields (`kind`, `title`, `body`, mint, symbol, targets) |

## Status codes

| Code | When |
|---|---|
| 200 | JSON or CSV body |
| 400 | Missing mint, wallet, id, or sell prices |
| 401 | Bad nonce, bad signature, or no session |
| 403 | Viewer mutation, non-admin enterprise mutation, or bad worker secret |
| 500 | Upstream or database failure; `error` is the message |

CoinGecko and Jupiter failures surface as 500 with the underlying message. They are not retried inside the route.
