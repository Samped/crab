# Crab documentation

| Document | Audience |
|---|---|
| [../README.md](../README.md) | What Crab is and how to run it locally |
| [architecture.md](architecture.md) | Components, tick path, data model |
| [api.md](api.md) | Routes, auth, and request bodies |
| [operations.md](operations.md) | Environment, live cutover, worker, vault, backup |
| [security.md](security.md) | Custody, policy, and what is not enforced yet |

The product is a single Next.js app plus an optional Anchor vault. Trading defaults to dry-run. The session wallet is a server-side key. Read [security.md](security.md) before funding it.
