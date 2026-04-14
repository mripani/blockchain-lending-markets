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
