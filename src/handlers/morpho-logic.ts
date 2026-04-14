// src/handlers/morpho-logic.ts
// Pure logic for Morpho Blue handlers — no Ponder or RPC dependencies.

import { isStablecoin } from "../../config/stablecoins.js";
import { CHAIN_ID } from "../../config/addresses.js";
import { morphoBorrowApy, morphoSupplyApy } from "../lib/apy.js";
import { morphoMarketId, snapshotId } from "../lib/market-id.js";
import type { AaveDb, MarketRow, SnapshotRow } from "./aave-logic.js";

export type { MarketRow, SnapshotRow };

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

type CreateMarketEvent = {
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
};

type AccrueInterestEvent = {
  id: `0x${string}`;
  prevBorrowRate: bigint;
  interest: bigint;
  feeShares: bigint;
  blockNumber: bigint;
  blockTimestamp: bigint;
  txHash: `0x${string}`;
  logIndex: number;
};

export async function handleCreateMarket(
  db: MorphoDb,
  event: CreateMarketEvent,
): Promise<void> {
  const loanToken = event.marketParams.loanToken.toLowerCase() as `0x${string}`;
  const collateralToken = event.marketParams.collateralToken.toLowerCase() as `0x${string}`;
  const oracle = event.marketParams.oracle.toLowerCase() as `0x${string}`;
  const irm = event.marketParams.irm.toLowerCase() as `0x${string}`;
  const id = event.id.toLowerCase() as `0x${string}`;

  await db.upsertMarket({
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
  });
}

export async function handleAccrueInterest(
  db: MorphoDb,
  event: AccrueInterestEvent,
): Promise<void> {
  const id = event.id.toLowerCase() as `0x${string}`;
  const marketId = morphoMarketId(id);

  const market = await db.getMarket(marketId);
  if (!market || !market.isStablecoin) return;

  const state = await db.readMarketState(id, event.blockNumber);
  if (state.totalSupplyAssets === 0n) return;

  const borrowApy = morphoBorrowApy(event.prevBorrowRate);
  const utilization =
    Number(state.totalBorrowAssets) / Number(state.totalSupplyAssets);
  const feeRate = Number(state.fee) / 1e18;
  const supplyApy = morphoSupplyApy(borrowApy, utilization, feeRate);

  await db.insertSnapshot({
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
  });
}
