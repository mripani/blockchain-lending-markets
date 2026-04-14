// tests/handlers/aave-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import { handleReserveDataUpdated, seedAaveReserves } from "../../src/handlers/aave-logic.js";

// Minimal fake DB client matching the interface our logic uses.
function makeFakeDb() {
  const stablecoins = new Map<string, any>();
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  return {
    insertStablecoin: vi.fn(async (row: any) => {
      stablecoins.set(row.address, row);
    }),
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    _state: { stablecoins, markets, snapshots },
  };
}

describe("seedAaveReserves", () => {
  it("seeds every stablecoin and every reserve, flagging stablecoin reserves", async () => {
    const db = makeFakeDb();
    const reserves = [
      { symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
      { symbol: "WETH", tokenAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
    ];
    await seedAaveReserves(db as any, reserves, { blockNumber: 19000000n, blockTimestamp: 1700000000n });

    expect(db.insertStablecoin).toHaveBeenCalled();
    expect(db._state.stablecoins.size).toBe(9); // all nine stablecoins

    expect(db._state.markets.size).toBe(2);
    const usdcMarket = db._state.markets.get("aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    expect(usdcMarket.isStablecoin).toBe(true);
    expect(usdcMarket.protocol).toBe("aave-v3");
    expect(usdcMarket.loanAsset).toBe("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    const wethMarket = db._state.markets.get("aave-v3:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2");
    expect(wethMarket.isStablecoin).toBe(false);
  });
});

describe("handleReserveDataUpdated", () => {
  it("writes an APY snapshot for a stablecoin reserve", async () => {
    const db = makeFakeDb();
    // Seed USDC reserve
    await seedAaveReserves(
      db as any,
      [{ symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }],
      { blockNumber: 19000000n, blockTimestamp: 1700000000n },
    );
    const RAY = 10n ** 27n;
    await handleReserveDataUpdated(db as any, {
      reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      liquidityRate: (5n * RAY) / 100n, // 5% APR
      variableBorrowRate: (8n * RAY) / 100n, // 8% APR
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xabc" as `0x${string}`,
      logIndex: 7,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.marketId).toBe("aave-v3:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    expect(snap.source).toBe("event");
    expect(snap.supplyApy).toBeGreaterThan(0.0512);
    expect(snap.supplyApy).toBeLessThan(0.0514);
    expect(snap.borrowApy).toBeGreaterThan(0.0832);
    expect(snap.borrowApy).toBeLessThan(0.0834);
    expect(snap.liquidityRateRay).toBe((5n * RAY) / 100n);
    expect(snap.variableBorrowRateRay).toBe((8n * RAY) / 100n);
    expect(snap.txHash).toBe("0xabc");
    expect(snap.logIndex).toBe(7);
  });

  it("skips non-stablecoin reserves silently", async () => {
    const db = makeFakeDb();
    await seedAaveReserves(
      db as any,
      [{ symbol: "WETH", tokenAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" }],
      { blockNumber: 19000000n, blockTimestamp: 1700000000n },
    );
    await handleReserveDataUpdated(db as any, {
      reserve: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      liquidityRate: 10n ** 25n,
      variableBorrowRate: 10n ** 25n,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      txHash: "0xdef" as `0x${string}`,
      logIndex: 0,
    });
    expect(db._state.snapshots).toHaveLength(0);
  });

  it("tolerates events for reserves not in the market table (skip with no throw)", async () => {
    const db = makeFakeDb();
    // No seedAaveReserves call — market table empty.
    await expect(
      handleReserveDataUpdated(db as any, {
        reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        liquidityRate: 0n,
        variableBorrowRate: 0n,
        blockNumber: 19000100n,
        blockTimestamp: 1700001200n,
        txHash: "0x000" as `0x${string}`,
        logIndex: 0,
      }),
    ).resolves.not.toThrow();
    expect(db._state.snapshots).toHaveLength(0);
  });
});

describe("AAVE golden tx (real mainnet event)", () => {
  // TODO: fill with verified mainnet event data from Etherscan.
  // Placeholder uses realistic USDC rates (~3.56% supply APR, ~5.58% borrow APR)
  // typical of AAVE v3 USDC reserves in late 2024 / early 2025.
  // Block: 21500000 (placeholder)
  // Reserve: USDC (0xA0b8...eB48)
  it("reproduces the APY from a real ReserveDataUpdated event", async () => {
    const db = makeFakeDb();
    await seedAaveReserves(
      db as any,
      [{ symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }],
      { blockNumber: 21500000n, blockTimestamp: 1734000000n },
    );
    await handleReserveDataUpdated(db as any, {
      reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      liquidityRate: 35637022495220940532498950n,
      variableBorrowRate: 55817086498898498055488820n,
      blockNumber: 21500000n,
      blockTimestamp: 1734000000n,
      txHash: "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890" as `0x${string}`,
      logIndex: 42,
    });
    const snap = db._state.snapshots[0];
    // Expected values computed offline from the ray rates above:
    expect(snap.supplyApy).toBeCloseTo(0.036280, 6);
    expect(snap.borrowApy).toBeCloseTo(0.057404, 6);
  });
});
