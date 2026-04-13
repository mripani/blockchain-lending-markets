# Lending Markets APY MVP — Design

**Status**: Draft (pending spec review and user approval)
**Date**: 2026-04-13
**Scope**: Minimum viable pipeline that extracts stablecoin supply and borrow APYs from AAVE v3, Morpho Blue, and Maple v2 on Ethereum mainnet, using Alchemy as the sole RPC provider, and persists them to Postgres via a Ponder indexer.

---

## 1. Goals and use cases

The pipeline is designed to serve three consumer patterns from a single dataset:

- **A. Historical research / backtesting** — analyse how stablecoin yields evolved over time across protocols.
- **B. Live monitoring / dashboard** — always-fresh snapshot of current APYs, queryable as "latest row per market".
- **C. Alerting basis** — downstream consumers can threshold on recent rows (e.g., supply APY crossing 10%). Alerting *logic* itself is out of scope for MVP; the data shape must support it.

## 2. Scope

### In scope

- Ethereum mainnet (`chain_id = 1`) only.
- Three protocols: AAVE v3, Morpho Blue, Maple v2.
- **Stablecoin allowlist**: USDC, USDT, DAI, USDS, FRAX, LUSD, GHO, crvUSD, PYUSD.
- Both supply and borrow APY where each protocol exposes them.
- ~30-day backfill at MVP launch.
- Event-driven snapshots (with a periodic fallback for Maple).
- Local execution via `docker compose` (Ponder + Postgres).

### Out of scope

- Non-Ethereum chains (Base, Arbitrum, Optimism, etc.).
- Non-stablecoin assets.
- Morpho MetaMorpho vaults (only the Blue primitive is indexed).
- Alerting logic / notification delivery.
- Production hosting, monitoring dashboards beyond `/health`, HA, authentication.
- Load testing, performance tuning, multi-region.

## 3. Architecture

### 3.1 Stack

- **Indexer**: [Ponder](https://ponder.sh) (TypeScript, Node 20). Owns event subscription, cursor management, reorg handling, and backfill/live unification.
- **RPC**: Alchemy mainnet HTTPS endpoint. API key stored in `.env`.
- **Storage**: Postgres 16. Schema managed by Ponder via Drizzle ORM.
- **Query surface**: Ponder's built-in GraphQL endpoint + SQL HTTP endpoint over Postgres (used by downstream A/B/C consumers).
- **Local infra**: `docker-compose.yml` with two services — `postgres` (data) and `ponder` (Node container running `ponder start`). Secrets loaded from `.env`.

### 3.2 Component map

```
┌──────────────────────────────────────────────────────────────┐
│                    ponder (Node container)                    │
│                                                              │
│  ┌─────────────┐   ┌───────────────┐   ┌─────────────────┐  │
│  │ aave-v3     │   │ morpho-blue   │   │ maple-v2        │  │
│  │  handlers   │   │  handlers     │   │  handlers       │  │
│  └──────┬──────┘   └───────┬───────┘   └────────┬────────┘  │
│         │                  │                    │           │
│         ▼                  ▼                    ▼           │
│  ┌─────────────────────────────────────────────────────┐    │
│  │     Ponder core: event router, cursor, reorg mgr    │    │
│  └──────────────────────┬──────────────────────────────┘    │
│                         │                                   │
│         ┌───────────────┴───────────────┐                   │
│         ▼                               ▼                   │
│   ┌──────────┐                    ┌──────────┐              │
│   │ Alchemy  │                    │ Postgres │              │
│   │  RPC     │                    │ (Drizzle)│              │
│   └──────────┘                    └──────────┘              │
└──────────────────────────────────────────────────────────────┘
                         │
                         ▼
            ┌──────────────────────────┐
            │ Consumers (Python/SQL/UI)│
            │  - research notebooks    │
            │  - live dashboard        │
            │  - alert watcher         │
            └──────────────────────────┘
```

Each protocol is an independent handler module with a uniform output contract: events decoded, APYs computed, rows written via Drizzle. Protocol code can be modified in isolation — adding a new protocol is "new module + new `ponder.config.ts` entry".

## 4. Per-protocol event mapping

### 4.1 Stablecoin allowlist

Single source of truth in `config/stablecoins.ts`:

| Symbol | Address |
|---|---|
| USDC | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` |
| USDT | `0xdAC17F958D2ee523a2206206994597C13D831ec7` |
| DAI  | `0x6B175474E89094C44Da98b954EedeAC495271d0F` |
| USDS | `0xdC035D45d973E3EC169d2276DDab16f1e407384F` |
| FRAX | `0x853d955aCEf822Db058eb8505911ED77F175b99e` |
| LUSD | `0x5f98805A4E8be255a32880FDeC7F6728C6568bA0` |
| GHO  | `0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f` |
| crvUSD | `0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E` |
| PYUSD | `0x6c3ea9036406852006290770BEdFcAbA0e23A0e8` |

All protocol filtering is done against this list. Adding a stablecoin = one-line edit + redeploy.

### 4.2 AAVE v3

- **Contract**: `Pool` at `0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2`.
- **Discovery**: one-shot read of `PoolDataProvider.getAllReservesTokens()` at indexer startup seeds the `market` table. All reserves are persisted; those with underlying in the stablecoin allowlist are flagged `is_stablecoin = true`.
- **Event indexed**: `ReserveDataUpdated(reserve, liquidityRate, stableBorrowRate, variableBorrowRate, liquidityIndex, variableBorrowIndex)` — emitted on every state-changing interaction. Rates are carried directly in the event payload.
- **Filter**: handler drops the event if `reserve` is not a stablecoin.
- **APY computation**:
  - `liquidityRate` and `variableBorrowRate` are per-second linear rates scaled by `1e27` (ray).
  - APY = `((1 + rate / 1e27 / SECONDS_PER_YEAR) ** SECONDS_PER_YEAR) − 1`.
  - Stable borrow rate is ignored (deprecated in AAVE v3).
- **Snapshot**: one row per `ReserveDataUpdated` event, with `source = 'event'`, both `supply_apy` and `borrow_apy` populated, and the raw ray values preserved in `liquidity_rate_ray` / `variable_borrow_rate_ray` for auditability.
- **Caveat**: GHO on AAVE's main pool is mint-on-demand; the supply side may report zero. Handler writes whatever the event reports; downstream consumers decide how to display.

### 4.3 Morpho Blue

- **Contract**: Morpho singleton at `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`.
- **Discovery**: index `CreateMarket(id, marketParams)` events; every market is persisted to the `market` table with its `loan_token`, `collateral_token`, `oracle`, `irm`, and `lltv`.
- **Filter**: snapshots are only written for markets where `loan_token ∈ stablecoin allowlist`. Collateral asset is unconstrained (ETH, wstETH, WBTC, etc., are all valid collaterals for stablecoin yield).
- **No top-N ranking**: all stablecoin-loan markets are indexed regardless of TVL.
- **Event indexed**: `AccrueInterest(id, prevBorrowRate, interest, feeShares)` — emitted whenever a market accrues interest (i.e., on every user interaction). The ABI names the rate field `prevBorrowRate`; despite the name, this is the per-second rate returned by the IRM *for* the accrual period just applied (it is "previous" only in the sense that it was fetched before the market state was updated within the same transaction). No additional call is needed to get a "current" rate — `prevBorrowRate` is the value to annualize.
- **APY computation**:
  - Read `prevBorrowRate` from the event (WAD, per-second compounded, scaled by `1e18`).
  - One additional `context.client.readContract` call to `Morpho.market(id)` at the event's block for `totalSupplyAssets`, `totalBorrowAssets`, `fee`. Note: the returned values reflect *post-accrual* state (the interest from this event has already been applied), which is the correct basis for forward-looking APY.
  - `utilization = totalBorrowAssets / totalSupplyAssets`.
  - `borrow_apy = ((1 + prevBorrowRate / 1e18) ** SECONDS_PER_YEAR) − 1`.
  - `supply_apy = borrow_apy × utilization × (1 − fee / 1e18)`.
- **Zero-TVL handling**: if `totalSupplyAssets == 0`, skip the row entirely. Utilization is undefined and the market has no active yield to record.
- **Snapshot**: one row per `AccrueInterest` event for stablecoin-loan markets with non-zero TVL, `source = 'event'`.

### 4.4 Maple v2

- **Pool discovery**: static list in `config/maple-pools.ts`. Maple does not expose a `PoolCreated`-style event on `MapleGlobals` in a form Ponder can index cleanly; static curation is the pragmatic MVP choice. Adding a pool = one-line config edit + redeploy.
  - **Seeding the initial list**: populate from Maple's documentation (currently `maplefinance.gitbook.io`) or their subgraph during implementation. At least "Cash Management USDC" and "Blue Chip Secured USDC" should be included; validate each pool is v2 (not deprecated v1) before adding.
- **Pool stack per entry**: `Pool` (ERC4626-like), `PoolManager`, `LoanManager`.
- **Events indexed** (per pool):
  - `Pool.Deposit`, `Pool.Withdraw` — TVL anchoring.
  - `LoanManager.IssuanceParamsUpdated` — when loan-level rate changes.
- **Periodic fallback**: block-interval handler every 50 blocks (~10 min) reads each pool's `totalAssets()`, `totalSupply()`, `LoanManager.issuanceRate()`. This covers yield accrual between discrete loan events.
- **APY computation** (dual):
  - `share_price = totalAssets / totalSupply`.
  - `supply_apy_realized`: annualized rate of change of `share_price` between the current and previous snapshot for the same pool. Requires at least two snapshots; first row has `supply_apy_realized = NULL`.
  - `supply_apy_projected`: forward-looking. `(issuance_rate × SECONDS_PER_YEAR) / totalAssets`. Closer to what Maple's UI shows.
- **Schema column mapping**: `supply_apy` column stores `supply_apy_projected` (the canonical headline number); `supply_apy_realized` is preserved in its own column for research.
- **Borrow APY**: Maple is lender-only from the pool perspective (borrowers are institutions off-chain). `borrow_apy = NULL` for all Maple rows.
- **Snapshot**: rows written both on events (`source = 'event'`) and every 50 blocks (`source = 'periodic'`). The same pool may have multiple rows at nearby blocks — that's fine; it reflects both event anchoring and regular sampling.

### 4.5 Summary

| Protocol | Scope | Trigger | Supply APY | Borrow APY |
|---|---|---|---|---|
| AAVE v3 | Reserves in stablecoin allowlist | `ReserveDataUpdated` event | from `liquidityRate` | from `variableBorrowRate` |
| Morpho Blue | All markets where `loan_token ∈ allowlist` with `totalSupplyAssets > 0` | `AccrueInterest` event + per-event state read | `borrowApy × utilization × (1 − fee)` | from event `prevBorrowRate` |
| Maple v2 | Static list of active USDC-denominated pools | Every 50 blocks + pool events | `issuanceRate / totalAssets` (projected) with realized in sidecar column | `NULL` |

## 5. Schema

Defined in `ponder.schema.ts` using Ponder's `onchainTable` builder (which maps to Drizzle + Postgres). Types below use Ponder's native column primitives (`t.bigint()`, `t.hex()`, `t.text()`, `t.integer()`, `t.boolean()`, `t.real()`). Two type conventions:

- **Timestamps**: stored as `bigint` holding **Unix seconds**, matching Ponder conventions. Downstream SQL consumers can convert with `to_timestamp(block_timestamp)`.
- **Large integer on-chain values** (ray/WAD rates, `totalSupplyAssets`, etc.): stored as `bigint` (Ponder's `t.bigint()` transparently handles uint256 values as Postgres text).
- **Derived APY decimal values** (range `[0, ~2]`): stored as `real` (double precision). ~15 significant decimal digits is ample for APY; avoids the Drizzle `numeric(precision, scale)` escape hatch and keeps the schema inside Ponder's standard builder.
- **Enums**: Ponder does not expose Postgres native enums via `onchainTable`. Stored as `text` with a code-level union type. Handlers validate on write.

### 5.1 `stablecoin` — reference data

| Column | Type | Notes |
|---|---|---|
| address | `hex` | PK |
| symbol | `text` | e.g., 'USDC' |
| decimals | `integer` | |

### 5.2 `market` — reference data

| Column | Type | Notes |
|---|---|---|
| id | `text` | PK, `<protocol>:<natural-id>` |
| protocol | `text` | `'aave-v3' \| 'morpho-blue' \| 'maple-v2'` (validated in code) |
| chain_id | `integer` | pinned to `1` for MVP, kept for future |
| aave_reserve | `hex \| null` | AAVE underlying asset |
| morpho_market_id | `hex \| null` | Morpho Blue market id (bytes32) |
| maple_pool | `hex \| null` | Maple pool address |
| loan_asset | `hex` | stablecoin address (logical FK to `stablecoin.address`) |
| collateral_asset | `hex \| null` | Morpho only |
| irm | `hex \| null` | Morpho |
| lltv | `bigint \| null` | Morpho, raw on-chain value (WAD-scaled) |
| is_stablecoin | `boolean` | AAVE convenience flag |
| created_block | `bigint` | |
| created_at | `bigint` | Unix seconds |

### 5.3 `apy_snapshot` — core time series

| Column | Type | Notes |
|---|---|---|
| id | `text` | PK, `<market_id>:<block>:<log_index>` for events, `<market_id>:<block>:periodic` for periodic |
| market_id | `text` | logical FK → `market.id` |
| protocol | `text` | denormalized for fast filters |
| chain_id | `integer` | |
| block_number | `bigint` | |
| block_timestamp | `bigint` | Unix seconds |
| supply_apy | `real \| null` | decimal APY, e.g., `0.0534` = 5.34% |
| borrow_apy | `real \| null` | decimal APY |
| utilization | `real \| null` | Morpho / AAVE, `[0, 1]` |
| total_supply_assets | `bigint \| null` | Morpho (raw, in `loan_asset` base units) |
| total_borrow_assets | `bigint \| null` | Morpho (raw) |
| fee | `bigint \| null` | Morpho (WAD-scaled raw) |
| liquidity_rate_ray | `bigint \| null` | AAVE raw, for audit |
| variable_borrow_rate_ray | `bigint \| null` | AAVE raw, for audit |
| issuance_rate | `bigint \| null` | Maple raw |
| share_price | `real \| null` | Maple, derived `totalAssets / totalSupply` |
| supply_apy_realized | `real \| null` | Maple only; annualized share-price delta |
| source | `text` | `'event' \| 'periodic'` |
| tx_hash | `hex \| null` | null for periodic |
| log_index | `integer \| null` | null for periodic |

**Indexes**:
- `(market_id, block_number DESC)` — latest-per-market (use case B).
- `(protocol, block_timestamp DESC)` — protocol-level time-range queries.
- `(block_timestamp DESC)` — time-bounded queries across all markets.

### 5.4 `_ponder_meta` and related — owned by Ponder

Ponder manages its own indexing-state tables (cursor, reorg journal). Not modeled here.

### 5.5 Headline queries

`block_timestamp` is stored as `bigint` (Unix seconds); queries wrap it in `to_timestamp(...)` when a `timestamptz` is needed.

- **Use case B (live)**:
  ```sql
  SELECT DISTINCT ON (market_id) market_id, supply_apy, borrow_apy, block_timestamp
  FROM apy_snapshot
  ORDER BY market_id, block_number DESC;
  ```

- **Use case A (historical, cross-protocol)**:
  ```sql
  SELECT date_trunc('hour', to_timestamp(apy_snapshot.block_timestamp)) AS hour,
         market.protocol,
         AVG(apy_snapshot.supply_apy) AS avg_supply_apy
  FROM apy_snapshot
  JOIN market ON market.id = apy_snapshot.market_id
  WHERE market.loan_asset = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'  -- USDC
    AND apy_snapshot.block_timestamp > extract(epoch FROM now() - interval '30 days')
  GROUP BY 1, 2
  ORDER BY 1, 2;
  ```

- **Use case C (alerting basis)**:
  ```sql
  WITH latest AS (
    SELECT DISTINCT ON (market_id) market_id, supply_apy, block_timestamp
    FROM apy_snapshot
    ORDER BY market_id, block_number DESC
  )
  SELECT * FROM latest WHERE supply_apy > 0.10;
  ```

## 6. Backfill

- **Horizon**: ~30 days ≈ 216,000 blocks before the current head at deploy time.
- **Mechanism**: Ponder native. Each contract in `ponder.config.ts` is configured with `startBlock = HEAD − 216_000`. On first run, Ponder back-processes events from that block forward, calling the same handlers used for live indexing. No special-case code.
- **Resumability**: Ponder checkpoints progress in its own `_ponder_meta` tables. Restart resumes from the last indexed block; no re-work.
- **Maple seeding**: a startup hook runs once before first event processing, inserting the static Maple pool list into the `market` table.
- **Expected duration**: dominated by Morpho Blue event volume. Hours to ~1 day depending on Alchemy compute-unit budget and concurrency.

## 7. Reorg handling and error handling

### 7.1 Reorgs

Ponder owns reorg handling. Default `finalityBlockCount = 15` on mainnet. Any handler work on blocks within the finality window is reversible via Ponder's journal. Accepted as-is.

**Implication**: live snapshots lag head by ~15 blocks (≈3 min). Acceptable for all three use cases given the 5-min cadence ceiling already agreed.

### 7.2 Error handling policy

| Failure mode | Handling |
|---|---|
| Handler exception (decode bug, assertion failure) | Fatal: Ponder halts the indexer and surfaces the error. Preferred over silent drops for MVP. |
| RPC transient failure on per-event state read (Morpho `market(id)`) | Retry helper: 3 attempts, exponential backoff (100ms / 400ms / 1.6s). Failing all three propagates as a handler exception. |
| Morpho `totalSupplyAssets == 0` | Skip the row with a structured warn-level log. Not an error. |
| Maple periodic handler failure | Log + continue to next interval. A single missed periodic snapshot is tolerable. |
| Sustained Alchemy outage | Indexer stalls with loud logs; resumes when RPC returns. No intervention required. |

### 7.3 Observability

- Ponder's built-in structured logs.
- `/health` endpoint reporting `last_indexed_block`, `chain_head`, `lag_blocks`.
- No metrics pipeline, tracing, or alerting dashboards in MVP.

## 8. Testing

Three layers, scaled to MVP effort.

### 8.1 Pure-function unit tests (Vitest)

APY math functions:
- `aaveApyFromRay(rate_ray) → decimal APY`
- `morphoSupplyApy(borrow_rate_wad, total_supply, total_borrow, fee_wad) → decimal APY`
- `morphoBorrowApy(borrow_rate_wad) → decimal APY`
- `mapleProjectedApy(issuance_rate, total_assets) → decimal APY`

**Golden-value tests**: for each protocol, pick 3–5 known historical events (real tx hashes on mainnet); hardcode inputs; assert computed APY matches **the value derived from on-chain math** (applying the spec's formulas to the raw on-chain inputs, re-computed independently) rather than scraped from a protocol UI. Protocol UIs may display post-fee, post-incentive, or otherwise adjusted rates that diverge from the raw-rate math; anchoring to on-chain math avoids false negatives.

### 8.2 Handler integration tests (Ponder's test runner)

2–3 representative events per protocol replayed against handlers in isolation. Assertions:
- Resulting `apy_snapshot` row has expected `supply_apy`, `borrow_apy`, `source`, `market_id`.
- `market` row is created/updated correctly on discovery events.

Catches ABI-decoding regressions and handler routing mistakes cheaply.

### 8.3 Smoke test

`docker compose up`. Let the indexer run against mainnet for 30 minutes. Assert:
- ≥ 1 row written for each of AAVE / Morpho / Maple.
- Latest `source = 'event'` row per protocol is within the last 15 minutes.
- Maple has ≥ 1 `source = 'periodic'` row.

### 8.4 Out of scope for MVP

- End-to-end tests against forked mainnet.
- Load / stress tests.
- Tests for alerting logic (no alerting logic exists in MVP).

## 9. Deliverables

- `docker-compose.yml` — `postgres` + `ponder` services.
- `.env.example` — documents required secrets (Alchemy key, Postgres URL).
- `ponder.config.ts` — contract declarations, start blocks, network config.
- `ponder.schema.ts` — Drizzle table definitions matching Section 5.
- `src/handlers/aave.ts`, `src/handlers/morpho.ts`, `src/handlers/maple.ts` — per-protocol handler modules.
- `src/lib/apy.ts` — pure APY math.
- `src/lib/retry.ts` — small retry helper for per-event state reads.
- `config/stablecoins.ts`, `config/maple-pools.ts` — curated lists.
- `abis/` — ABIs for indexed contracts.
- `tests/` — Vitest unit tests (`apy.test.ts`) + Ponder handler integration tests.
- `README.md` — how to run locally, how to query the data, how to add a stablecoin or a Maple pool.

## 10. Known limitations to revisit post-MVP

- Morpho Blue ingests all stablecoin-loan markets, including near-empty ones. A TVL floor (`min_total_supply_assets`) can be added at the handler without re-backfilling.
- Maple pool list is curated manually. If Maple introduces a suitable on-chain registration event, discovery can be made dynamic.
- Ponder's default `finalityBlockCount` of 15 is appropriate for Ethereum mainnet. Revisit if extending to L2s with different finality semantics.
- No cross-protocol USD normalization — valid because all tracked yields are stablecoin-denominated; each stablecoin ≈ $1.
- No cost tracking for Alchemy compute units. Monitor externally during backfill.
