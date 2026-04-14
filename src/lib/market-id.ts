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
