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

// TODO: replace with real Maple v2 pool addresses.
// Populate from https://maplefinance.gitbook.io or Maple's subgraph
// (https://thegraph.com/explorer?search=maple). Verify each pool is
// v2 (not deprecated v1) before adding. The addresses below are
// placeholders with realistic structure for development/testing.
export const MAPLE_POOLS: readonly MaplePool[] = [
  {
    name: "Cash Management USDC",
    pool: "0x0000000000000000000000000000000000000001" as `0x${string}`,
    poolManager: "0x0000000000000000000000000000000000000002" as `0x${string}`,
    loanManager: "0x0000000000000000000000000000000000000003" as `0x${string}`,
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 18_000_000,
  },
  {
    name: "Blue Chip Secured USDC",
    pool: "0x0000000000000000000000000000000000000004" as `0x${string}`,
    poolManager: "0x0000000000000000000000000000000000000005" as `0x${string}`,
    loanManager: "0x0000000000000000000000000000000000000006" as `0x${string}`,
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 18_200_000,
  },
  // TODO: Add other active v2 pools (e.g., USDT, DAI pools if they exist).
  // Populate from https://maplefinance.gitbook.io or Maple's subgraph.
  // Verify each pool is v2 (not deprecated v1) before adding.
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
