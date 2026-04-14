// src/handlers/aave.ts
// Binds AAVE setup + ReserveDataUpdated to the pure logic layer.
// Ponder invokes this module by side-effect import from src/index.ts.

import { ponder } from "ponder:registry";
import { stablecoin, market, apySnapshot } from "ponder:schema";
import { STABLECOINS } from "../../config/stablecoins.js";
import {
  seedAaveReserves,
  handleReserveDataUpdated,
  type AaveDb,
  type MarketRow,
  type SnapshotRow,
} from "./aave-logic.js";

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
  // Seed market entries from the stablecoin allowlist directly instead of
  // calling PoolDataProvider.getAllReservesTokens() — avoids fragile dependency
  // on a periphery contract address that may change across AAVE v3 upgrades.
  // Non-AAVE stablecoins simply won't receive ReserveDataUpdated events.
  const reserves = STABLECOINS.map((s) => ({
    symbol: s.symbol,
    tokenAddress: s.address,
  }));
  const block = await context.client.getBlock({ blockTag: "latest" });
  await seedAaveReserves(makeDb(context), reserves, {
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
