# Conduit OSS/BSS

Custom Business Support System for ISP operations. Built with Postgres, Temporal, and a split TypeScript/Python stack.

## Architecture

```
Gaiia (SoR) → Snowflake → [Temporal Sync Workflow] → Postgres
                                                        ↕
                                              Conduit API (Fastify/TS)
                                                        ↕
                                              React Frontend
```

- **API:** TypeScript / Fastify — serves the frontend, starts Temporal workflows
- **Workers:** Python / Temporal SDK — runs workflows (sync, billing, provisioning, dunning)
- **Database:** Postgres 16 with PostGIS (business data) + separate Postgres for Temporal state
- **Workflow Engine:** Temporal (self-hosted, MIT licensed)

## Quick Start

```bash
# Clone and start everything
git clone <repo-url>
cd conduit
cp .env.example .env
docker compose up -d

# Verify services
curl http://localhost:3000/health        # API
open http://localhost:8080               # Temporal UI

# Run the hello-world workflow
temporal workflow start \
  --address localhost:7233 \
  --task-queue conduit-main \
  --type HelloConduitWorkflow \
  --input '"Dave"'
```

## Project Structure

```
conduit/
├── api/                  # TypeScript Fastify API
│   ├── src/
│   │   ├── routes/       # API endpoints
│   │   ├── services/     # Business logic
│   │   └── middleware/   # Auth, logging, etc.
│   ├── Dockerfile
│   └── package.json
├── workers/              # Python Temporal workers
│   ├── src/
│   │   ├── workflows/    # Temporal workflow definitions
│   │   ├── activities/   # Temporal activity implementations
│   │   └── worker.py     # Worker entry point
│   ├── Dockerfile
│   └── requirements.txt
├── db/
│   └── migrations/       # Postgres schema migrations
├── web/                  # React frontend (Phase 4)
├── temporal/             # Temporal server config
├── docker-compose.yml    # Full local dev stack
└── .env.example
```

## Services (docker compose)

| Service       | Port  | Description                     |
|---------------|-------|---------------------------------|
| conduit-db    | 5432  | BSS Postgres (business data)    |
| temporal-db   | 5433  | Temporal Postgres (engine state)|
| temporal      | 7233  | Temporal gRPC frontend          |
| temporal-ui   | 8080  | Temporal web dashboard          |
| api           | 3000  | Conduit BSS API                 |
| worker        | —     | Python Temporal worker          |

## Build Phases

1. **Foundation** — Schema, Temporal setup, project scaffolding ← *you are here*
2. **Data Pipeline** — Gaiia → Snowflake → Postgres sync workflow
3. **Billing Core** — Products, subscriptions, invoices, payments
4. **Operations** — Account provisioning, dunning, admin UI
5. **Production** — AWS deployment, monitoring, workflow versioning

## License

Proprietary. All rights reserved. See [LICENSE](LICENSE).
