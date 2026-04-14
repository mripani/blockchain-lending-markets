// src/handlers/maple.ts
// Binds Maple v2 setup, pool events, loan-manager events, and periodic
// block handler to the pure logic layer in maple-logic.ts.
// Ponder invokes this module by side-effect import from src/index.ts.

import { ponder } from "ponder:registry";
import { market, apySnapshot, maplePoolState } from "ponder:schema";
import { MaplePoolAbi } from "../../abis/MaplePool.js";
import { MapleLoanManagerAbi } from "../../abis/MapleLoanManager.js";
import { MAPLE_POOLS, maplePoolByAddress } from "../../config/maple-pools.js";
import {
  seedMaplePools,
  handleMapleSnapshot,
  type MapleDb,
} from "./maple-logic.js";
import { withRetry } from "../lib/retry.js";

/**
 * Builds a MapleDb adapter for a specific Maple pool, binding Ponder's
 * db and client APIs to the pure logic layer's interface.
 *
 * Note: the _poolAddr parameter in readPoolState is ignored because the
 * binding captures the pool address from the closure. This is intentional —
 * the pure logic layer passes it for testability, but the real binding
 * already knows which pool it's reading via the `pool` closure variable.
 */
function makeDb(context: any, pool: { pool: `0x${string}`; loanManager: `0x${string}` }): MapleDb {
  return {
    insertStablecoin: async () => {},
    upsertMarket: async (row) => {
      await context.db.insert(market).values(row).onConflictDoNothing();
    },
    insertSnapshot: async (row) => {
      await context.db.insert(apySnapshot).values(row).onConflictDoNothing();
    },
    getMarket: async (id: string) => {
      return await context.db.find(market, { id });
    },
    // _poolAddr is ignored — uses closure `pool.pool` instead (see note above)
    readPoolState: async (_poolAddr: `0x${string}`) => {
      const [totalAssets, totalSupply, issuanceRate] = await Promise.all([
        withRetry(() =>
          context.client.readContract({
            abi: MaplePoolAbi,
            address: pool.pool,
            functionName: "totalAssets",
          }),
        ),
        withRetry(() =>
          context.client.readContract({
            abi: MaplePoolAbi,
            address: pool.pool,
            functionName: "totalSupply",
          }),
        ),
        withRetry(() =>
          context.client.readContract({
            abi: MapleLoanManagerAbi,
            address: pool.loanManager,
            functionName: "issuanceRate",
          }),
        ),
      ]);
      return {
        totalAssets: totalAssets as bigint,
        totalSupply: totalSupply as bigint,
        issuanceRate: issuanceRate as bigint,
      };
    },
    getLastPoolState: async (marketId: string) => {
      return await context.db.find(maplePoolState, { marketId });
    },
    recordPoolState: async (marketId: string, blockTimestamp: bigint, sharePrice: number) => {
      await context.db
        .insert(maplePoolState)
        .values({ marketId, lastBlockTimestamp: blockTimestamp, lastSharePrice: sharePrice })
        .onConflictDoUpdate({ lastBlockTimestamp: blockTimestamp, lastSharePrice: sharePrice });
    },
  };
}

// ---------------------------------------------------------------------------
// Setup hooks — one per pool. Each is idempotent via onConflictDoNothing.
// ---------------------------------------------------------------------------

for (const pool of MAPLE_POOLS) {
  const poolContractName = `MaplePool_${pool.name.replace(/\s+/g, "_")}`;

  // Setup hook: seed the market row for this pool.
  ponder.on(`${poolContractName}:setup` as any, async ({ context }: any) => {
    await seedMaplePools(makeDb(context, pool), [pool], {
      blockNumber: 0n,
      blockTimestamp: 0n,
    });
  });

  // ---------------------------------------------------------------------------
  // Per-pool event handlers: Deposit, Withdraw on Pool contracts
  // ---------------------------------------------------------------------------

  ponder.on(`${poolContractName}:Deposit` as any, async ({ event, context }: any) => {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "event",
      txHash: event.transaction.hash,
      logIndex: event.log.logIndex,
    });
  });

  ponder.on(`${poolContractName}:Withdraw` as any, async ({ event, context }: any) => {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "event",
      txHash: event.transaction.hash,
      logIndex: event.log.logIndex,
    });
  });

  // ---------------------------------------------------------------------------
  // Per-pool event handler: IssuanceParamsUpdated on LoanManager
  // ---------------------------------------------------------------------------

  const loanManagerContractName = `MapleLoanManager_${pool.name.replace(/\s+/g, "_")}`;

  ponder.on(`${loanManagerContractName}:IssuanceParamsUpdated` as any, async ({ event, context }: any) => {
    await handleMapleSnapshot(makeDb(context, pool), {
      pool,
      blockNumber: event.block.number,
      blockTimestamp: event.block.timestamp,
      source: "event",
      txHash: event.transaction.hash,
      logIndex: event.log.logIndex,
    });
  });
}

// ---------------------------------------------------------------------------
// Periodic block handler: iterates all pools every ~50 blocks.
// ---------------------------------------------------------------------------

ponder.on("MaplePeriodic:block" as any, async ({ event, context }: any) => {
  for (const pool of MAPLE_POOLS) {
    // Skip pools deployed after this block — contract doesn't exist yet.
    if (Number(event.block.number) < pool.startBlock) continue;
    try {
      await handleMapleSnapshot(makeDb(context, pool), {
        pool,
        blockNumber: event.block.number,
        blockTimestamp: event.block.timestamp,
        source: "periodic",
        txHash: null,
        logIndex: null,
      });
    } catch (err) {
      // Pool may not exist at this block (e.g., during backfill before
      // deployment). Log and continue to next pool.
      console.warn(`Maple periodic: skipping ${pool.name} at block ${event.block.number}:`, (err as Error).message);
    }
  }
});
