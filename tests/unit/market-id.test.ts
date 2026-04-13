// tests/unit/market-id.test.ts
import { describe, it, expect } from "vitest";
import {
  aaveMarketId,
  morphoMarketId,
  mapleMarketId,
  snapshotId,
} from "../../src/lib/market-id.js";

describe("market-id builders", () => {
  it("aaveMarketId lowercases address", () => {
    expect(aaveMarketId("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe(
      "aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    );
  });

  it("morphoMarketId lowercases bytes32 id", () => {
    expect(
      morphoMarketId(
        "0xD0E50CDAC92FE7139439F620730487E6B5A7D5BB21F25D1EDD42ADB82FECC30D",
      ),
    ).toBe("morpho-blue:0xd0e50cdac92fe7139439f620730487e6b5a7d5bb21f25d1edd42adb82fecc30d");
  });

  it("mapleMarketId lowercases pool address", () => {
    expect(mapleMarketId("0xFFCafAE29A62E792e56BC69CbADea21cAd04cd3e")).toBe(
      "maple-v2:0xffcafae29a62e792e56bc69cbadea21cad04cd3e",
    );
  });

  it("snapshotId formats event and periodic variants", () => {
    expect(snapshotId("aave-v3:0xabc", 19000000n, 5)).toBe(
      "aave-v3:0xabc:19000000:5",
    );
    expect(snapshotId("maple-v2:0xdef", 19000050n, null)).toBe(
      "maple-v2:0xdef:19000050:periodic",
    );
  });
});
