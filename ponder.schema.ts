// ponder.schema.ts
// Drizzle schema for APY snapshots. See Section 5 of the design spec.
// Timestamps stored as bigint (Unix seconds). APY decimals as real.
// Large on-chain integer values (ray/WAD rates, totalSupplyAssets, etc.)
// as bigint (Ponder transparently handles uint256 via text storage).

import { onchainTable, index } from "ponder";

export const maplePoolState = onchainTable("maple_pool_state", (t) => ({
  marketId: t.text().primaryKey(),
  lastBlockTimestamp: t.bigint().notNull(),
  lastSharePrice: t.real(),
}));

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
