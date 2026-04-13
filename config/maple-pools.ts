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
