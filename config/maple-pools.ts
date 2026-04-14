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

// Verified Maple v2 pool addresses from the official address registry:
// https://github.com/maple-labs/address-registry/blob/main/MapleAddressRegistryETH.md
//
// The loanManager field uses the OpenTermLoanManager for each pool, as
// it exposes the continuous issuanceRate() view function that drives APY
// computation. The FixedTermLoanManager addresses are noted in comments
// for reference but are not needed by the indexer.
//
// Pools are grouped into "Active" (currently accepting deposits per the
// registry) and "Inactive" (closed/deprecated but still on-chain with
// queryable state). Both groups are included so the indexer can track
// historical rates.

export const MAPLE_POOLS: readonly MaplePool[] = [
  // =========================================================================
  // Active pools (per maple-labs/address-registry, April 2025)
  // =========================================================================
  {
    name: "Syrup USDC",
    pool: "0x80ac24aA929eaF5013f6436cdA2a7ba190f5Cc0b",
    poolManager: "0x7aD5fFa5fdF509E30186F4609c2f6269f4B6158F",
    loanManager: "0x6ACEb4cAbA81Fa6a8065059f3A944fb066A10fAc", // OpenTermLoanManager
    // FixedTermLoanManager: 0x4A1c3F0D9aD0b3f9dA085bEBfc22dEA54263371b
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 19_920_366, // 2024-05-21
  },
  {
    name: "Syrup USDT",
    pool: "0x356B8d89c1e1239Cbbb9dE4815c39A1474d5BA7D",
    poolManager: "0x0cdA32E08B48bFDDbc7eE96B44b09cf286F9E21a",
    loanManager: "0x616022E54324eF9c13B99c229Dac8ea69AF4FAFf", // OpenTermLoanManager
    // FixedTermLoanManager: 0xC17aa0Cb662bC4787bB16bD3Bc13d0d88eB7aBDd
    loanAsset: "0xdac17f958d2ee523a2206206994597c13d831ec7", // USDT
    startBlock: 20_434_756, // 2024-08-01
  },
  {
    name: "Secured Lending USDC",
    pool: "0xC39a5A616F0ad1Ff45077FA2dE3f79ab8eb8b8B9",
    poolManager: "0x9ceF7d1D390A4811bBa1BC40A53B40a506C33B19",
    loanManager: "0xb50D675f3C6D18ce5cCAc691354f92aFebD1675E", // OpenTermLoanManager
    // FixedTermLoanManager: 0x78a13c2f24dF55feeF7f8C895396cf1DD21Cf56f
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 19_363_393, // 2024-03-04
  },

  // =========================================================================
  // Inactive pools (closed/deprecated but on-chain state is still queryable)
  // =========================================================================
  {
    name: "Cash Management USDC",
    pool: "0xfe119e9C24ab79F1bDd5dd884B86Ceea2eE75D92",
    poolManager: "0x219654A61a0BC394055652986BE403fa14405Bb8",
    loanManager: "0xfAB269CB4Ab4D33A61e1648114f6147742F5eeCC", // OpenTermLoanManager
    // FixedTermLoanManager: 0xf4d4a5270aa834A2a77011526447fDF1e227018f
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 17_081_094, // 2023-04-19
  },
  {
    name: "Blue Chip Secured USDC",
    pool: "0xc1dD3F011290F212227170F0D02F511EBF57E433",
    poolManager: "0x5eE9587Bf5f4ccceEEd87B0216a31EBb513fAC25",
    loanManager: "0xdC9b93A8A336fe5dc9DB97616eA2118000d70fc0", // OpenTermLoanManager
    // FixedTermLoanManager: 0x91582bDFEF0Bf36Fc326A4aB9b59aAcD61c105fF
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 17_877_843, // 2023-08-09
  },
  {
    name: "High Yield Corporate Loan USDC",
    pool: "0x6174A27160f4D7885Db4FFeD1C0b5fbD66c87F3a",
    poolManager: "0x81525e55ccfec06f11f1Fdeaf446652c4eC2064F",
    loanManager: "0x2638802a78D6a97d0041CC7B52fb9A80994424cd", // OpenTermLoanManager
    // FixedTermLoanManager: 0xEca9d2C5f81DD50DCe7493104467dC33362a436F
    loanAsset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    startBlock: 18_778_956, // 2023-12-13
  },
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
