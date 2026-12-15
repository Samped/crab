# Crab Alpha Desk

**Advanced Solana gem radar + delegated trading agent + Alpha Buckets** for advanced traders and enterprise desks.

Built for Superteam × CoinGecko **Long Tail** as a thin public slice of the real product — not a throwaway demo.

## Product

| Surface | What it does |
|---|---|
| **Gem Radar** | Scores underdog / long-tail Solana tokens (CoinGecko + liquidity/momentum/Bucket heat) into explainable `GemCard`s |
| **Delegated Desk Agent** | Session wallet + risk policy; Agent / Swing / Hold modes and exits via Jupiter without per-trade clicks |
| **Agent Dashboard** | Real-time portfolio, trades, agent wallet, kill / arm / flatten — `/app/dashboard` |
| **Alpha Buckets** | Ranked alpha spaces — upvote tokens, calls, people; send calls to the desk agent under policy |
| **Enterprise** | Multi-seat roles, API keys, kill switch, audit + PnL CSV export |

## How CoinGecko API is used

- `/api/radar` and `/api/tokens` pull Solana-ecosystem markets, search, and coin detail
- Gem scorer uses price, 24h change, volume, mcap, and Solana mint mapping from CoinGecko platforms
- Attribution in UI: **Market data provided by CoinGecko**

## How Solana is used

- Phantom wallet connect + SIWS-style sign-in
- Per-desk **session wallet** (encrypted secret on server; Turnkey/KMS-ready)
- Jupiter swaps signed by the session wallet after **Risk Policy** approval
- Onchain signatures stored in order/fill ledger + audit log

## Quick start

```bash
cp .env.example .env.local
# set COINGECKO_API_KEY, CRAB_SESSION_SECRET
# DATABASE_URL="file:./dev.db"

npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

1. Connect Phantom → sign login message  
2. **Radar** → scan long-tail gems  
3. **Enterprise** → set risk caps / kill switch  
4. Fund the shown **session wallet** for live delegated trades  
5. **Agent Desk** → enable agent → Run tick  
6. **Buckets** → publish / upvote / Send to agent  

### Live vs dry-run

- Default: `CRAB_DRY_RUN=1` and `NEXT_PUBLIC_CRAB_LIVE=0` (safe demo)  
- Live delegated execution: fund session wallet, set `CRAB_DRY_RUN=0`, `NEXT_PUBLIC_CRAB_LIVE=1`

## Worker

Tick all enabled desks (cron):

```bash
curl -X POST http://localhost:3000/api/worker/tick \
  -H "x-crab-worker-secret: $CRAB_WORKER_SECRET"
```

## Hackathon track

Submit under **Trading & Financial Markets** (or **AI Agents**).

Demo path: Radar (CoinGecko) → delegated micro-trade under policy → Bucket upvote → session wallet Solana tx (or dry-run with ledger).

## Stack

- Next.js App Router + TypeScript  
- Prisma + SQLite (swap `DATABASE_URL` to Postgres in production)  
- CoinGecko API · Jupiter · Solana web3.js · Phantom  

## Safety

- Agent can lose the entire session budget — caps + kill switch are first-class  
- No guaranteed returns  
- Audit log is append-only in DB; fills include Solana signatures  
