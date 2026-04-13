// config/addresses.ts
// Hardcoded contract addresses for Ethereum mainnet (chain_id = 1).
// Sourced from each protocol's official docs and verified on Etherscan.

export const CHAIN_ID = 1;

export const AAVE_V3 = {
  POOL: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
  POOL_DATA_PROVIDER: "0x41393e5e337606dc3821075Af65AeE84D7688CBD",
} as const;

export const MORPHO_BLUE = {
  SINGLETON: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
} as const;

export const MAPLE = {
  GLOBALS: "0x804a6F5F667170F545Bf14e5DDB48C70B788390C",
} as const;
