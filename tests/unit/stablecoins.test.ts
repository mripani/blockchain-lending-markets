// tests/unit/stablecoins.test.ts
import { describe, it, expect } from "vitest";
import { STABLECOINS, isStablecoin, stablecoinByAddress } from "../../config/stablecoins.js";

describe("stablecoins", () => {
  it("contains all nine stablecoins from the spec", () => {
    const symbols = STABLECOINS.map((s) => s.symbol);
    expect(symbols).toEqual(
      expect.arrayContaining([
        "USDC", "USDT", "DAI", "USDS", "FRAX", "LUSD", "GHO", "crvUSD", "PYUSD",
      ]),
    );
    expect(symbols).toHaveLength(9);
  });

  it("addresses are lowercased for comparisons", () => {
    for (const s of STABLECOINS) {
      expect(s.address).toBe(s.address.toLowerCase());
    }
  });

  it("isStablecoin matches regardless of case", () => {
    expect(isStablecoin("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe(true);
    expect(isStablecoin("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe(true);
    expect(isStablecoin("0x0000000000000000000000000000000000000000")).toBe(false);
  });

  it("stablecoinByAddress returns the entry", () => {
    const entry = stablecoinByAddress("0xdAC17F958D2ee523a2206206994597C13D831ec7");
    expect(entry?.symbol).toBe("USDT");
  });
});
