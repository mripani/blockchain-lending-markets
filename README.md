# blockchain-lending-markets

Ethereum mainnet stablecoin-yield indexer. Extracts supply and borrow APYs from
**AAVE v3**, **Morpho Blue**, and **Maple v2** via Alchemy RPC and persists them
to Postgres through a [Ponder](https://ponder.sh) indexer.

See `docs/superpowers/specs/2026-04-13-lending-markets-apy-mvp-design.md` for
the full design.

## Prerequisites

- Docker + Docker Compose
- Node.js >= 20 (for running tests and smoke scripts outside the container)
- Alchemy API key for Ethereum mainnet

## Run it

```bash
cp .env.example .env
# Edit .env: set ALCHEMY_API_KEY to your key.

docker compose up
```

This starts:
- `postgres` on `localhost:5432` (user/password/db all `ponder`)
- `ponder` service that begins backfilling the last ~30 days and then follows head

Backfill takes several hours on a Growth-tier Alchemy key. Progress logs in the
`ponder` container output.

## Query data

Connect to Postgres directly:

```bash
docker compose exec postgres psql -U ponder -d ponder
```

### Latest APY per market

```sql
SELECT DISTINCT ON (market_id) market_id, supply_apy, borrow_apy,
       to_timestamp(block_timestamp) AS as_of
FROM apy_snapshot
ORDER BY market_id, block_number DESC;
```

### Historical cross-protocol USDC supply APYs

```sql
SELECT date_trunc('hour', to_timestamp(a.block_timestamp)) AS hour,
       m.protocol,
       AVG(a.supply_apy) AS avg_supply_apy
FROM apy_snapshot a
JOIN market m ON m.id = a.market_id
WHERE m.loan_asset = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
  AND a.block_timestamp > extract(epoch FROM now() - interval '7 days')
GROUP BY 1, 2
ORDER BY 1, 2;
```

### Markets currently offering > 10% supply APY

```sql
WITH latest AS (
  SELECT DISTINCT ON (market_id) market_id, supply_apy, block_timestamp
  FROM apy_snapshot
  ORDER BY market_id, block_number DESC
)
SELECT l.market_id, m.protocol, m.loan_asset, l.supply_apy
FROM latest l JOIN market m ON m.id = l.market_id
WHERE l.supply_apy > 0.10
ORDER BY l.supply_apy DESC;
```

Ponder also exposes GraphQL at `http://localhost:42069/graphql` and a `/health`
endpoint at `http://localhost:42069/health`.

## Development

### Tests

```bash
npm test          # pure-function unit + handler-logic tests
npm run smoke     # requires a running indexer with >= 30 min of uptime
```

### Adding a stablecoin

1. Add an entry to `config/stablecoins.ts` (address lowercased, symbol, decimals).
2. Redeploy (`docker compose down && docker compose up`). Existing markets with
   that loan token will now start receiving snapshots; already-indexed events
   are NOT re-processed (snapshots only land going forward).

### Adding a Maple pool

1. Add an entry to `config/maple-pools.ts`.
2. Redeploy.

### Modifying a stablecoin's scope / backfill window

Set `PONDER_START_BLOCK` in `.env` to a different block number. Default is
`19000000` (see `ponder.config.ts`).

## Architecture at a glance

- `ponder.config.ts` -- contract declarations, networks, block handlers
- `ponder.schema.ts` -- Drizzle schema (stablecoin, market, apy_snapshot, maple_pool_state)
- `abis/` -- ABI subsets for each indexed contract
- `config/` -- stablecoin allowlist, Maple pool list, addresses
- `src/lib/` -- pure utilities: APY math, retry, market-id builders
- `src/handlers/` -- per-protocol modules. Each has:
  - `<proto>-logic.ts` -- pure logic (no Ponder deps), fully unit-tested
  - `<proto>.ts` -- thin Ponder binding registering event handlers
- `src/api/index.ts` -- `/health` endpoint (mounted by Ponder alongside built-in `/status` and `/graphql`)
- `tests/unit/` -- pure-function tests
- `tests/handlers/` -- handler-logic tests using a fake DB
- `tests/smoke/smoke.ts` -- end-to-end smoke script

## Known limitations

- Morpho Blue ingests ALL stablecoin-loan markets including near-empty ones.
  To focus research queries, filter `WHERE total_supply_assets > <threshold>`.
- Maple pool list is curated manually in `config/maple-pools.ts`. No on-chain
  discovery.
- No cross-chain / L2 coverage -- mainnet only.
- No alerting logic -- the data shape supports threshold queries; you build
  alerts downstream.
