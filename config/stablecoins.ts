// config/stablecoins.ts
// Allowlist of stablecoins tracked by the indexer. Addresses lowercased
// for case-insensitive comparison (Ethereum addresses are case-insensitive
// except when using EIP-55 checksums).

export type Stablecoin = {
  address: `0x${string}`;
  symbol: string;
  decimals: number;
};

export const STABLECOINS: readonly Stablecoin[] = [
  { address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC", decimals: 6 },
  { address: "0xdac17f958d2ee523a2206206994597c13d831ec7", symbol: "USDT", decimals: 6 },
  { address: "0x6b175474e89094c44da98b954eedeac495271d0f", symbol: "DAI", decimals: 18 },
  { address: "0xdc035d45d973e3ec169d2276ddab16f1e407384f", symbol: "USDS", decimals: 18 },
  { address: "0x853d955acef822db058eb8505911ed77f175b99e", symbol: "FRAX", decimals: 18 },
  { address: "0x5f98805a4e8be255a32880fdec7f6728c6568ba0", symbol: "LUSD", decimals: 18 },
  { address: "0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f", symbol: "GHO", decimals: 18 },
  { address: "0xf939e0a03fb07f59a73314e73794be0e57ac1b4e", symbol: "crvUSD", decimals: 18 },
  { address: "0x6c3ea9036406852006290770bedfcaba0e23a0e8", symbol: "PYUSD", decimals: 6 },
] as const;

const BY_ADDRESS = new Map(STABLECOINS.map((s) => [s.address, s]));

export function isStablecoin(address: string): boolean {
  return BY_ADDRESS.has(address.toLowerCase() as `0x${string}`);
}

export function stablecoinByAddress(address: string): Stablecoin | undefined {
  return BY_ADDRESS.get(address.toLowerCase() as `0x${string}`);
}
