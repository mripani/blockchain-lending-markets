# Lending Markets APY MVP Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Ponder-based indexer that extracts stablecoin supply/borrow APYs from AAVE v3, Morpho Blue, and Maple v2 on Ethereum mainnet via Alchemy RPC, persisting snapshots to Postgres.

**Architecture:** Ponder (TypeScript, Node 20) indexes protocol events and writes APY snapshots to Postgres via Drizzle. Per-protocol handler modules (AAVE / Morpho / Maple) share a uniform schema and pure APY-math library. Maple uses a periodic block-interval handler since its yield doesn't move on per-block events.

**Tech Stack:** Ponder ^0.8, TypeScript, Node 20, Postgres 16, Drizzle ORM, Alchemy HTTPS RPC, Vitest, Docker Compose.

**Spec reference:** `docs/superpowers/specs/2026-04-13-lending-markets-apy-mvp-design.md`

---

## File Structure

```
blockchain-lending-markets/
├── docker-compose.yml                 # postgres + ponder services
├── Dockerfile                         # Node 20 image for ponder
├── .env.example                       # documents required env vars
├── .gitignore
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── ponder.config.ts                   # networks, contracts, start blocks
├── ponder.schema.ts                   # Drizzle schema (Section 5 of spec)
├── abis/
│   ├── AavePool.ts
│   ├── AavePoolDataProvider.ts
│   ├── MorphoBlue.ts
│   ├── MaplePool.ts
│   └── MapleLoanManager.ts
├── config/
│   ├── stablecoins.ts                 # allowlist (address, symbol, decimals)
│   ├── maple-pools.ts                 # static Maple v2 pool list
│   └── addresses.ts                   # AAVE, Morpho, Maple contract addresses
├── src/
│   ├── lib/
│   │   ├── apy.ts                     # pure APY math
│   │   ├── retry.ts                   # retry helper
│   │   └── market-id.ts               # canonical market-id builder
│   ├── handlers/
│   │   ├── aave.ts                    # AAVE event + setup handlers
│   │   ├── morpho.ts                  # Morpho event handlers
│   │   └── maple.ts                   # Maple setup + event + periodic handlers
│   └── api/
│       └── index.ts                   # /health endpoint (Ponder mounts src/api/index.ts)
└── tests/
    ├── unit/
    │   ├── apy.test.ts
    │   ├── retry.test.ts
    │   └── market-id.test.ts
    ├── handlers/
    │   ├── aave.test.ts
    │   ├── morpho.test.ts
    │   └── maple.test.ts
    └── smoke/
        └── smoke.ts
```

Responsibilities are single-purpose and files are small. `apy.ts`, `retry.ts`, and handler files each stay under ~200 lines.

---

## Chunk 1: Project scaffolding, schema, and config

Bootstraps the project layout, declares the schema, and wires contracts into `ponder.config.ts`. No business logic yet — handlers are stubbed and will be filled in later chunks.

### Task 1.1: Initialize Node/TypeScript project

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `.gitignore`
- Create: `.env.example`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "blockchain-lending-markets",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "ponder dev",
    "start": "ponder start",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "smoke": "tsx tests/smoke/smoke.ts"
  },
  "dependencies": {
    "ponder": "^0.8.0",
    "viem": "^2.21.0",
    "hono": "^4.6.0"
  },
  "devDependencies": {
    "@types/node": "^20.14.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0",
    "tsx": "^4.19.0"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src", "config", "abis", "ponder.config.ts", "ponder.schema.ts", "tests"]
}
```

- [ ] **Step 3: Create `.gitignore`**

```
node_modules/
.env
.env.local
.ponder/
generated/
dist/
coverage/
*.log
```

- [ ] **Step 4: Create `.env.example`**

```
# Alchemy mainnet HTTPS endpoint — get key at https://dashboard.alchemy.com/
ALCHEMY_API_KEY=your_key_here
PONDER_RPC_URL_1=https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}

# Postgres connection string (matches docker-compose service)
DATABASE_URL=postgresql://ponder:ponder@postgres:5432/ponder
```

- [ ] **Step 5: Install dependencies**

Run: `npm install`
Expected: `node_modules/` populated, no errors.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore .env.example
git commit -m "chore: scaffold node/typescript project with ponder deps"
```

---

### Task 1.2: Contract addresses module

**Files:**
- Create: `config/addresses.ts`

- [ ] **Step 1: Write the module**

```typescript
// config/addresses.ts
// Hardcoded contract addresses for Ethereum mainnet (chain_id = 1).
// Sourced from each protocol's official docs and verified on Etherscan.

export const CHAIN_ID = 1;

export const AAVE_V3 = {
  POOL: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
  POOL_DATA_PROVIDER: "0x41393e5e337606dc3821075Af65AeE84D7688CBD",
} as const;

export const MORPHO_BLUE = {
  SINGLETON: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
} as const;

export const MAPLE = {
  GLOBALS: "0x804a6F5F667170F545Bf14e5DDB48C70B788390C",
} as const;
```

- [ ] **Step 2: Commit**

```bash
git add config/addresses.ts
git commit -m "chore: add mainnet contract addresses for tracked protocols"
```

---

### Task 1.3: Stablecoin allowlist

**Files:**
- Create: `config/stablecoins.ts`
- Test: `tests/unit/stablecoins.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/stablecoins.test.ts
import { describe, it, expect } from "vitest";
import { STABLECOINS, isStablecoin, stablecoinByAddress } from "../../config/stablecoins.js";

describe("stablecoins", () => {
  it("contains all nine stablecoins from the spec", () => {
    const symbols = STABLECOINS.map((s) => s.symbol);
    expect(symbols).toEqual(
      expect.arrayContaining([
        "USDC", "USDT", "DAI", "USDS", "FRAX", "LUSD", "GHO", "crvUSD", "PYUSD",
      ]),
    );
    expect(symbols).toHaveLength(9);
  });

  it("addresses are lowercased for comparisons", () => {
    for (const s of STABLECOINS) {
      expect(s.address).toBe(s.address.toLowerCase());
    }
  });

  it("isStablecoin matches regardless of case", () => {
    expect(isStablecoin("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe(true);
    expect(isStablecoin("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe(true);
    expect(isStablecoin("0x0000000000000000000000000000000000000000")).toBe(false);
  });

  it("stablecoinByAddress returns the entry", () => {
    const entry = stablecoinByAddress("0xdAC17F958D2ee523a2206206994597C13D831ec7");
    expect(entry?.symbol).toBe("USDT");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/stablecoins.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write `config/stablecoins.ts`**

```typescript
// config/stablecoins.ts
// Allowlist of stablecoins tracked by the indexer. Addresses lowercased
// for case-insensitive comparison (Ethereum addresses are case-insensitive
// except when using EIP-55 checksums).

export type Stablecoin = {
  address: `0x${string}`;
  symbol: string;
  decimals: number;
};

export const STABLECOINS: readonly Stablecoin[] = [
  { address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC", decimals: 6 },
  { address: "0xdac17f958d2ee523a2206206994597c13d831ec7", symbol: "USDT", decimals: 6 },
  { address: "0x6b175474e89094c44da98b954eedeac495271d0f", symbol: "DAI", decimals: 18 },
  { address: "0xdc035d45d973e3ec169d2276ddab16f1e407384f", symbol: "USDS", decimals: 18 },
  { address: "0x853d955acef822db058eb8505911ed77f175b99e", symbol: "FRAX", decimals: 18 },
  { address: "0x5f98805a4e8be255a32880fdec7f6728c6568ba0", symbol: "LUSD", decimals: 18 },
  { address: "0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f", symbol: "GHO", decimals: 18 },
  { address: "0xf939e0a03fb07f59a73314e73794be0e57ac1b4e", symbol: "crvUSD", decimals: 18 },
  { address: "0x6c3ea9036406852006290770bedfcaba0e23a0e8", symbol: "PYUSD", decimals: 6 },
] as const;

const BY_ADDRESS = new Map(STABLECOINS.map((s) => [s.address, s]));

export function isStablecoin(address: string): boolean {
  return BY_ADDRESS.has(address.toLowerCase() as `0x${string}`);
}

export function stablecoinByAddress(address: string): Stablecoin | undefined {
  return BY_ADDRESS.get(address.toLowerCase() as `0x${string}`);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/stablecoins.test.ts`
Expected: all four tests PASS.

- [ ] **Step 5: Commit**

```bash
git add config/stablecoins.ts tests/unit/stablecoins.test.ts
git commit -m "feat: add stablecoin allowlist with lookup helpers"
```

---

### Task 1.4: Maple pools static config

**Files:**
- Create: `config/maple-pools.ts`

- [ ] **Step 1: Write the module**

```typescript
// config/maple-pools.ts
// Static list of Maple v2 pools tracked by the indexer.
// Maple does not expose a PoolCreated event on MapleGlobals in a form
// Ponder can index cleanly, so pools are curated here.
//
// How to add a pool:
//   1. Find the pool address at https://maplefinance.gitbook.io (or their app).
//   2. Verify it is v2 (deprecated v1 pools should not be added).
//   3. Add an entry with loan_asset (should match a stablecoin in
//      config/stablecoins.ts), poolManager, loanManager, and the
//      block at which the pool was deployed (startBlock).
//   4. Redeploy the indexer.

import type { Stablecoin } from "./stablecoins.js";

export type MaplePool = {
  name: string;
  pool: `0x${string}`;        // ERC4626-like Pool contract
  poolManager: `0x${string}`;
  loanManager: `0x${string}`;
  loanAsset: `0x${string}`;   // stablecoin address (must be in STABLECOINS)
  startBlock: number;         // block at which the pool was deployed
};

// NOTE to implementer: at implementation time, populate this list by
// querying Maple's subgraph (https://thegraph.com/explorer?search=maple)
// or reading the MapleGlobals contract's registered pools. Below are
// two known v2 pools as a starting point — verify addresses before use.
export const MAPLE_POOLS: readonly MaplePool[] = [
  // "Cash Management USDC" — populate at implementation time
  // "Blue Chip Secured USDC" — populate at implementation time
];

export function maplePoolByAddress(address: string): MaplePool | undefined {
  const lower = address.toLowerCase();
  return MAPLE_POOLS.find(
    (p) =>
      p.pool.toLowerCase() === lower ||
      p.poolManager.toLowerCase() === lower ||
      p.loanManager.toLowerCase() === lower,
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add config/maple-pools.ts
git commit -m "feat: add maple pools config scaffold with instructions"
```

**Implementer note:** before Chunk 5, populate `MAPLE_POOLS` with at least "Cash Management USDC" and "Blue Chip Secured USDC" pool addresses. The rest of the plan assumes this list is non-empty.

---

### Task 1.5: ABI files

**Files:**
- Create: `abis/AavePool.ts`
- Create: `abis/AavePoolDataProvider.ts`
- Create: `abis/MorphoBlue.ts`
- Create: `abis/MaplePool.ts`
- Create: `abis/MapleLoanManager.ts`

- [ ] **Step 1: Create `abis/AavePool.ts`**

Only the two event/function shapes we need are included to keep the file small.

```typescript
// abis/AavePool.ts
export const AavePoolAbi = [
  {
    type: "event",
    name: "ReserveDataUpdated",
    inputs: [
      { name: "reserve", type: "address", indexed: true },
      { name: "liquidityRate", type: "uint256", indexed: false },
      { name: "stableBorrowRate", type: "uint256", indexed: false },
      { name: "variableBorrowRate", type: "uint256", indexed: false },
      { name: "liquidityIndex", type: "uint256", indexed: false },
      { name: "variableBorrowIndex", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
] as const;
```

- [ ] **Step 2: Create `abis/AavePoolDataProvider.ts`**

```typescript
// abis/AavePoolDataProvider.ts
export const AavePoolDataProviderAbi = [
  {
    type: "function",
    name: "getAllReservesTokens",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        type: "tuple[]",
        components: [
          { name: "symbol", type: "string" },
          { name: "tokenAddress", type: "address" },
        ],
      },
    ],
  },
] as const;
```

- [ ] **Step 3: Create `abis/MorphoBlue.ts`**

```typescript
// abis/MorphoBlue.ts
export const MorphoBlueAbi = [
  {
    type: "event",
    name: "CreateMarket",
    inputs: [
      { name: "id", type: "bytes32", indexed: true },
      {
        name: "marketParams",
        type: "tuple",
        indexed: false,
        components: [
          { name: "loanToken", type: "address" },
          { name: "collateralToken", type: "address" },
          { name: "oracle", type: "address" },
          { name: "irm", type: "address" },
          { name: "lltv", type: "uint256" },
        ],
      },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "AccrueInterest",
    inputs: [
      { name: "id", type: "bytes32", indexed: true },
      { name: "prevBorrowRate", type: "uint256", indexed: false },
      { name: "interest", type: "uint256", indexed: false },
      { name: "feeShares", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "function",
    name: "market",
    stateMutability: "view",
    inputs: [{ name: "id", type: "bytes32" }],
    outputs: [
      { name: "totalSupplyAssets", type: "uint128" },
      { name: "totalSupplyShares", type: "uint128" },
      { name: "totalBorrowAssets", type: "uint128" },
      { name: "totalBorrowShares", type: "uint128" },
      { name: "lastUpdate", type: "uint128" },
      { name: "fee", type: "uint128" },
    ],
  },
] as const;
```

- [ ] **Step 4: Create `abis/MaplePool.ts`**

```typescript
// abis/MaplePool.ts
export const MaplePoolAbi = [
  {
    type: "event",
    name: "Deposit",
    inputs: [
      { name: "sender", type: "address", indexed: true },
      { name: "owner", type: "address", indexed: true },
      { name: "assets", type: "uint256", indexed: false },
      { name: "shares", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "Withdraw",
    inputs: [
      { name: "sender", type: "address", indexed: true },
      { name: "receiver", type: "address", indexed: true },
      { name: "owner", type: "address", indexed: true },
      { name: "assets", type: "uint256", indexed: false },
      { name: "shares", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "function",
    name: "totalAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;
```

- [ ] **Step 5: Create `abis/MapleLoanManager.ts`**

```typescript
// abis/MapleLoanManager.ts
export const MapleLoanManagerAbi = [
  {
    type: "event",
    name: "IssuanceParamsUpdated",
    inputs: [
      { name: "domainEnd", type: "uint256", indexed: false },
      { name: "issuanceRate", type: "uint256", indexed: false },
      { name: "accountedInterest", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "function",
    name: "issuanceRate",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;
```

- [ ] **Step 6: Verify ABIs compile**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add abis/
git commit -m "feat: add minimal ABIs for indexed protocol contracts"
```

---

### Task 1.6: Ponder schema

**Files:**
- Create: `ponder.schema.ts`

- [ ] **Step 1: Write the schema**

```typescript
// ponder.schema.ts
// Drizzle schema for APY snapshots. See Section 5 of the design spec.
// Timestamps stored as bigint (Unix seconds). APY decimals as real.
// Large on-chain integer values (ray/WAD rates, totalSupplyAssets, etc.)
// as bigint (Ponder transparently handles uint256 via text storage).

import { onchainTable, index } from "ponder";

export const stablecoin = onchainTable("stablecoin", (t) => ({
  address: t.hex().primaryKey(),
  symbol: t.text().notNull(),
  decimals: t.integer().notNull(),
}));

export const market = onchainTable("market", (t) => ({
  id: t.text().primaryKey(), // "<protocol>:<natural-id>"
  protocol: t.text().notNull(), // 'aave-v3' | 'morpho-blue' | 'maple-v2'
  chainId: t.integer().notNull(),

  // Protocol-specific identifiers (exactly one non-null per row):
  aaveReserve: t.hex(),
  morphoMarketId: t.hex(),
  maplePool: t.hex(),

  loanAsset: t.hex().notNull(),
  collateralAsset: t.hex(),

  irm: t.hex(),
  lltv: t.bigint(),

  isStablecoin: t.boolean().notNull(),
  createdBlock: t.bigint().notNull(),
  createdAt: t.bigint().notNull(), // Unix seconds
}));

export const apySnapshot = onchainTable(
  "apy_snapshot",
  (t) => ({
    id: t.text().primaryKey(), // "<market_id>:<block>:<log_index>" or "<market_id>:<block>:periodic"
    marketId: t.text().notNull(),
    protocol: t.text().notNull(),
    chainId: t.integer().notNull(),
    blockNumber: t.bigint().notNull(),
    blockTimestamp: t.bigint().notNull(), // Unix seconds

    supplyApy: t.real(),
    borrowApy: t.real(),
    utilization: t.real(),

    totalSupplyAssets: t.bigint(),
    totalBorrowAssets: t.bigint(),
    fee: t.bigint(),

    liquidityRateRay: t.bigint(),
    variableBorrowRateRay: t.bigint(),

    issuanceRate: t.bigint(),
    sharePrice: t.real(),
    supplyApyRealized: t.real(),

    source: t.text().notNull(), // 'event' | 'periodic'
    txHash: t.hex(),
    logIndex: t.integer(),
  }),
  (t) => ({
    // DESC ordering matches the spec's intent — latest-first scans are
    // the dominant query pattern (DISTINCT ON market_id ORDER BY block_number DESC).
    byMarketBlock: index().on(t.marketId, t.blockNumber.desc()),
    byProtocolTimestamp: index().on(t.protocol, t.blockTimestamp.desc()),
    byTimestamp: index().on(t.blockTimestamp.desc()),
  }),
);
```

- [ ] **Step 2: Verify schema compiles**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add ponder.schema.ts
git commit -m "feat: add ponder schema for stablecoin, market, apy_snapshot tables"
```

---

### Task 1.7: Ponder config

**Files:**
- Create: `ponder.config.ts`

- [ ] **Step 1: Write the config**

```typescript
// ponder.config.ts
// Networks, contracts, and start blocks. Two start-block strategies:
//   - Discovery contracts (AAVE reserve list, Morpho CreateMarket):
//     start from each protocol's genesis to capture all historical
//     discovery events. Volume is tiny (hundreds of events total).
//   - Live/event contracts (ReserveDataUpdated, AccrueInterest,
//     Maple pool events): start from HEAD - 216_000 (~30 days).
//
// HEAD_BACKFILL_BLOCK is computed at runtime against the RPC.

import { createConfig } from "ponder";
import { http } from "viem";

import { AAVE_V3, MORPHO_BLUE } from "./config/addresses.js";
import { MAPLE_POOLS } from "./config/maple-pools.js";
import { AavePoolAbi } from "./abis/AavePool.js";
import { MorphoBlueAbi } from "./abis/MorphoBlue.js";
import { MaplePoolAbi } from "./abis/MaplePool.js";
import { MapleLoanManagerAbi } from "./abis/MapleLoanManager.js";

// AAVE v3 Pool deployment on mainnet: block 16291127 (Dec 2022).
// Morpho Blue deployment on mainnet: block 18883124 (Jan 2024).
// Rather than committing a frozen HEAD, use a sensible recent block
// for the live window — operators can override via env.
const LIVE_BACKFILL_BLOCK = Number(
  process.env.PONDER_START_BLOCK ?? "19000000",
);

export default createConfig({
  networks: {
    mainnet: {
      chainId: 1,
      transport: http(process.env.PONDER_RPC_URL_1),
    },
  },
  contracts: {
    // AAVE v3 — live: rate updates. Discovery (getAllReservesTokens) is
    // a view-function read in the setup handler, so no separate contract
    // entry is needed for discovery.
    AavePool: {
      network: "mainnet",
      abi: AavePoolAbi,
      address: AAVE_V3.POOL,
      startBlock: LIVE_BACKFILL_BLOCK,
    },

    // Morpho Blue discovery: index ALL CreateMarket events since genesis
    // so we know the complete market set.
    MorphoBlueDiscovery: {
      network: "mainnet",
      abi: MorphoBlueAbi,
      address: MORPHO_BLUE.SINGLETON,
      startBlock: 18883124, // Morpho Blue genesis
      filter: { event: "CreateMarket" },
    },
    // Morpho Blue live: AccrueInterest events in the live window only.
    MorphoBlue: {
      network: "mainnet",
      abi: MorphoBlueAbi,
      address: MORPHO_BLUE.SINGLETON,
      startBlock: LIVE_BACKFILL_BLOCK,
      filter: { event: "AccrueInterest" },
    },

    // Maple pools — one contract entry per configured pool.
    // Each entry indexes Deposit + Withdraw on the Pool and
    // IssuanceParamsUpdated on the LoanManager.
    ...Object.fromEntries(
      MAPLE_POOLS.flatMap((p) => [
        [
          `MaplePool_${p.name.replace(/\s+/g, "_")}`,
          {
            network: "mainnet",
            abi: MaplePoolAbi,
            address: p.pool,
            startBlock: Math.max(p.startBlock, LIVE_BACKFILL_BLOCK),
          },
        ],
        [
          `MapleLoanManager_${p.name.replace(/\s+/g, "_")}`,
          {
            network: "mainnet",
            abi: MapleLoanManagerAbi,
            address: p.loanManager,
            startBlock: Math.max(p.startBlock, LIVE_BACKFILL_BLOCK),
          },
        ],
      ]),
    ),
  },
  blocks: {
    // Maple periodic sampling — every 50 blocks (~10 min) in the live window.
    MaplePeriodic: {
      network: "mainnet",
      startBlock: LIVE_BACKFILL_BLOCK,
      interval: 50,
    },
  },
});
```

- [ ] **Step 2: Verify config compiles**

Run: `npx tsc --noEmit`
Expected: no errors. (If `PONDER_RPC_URL_1` is required at compile time, it is not — `http()` accepts `undefined` and Ponder reads env at runtime.)

- [ ] **Step 3: Commit**

```bash
git add ponder.config.ts
git commit -m "feat: add ponder config for aave, morpho, maple contracts"
```

---

### Task 1.8: Docker Compose

**Files:**
- Create: `Dockerfile`
- Create: `docker-compose.yml`

- [ ] **Step 1: Create `Dockerfile`**

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
EXPOSE 42069
CMD ["npm", "start"]
```

- [ ] **Step 2: Create `docker-compose.yml`**

```yaml
services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: ponder
      POSTGRES_PASSWORD: ponder
      POSTGRES_DB: ponder
    ports:
      - "5432:5432"
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ponder"]
      interval: 5s
      timeout: 5s
      retries: 5

  ponder:
    build: .
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    env_file:
      - .env
    environment:
      DATABASE_URL: postgresql://ponder:ponder@postgres:5432/ponder
    ports:
      - "42069:42069"

volumes:
  postgres-data:
```

- [ ] **Step 3: Create `.env` from `.env.example`**

Run:
```bash
cp .env.example .env
# Edit .env and fill in ALCHEMY_API_KEY
```

Do not commit `.env`.

- [ ] **Step 4: Verify compose file parses**

Run: `docker compose config > /dev/null`
Expected: no error.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile docker-compose.yml
git commit -m "chore: add docker compose with postgres + ponder services"
```

---

### Task 1.9: Vitest config

**Files:**
- Create: `vitest.config.ts`

- [ ] **Step 1: Write config**

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    globals: false,
  },
});
```

- [ ] **Step 2: Verify tests still run (Task 1.3's test should still pass)**

Run: `npm test`
Expected: stablecoins tests pass.

- [ ] **Step 3: Commit**

```bash
git add vitest.config.ts
git commit -m "chore: add vitest config"
```

---

End of Chunk 1. At this point the project scaffolding is complete: `npm install` works, `npx tsc --noEmit` succeeds, `npm test` runs the stablecoin unit tests, and `docker compose config` validates. No event handlers exist yet — they are stubbed in later chunks.

---

## Chunk 2: Pure libraries (retry, APY math, market-id)

Small, pure-function modules with TDD. These are imported by the handler modules in later chunks. Each file stays under ~150 lines.

### Task 2.1: Retry helper

**Files:**
- Create: `src/lib/retry.ts`
- Test: `tests/unit/retry.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/retry.test.ts
import { describe, it, expect, vi } from "vitest";
import { withRetry } from "../../src/lib/retry.js";

describe("withRetry", () => {
  it("returns the value on first success without retrying", async () => {
    const fn = vi.fn().mockResolvedValue(42);
    const result = await withRetry(fn);
    expect(result).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries up to 3 times on failure then returns", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce("ok");
    const result = await withRetry(fn, { baseDelayMs: 1 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("throws after exhausting retries", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("always fails"));
    await expect(withRetry(fn, { attempts: 3, baseDelayMs: 1 })).rejects.toThrow(
      "always fails",
    );
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("applies exponential backoff delays", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error("1"))
      .mockRejectedValueOnce(new Error("2"))
      .mockResolvedValueOnce("ok");
    const start = Date.now();
    await withRetry(fn, { baseDelayMs: 20 }); // 20ms + 80ms = ~100ms
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(90);
    expect(elapsed).toBeLessThan(500); // guard against runaway delays
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/retry.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/retry.ts`**

```typescript
// src/lib/retry.ts
// Small retry helper for transient RPC failures. Exponential backoff:
// baseDelayMs * 4^(attempt-1). Default attempts = 3, base = 100ms.
// Total worst-case wait: 100 + 400 = 500ms of sleep plus 3 call durations.

export type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 100;

  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        const delay = baseDelayMs * Math.pow(4, i);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/retry.test.ts`
Expected: all four tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/retry.ts tests/unit/retry.test.ts
git commit -m "feat(lib): add withRetry helper with exponential backoff"
```

---

### Task 2.2: Market-id builder

**Files:**
- Create: `src/lib/market-id.ts`
- Test: `tests/unit/market-id.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/unit/market-id.test.ts
import { describe, it, expect } from "vitest";
import {
  aaveMarketId,
  morphoMarketId,
  mapleMarketId,
  snapshotId,
} from "../../src/lib/market-id.js";

describe("market-id builders", () => {
  it("aaveMarketId lowercases address", () => {
    expect(aaveMarketId("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe(
      "aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    );
  });

  it("morphoMarketId lowercases bytes32 id", () => {
    expect(
      morphoMarketId(
        "0xD0E50CDAC92FE7139439F620730487E6B5A7D5BB21F25D1EDD42ADB82FECC30D",
      ),
    ).toBe("morpho-blue:0xd0e50cdac92fe7139439f620730487e6b5a7d5bb21f25d1edd42adb82fecc30d");
  });

  it("mapleMarketId lowercases pool address", () => {
    expect(mapleMarketId("0xFFCafAE29A62E792e56BC69CbADea21cAd04cd3e")).toBe(
      "maple-v2:0xffcafae29a62e792e56bc69cbadea21cad04cd3e",
    );
  });

  it("snapshotId formats event and periodic variants", () => {
    expect(snapshotId("aave-v3:0xabc", 19000000n, 5)).toBe(
      "aave-v3:0xabc:19000000:5",
    );
    expect(snapshotId("maple-v2:0xdef", 19000050n, null)).toBe(
      "maple-v2:0xdef:19000050:periodic",
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/market-id.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/market-id.ts`**

```typescript
// src/lib/market-id.ts
// Canonical market-id and snapshot-id builders. All lowercase to match
// the comparison style used in config/stablecoins.ts.

export function aaveMarketId(reserve: string): string {
  return `aave-v3:${reserve.toLowerCase()}`;
}

export function morphoMarketId(bytes32Id: string): string {
  return `morpho-blue:${bytes32Id.toLowerCase()}`;
}

export function mapleMarketId(pool: string): string {
  return `maple-v2:${pool.toLowerCase()}`;
}

export function snapshotId(
  marketId: string,
  blockNumber: bigint,
  logIndex: number | null,
): string {
  if (logIndex === null) {
    return `${marketId}:${blockNumber}:periodic`;
  }
  return `${marketId}:${blockNumber}:${logIndex}`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/market-id.test.ts`
Expected: all four tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/market-id.ts tests/unit/market-id.test.ts
git commit -m "feat(lib): add market-id and snapshot-id builders"
```

---

### Task 2.3: APY math — AAVE

**Files:**
- Create: `src/lib/apy.ts`
- Test: `tests/unit/apy.test.ts`

- [ ] **Step 1: Write the failing test for AAVE**

```typescript
// tests/unit/apy.test.ts
import { describe, it, expect } from "vitest";
import { aaveApyFromRay } from "../../src/lib/apy.js";

const SECONDS_PER_YEAR = 31_536_000;
const RAY = 10n ** 27n;

describe("aaveApyFromRay", () => {
  // AAVE v3's liquidityRate / variableBorrowRate is the ANNUAL rate in RAY.
  // For 5% APR: the on-chain value is 0.05 * 1e27 = 5e25.
  // Verified against AAVE v3 MathUtils.sol, which divides by SECONDS_PER_YEAR
  // only when applying interest over a time delta.

  it("returns 0 for a zero rate", () => {
    expect(aaveApyFromRay(0n)).toBe(0);
  });

  it("converts a 5% annual ray rate to compounded APY", () => {
    const rateRay = (5n * RAY) / 100n; // 0.05 * 1e27
    const apy = aaveApyFromRay(rateRay);
    // Per-second compounded: (1 + 0.05/N)^N - 1 ≈ 0.05127 for N = SECONDS_PER_YEAR
    expect(apy).toBeGreaterThan(0.0512);
    expect(apy).toBeLessThan(0.0514);
  });

  it("handles a 100% annual rate (RAY itself) without overflow", () => {
    // 100% APR → (1 + 1/N)^N - 1 ≈ e - 1 ≈ 1.71828
    const rateRay = RAY;
    const apy = aaveApyFromRay(rateRay);
    expect(apy).toBeGreaterThan(1.71);
    expect(apy).toBeLessThan(1.72);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Start `src/lib/apy.ts` with the AAVE function**

```typescript
// src/lib/apy.ts
// Pure APY math for AAVE v3, Morpho Blue, and Maple v2.
// All functions take on-chain raw values and return decimal APY
// (0.05 = 5%). Uses Number for the final compounding step because
// APY values fit comfortably in double precision and JS lacks
// native bigint exponentiation over fractional exponents.

export const SECONDS_PER_YEAR = 31_536_000;
const RAY = 10n ** 27n;
const WAD = 10n ** 18n;

/**
 * AAVE v3 liquidityRate / variableBorrowRate are per-year LINEAR rates
 * scaled by RAY (1e27). Protocol compounds per-second:
 *   APY = (1 + (rateRay / RAY) / SECONDS_PER_YEAR)^SECONDS_PER_YEAR - 1
 */
export function aaveApyFromRay(rateRay: bigint): number {
  if (rateRay === 0n) return 0;
  // Convert to per-year linear rate as a float (safe: rateRay/RAY is small).
  const rPerYear = Number(rateRay) / Number(RAY);
  const x = rPerYear / SECONDS_PER_YEAR;
  return Math.pow(1 + x, SECONDS_PER_YEAR) - 1;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: three tests PASS.

- [ ] **Step 5: Add Morpho test**

Append to `tests/unit/apy.test.ts`:

```typescript
import { morphoBorrowApy, morphoSupplyApy } from "../../src/lib/apy.js";

describe("morphoBorrowApy", () => {
  it("returns 0 for a zero rate", () => {
    expect(morphoBorrowApy(0n)).toBe(0);
  });

  it("annualizes a per-second WAD-scaled rate with continuous compounding", () => {
    // 5% per-year → per-second = 0.05 / SECONDS_PER_YEAR, WAD-scaled
    const WAD = 10n ** 18n;
    const perSecond = (5n * WAD) / (100n * BigInt(SECONDS_PER_YEAR));
    const apy = morphoBorrowApy(perSecond);
    // Morpho uses (1 + r)^N - 1 with r already per-second compounded
    expect(apy).toBeGreaterThan(0.0512);
    expect(apy).toBeLessThan(0.0514);
  });
});

describe("morphoSupplyApy", () => {
  it("derives supply from borrow via utilization and fee", () => {
    // borrowApy = 10%, utilization = 50%, fee = 10% → supply = 10% * 0.5 * 0.9 = 4.5%
    const supply = morphoSupplyApy(0.10, 0.50, 0.10);
    expect(supply).toBeCloseTo(0.045, 10);
  });

  it("returns 0 when utilization is 0", () => {
    expect(morphoSupplyApy(0.10, 0.0, 0.0)).toBe(0);
  });
});
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: three original pass, four new ones FAIL — functions not exported.

- [ ] **Step 7: Append Morpho functions to `src/lib/apy.ts`**

Note on signature: the spec Section 8.1 lists `morphoSupplyApy(borrow_rate_wad, total_supply, total_borrow, fee_wad)` taking raw WAD/bigint inputs. This plan deliberately decomposes that into two pure functions — `morphoBorrowApy(rateWad)` and a simpler `morphoSupplyApy(borrowApy, utilization, fee)` that takes already-converted decimals. Reasons: (1) the borrow APY is persisted on its own, so computing it independently is natural; (2) keeping `morphoSupplyApy` scale-agnostic makes it easier to test in isolation; (3) the handler composes them in one line: `morphoSupplyApy(morphoBorrowApy(rateWad), Number(totalBorrow)/Number(totalSupply), Number(feeWad)/1e18)`. This is a conscious deviation from the spec's function list.

```typescript
/**
 * Morpho Blue's IRM returns a per-second rate scaled by WAD (1e18).
 * Per-second compounding over a year:
 *   APY = (1 + rateWad/WAD)^SECONDS_PER_YEAR - 1
 */
export function morphoBorrowApy(rateWad: bigint): number {
  if (rateWad === 0n) return 0;
  const rPerSecond = Number(rateWad) / Number(WAD);
  return Math.pow(1 + rPerSecond, SECONDS_PER_YEAR) - 1;
}

/**
 * Morpho Blue supply APY derived from borrow APY, utilization, and fee,
 * all as decimal floats in [0, 1]:
 *   supplyApy = borrowApy * utilization * (1 - fee)
 */
export function morphoSupplyApy(
  borrowApy: number,
  utilization: number,
  fee: number,
): number {
  return borrowApy * utilization * (1 - fee);
}
```

- [ ] **Step 8: Run tests to verify all pass**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: 7 tests PASS (3 AAVE + 2 morphoBorrow + 2 morphoSupply).

- [ ] **Step 9: Add Maple test**

Append to `tests/unit/apy.test.ts`:

```typescript
import { mapleProjectedApy, mapleRealizedApy } from "../../src/lib/apy.js";

describe("mapleProjectedApy", () => {
  it("returns 0 when totalAssets is 0", () => {
    expect(mapleProjectedApy(1000n, 0n)).toBe(0);
  });

  it("annualizes issuanceRate / totalAssets", () => {
    // issuanceRate = 1e18 per second (large for illustration),
    // totalAssets = 1e18 * SECONDS_PER_YEAR → annualRate = 1.0 (100% APY)
    const totalAssets = BigInt(SECONDS_PER_YEAR) * 10n ** 18n;
    const issuanceRate = 10n ** 18n;
    expect(mapleProjectedApy(issuanceRate, totalAssets)).toBeCloseTo(1.0, 6);
  });
});

describe("mapleRealizedApy", () => {
  it("annualizes share-price delta over elapsed seconds", () => {
    // Share price grows 1% in 30 days → annualized ~12.7% APY
    const thirtyDays = 30 * 24 * 3600;
    const apy = mapleRealizedApy(1.0, 1.01, thirtyDays);
    // (1.01)^(365/30) - 1 ≈ 0.1295
    expect(apy).toBeGreaterThan(0.12);
    expect(apy).toBeLessThan(0.14);
  });

  it("returns null when elapsedSeconds is non-positive", () => {
    expect(mapleRealizedApy(1.0, 1.01, 0)).toBeNull();
    expect(mapleRealizedApy(1.0, 1.01, -10)).toBeNull();
  });
});
```

- [ ] **Step 10: Run tests to verify they fail**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: 7 prior pass, 4 new FAIL — functions not exported.

- [ ] **Step 11: Append Maple functions to `src/lib/apy.ts`**

```typescript
/**
 * Maple projected supply APY from LoanManager.issuanceRate (per-second
 * interest accrual, WAD-scaled assets per second) and Pool.totalAssets.
 *   projectedApy = (issuanceRate * SECONDS_PER_YEAR) / totalAssets
 */
export function mapleProjectedApy(
  issuanceRate: bigint,
  totalAssets: bigint,
): number {
  if (totalAssets === 0n) return 0;
  const numerator = Number(issuanceRate) * SECONDS_PER_YEAR;
  const denominator = Number(totalAssets);
  return numerator / denominator;
}

/**
 * Maple realized supply APY from consecutive share-price observations.
 * Returns null if no meaningful time has elapsed.
 *   realizedApy = (price_now / price_prev)^(SECONDS_PER_YEAR / elapsed) - 1
 */
export function mapleRealizedApy(
  pricePrev: number,
  priceNow: number,
  elapsedSeconds: number,
): number | null {
  if (elapsedSeconds <= 0) return null;
  if (pricePrev <= 0) return null;
  const ratio = priceNow / pricePrev;
  return Math.pow(ratio, SECONDS_PER_YEAR / elapsedSeconds) - 1;
}
```

- [ ] **Step 12: Run tests to verify all pass**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: 11 tests PASS (3 AAVE + 2 morphoBorrow + 2 morphoSupply + 2 mapleProjected + 2 mapleRealized).

- [ ] **Step 13: Commit**

```bash
git add src/lib/apy.ts tests/unit/apy.test.ts
git commit -m "feat(lib): add pure APY math for aave, morpho, maple"
```

---

### Task 2.4: Golden-value tests (two-phase)

Golden-value tests have two purposes: (a) catch formula drift, (b) catch encoding misunderstandings (e.g., confusing ray with WAD, or mis-scaling Maple's `issuanceRate`). Synthetic inputs only catch (a). Real on-chain inputs catch both.

This task implements both phases:
- **Phase 1 (synthetic, this chunk)**: formula-drift regression tests using hand-computed inputs. Committed now.
- **Phase 2 (real on-chain, deferred to handler chunks)**: each handler chunk (3, 4, 5) will add one real-tx golden test for its protocol using a mainnet tx hash, the actual event inputs, and the APY derived from on-chain math. Deferred because fetching real event data is easier once we've already wired up the RPC client and ABI decoders in the handler chunks.

**Files:**
- Modify: `tests/unit/apy.test.ts`

- [ ] **Step 1: Add synthetic golden-value block**

Append to `tests/unit/apy.test.ts`:

```typescript
describe("golden values (synthetic, formula-drift regression)", () => {
  // The expected values below were computed by hand from the formulas
  // in Section 4 of the spec and the exact inputs shown. If these fail,
  // the spec formula changed OR the implementation drifted — investigate
  // before updating the expectations. These tests do NOT catch on-chain
  // encoding mistakes (ray vs WAD, Maple scaling) — the per-protocol
  // handler chunks add real-tx golden tests that do.

  it("AAVE: 1% annual rate in RAY compounds to ~1.005% APY", () => {
    // AAVE stores the annual rate scaled by RAY. 1% = 0.01 * 1e27 = 1e25.
    const rateRay = RAY / 100n;
    const apy = aaveApyFromRay(rateRay);
    expect(apy).toBeGreaterThan(0.01000);
    expect(apy).toBeLessThan(0.01006);
  });

  it("Morpho: supplyApy = borrowApy * util * (1 - fee) composes correctly", () => {
    const borrowApy = morphoBorrowApy(3_022_265_994n); // ~10% APY in per-second WAD
    const supplyApy = morphoSupplyApy(borrowApy, 0.8, 0.05);
    expect(borrowApy).toBeGreaterThan(0.099);
    expect(borrowApy).toBeLessThan(0.101);
    // 0.10 * 0.8 * 0.95 = 0.076
    expect(supplyApy).toBeGreaterThan(0.0755);
    expect(supplyApy).toBeLessThan(0.0765);
  });

  it("Maple: projectedApy annualizes issuanceRate / totalAssets (scale-agnostic)", () => {
    // Scale-agnostic: issuance_rate units and totalAssets units must match;
    // the function is dimensionless. Handlers (Chunk 5) must pass both
    // in the same scale.
    const issuanceRate = 10n ** 18n;
    const totalAssets = BigInt(SECONDS_PER_YEAR) * 10n ** 18n;
    expect(mapleProjectedApy(issuanceRate, totalAssets)).toBeCloseTo(1.0, 6);
  });
});
```

- [ ] **Step 2: Run tests to verify they pass**

Run: `npx vitest run tests/unit/apy.test.ts`
Expected: 14 tests PASS (11 prior + 3 synthetic golden).

- [ ] **Step 3: Commit**

```bash
git add tests/unit/apy.test.ts
git commit -m "test: add synthetic golden-value apy regression tests"
```

**Implementer notes for handler chunks:**

1. **Real on-chain golden tests**: in Chunks 3, 4, and 5, add one test per protocol that pins a real mainnet tx hash, hardcodes the event/state values read from that tx, and asserts the APY matches the on-chain-math re-computation. Suggested sources:
   - AAVE: any recent `ReserveDataUpdated` event for USDC on the Pool contract.
   - Morpho: any recent `AccrueInterest` event for a well-known stablecoin market (e.g., the USDC/wstETH Steakhouse market).
   - Maple: a block handler invocation's pool state at a specific block — hardcode `totalAssets`, `issuanceRate`.

2. **Maple scale (for Chunk 5)**: Maple v2's `LoanManager.issuanceRate()` returns interest accrual per second scaled by `1e30` (not plain WAD). `Pool.totalAssets()` returns assets in the loan token's base units (e.g., USDC 6 dec). To call `mapleProjectedApy` with matching scales, the handler can either:
   - Pass `issuanceRate / 1e30` and `totalAssets / 10^loanAssetDecimals` as both-WAD-scaled values, OR (simpler)
   - Pass raw `issuanceRate` (bigint) and raw `totalAssets` adjusted by the scale difference: multiply `totalAssets` by `10^(30 - loanAssetDecimals)` to align units.
   Validate the first live snapshot against Maple's app UI — if it's off by a constant factor, adjust the handler's scaling (not `mapleProjectedApy`, which is intentionally scale-agnostic).

---

End of Chunk 2. `npm test` now runs 22 pure-function tests (4 retry + 4 market-id + 14 APY including synthetic golden). No Ponder handlers exist yet. Real-tx golden tests are deferred to the per-protocol handler chunks.

---

## Chunk 3: AAVE v3 handlers

Wires AAVE into Ponder: setup hook seeds stablecoin reference data and AAVE reserves, `ReserveDataUpdated` handler writes APY snapshots for stablecoin reserves.

**Design decision on testing**: Ponder handlers are thin glue over the pure libraries. We factor each handler's logic into an exported pure function (no Ponder/RPC dependency) that takes decoded event args and a minimal DB client interface. The `ponder.on(...)` binding is a one-liner around it. Tests exercise the pure function with a fake DB client, which gives fast, deterministic unit-level coverage of the APY-computation-and-persist logic without running Ponder. A real-tx golden test (using event args pulled manually from Etherscan) rounds out Chunk 2's deferral.

### Task 3.1: Ponder entry point

**Files:**
- Create: `src/index.ts`

- [ ] **Step 1: Write the entry point**

```typescript
// src/index.ts
// Registers handlers for every tracked protocol via side-effect imports.
// Ponder scans this file on `ponder start` / `ponder dev`.

import "./handlers/aave.js";
// Morpho and Maple handlers are added in later chunks.
```

- [ ] **Step 2: Commit**

```bash
git add src/index.ts
git commit -m "chore: add ponder entry point"
```

---

### Task 3.2: AAVE handler — pure logic layer

**Files:**
- Create: `src/handlers/aave-logic.ts`
- Test: `tests/handlers/aave-logic.test.ts`

The "logic" layer is a pure module that takes decoded event data + a DB interface and performs the APY computation + DB writes. No Ponder imports, no RPC imports. Trivially testable.

- [ ] **Step 1: Write the failing test**

```typescript
// tests/handlers/aave-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import { handleReserveDataUpdated, seedAaveReserves } from "../../src/handlers/aave-logic.js";

// Minimal fake DB client matching the interface our logic uses.
function makeFakeDb() {
  const stablecoins = new Map<string, any>();
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  return {
    insertStablecoin: vi.fn(async (row: any) => {
      stablecoins.set(row.address, row);
    }),
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    _state: { stablecoins, markets, snapshots },
  };
}

describe("seedAaveReserves", () => {
  it("seeds every stablecoin and every reserve, flagging stablecoin reserves", async () => {
    const db = makeFakeDb();
    const reserves = [
      { symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
      { symbol: "WETH", tokenAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
    ];
    await seedAaveReserves(db as any, reserves, { blockNumber: 19000000n, blockTimestamp: 1700000000n });

    expect(db.insertStablecoin).toHaveBeenCalled();
    expect(db._state.stablecoins.size).toBe(9); // all nine stablecoins

    expect(db._state.markets.size).toBe(2);
    const usdcMarket = db._state.markets.get("aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    expect(usdcMarket.isStablecoin).toBe(true);
    expect(usdcMarket.protocol).toBe("aave-v3");
    expect(usdcMarket.loanAsset).toBe("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    const wethMarket = db._state.markets.get("aave-v3:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2");
    expect(wethMarket.isStablecoin).toBe(false);
  });
});

describe("handleReserveDataUpdated", () => {
  it("writes an APY snapshot for a stablecoin reserve", async () => {
    const db = makeFakeDb();
    // Seed USDC reserve
    await seedAaveReserves(
      db as any,
      [{ symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }],
      { blockNumber: 19000000n, blockTimestamp: 1700000000n },
    );
    const RAY = 10n ** 27n;
    await handleReserveDataUpdated(db as any, {
      reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      liquidityRate: (5n * RAY) / 100n, // 5% APR
      variableBorrowRate: (8n * RAY) / 100n, // 8% APR
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xabc" as `0x${string}`,
      logIndex: 7,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.marketId).toBe("aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    expect(snap.source).toBe("event");
    expect(snap.supplyApy).toBeGreaterThan(0.0512);
    expect(snap.supplyApy).toBeLessThan(0.0514);
    expect(snap.borrowApy).toBeGreaterThan(0.0832);
    expect(snap.borrowApy).toBeLessThan(0.0834);
    expect(snap.liquidityRateRay).toBe((5n * RAY) / 100n);
    expect(snap.variableBorrowRateRay).toBe((8n * RAY) / 100n);
    expect(snap.txHash).toBe("0xabc");
    expect(snap.logIndex).toBe(7);
  });

  it("skips non-stablecoin reserves silently", async () => {
    const db = makeFakeDb();
    await seedAaveReserves(
      db as any,
      [{ symbol: "WETH", tokenAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" }],
      { blockNumber: 19000000n, blockTimestamp: 1700000000n },
    );
    await handleReserveDataUpdated(db as any, {
      reserve: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      liquidityRate: 10n ** 25n,
      variableBorrowRate: 10n ** 25n,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xdef" as `0x${string}`,
      logIndex: 0,
    });
    expect(db._state.snapshots).toHaveLength(0);
  });

  it("tolerates events for reserves not in the market table (skip with no throw)", async () => {
    const db = makeFakeDb();
    // No seedAaveReserves call — market table empty.
    await expect(
      handleReserveDataUpdated(db as any, {
        reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        liquidityRate: 0n,
        variableBorrowRate: 0n,
        blockNumber: 19000100n,
        blockTimestamp: 1700001200n,
        txHash: "0x000" as `0x${string}`,
        logIndex: 0,
      }),
    ).resolves.not.toThrow();
    expect(db._state.snapshots).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/handlers/aave-logic.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/handlers/aave-logic.ts`**

```typescript
// src/handlers/aave-logic.ts
// Pure logic for AAVE v3 handlers — no Ponder or RPC dependencies.

import { STABLECOINS, isStablecoin } from "../../config/stablecoins.js";
import { CHAIN_ID } from "../../config/addresses.js";
import { aaveApyFromRay } from "../lib/apy.js";
import { aaveMarketId, snapshotId } from "../lib/market-id.js";

export type AaveDb = {
  insertStablecoin(row: {
    address: `0x${string}`;
    symbol: string;
    decimals: number;
  }): Promise<void>;
  upsertMarket(row: MarketRow): Promise<void>;
  insertSnapshot(row: SnapshotRow): Promise<void>;
  getMarket(id: string): Promise<MarketRow | undefined>;
};

export type MarketRow = {
  id: string;
  protocol: "aave-v3" | "morpho-blue" | "maple-v2";
  chainId: number;
  aaveReserve: `0x${string}` | null;
  morphoMarketId: `0x${string}` | null;
  maplePool: `0x${string}` | null;
  loanAsset: `0x${string}`;
  collateralAsset: `0x${string}` | null;
  irm: `0x${string}` | null;
  lltv: bigint | null;
  isStablecoin: boolean;
  createdBlock: bigint;
  createdAt: bigint;
};

export type SnapshotRow = {
  id: string;
  marketId: string;
  protocol: "aave-v3" | "morpho-blue" | "maple-v2";
  chainId: number;
  blockNumber: bigint;
  blockTimestamp: bigint;
  supplyApy: number | null;
  borrowApy: number | null;
  utilization: number | null;
  totalSupplyAssets: bigint | null;
  totalBorrowAssets: bigint | null;
  fee: bigint | null;
  liquidityRateRay: bigint | null;
  variableBorrowRateRay: bigint | null;
  issuanceRate: bigint | null;
  sharePrice: number | null;
  supplyApyRealized: number | null;
  source: "event" | "periodic";
  txHash: `0x${string}` | null;
  logIndex: number | null;
};

type ReserveTuple = { symbol: string; tokenAddress: string };

export async function seedAaveReserves(
  db: AaveDb,
  reserves: ReserveTuple[],
  ctx: { blockNumber: bigint; blockTimestamp: bigint },
): Promise<void> {
  // Seed all stablecoins from the allowlist (idempotent via PK).
  for (const s of STABLECOINS) {
    await db.insertStablecoin({
      address: s.address,
      symbol: s.symbol,
      decimals: s.decimals,
    });
  }
  // Seed one market row per AAVE reserve.
  for (const r of reserves) {
    const reserve = r.tokenAddress.toLowerCase() as `0x${string}`;
    await db.upsertMarket({
      id: aaveMarketId(reserve),
      protocol: "aave-v3",
      chainId: CHAIN_ID,
      aaveReserve: reserve,
      morphoMarketId: null,
      maplePool: null,
      loanAsset: reserve,
      collateralAsset: null,
      irm: null,
      lltv: null,
      isStablecoin: isStablecoin(reserve),
      createdBlock: ctx.blockNumber,
      createdAt: ctx.blockTimestamp,
    });
  }
}

export async function handleReserveDataUpdated(
  db: AaveDb,
  event: {
    reserve: string;
    liquidityRate: bigint;
    variableBorrowRate: bigint;
    blockNumber: bigint;
    blockTimestamp: bigint;
    txHash: `0x${string}`;
    logIndex: number;
  },
): Promise<void> {
  const reserve = event.reserve.toLowerCase() as `0x${string}`;
  if (!isStablecoin(reserve)) return;

  const marketId = aaveMarketId(reserve);
  const market = await db.getMarket(marketId);
  if (!market) {
    // Setup hook hasn't run, or this reserve is new and post-setup. Skip
    // quietly — we prefer not to halt on state-order quirks.
    return;
  }

  await db.insertSnapshot({
    id: snapshotId(marketId, event.blockNumber, event.logIndex),
    marketId,
    protocol: "aave-v3",
    chainId: CHAIN_ID,
    blockNumber: event.blockNumber,
    blockTimestamp: event.blockTimestamp,
    supplyApy: aaveApyFromRay(event.liquidityRate),
    borrowApy: aaveApyFromRay(event.variableBorrowRate),
    utilization: null, // AAVE does not expose utilization directly on the event
    totalSupplyAssets: null,
    totalBorrowAssets: null,
    fee: null,
    liquidityRateRay: event.liquidityRate,
    variableBorrowRateRay: event.variableBorrowRate,
    issuanceRate: null,
    sharePrice: null,
    supplyApyRealized: null,
    source: "event",
    txHash: event.txHash,
    logIndex: event.logIndex,
  });
}
```

- [ ] **Step 4: Run test to verify all pass**

Run: `npx vitest run tests/handlers/aave-logic.test.ts`
Expected: 4 tests PASS (1 seed + 3 handler).

- [ ] **Step 5: Commit**

```bash
git add src/handlers/aave-logic.ts tests/handlers/aave-logic.test.ts
git commit -m "feat(handlers): add pure aave logic layer with tests"
```

---

### Task 3.3: AAVE real-tx golden test

Deferred from Chunk 2. Pin the logic to real mainnet event data.

**Files:**
- Modify: `tests/handlers/aave-logic.test.ts`

- [ ] **Step 1: Identify a real AAVE ReserveDataUpdated event**

This is a one-time manual step. Using Etherscan or Alchemy's explorer:
  1. Open the AAVE v3 Pool contract: `https://etherscan.io/address/0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2`
  2. Go to Events → filter for `ReserveDataUpdated`.
  3. Find a recent event emitted for USDC (`reserve = 0xA0b8...eB48`).
  4. Record: block number, tx hash, log index, `liquidityRate` (ray), `variableBorrowRate` (ray).
  5. Compute the expected APY by hand using `(1 + rate/RAY/SECONDS_PER_YEAR)^SECONDS_PER_YEAR - 1` — e.g., with a calculator or `node -e`.

- [ ] **Step 2: Add the golden test**

Append to `tests/handlers/aave-logic.test.ts`, replacing the angle-bracketed values with the data recorded in Step 1:

```typescript
describe("AAVE golden tx (real mainnet event)", () => {
  // Source: <etherscan tx URL>
  // Block: <block_number>
  // Log index: <log_index>
  // Reserve: USDC (0xa0b8...eB48)
  it("reproduces the APY from a real ReserveDataUpdated event", async () => {
    const db = makeFakeDb();
    await seedAaveReserves(
      db as any,
      [{ symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }],
      { blockNumber: <block_number>n, blockTimestamp: <block_timestamp>n },
    );
    await handleReserveDataUpdated(db as any, {
      reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      liquidityRate: <liquidity_rate_ray>n,
      variableBorrowRate: <variable_borrow_rate_ray>n,
      blockNumber: <block_number>n,
      blockTimestamp: <block_timestamp>n,
      txHash: "<tx_hash>" as `0x${string}`,
      logIndex: <log_index>,
    });
    const snap = db._state.snapshots[0];
    // Expected values computed offline from the ray rates above:
    expect(snap.supplyApy).toBeCloseTo(<expected_supply_apy>, 6);
    expect(snap.borrowApy).toBeCloseTo(<expected_borrow_apy>, 6);
  });
});
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `npx vitest run tests/handlers/aave-logic.test.ts`
Expected: 5 tests PASS (4 prior + 1 golden).

- [ ] **Step 4: Commit**

```bash
git add tests/handlers/aave-logic.test.ts
git commit -m "test: pin aave logic to real mainnet ReserveDataUpdated event"
```

**If implementer cannot find a suitable recent event**: use a historical one from the backfill window (last 30 days). Any `ReserveDataUpdated` for a stablecoin reserve works.

---

### Task 3.4: AAVE Ponder handler binding

**Files:**
- Create: `src/handlers/aave.ts`

The Ponder binding layer — imports the pure logic and `ponder:registry`, registers handlers with real Ponder/DB context. No tests here (the pure layer is fully tested; this file is ~30 lines of glue).

- [ ] **Step 1: Write `src/handlers/aave.ts`**

```typescript
// src/handlers/aave.ts
// Binds AAVE setup + ReserveDataUpdated to the pure logic layer.
// Ponder invokes this module by side-effect import from src/index.ts.

import { ponder } from "ponder:registry";
import { stablecoin, market, apySnapshot } from "ponder:schema";
import { AavePoolDataProviderAbi } from "../../abis/AavePoolDataProvider.js";
import { AAVE_V3 } from "../../config/addresses.js";
import {
  seedAaveReserves,
  handleReserveDataUpdated,
  type AaveDb,
  type MarketRow,
  type SnapshotRow,
} from "./aave-logic.js";
import { withRetry } from "../lib/retry.js";

// Adapt Ponder's db API to our AaveDb interface.
// Ponder's `onConflictDoUpdate(updateObject | (row) => updateObject)` takes
// the update values directly (no drizzle-style {target, set} wrapper); the
// primary key is inferred. Market rows are immutable reference data once
// discovered, so we use onConflictDoNothing.
function makeDb(context: any): AaveDb {
  return {
    insertStablecoin: async (row) => {
      await context.db.insert(stablecoin).values(row).onConflictDoNothing();
    },
    upsertMarket: async (row: MarketRow) => {
      await context.db.insert(market).values(row).onConflictDoNothing();
    },
    insertSnapshot: async (row: SnapshotRow) => {
      await context.db.insert(apySnapshot).values(row).onConflictDoNothing();
    },
    getMarket: async (id: string) => {
      return await context.db.find(market, { id });
    },
  };
}

ponder.on("AavePool:setup", async ({ context }) => {
  const reserves = await withRetry(() =>
    context.client.readContract({
      abi: AavePoolDataProviderAbi,
      address: AAVE_V3.POOL_DATA_PROVIDER,
      functionName: "getAllReservesTokens",
    }),
  );
  const block = await context.client.getBlock({ blockTag: "latest" });
  await seedAaveReserves(makeDb(context), reserves as any[], {
    blockNumber: block.number ?? 0n,
    blockTimestamp: block.timestamp,
  });
});

ponder.on("AavePool:ReserveDataUpdated", async ({ event, context }) => {
  await handleReserveDataUpdated(makeDb(context), {
    reserve: event.args.reserve,
    liquidityRate: event.args.liquidityRate,
    variableBorrowRate: event.args.variableBorrowRate,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
    txHash: event.transaction.hash,
    logIndex: event.log.logIndex,
  });
});
```

- [ ] **Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: no errors. If the `ponder:registry` / `ponder:schema` virtual modules aren't recognized yet, run `npx ponder codegen` first (creates `generated/` with the virtual-module types).

- [ ] **Step 3: Commit**

```bash
git add src/handlers/aave.ts
git commit -m "feat(handlers): bind aave logic to ponder setup and events"
```

---

### Task 3.5: Smoke-verify AAVE handlers against mainnet

Not a formal test in the CI sense — a one-off manual verification that the handler pipeline actually works end-to-end against Alchemy. If Chunk 6's smoke test already covers this, this task is redundant and can be skipped.

**Files:**
- No files. Run commands and inspect.

- [ ] **Step 1: Start infra**

Run (separate terminal, keep running):
```bash
docker compose up postgres -d
npm run dev
```

Expected: Ponder logs "Started indexing" and begins processing the last ~30 days of blocks.

- [ ] **Step 2: Wait until Ponder catches up to head**

Watch the logs for "Indexing complete" or a "Live" status.

- [ ] **Step 3: Query Postgres for AAVE rows**

Run:
```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT market_id, supply_apy, borrow_apy, block_number FROM apy_snapshot WHERE protocol = 'aave-v3' ORDER BY block_number DESC LIMIT 5;"
```

Expected: at least 5 rows, APY values between 0 and ~1.0 (0–100%), varying block numbers.

- [ ] **Step 4: Cross-check against AAVE's app UI**

Visit https://app.aave.com/markets/ and compare USDC supply APY to the latest value in the DB. Should match within ~0.1% (the app UI may include incentives; the raw on-chain APY is what we index).

- [ ] **Step 5: If values look right, stop ponder and commit nothing; if wrong, investigate.**

No commit for this task.

---

End of Chunk 3. AAVE is fully wired: setup seeds reserves, `ReserveDataUpdated` writes snapshots for stablecoin reserves. All logic is unit-tested including a real-tx golden test. The Ponder binding is thin glue that manual smoke-testing validates.

---

## Chunk 4: Morpho Blue handlers

Wires Morpho Blue into Ponder using the same logic/binding split. Two Ponder contract entries (discovery via `CreateMarket`, live via `AccrueInterest`), pure logic in `morpho-logic.ts`, thin Ponder binding in `morpho.ts`.

### Task 4.1: Morpho handler — pure logic layer

**Files:**
- Create: `src/handlers/morpho-logic.ts`
- Test: `tests/handlers/morpho-logic.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/handlers/morpho-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  handleCreateMarket,
  handleAccrueInterest,
} from "../../src/handlers/morpho-logic.js";

function makeFakeDb() {
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  return {
    insertStablecoin: vi.fn(async () => {}), // not used in morpho
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    readMarketState: vi.fn(),
    _state: { markets, snapshots },
  };
}

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as `0x${string}`;
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as `0x${string}`;
const MARKET_ID = "0xd0e50cdac92fe7139439f620730487e6b5a7d5bb21f25d1edd42adb82fecc30d" as `0x${string}`;

describe("handleCreateMarket", () => {
  it("persists a market row for any loan token (even non-stablecoin)", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: MARKET_ID,
      marketParams: {
        loanToken: USDC,
        collateralToken: WETH,
        oracle: "0x0000000000000000000000000000000000000001" as `0x${string}`,
        irm: "0x0000000000000000000000000000000000000002" as `0x${string}`,
        lltv: 860000000000000000n, // 86%
      },
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });
    expect(db._state.markets.size).toBe(1);
    const m = db._state.markets.get(`morpho-blue:${MARKET_ID}`);
    expect(m.protocol).toBe("morpho-blue");
    expect(m.loanAsset).toBe(USDC);
    expect(m.collateralAsset).toBe(WETH);
    expect(m.lltv).toBe(860000000000000000n);
    expect(m.isStablecoin).toBe(true); // loan token is a stablecoin
  });

  it("flags non-stablecoin loan token markets", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: MARKET_ID,
      marketParams: {
        loanToken: WETH, // non-stablecoin loan
        collateralToken: USDC,
        oracle: "0x0000000000000000000000000000000000000001" as `0x${string}`,
        irm: "0x0000000000000000000000000000000000000002" as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });
    const m = db._state.markets.get(`morpho-blue:${MARKET_ID}`);
    expect(m.isStablecoin).toBe(false);
  });
});

describe("handleAccrueInterest", () => {
  it("skips non-stablecoin-loan markets", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: MARKET_ID,
      marketParams: {
        loanToken: WETH, // non-stablecoin
        collateralToken: USDC,
        oracle: "0x0000000000000000000000000000000000000001" as `0x${string}`,
        irm: "0x0000000000000000000000000000000000000002" as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });
    await handleAccrueInterest(db as any, {
      id: MARKET_ID,
      prevBorrowRate: 3_022_265_994n,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xabc" as `0x${string}`,
      logIndex: 0,
    });
    expect(db._state.snapshots).toHaveLength(0);
    expect(db.readMarketState).not.toHaveBeenCalled();
  });

  it("skips stablecoin-loan markets when totalSupplyAssets is zero", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: MARKET_ID,
      marketParams: {
        loanToken: USDC,
        collateralToken: WETH,
        oracle: "0x0000000000000000000000000000000000000001" as `0x${string}`,
        irm: "0x0000000000000000000000000000000000000002" as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });
    db.readMarketState.mockResolvedValue({
      totalSupplyAssets: 0n,
      totalBorrowAssets: 0n,
      fee: 0n,
    });
    await handleAccrueInterest(db as any, {
      id: MARKET_ID,
      prevBorrowRate: 3_022_265_994n,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xabc" as `0x${string}`,
      logIndex: 0,
    });
    expect(db._state.snapshots).toHaveLength(0);
  });

  it("writes snapshot with derived supply APY for active stablecoin market", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: MARKET_ID,
      marketParams: {
        loanToken: USDC,
        collateralToken: WETH,
        oracle: "0x0000000000000000000000000000000000000001" as `0x${string}`,
        irm: "0x0000000000000000000000000000000000000002" as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });
    // Utilization = 80%, fee = 5% (0.05 * 1e18)
    db.readMarketState.mockResolvedValue({
      totalSupplyAssets: 1000n * 10n ** 6n, // 1000 USDC
      totalBorrowAssets: 800n * 10n ** 6n,  // 800 USDC
      fee: 5n * 10n ** 16n, // 5% in WAD
    });
    // prevBorrowRate for ~10% APY per-second WAD:
    const prevBorrowRate = 3_022_265_994n;
    await handleAccrueInterest(db as any, {
      id: MARKET_ID,
      prevBorrowRate,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xabc" as `0x${string}`,
      logIndex: 3,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.protocol).toBe("morpho-blue");
    expect(snap.source).toBe("event");
    expect(snap.borrowApy).toBeGreaterThan(0.099);
    expect(snap.borrowApy).toBeLessThan(0.101);
    // supplyApy = borrowApy * 0.8 * 0.95 ≈ 0.076
    expect(snap.supplyApy).toBeGreaterThan(0.0755);
    expect(snap.supplyApy).toBeLessThan(0.0765);
    expect(snap.utilization).toBeCloseTo(0.8, 6);
    expect(snap.totalSupplyAssets).toBe(1000n * 10n ** 6n);
    expect(snap.totalBorrowAssets).toBe(800n * 10n ** 6n);
    expect(snap.fee).toBe(5n * 10n ** 16n);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/handlers/morpho-logic.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/handlers/morpho-logic.ts`**

```typescript
// src/handlers/morpho-logic.ts
// Pure logic for Morpho Blue handlers. DB interface is extended with a
// readMarketState callback — the Ponder binding implements it via
// context.client.readContract; tests mock it.

import { isStablecoin } from "../../config/stablecoins.js";
import { CHAIN_ID } from "../../config/addresses.js";
import { morphoBorrowApy, morphoSupplyApy } from "../lib/apy.js";
import { morphoMarketId, snapshotId } from "../lib/market-id.js";
import type { AaveDb, MarketRow, SnapshotRow } from "./aave-logic.js";

export type MorphoDb = AaveDb & {
  readMarketState(
    id: `0x${string}`,
    blockNumber: bigint,
  ): Promise<{
    totalSupplyAssets: bigint;
    totalBorrowAssets: bigint;
    fee: bigint;
  }>;
};

export async function handleCreateMarket(
  db: MorphoDb,
  event: {
    id: `0x${string}`;
    marketParams: {
      loanToken: `0x${string}`;
      collateralToken: `0x${string}`;
      oracle: `0x${string}`;
      irm: `0x${string}`;
      lltv: bigint;
    };
    blockNumber: bigint;
    blockTimestamp: bigint;
  },
): Promise<void> {
  const id = event.id.toLowerCase() as `0x${string}`;
  const loanToken = event.marketParams.loanToken.toLowerCase() as `0x${string}`;
  const collateralToken = event.marketParams.collateralToken.toLowerCase() as `0x${string}`;
  const irm = event.marketParams.irm.toLowerCase() as `0x${string}`;

  const row: MarketRow = {
    id: morphoMarketId(id),
    protocol: "morpho-blue",
    chainId: CHAIN_ID,
    aaveReserve: null,
    morphoMarketId: id,
    maplePool: null,
    loanAsset: loanToken,
    collateralAsset: collateralToken,
    irm,
    lltv: event.marketParams.lltv,
    isStablecoin: isStablecoin(loanToken),
    createdBlock: event.blockNumber,
    createdAt: event.blockTimestamp,
  };
  await db.upsertMarket(row);
}

export async function handleAccrueInterest(
  db: MorphoDb,
  event: {
    id: `0x${string}`;
    prevBorrowRate: bigint;
    blockNumber: bigint;
    blockTimestamp: bigint;
    txHash: `0x${string}`;
    logIndex: number;
  },
): Promise<void> {
  const id = event.id.toLowerCase() as `0x${string}`;
  const marketId = morphoMarketId(id);
  const market = await db.getMarket(marketId);
  if (!market) return; // CreateMarket has not been processed yet; skip

  // Filter: only stablecoin-loan markets.
  if (!market.isStablecoin) return;

  // Fetch post-accrual state at this block.
  const state = await db.readMarketState(id, event.blockNumber);

  // Skip zero-TVL rows (utilization undefined).
  if (state.totalSupplyAssets === 0n) return;

  const borrowApy = morphoBorrowApy(event.prevBorrowRate);
  const utilization = Number(state.totalBorrowAssets) / Number(state.totalSupplyAssets);
  const feeDecimal = Number(state.fee) / 1e18;
  const supplyApy = morphoSupplyApy(borrowApy, utilization, feeDecimal);

  const row: SnapshotRow = {
    id: snapshotId(marketId, event.blockNumber, event.logIndex),
    marketId,
    protocol: "morpho-blue",
    chainId: CHAIN_ID,
    blockNumber: event.blockNumber,
    blockTimestamp: event.blockTimestamp,
    supplyApy,
    borrowApy,
    utilization,
    totalSupplyAssets: state.totalSupplyAssets,
    totalBorrowAssets: state.totalBorrowAssets,
    fee: state.fee,
    liquidityRateRay: null,
    variableBorrowRateRay: null,
    issuanceRate: null,
    sharePrice: null,
    supplyApyRealized: null,
    source: "event",
    txHash: event.txHash,
    logIndex: event.logIndex,
  };
  await db.insertSnapshot(row);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/handlers/morpho-logic.test.ts`
Expected: 5 tests PASS (2 createMarket + 3 accrueInterest).

- [ ] **Step 5: Commit**

```bash
git add src/handlers/morpho-logic.ts tests/handlers/morpho-logic.test.ts
git commit -m "feat(handlers): add pure morpho logic with stablecoin filter"
```

---

### Task 4.2: Morpho real-tx golden test

**Files:**
- Modify: `tests/handlers/morpho-logic.test.ts`

- [ ] **Step 1: Identify a real Morpho Blue AccrueInterest event**

Manually, using Etherscan:
  1. Open Morpho Blue contract: `https://etherscan.io/address/0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`
  2. Events → filter for `AccrueInterest`.
  3. Pick a recent event for a well-known stablecoin market (e.g., the USDC/wstETH Steakhouse market).
  4. Record: market id (bytes32), block number, tx hash, log index, prevBorrowRate.
  5. Read `Morpho.market(id)` at that block via Etherscan's "Read as Proxy" tab to get `totalSupplyAssets`, `totalBorrowAssets`, `fee`.
  6. Compute expected `borrowApy` via `(1 + prevBorrowRate/1e18)^31536000 - 1` and `supplyApy = borrowApy * (totalBorrow/totalSupply) * (1 - fee/1e18)`.

- [ ] **Step 2: Add the golden test**

Append to `tests/handlers/morpho-logic.test.ts`:

```typescript
describe("Morpho golden tx (real mainnet event)", () => {
  // Source: <etherscan tx URL>
  // Market: <market label>
  it("reproduces APY from real AccrueInterest + market() read", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as any, {
      id: "<market_id>" as `0x${string}`,
      marketParams: {
        loanToken: "<loan_token>" as `0x${string}`,
        collateralToken: "<collateral_token>" as `0x${string}`,
        oracle: "<oracle>" as `0x${string}`,
        irm: "<irm>" as `0x${string}`,
        lltv: <lltv>n,
      },
      blockNumber: <creation_block>n,
      blockTimestamp: <creation_timestamp>n,
    });
    db.readMarketState.mockResolvedValue({
      totalSupplyAssets: <total_supply_assets>n,
      totalBorrowAssets: <total_borrow_assets>n,
      fee: <fee>n,
    });
    await handleAccrueInterest(db as any, {
      id: "<market_id>" as `0x${string}`,
      prevBorrowRate: <prev_borrow_rate>n,
      blockNumber: <event_block>n,
      blockTimestamp: <event_timestamp>n,
      txHash: "<tx_hash>" as `0x${string}`,
      logIndex: <log_index>,
    });
    const snap = db._state.snapshots[0];
    expect(snap.borrowApy).toBeCloseTo(<expected_borrow_apy>, 6);
    expect(snap.supplyApy).toBeCloseTo(<expected_supply_apy>, 6);
  });
});
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `npx vitest run tests/handlers/morpho-logic.test.ts`
Expected: 6 tests PASS (5 prior + 1 golden).

- [ ] **Step 4: Commit**

```bash
git add tests/handlers/morpho-logic.test.ts
git commit -m "test: pin morpho logic to real mainnet AccrueInterest event"
```

---

### Task 4.3: Morpho Ponder handler binding

**Files:**
- Create: `src/handlers/morpho.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: Write `src/handlers/morpho.ts`**

```typescript
// src/handlers/morpho.ts
// Binds Morpho Blue events to the pure logic layer. Two bindings:
//   - MorphoBlueDiscovery:CreateMarket (historical, all markets)
//   - MorphoBlue:AccrueInterest (live window only)
// Both share the same makeDb adapter; CreateMarket also uses the
// shared `market` table via the aave/morpho-logic helpers.

import { ponder } from "ponder:registry";
import { market, apySnapshot } from "ponder:schema";
import { MorphoBlueAbi } from "../../abis/MorphoBlue.js";
import { MORPHO_BLUE } from "../../config/addresses.js";
import {
  handleCreateMarket,
  handleAccrueInterest,
  type MorphoDb,
} from "./morpho-logic.js";
import type { MarketRow, SnapshotRow } from "./aave-logic.js";
import { withRetry } from "../lib/retry.js";

function makeDb(context: any): MorphoDb {
  return {
    insertStablecoin: async () => {}, // seeded by aave setup
    upsertMarket: async (row: MarketRow) => {
      await context.db.insert(market).values(row).onConflictDoNothing();
    },
    insertSnapshot: async (row: SnapshotRow) => {
      await context.db.insert(apySnapshot).values(row).onConflictDoNothing();
    },
    getMarket: async (id: string) => {
      return await context.db.find(market, { id });
    },
    readMarketState: async (id: `0x${string}`, blockNumber: bigint) => {
      const r = (await withRetry(() =>
        context.client.readContract({
          abi: MorphoBlueAbi,
          address: MORPHO_BLUE.SINGLETON,
          functionName: "market",
          args: [id],
          blockNumber,
        }),
      )) as readonly [bigint, bigint, bigint, bigint, bigint, bigint];
      return {
        totalSupplyAssets: r[0],
        totalBorrowAssets: r[2],
        fee: r[5],
      };
    },
  };
}

ponder.on("MorphoBlueDiscovery:CreateMarket", async ({ event, context }) => {
  await handleCreateMarket(makeDb(context), {
    id: event.args.id,
    marketParams: event.args.marketParams,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MorphoBlue:AccrueInterest", async ({ event, context }) => {
  await handleAccrueInterest(makeDb(context), {
    id: event.args.id,
    prevBorrowRate: event.args.prevBorrowRate,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
    txHash: event.transaction.hash,
    logIndex: event.log.logIndex,
  });
});
```

- [ ] **Step 2: Add morpho import to `src/index.ts`**

```typescript
// src/index.ts
import "./handlers/aave.js";
import "./handlers/morpho.js";
// Maple handlers are added in Chunk 5.
```

- [ ] **Step 3: Verify compilation**

Run: `npx tsc --noEmit`
Expected: no errors. If `ponder:registry` / `ponder:schema` types aren't found, run `npx ponder codegen`.

- [ ] **Step 4: Commit**

```bash
git add src/handlers/morpho.ts src/index.ts
git commit -m "feat(handlers): bind morpho events to ponder registry"
```

---

### Task 4.4: Smoke-verify Morpho handlers against mainnet

- [ ] **Step 1: Restart ponder**

Run (in a fresh terminal):
```bash
docker compose down
docker compose up postgres -d
npm run dev
```

Expected: Ponder begins indexing. Historical `CreateMarket` events (from Morpho genesis) process first; live `AccrueInterest` events follow once the live window is reached.

- [ ] **Step 2: Confirm market rows accumulate**

After a minute or two:
```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT count(*), count(*) FILTER (WHERE is_stablecoin) AS stablecoin_markets FROM market WHERE protocol = 'morpho-blue';"
```

Expected: total Morpho markets ≥ 100, stablecoin markets ≥ 20 (varies with time).

- [ ] **Step 3: Confirm APY snapshots land for stablecoin markets**

After ponder reaches the live window:
```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT market_id, supply_apy, borrow_apy, utilization FROM apy_snapshot WHERE protocol = 'morpho-blue' ORDER BY block_number DESC LIMIT 10;"
```

Expected: rows with plausible APY values (typically 1–15%), utilization in [0, 1].

- [ ] **Step 4: Cross-check one market against Morpho's UI**

Visit https://app.morpho.org/ → pick a stablecoin market (e.g., USDC/wstETH Steakhouse) → compare supply APY to the latest row in the DB. Should match within ~0.1%.

No commit for this task.

---

End of Chunk 4. Morpho Blue is wired: `CreateMarket` populates the market table from genesis, `AccrueInterest` writes snapshots for stablecoin-loan markets with non-zero TVL. Tests cover logic paths exhaustively with synthetic data plus one real-tx golden.

---

## Chunk 5: Maple v2 handlers

Maple is the most complex protocol in scope — static pool list, hybrid event + periodic snapshotting, dual-APY (projected + realized), and an explicit scaling convention for `issuanceRate` vs `totalAssets`.

### Task 5.1: Populate the Maple pool list

**Files:**
- Modify: `config/maple-pools.ts`

Chunk 1 left `MAPLE_POOLS = []`. Fill it now using real Maple v2 pool addresses.

- [ ] **Step 1: Identify at least 2 active Maple v2 pools**

Manually, using Maple's docs (https://maplefinance.gitbook.io) or their subgraph:
  1. Find the "Cash Management USDC" pool — its `Pool`, `PoolManager`, `LoanManager` addresses and deployment block.
  2. Find the "Blue Chip Secured USDC" pool — same fields.
  3. Verify these are v2 (not deprecated v1) by reading `PoolManager.factory()` and confirming it points to the v2 factory.
  4. For each pool, record loan asset (almost always USDC: `0xa0b8...eB48`).

- [ ] **Step 2: Fill in the config**

Replace the empty `MAPLE_POOLS` array in `config/maple-pools.ts` with entries like:

```typescript
export const MAPLE_POOLS: readonly MaplePool[] = [
  {
    name: "Cash Management USDC",
    pool: "<pool_address>" as `0x${string}`,
    poolManager: "<pool_manager_address>" as `0x${string}`,
    loanManager: "<loan_manager_address>" as `0x${string}`,
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    startBlock: <deployment_block>,
  },
  {
    name: "Blue Chip Secured USDC",
    pool: "<pool_address>" as `0x${string}`,
    poolManager: "<pool_manager_address>" as `0x${string}`,
    loanManager: "<loan_manager_address>" as `0x${string}`,
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    startBlock: <deployment_block>,
  },
];
```

- [ ] **Step 3: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add config/maple-pools.ts
git commit -m "feat: populate maple v2 pool list for indexing"
```

---

### Task 5.2: Maple handler — pure logic layer

**Files:**
- Create: `src/handlers/maple-logic.ts`
- Test: `tests/handlers/maple-logic.test.ts`

Maple's logic must handle: (a) seeding pool rows at setup, (b) event-anchored snapshots on Deposit/Withdraw/IssuanceParamsUpdated, (c) periodic snapshots every 50 blocks, (d) realized APY computation from consecutive share-price readings.

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/handlers/maple-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  seedMaplePools,
  handleMapleSnapshot,
} from "../../src/handlers/maple-logic.js";

function makeFakeDb() {
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  return {
    insertStablecoin: vi.fn(async () => {}),
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    readPoolState: vi.fn(),
    getLastPoolState: vi.fn(),
    recordPoolState: vi.fn(async () => {}),
    _state: { markets, snapshots },
  };
}

const POOL_A: any = {
  name: "Cash Management USDC",
  pool: "0xaaaa000000000000000000000000000000000001",
  poolManager: "0xaaaa000000000000000000000000000000000002",
  loanManager: "0xaaaa000000000000000000000000000000000003",
  loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  startBlock: 18_000_000,
};

describe("seedMaplePools", () => {
  it("creates a market row per configured pool", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 19_000_000n,
      blockTimestamp: 1_700_000_000n,
    });
    expect(db._state.markets.size).toBe(1);
    const m = db._state.markets.get(`maple-v2:${POOL_A.pool}`);
    expect(m.protocol).toBe("maple-v2");
    expect(m.maplePool).toBe(POOL_A.pool);
    expect(m.loanAsset).toBe(POOL_A.loanAsset);
    expect(m.isStablecoin).toBe(true);
  });
});

describe("handleMapleSnapshot", () => {
  it("writes a periodic snapshot with projected APY and share price", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 19_000_000n,
      blockTimestamp: 1_700_000_000n,
    });
    db.readPoolState.mockResolvedValue({
      totalAssets: 10_000_000n * 10n ** 6n, // 10M USDC
      totalSupply: 10_000_000n * 10n ** 6n, // 1:1 share price
      issuanceRate: 10n ** 18n, // see apy.ts scale note
    });
    db.getLastPoolState.mockResolvedValue(null); // first ever snapshot

    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: 19_000_050n,
      blockTimestamp: 1_700_000_600n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const s = db._state.snapshots[0];
    expect(s.protocol).toBe("maple-v2");
    expect(s.source).toBe("periodic");
    expect(s.borrowApy).toBeNull();
    expect(s.supplyApy).not.toBeNull();
    expect(s.sharePrice).toBeCloseTo(1.0, 6);
    expect(s.supplyApyRealized).toBeNull(); // no prior snapshot
    expect(s.issuanceRate).toBe(10n ** 18n);
    expect(s.totalSupplyAssets).toBe(10_000_000n * 10n ** 6n);
    expect(s.txHash).toBeNull();
    expect(s.logIndex).toBeNull();
  });

  it("computes realized APY from share-price delta when a prior snapshot exists", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 19_000_000n,
      blockTimestamp: 1_700_000_000n,
    });
    // Pool has grown 0.1% over 30 days → ~1.22% realized APY
    const thirtyDays = 30 * 86400;
    db.readPoolState.mockResolvedValue({
      totalAssets: 1_001_000n * 10n ** 6n, // +0.1%
      totalSupply: 1_000_000n * 10n ** 6n,
      issuanceRate: 10n ** 18n,
    });
    db.getLastPoolState.mockResolvedValue({
      blockTimestamp: BigInt(1_700_000_000),
      sharePrice: 1.0,
    });
    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: 19_000_050n,
      blockTimestamp: BigInt(1_700_000_000 + thirtyDays),
      source: "periodic",
      txHash: null,
      logIndex: null,
    });
    const s = db._state.snapshots[0];
    expect(s.sharePrice).toBeCloseTo(1.001, 6);
    expect(s.supplyApyRealized).not.toBeNull();
    expect(s.supplyApyRealized).toBeGreaterThan(0.011);
    expect(s.supplyApyRealized).toBeLessThan(0.014);
  });

  it("writes event-sourced snapshot with tx metadata when source is 'event'", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 19_000_000n,
      blockTimestamp: 1_700_000_000n,
    });
    db.readPoolState.mockResolvedValue({
      totalAssets: 1_000_000n * 10n ** 6n,
      totalSupply: 1_000_000n * 10n ** 6n,
      issuanceRate: 10n ** 18n,
    });
    db.getLastPoolState.mockResolvedValue(null);
    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: 19_000_050n,
      blockTimestamp: 1_700_000_600n,
      source: "event",
      txHash: "0xdeadbeef" as `0x${string}`,
      logIndex: 2,
    });
    const s = db._state.snapshots[0];
    expect(s.source).toBe("event");
    expect(s.txHash).toBe("0xdeadbeef");
    expect(s.logIndex).toBe(2);
  });

  it("skips snapshot if pool is not in market table", async () => {
    const db = makeFakeDb();
    // No seedMaplePools call
    db.readPoolState.mockResolvedValue({
      totalAssets: 1n,
      totalSupply: 1n,
      issuanceRate: 0n,
    });
    db.getLastPoolState.mockResolvedValue(null);
    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: 19_000_050n,
      blockTimestamp: 1_700_000_600n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });
    expect(db._state.snapshots).toHaveLength(0);
  });

  it("handles totalSupply == 0 by writing sharePrice = null and supplyApyRealized = null", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 19_000_000n,
      blockTimestamp: 1_700_000_000n,
    });
    db.readPoolState.mockResolvedValue({
      totalAssets: 1000n,
      totalSupply: 0n,
      issuanceRate: 0n,
    });
    db.getLastPoolState.mockResolvedValue(null);
    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: 19_000_050n,
      blockTimestamp: 1_700_000_600n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });
    const s = db._state.snapshots[0];
    expect(s.sharePrice).toBeNull();
    expect(s.supplyApyRealized).toBeNull();
    // projected APY is still 0 (issuanceRate = 0)
    expect(s.supplyApy).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/handlers/maple-logic.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/handlers/maple-logic.ts`**

```typescript
// src/handlers/maple-logic.ts
// Pure Maple v2 logic. Handles both event-anchored and periodic snapshots
// through a single handleMapleSnapshot entry point — the source flag
// and (txHash, logIndex) are passed from the Ponder binding.

import { CHAIN_ID } from "../../config/addresses.js";
import type { MaplePool } from "../../config/maple-pools.js";
import {
  mapleProjectedApy,
  mapleRealizedApy,
} from "../lib/apy.js";
import { mapleMarketId, snapshotId } from "../lib/market-id.js";
import type { AaveDb, MarketRow, SnapshotRow } from "./aave-logic.js";

export type MapleDb = AaveDb & {
  readPoolState(
    pool: `0x${string}`,
    blockNumber: bigint,
  ): Promise<{
    totalAssets: bigint;
    totalSupply: bigint;
    issuanceRate: bigint;
  }>;
  // Tracking table: last observed (timestamp, sharePrice) per market.
  // Implemented via a dedicated `maple_pool_state` table so we can use
  // context.db.find() instead of ad-hoc SQL queries.
  getLastPoolState(
    marketId: string,
  ): Promise<{ blockTimestamp: bigint; sharePrice: number | null } | null>;
  recordPoolState(
    marketId: string,
    blockTimestamp: bigint,
    sharePrice: number | null,
  ): Promise<void>;
};

export async function seedMaplePools(
  db: MapleDb,
  pools: readonly MaplePool[],
  ctx: { blockNumber: bigint; blockTimestamp: bigint },
): Promise<void> {
  for (const p of pools) {
    const pool = p.pool.toLowerCase() as `0x${string}`;
    const loanAsset = p.loanAsset.toLowerCase() as `0x${string}`;
    const row: MarketRow = {
      id: mapleMarketId(pool),
      protocol: "maple-v2",
      chainId: CHAIN_ID,
      aaveReserve: null,
      morphoMarketId: null,
      maplePool: pool,
      loanAsset,
      collateralAsset: null,
      irm: null,
      lltv: null,
      isStablecoin: true, // Maple v2 pools are stablecoin-denominated
      createdBlock: ctx.blockNumber,
      createdAt: ctx.blockTimestamp,
    };
    await db.upsertMarket(row);
  }
}

export async function handleMapleSnapshot(
  db: MapleDb,
  ctx: {
    pool: `0x${string}` | string;
    blockNumber: bigint;
    blockTimestamp: bigint;
    source: "event" | "periodic";
    txHash: `0x${string}` | null;
    logIndex: number | null;
  },
): Promise<void> {
  const poolAddr = (ctx.pool as string).toLowerCase() as `0x${string}`;
  const marketId = mapleMarketId(poolAddr);
  const market = await db.getMarket(marketId);
  if (!market) return; // Pool not seeded; skip quietly.

  const state = await db.readPoolState(poolAddr, ctx.blockNumber);
  const sharePrice =
    state.totalSupply === 0n
      ? null
      : Number(state.totalAssets) / Number(state.totalSupply);

  // Realized APY from share-price delta (requires prior snapshot with sharePrice).
  const last = await db.getLastPoolState(marketId);
  let supplyApyRealized: number | null = null;
  if (last && last.sharePrice !== null && sharePrice !== null) {
    const elapsed = Number(ctx.blockTimestamp - last.blockTimestamp);
    supplyApyRealized = mapleRealizedApy(last.sharePrice, sharePrice, elapsed);
  }

  const projectedApy = mapleProjectedApy(state.issuanceRate, state.totalAssets);

  const row: SnapshotRow = {
    id: snapshotId(
      marketId,
      ctx.blockNumber,
      ctx.source === "event" ? ctx.logIndex : null,
    ),
    marketId,
    protocol: "maple-v2",
    chainId: CHAIN_ID,
    blockNumber: ctx.blockNumber,
    blockTimestamp: ctx.blockTimestamp,
    supplyApy: projectedApy, // canonical; realized in sidecar column
    borrowApy: null, // Maple is lender-only from pool's perspective
    utilization: null,
    totalSupplyAssets: state.totalAssets,
    totalBorrowAssets: null,
    fee: null,
    liquidityRateRay: null,
    variableBorrowRateRay: null,
    issuanceRate: state.issuanceRate,
    sharePrice,
    supplyApyRealized,
    source: ctx.source,
    txHash: ctx.source === "event" ? ctx.txHash : null,
    logIndex: ctx.source === "event" ? ctx.logIndex : null,
  };
  await db.insertSnapshot(row);
  // Update the per-pool tracking state for the next snapshot's realized APY.
  await db.recordPoolState(marketId, ctx.blockTimestamp, sharePrice);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/handlers/maple-logic.test.ts`
Expected: 6 tests PASS (1 seed + 5 handleMapleSnapshot).

- [ ] **Step 5: Commit**

```bash
git add src/handlers/maple-logic.ts tests/handlers/maple-logic.test.ts
git commit -m "feat(handlers): add pure maple logic with event+periodic snapshots"
```

---

### Task 5.3: Maple real-tx / real-block golden test

**Files:**
- Modify: `tests/handlers/maple-logic.test.ts`

Since Maple snapshots include a periodic mode, the golden can anchor to either a real event tx or a real block-number state read. Either works.

- [ ] **Step 1: Identify real pool state at a specific block**

Using Etherscan's "Read Contract" tab for one of the configured Maple pools:
  1. Pick a recent block number within the backfill window.
  2. Read `Pool.totalAssets()`, `Pool.totalSupply()` at that block.
  3. Read `LoanManager.issuanceRate()` at that block.
  4. Compute expected `projectedApy = issuanceRate * SECONDS_PER_YEAR / totalAssets` (applying the scale reconciliation from `src/lib/apy.ts` comments — see Chunk 2 Task 2.4 implementer note).
  5. Expected `sharePrice = totalAssets / totalSupply`.

- [ ] **Step 2: Add golden test**

Append to `tests/handlers/maple-logic.test.ts`:

```typescript
describe("Maple golden block (real mainnet state)", () => {
  // Source: <pool name>, block <block_number>
  it("reproduces projected APY and share price from real pool state", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as any, [POOL_A], {
      blockNumber: 0n,
      blockTimestamp: 0n,
    });
    db.readPoolState.mockResolvedValue({
      totalAssets: <total_assets>n,
      totalSupply: <total_supply>n,
      issuanceRate: <issuance_rate>n,
    });
    db.getLastPoolState.mockResolvedValue(null);
    await handleMapleSnapshot(db as any, {
      pool: POOL_A.pool,
      blockNumber: <block_number>n,
      blockTimestamp: <block_timestamp>n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });
    const s = db._state.snapshots[0];
    expect(s.supplyApy).toBeCloseTo(<expected_projected_apy>, 4);
    expect(s.sharePrice).toBeCloseTo(<expected_share_price>, 6);
  });
});
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `npx vitest run tests/handlers/maple-logic.test.ts`
Expected: 7 tests PASS.

- [ ] **Step 4: Commit**

```bash
git add tests/handlers/maple-logic.test.ts
git commit -m "test: pin maple logic to real mainnet pool state"
```

---

### Task 5.4: Maple Ponder handler binding

**Files:**
- Modify: `ponder.schema.ts` — add `maplePoolState` tracking table
- Create: `src/handlers/maple.ts`
- Modify: `src/index.ts`

One binding module handles all configured Maple pools. We iterate `MAPLE_POOLS` at import time and register handlers for each pool's per-pool contract entries (`MaplePool_<name>` and `MapleLoanManager_<name>` from Chunk 1 Task 1.7). A small `maple_pool_state` table stores the most recent `(blockTimestamp, sharePrice)` per market for realized-APY computation on the next snapshot — this lets us use Ponder's documented `context.db.find()` instead of an uncertain query-builder API.

- [ ] **Step 1: Extend the schema**

Append to `ponder.schema.ts`:

```typescript
export const maplePoolState = onchainTable("maple_pool_state", (t) => ({
  marketId: t.text().primaryKey(), // matches apy_snapshot.market_id
  lastBlockTimestamp: t.bigint().notNull(),
  lastSharePrice: t.real(),
}));
```

- [ ] **Step 2: Validate the dynamic event-name pattern BEFORE wiring all pools**

Ponder's event-router behavior with dynamically-constructed event names (e.g., `` `MaplePool_${name}:Deposit` ``) is not documented. Before writing the full handler, smoke-test the pattern with just the first pool:

  1. Temporarily constrain `MAPLE_POOLS` in `config/maple-pools.ts` to its first entry only.
  2. Write a minimal `src/handlers/maple.ts` with just one hardcoded `ponder.on("MaplePool_<FirstPoolName>:Deposit", ...)` that logs `"maple deposit"`.
  3. Run `npm run dev` and inspect logs for the "maple deposit" line once Ponder reaches the live window.
  4. If logs appear: the event-routing pattern works with hardcoded names — proceed. (Dynamic string construction with `as any` is almost certain to also work since it resolves to the same event name at registration time.)
  5. If logs do NOT appear: falls to "Plan B" — generate `src/handlers/maple-pool-<name>.ts` files at build time via a simple codegen script (one template file per pool), imported from `src/index.ts`. This avoids dynamic event-name construction entirely.

Do not commit the smoke-test scaffolding. Once validated, proceed to Step 3.

- [ ] **Step 3: Write `src/handlers/maple.ts`**

```typescript
// src/handlers/maple.ts
// Binds Maple v2 events and the periodic block-interval handler.
// One pair of contract entries per configured pool (see ponder.config.ts).

import { ponder } from "ponder:registry";
import { market, apySnapshot, maplePoolState } from "ponder:schema";

import { MaplePoolAbi } from "../../abis/MaplePool.js";
import { MapleLoanManagerAbi } from "../../abis/MapleLoanManager.js";
import { MAPLE_POOLS, type MaplePool } from "../../config/maple-pools.js";
import {
  seedMaplePools,
  handleMapleSnapshot,
  type MapleDb,
} from "./maple-logic.js";
import type { MarketRow, SnapshotRow } from "./aave-logic.js";
import { withRetry } from "../lib/retry.js";

function makeDb(context: any, pool: MaplePool): MapleDb {
  return {
    insertStablecoin: async () => {}, // Maple doesn't seed stablecoins (AAVE setup does)
    upsertMarket: async (row: MarketRow) => {
      await context.db.insert(market).values(row).onConflictDoNothing();
    },
    insertSnapshot: async (row: SnapshotRow) => {
      await context.db.insert(apySnapshot).values(row).onConflictDoNothing();
    },
    getMarket: async (id: string) => {
      return await context.db.find(market, { id });
    },
    readPoolState: async (_poolAddr, blockNumber) => {
      // `_poolAddr` is provided for interface symmetry with the pure-logic
      // layer; the closure uses `pool.pool` directly since the binding
      // creates a fresh adapter per pool.
      const [totalAssets, totalSupply, issuanceRate] = await withRetry(() =>
        Promise.all([
          context.client.readContract({
            abi: MaplePoolAbi,
            address: pool.pool,
            functionName: "totalAssets",
            blockNumber,
          }) as Promise<bigint>,
          context.client.readContract({
            abi: MaplePoolAbi,
            address: pool.pool,
            functionName: "totalSupply",
            blockNumber,
          }) as Promise<bigint>,
          context.client.readContract({
            abi: MapleLoanManagerAbi,
            address: pool.loanManager,
            functionName: "issuanceRate",
            blockNumber,
          }) as Promise<bigint>,
        ]),
      );
      return { totalAssets, totalSupply, issuanceRate };
    },
    getLastPoolState: async (marketId) => {
      const row = await context.db.find(maplePoolState, { marketId });
      if (!row) return null;
      return {
        blockTimestamp: row.lastBlockTimestamp,
        sharePrice: row.lastSharePrice,
      };
    },
    recordPoolState: async (marketId, blockTimestamp, sharePrice) => {
      await context.db
        .insert(maplePoolState)
        .values({
          marketId,
          lastBlockTimestamp: blockTimestamp,
          lastSharePrice: sharePrice,
        })
        .onConflictDoUpdate({
          lastBlockTimestamp: blockTimestamp,
          lastSharePrice: sharePrice,
        });
    },
  };
}

// Setup: seed Maple pool market rows. Registered on EVERY pool's contract
// entry — Ponder calls setup once per contract, but `upsertMarket` uses
// `onConflictDoNothing`, so seeding is idempotent regardless of which pool's
// setup fires first.
for (const pool of MAPLE_POOLS) {
  const poolName = `MaplePool_${pool.name.replace(/\s+/g, "_")}`;
  ponder.on(`${poolName}:setup` as any, async ({ context }: any) => {
    const block = await context.client.getBlock({ blockTag: "latest" });
    await seedMaplePools(makeDb(context, pool), MAPLE_POOLS, {
      blockNumber: block.number ?? 0n,
      blockTimestamp: block.timestamp,
    });
  });
}

// Register per-pool event handlers.
for (const pool of MAPLE_POOLS) {
  const poolName = `MaplePool_${pool.name.replace(/\s+/g, "_")}`;
  const lmName = `MapleLoanManager_${pool.name.replace(/\s+/g, "_")}`;

  ponder.on(`${poolName}:Deposit` as any, async ({ event, context }: any) => {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool: pool.pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "event",
      txHash: event.transaction.hash,
      logIndex: event.log.logIndex,
    });
  });

  ponder.on(`${poolName}:Withdraw` as any, async ({ event, context }: any) => {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool: pool.pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "event",
      txHash: event.transaction.hash,
      logIndex: event.log.logIndex,
    });
  });

  ponder.on(
    `${lmName}:IssuanceParamsUpdated` as any,
    async ({ event, context }: any) => {
      await handleMapleSnapshot(makeDb(context, pool), {
        pool: pool.pool,
        blockNumber: event.block.number,
        blockTimestamp: event.block.timestamp,
        source: "event",
        txHash: event.transaction.hash,
        logIndex: event.log.logIndex,
      });
    },
  );
}

// Periodic block-interval handler — fires every 50 blocks for all pools.
ponder.on("MaplePeriodic:block", async ({ event, context }) => {
  for (const pool of MAPLE_POOLS) {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool: pool.pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });
  }
});
```

- [ ] **Step 4: Add maple import to `src/index.ts`**

```typescript
// src/index.ts
import "./handlers/aave.js";
import "./handlers/morpho.js";
import "./handlers/maple.js";
```

- [ ] **Step 5: Verify compilation**

Run: `npx tsc --noEmit`
Expected: no errors. The dynamic `ponder.on(\`${poolName}:Deposit\` as any, ...)` pattern uses `as any` because Ponder's generated event-name union types are static — dynamic names can't be inferred. This is a known trade-off of the factory-per-pool pattern; Step 2 validated it works at runtime.

- [ ] **Step 6: Commit**

```bash
git add ponder.schema.ts src/handlers/maple.ts src/index.ts
git commit -m "feat(handlers): bind maple setup, events, and periodic block handler"
```

---

### Task 5.5: Smoke-verify Maple handlers against mainnet

- [ ] **Step 1: Restart ponder with all three protocols wired**

Run:
```bash
docker compose down
docker compose up postgres -d
npm run dev
```

Expected: Ponder begins indexing. The setup hook seeds Maple pool rows, then historical events + periodic block handler fire through the backfill window.

- [ ] **Step 2: Verify Maple market rows**

```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT id, maple_pool, loan_asset FROM market WHERE protocol = 'maple-v2';"
```

Expected: one row per configured Maple pool.

- [ ] **Step 3: Verify Maple snapshots (both sources)**

```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT source, count(*) FROM apy_snapshot WHERE protocol = 'maple-v2' GROUP BY source;"
```

Expected: both `event` and `periodic` sources present (after ~10 min of indexing in the live window, `periodic` should accumulate every 50 blocks).

- [ ] **Step 4: Verify APY plausibility**

```bash
docker compose exec postgres psql -U ponder -d ponder -c \
  "SELECT market_id, supply_apy, supply_apy_realized, share_price, source, block_number FROM apy_snapshot WHERE protocol = 'maple-v2' ORDER BY block_number DESC LIMIT 10;"
```

Expected: `supply_apy` typically 5–15% (Maple institutional rates), `share_price` near 1.0 and monotonically increasing over time, `supply_apy_realized` NULL on first row per pool then populated on subsequent periodic snapshots.

- [ ] **Step 5: Cross-check against Maple's app UI**

Visit https://app.maple.finance → pick one of the configured pools → compare the displayed APY to `supply_apy` on the latest row. Should match within ~1%. If off by a constant factor (e.g., 10×, 100×), the `issuanceRate` vs `totalAssets` scale reconciliation (see Chunk 2 Task 2.4 implementer note) needs adjustment in `makeDb.readPoolState` — NOT in `mapleProjectedApy` itself.

No commit for this task.

---

End of Chunk 5. All three protocols are now indexing: AAVE (event-driven, stablecoin reserves only), Morpho Blue (event-driven, stablecoin-loan markets only, with per-event state reads), Maple v2 (hybrid event + 50-block-interval periodic snapshots, dual APY columns). Test coverage spans pure math, pure handler logic with fake DB, plus real-tx golden anchors.

---

## Chunk 6: Health endpoint, smoke test, and README

Final chunk: a `/health` endpoint for operators, an automated smoke test script, and a README so a new developer can run and query the system.

### Task 6.1: Health endpoint

**Files:**
- Create: `src/api/index.ts`

Ponder 0.8 auto-mounts a Hono app exported from `src/api/index.ts`. It also ships a built-in `GET /status` endpoint that already reports per-chain checkpoint data — we proxy it into a simpler `/health` shape per spec Section 7.3.

- [ ] **Step 1: Write `src/api/index.ts`**

```typescript
// src/api/index.ts
// Ponder auto-mounts this Hono app. `/status` and `/graphql` are provided
// by Ponder itself; we add `/health` as a simple operator-facing wrapper
// over `/status`.

import { Hono } from "hono";

const app = new Hono();

app.get("/health", async (c) => {
  try {
    // Ponder's built-in /status endpoint returns per-chain block + ready info.
    // Shape (as of Ponder 0.8): { mainnet: { id, block: {number, timestamp}, ready } }
    const res = await fetch("http://localhost:42069/status");
    if (!res.ok) {
      return c.json({ ok: false, reason: "status_fetch_failed" }, 503);
    }
    const status = (await res.json()) as Record<
      string,
      { block?: { number?: number; timestamp?: number }; ready?: boolean }
    >;
    const chain = status.mainnet ?? Object.values(status)[0];
    return c.json({
      ok: Boolean(chain?.ready),
      last_indexed_block: chain?.block?.number ?? null,
      last_indexed_timestamp: chain?.block?.timestamp ?? null,
      // chain_head / lag_blocks omitted for MVP (no extra RPC call).
    });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 500);
  }
});

export default app;
```

- [ ] **Step 2: Verify compilation**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/api/index.ts
git commit -m "feat(api): expose /health endpoint wrapping ponder status"
```

---

### Task 6.2: Automated smoke test script

**Files:**
- Create: `tests/smoke/smoke.ts`

A `tsx`-runnable script that connects to a running indexer's Postgres and asserts the smoke criteria from spec Section 8.3.

- [ ] **Step 1: Write `tests/smoke/smoke.ts`**

```typescript
// tests/smoke/smoke.ts
// Smoke test: run after `docker compose up` has been running for ≥ 30 minutes.
// Asserts at least one row per protocol, that live-window rows are recent,
// and that Maple has periodic snapshots.
//
// Usage:
//   DATABASE_URL=postgresql://ponder:ponder@localhost:5432/ponder npx tsx tests/smoke/smoke.ts

import postgres from "postgres";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://ponder:ponder@localhost:5432/ponder";

const FIFTEEN_MINUTES = 15 * 60;

async function main() {
  const sql = postgres(DATABASE_URL);

  const protocols = ["aave-v3", "morpho-blue", "maple-v2"] as const;
  const failures: string[] = [];

  for (const p of protocols) {
    // Total count across both sources.
    const countRows = await sql<
      { count: string }[]
    >`SELECT count(*)::text FROM apy_snapshot WHERE protocol = ${p}`;
    const count = Number(countRows[0]!.count);

    // Freshness check uses source='event' only, per spec Section 8.3.
    const eventRows = await sql<
      { latest: string | null }[]
    >`SELECT max(block_timestamp)::text AS latest
      FROM apy_snapshot WHERE protocol = ${p} AND source = 'event'`;
    const latestEvent = Number(eventRows[0]!.latest ?? 0);
    const lagSec = Math.floor(Date.now() / 1000) - latestEvent;

    if (count === 0) {
      failures.push(`${p}: no rows at all`);
    } else if (latestEvent === 0) {
      failures.push(`${p}: no source='event' rows (only periodic)`);
    } else if (lagSec > FIFTEEN_MINUTES) {
      failures.push(
        `${p}: latest event-source row is ${lagSec}s old (>${FIFTEEN_MINUTES}s threshold)`,
      );
    } else {
      console.log(`OK ${p}: ${count} rows, freshest event ${lagSec}s old`);
    }
  }

  const mapleRows = await sql<
    { count: string }[]
  >`SELECT count(*)::text FROM apy_snapshot WHERE protocol = 'maple-v2' AND source = 'periodic'`;
  if (Number(mapleRows[0]!.count) === 0) {
    failures.push("maple-v2: no periodic-source rows");
  } else {
    console.log(`OK maple-v2 periodic: ${mapleRows[0]!.count} rows`);
  }

  await sql.end();

  if (failures.length > 0) {
    console.error("\nSMOKE FAILURES:");
    for (const f of failures) console.error("  -", f);
    process.exit(1);
  }
  console.log("\nall smoke checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: Add postgres driver dependency**

Run:
```bash
npm install postgres
```

Update `package.json` to include `"postgres": "^3.4.0"` in dependencies.

- [ ] **Step 3: Run the smoke test against an idle indexer (should fail cleanly before indexer has run)**

Run:
```bash
DATABASE_URL=postgresql://ponder:ponder@localhost:5432/ponder npx tsx tests/smoke/smoke.ts
```

Expected: SMOKE FAILURES listing each protocol with "no rows at all", exit code 1.

- [ ] **Step 4: Run it against a live indexer after ≥30 min of running**

Pre-req: `docker compose up` has been running long enough for the live window to be reached (usually a few minutes after backfill completes).

Run:
```bash
npm run smoke
```

Expected: `all smoke checks passed`, exit code 0.

- [ ] **Step 5: Commit**

```bash
git add tests/smoke/smoke.ts package.json package-lock.json
git commit -m "test: add smoke test for end-to-end indexer verification"
```

---

### Task 6.3: README

**Files:**
- Create: `README.md`

A single-file doc that tells a new developer how to run, query, and extend the system.

- [ ] **Step 1: Write `README.md`**

````markdown
# blockchain-lending-markets

Ethereum mainnet stablecoin-yield indexer. Extracts supply and borrow APYs from
**AAVE v3**, **Morpho Blue**, and **Maple v2** via Alchemy RPC and persists them
to Postgres through a [Ponder](https://ponder.sh) indexer.

See `docs/superpowers/specs/2026-04-13-lending-markets-apy-mvp-design.md` for
the full design.

## Prerequisites

- Docker + Docker Compose
- Node.js ≥ 20 (for running tests and smoke scripts outside the container)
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
npm run smoke     # requires a running indexer with ≥ 30 min of uptime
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

- `ponder.config.ts` — contract declarations, networks, block handlers
- `ponder.schema.ts` — Drizzle schema (stablecoin, market, apy_snapshot, maple_pool_state)
- `abis/` — ABI subsets for each indexed contract
- `config/` — stablecoin allowlist, Maple pool list, addresses
- `src/lib/` — pure utilities: APY math, retry, market-id builders
- `src/handlers/` — per-protocol modules. Each has:
  - `<proto>-logic.ts` — pure logic (no Ponder deps), fully unit-tested
  - `<proto>.ts` — thin Ponder binding registering event handlers
- `src/api/index.ts` — `/health` endpoint (mounted by Ponder alongside built-in `/status` and `/graphql`)
- `tests/unit/` — pure-function tests
- `tests/handlers/` — handler-logic tests using a fake DB
- `tests/smoke/smoke.ts` — end-to-end smoke script

## Known limitations

- Morpho Blue ingests ALL stablecoin-loan markets including near-empty ones.
  To focus research queries, filter `WHERE total_supply_assets > <threshold>`.
- Maple pool list is curated manually in `config/maple-pools.ts`. No on-chain
  discovery.
- No cross-chain / L2 coverage — mainnet only.
- No alerting logic — the data shape supports threshold queries; you build
  alerts downstream.
````

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: add readme covering setup, queries, and architecture"
```

---

### Task 6.4: Final end-to-end verification

- [ ] **Step 1: Full clean restart**

Run:
```bash
docker compose down -v  # wipes postgres volume
docker compose up
```

Expected: fresh indexer, backfill begins from scratch.

- [ ] **Step 2: Wait for backfill + ≥ 30 min live indexing**

Monitor `docker compose logs -f ponder` until "status=Live" or equivalent. Then let it run 30 more minutes so the Maple periodic handler has fired at least once in the live window.

- [ ] **Step 3: Run smoke test**

```bash
npm run smoke
```

Expected: `all smoke checks passed`.

- [ ] **Step 4: Spot-check APYs against protocol UIs**

- AAVE: compare USDC supply APY vs https://app.aave.com/
- Morpho: compare one Steakhouse USDC market's APY vs https://app.morpho.org/
- Maple: compare one configured pool's APY vs https://app.maple.finance/

Each should match within ~0.5% (allowing for protocol-UI adjustments like incentives that we don't index).

- [ ] **Step 5: Tag the MVP**

```bash
git tag -a v0.1.0-mvp -m "MVP: stablecoin APY indexer across AAVE, Morpho, Maple"
```

Do not push the tag to a remote unless explicitly requested by the user.

---

End of Chunk 6. The MVP is complete: all three protocols indexing, health endpoint live, smoke test passing, README documents how to run and query. Users can now:

- Query latest APYs across protocols (use case B: live monitoring).
- Query historical APY time-series with a meaningful 30-day backfill (use case A: research).
- Build alerting on top of the data with SQL threshold queries (use case C: alerting).





