// src/handlers/maple-logic.ts
// Pure logic for Maple v2 handlers — no Ponder or RPC dependencies.

import { isStablecoin } from "../../config/stablecoins.js";
import { CHAIN_ID } from "../../config/addresses.js";
import { mapleProjectedApy, mapleRealizedApy } from "../lib/apy.js";
import { mapleMarketId, snapshotId } from "../lib/market-id.js";
import type { AaveDb, MarketRow, SnapshotRow } from "./aave-logic.js";
import type { MaplePool } from "../../config/maple-pools.js";

export type { MarketRow, SnapshotRow };

/**
 * MapleDb extends the shared AaveDb with three Maple-specific methods:
 * - readPoolState: reads on-chain pool state (totalAssets, totalSupply, issuanceRate)
 * - getLastPoolState: retrieves the most recent recorded pool state for realized APY
 * - recordPoolState: persists the current pool state for future realized APY comparisons
 */
export type MapleDb = AaveDb & {
  readPoolState(
    poolAddr: `0x${string}`,
  ): Promise<{
    totalAssets: bigint;
    totalSupply: bigint;
    issuanceRate: bigint;
  }>;
  getLastPoolState(
    marketId: string,
  ): Promise<{ lastBlockTimestamp: bigint; lastSharePrice: number } | null>;
  recordPoolState(
    marketId: string,
    blockTimestamp: bigint,
    sharePrice: number,
  ): Promise<void>;
};

type SnapshotCtx = {
  pool: MaplePool;
  blockNumber: bigint;
  blockTimestamp: bigint;
  source: "event" | "periodic";
  txHash: `0x${string}` | null;
  logIndex: number | null;
};

/**
 * Seeds market rows for all configured Maple pools (idempotent via upsert).
 * Called from setup hooks — one per pool.
 */
export async function seedMaplePools(
  db: MapleDb,
  pools: readonly MaplePool[],
  ctx: { blockNumber: bigint; blockTimestamp: bigint },
): Promise<void> {
  for (const p of pools) {
    const poolAddr = p.pool.toLowerCase() as `0x${string}`;
    await db.upsertMarket({
      id: mapleMarketId(poolAddr),
      protocol: "maple-v2",
      chainId: CHAIN_ID,
      aaveReserve: null,
      morphoMarketId: null,
      maplePool: poolAddr,
      loanAsset: p.loanAsset.toLowerCase() as `0x${string}`,
      collateralAsset: null,
      irm: null,
      lltv: null,
      isStablecoin: isStablecoin(p.loanAsset),
      createdBlock: ctx.blockNumber,
      createdAt: ctx.blockTimestamp,
    });
  }
}

const WAD = 10n ** 18n;

/**
 * Takes a snapshot of a Maple pool's APY state.
 *
 * Writes borrowApy: null (Maple is lender-only).
 * supplyApy = projected (canonical) from issuanceRate / totalAssets.
 * supplyApyRealized = share-price-based realized APY if prior state exists.
 *
 * Calls db.recordPoolState() at the end to persist the current share price.
 */
export async function handleMapleSnapshot(
  db: MapleDb,
  ctx: SnapshotCtx,
): Promise<void> {
  const poolAddr = ctx.pool.pool.toLowerCase() as `0x${string}`;
  const marketId = mapleMarketId(poolAddr);

  // Check that this pool is in the market table (setup hook ran)
  const market = await db.getMarket(marketId);
  if (!market) return;

  // Read on-chain pool state
  const state = await db.readPoolState(poolAddr);

  // Compute share price: totalAssets / totalSupply (WAD-normalized).
  // totalAssets is in loan-asset units (e.g., USDC 6 decimals).
  // totalSupply is in share units (WAD-scaled, 18 decimals).
  // sharePrice = totalAssets / (totalSupply / WAD) = totalAssets * WAD / totalSupply
  const sharePrice =
    state.totalSupply === 0n
      ? 0
      : Number(state.totalAssets) * Number(WAD) / Number(state.totalSupply);

  // Projected APY from issuanceRate
  const projectedApy = mapleProjectedApy(state.issuanceRate, state.totalAssets);

  // Realized APY from consecutive share-price observations
  const lastState = await db.getLastPoolState(marketId);
  let realizedApy: number | null = null;
  if (lastState && lastState.lastSharePrice > 0 && sharePrice > 0) {
    const elapsed = Number(ctx.blockTimestamp - lastState.lastBlockTimestamp);
    realizedApy = mapleRealizedApy(lastState.lastSharePrice, sharePrice, elapsed);
  }

  await db.insertSnapshot({
    id: snapshotId(marketId, ctx.blockNumber, ctx.logIndex),
    marketId,
    protocol: "maple-v2",
    chainId: CHAIN_ID,
    blockNumber: ctx.blockNumber,
    blockTimestamp: ctx.blockTimestamp,
    supplyApy: projectedApy,
    borrowApy: null,           // Maple is lender-only — no borrow APY
    utilization: null,
    totalSupplyAssets: state.totalAssets,
    totalBorrowAssets: null,
    fee: null,
    liquidityRateRay: null,
    variableBorrowRateRay: null,
    issuanceRate: state.issuanceRate,
    sharePrice,
    supplyApyRealized: realizedApy,
    source: ctx.source,
    txHash: ctx.txHash,
    logIndex: ctx.logIndex,
  });

  // Persist current pool state for future realized APY comparisons
  await db.recordPoolState(marketId, ctx.blockTimestamp, sharePrice);
}
