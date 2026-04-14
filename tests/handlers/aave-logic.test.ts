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
  // Source: Etherscan, AAVE v3 Pool ReserveDataUpdated event for USDC
  // Block: 21020199, Tx: 0x7b3ca6d16d9d2c39a6aea057ea75da959e2f40afda9bb6321320e5a55597551e
  // Log index: 147, 2024-10-22T09:23:23Z
  it("reproduces the APY from a real ReserveDataUpdated event", async () => {
    const db = makeFakeDb();
    await seedAaveReserves(
      db as any,
      [{ symbol: "USDC", tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }],
      { blockNumber: 21020199n, blockTimestamp: 1729589003n },
    );
    await handleReserveDataUpdated(db as any, {
      reserve: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      liquidityRate: 45343044186027030007860924n,
      variableBorrowRate: 54880936455839667218648010n,
      blockNumber: 21020199n,
      blockTimestamp: 1729589003n,
      txHash: "0x7b3ca6d16d9d2c39a6aea057ea75da959e2f40afda9bb6321320e5a55597551e" as `0x${string}`,
      logIndex: 147,
    });
    const snap = db._state.snapshots[0];
    // Expected APYs: supplyApy ≈ 4.639%, borrowApy ≈ 5.641%
    // Computed via ((1 + rate/1e27/31536000)^31536000) - 1
    expect(snap.supplyApy).toBeCloseTo(0.046387, 4);
    expect(snap.borrowApy).toBeCloseTo(0.056415, 4);
  });
});
