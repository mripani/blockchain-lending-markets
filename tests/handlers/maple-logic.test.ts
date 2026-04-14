// tests/handlers/maple-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  seedMaplePools,
  handleMapleSnapshot,
  type MapleDb,
} from "../../src/handlers/maple-logic.js";
import type { MaplePool } from "../../config/maple-pools.js";

// USDC address (stablecoin in our allowlist)
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as `0x${string}`;

const POOL_1: MaplePool = {
  name: "Cash Management USDC",
  pool: "0x0000000000000000000000000000000000000001" as `0x${string}`,
  poolManager: "0x0000000000000000000000000000000000000002" as `0x${string}`,
  loanManager: "0x0000000000000000000000000000000000000003" as `0x${string}`,
  loanAsset: USDC,
  startBlock: 18_000_000,
};

const POOL_2: MaplePool = {
  name: "Blue Chip Secured USDC",
  pool: "0x0000000000000000000000000000000000000004" as `0x${string}`,
  poolManager: "0x0000000000000000000000000000000000000005" as `0x${string}`,
  loanManager: "0x0000000000000000000000000000000000000006" as `0x${string}`,
  loanAsset: USDC,
  startBlock: 18_200_000,
};

function makeFakeDb(overrides?: {
  readPoolState?: MapleDb["readPoolState"];
  getLastPoolState?: MapleDb["getLastPoolState"];
}) {
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  const poolStates = new Map<string, any>();
  return {
    insertStablecoin: vi.fn(async () => {}),
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    readPoolState: overrides?.readPoolState ?? vi.fn(async () => ({
      totalAssets: 100_000_000n * 10n ** 6n,  // 100M USDC
      totalSupply: 95_000_000n * 10n ** 18n,  // 95M shares (WAD-scaled)
      issuanceRate: 3_170_979_198_376n,       // ~10% APY worth of WAD-scaled rate
    })),
    getLastPoolState: overrides?.getLastPoolState ?? vi.fn(async () => null),
    recordPoolState: vi.fn(async (marketId: string, ts: bigint, sp: number) => {
      poolStates.set(marketId, { lastBlockTimestamp: ts, lastSharePrice: sp });
    }),
    _state: { markets, snapshots, poolStates },
  };
}

describe("seedMaplePools", () => {
  it("creates a market row for each pool", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as unknown as MapleDb, [POOL_1, POOL_2], {
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });

    expect(db.upsertMarket).toHaveBeenCalledTimes(2);
    expect(db._state.markets.size).toBe(2);

    const m1 = db._state.markets.get("maple-v2:0x0000000000000000000000000000000000000001");
    expect(m1).toBeDefined();
    expect(m1.protocol).toBe("maple-v2");
    expect(m1.maplePool).toBe(POOL_1.pool);
    expect(m1.loanAsset).toBe(USDC);
    expect(m1.isStablecoin).toBe(true);
    expect(m1.aaveReserve).toBeNull();
    expect(m1.morphoMarketId).toBeNull();

    const m2 = db._state.markets.get("maple-v2:0x0000000000000000000000000000000000000004");
    expect(m2).toBeDefined();
    expect(m2.protocol).toBe("maple-v2");
  });
});

describe("handleMapleSnapshot", () => {
  it("writes a periodic snapshot with no prior pool state (no realized APY)", async () => {
    const db = makeFakeDb();
    // Seed the market first
    await seedMaplePools(db as unknown as MapleDb, [POOL_1], {
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });

    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.protocol).toBe("maple-v2");
    expect(snap.source).toBe("periodic");
    expect(snap.borrowApy).toBeNull(); // Maple is lender-only
    expect(snap.supplyApy).toBeGreaterThan(0); // projected APY
    expect(snap.supplyApyRealized).toBeNull(); // no prior state
    expect(snap.sharePrice).toBeGreaterThan(0);
    expect(snap.issuanceRate).toBe(3_170_979_198_376n);
    expect(snap.txHash).toBeNull();
    expect(snap.logIndex).toBeNull();
    expect(snap.id).toContain(":periodic");

    // recordPoolState should be called
    expect(db.recordPoolState).toHaveBeenCalledOnce();
  });

  it("computes realized APY from prior pool state", async () => {
    // Prior state: 1 hour ago, share price = 1.04 (totalAssets/totalSupply)
    const priorSharePrice = 1.04;
    const priorTimestamp = 1700000000n;
    const db = makeFakeDb({
      getLastPoolState: vi.fn(async () => ({
        lastBlockTimestamp: priorTimestamp,
        lastSharePrice: priorSharePrice,
      })),
    });

    await seedMaplePools(db as unknown as MapleDb, [POOL_1], {
      blockNumber: 19000000n,
      blockTimestamp: priorTimestamp,
    });

    // Current sharePrice = 100M*1e6 / (95M*1e18) ≈ 1.05263...
    // but we compute it as Number(totalAssets)/Number(totalSupply) with WAD normalization
    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 19000100n,
      blockTimestamp: 1700003600n, // 1 hour later
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.supplyApyRealized).not.toBeNull();
    // Realized APY should be a number (positive or negative depending on price change)
    expect(typeof snap.supplyApyRealized).toBe("number");
  });

  it("writes an event-sourced snapshot with tx metadata", async () => {
    const db = makeFakeDb();
    await seedMaplePools(db as unknown as MapleDb, [POOL_1], {
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });

    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 19000200n,
      blockTimestamp: 1700002400n,
      source: "event",
      txHash: "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890" as `0x${string}`,
      logIndex: 42,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.source).toBe("event");
    expect(snap.txHash).toBe("0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890");
    expect(snap.logIndex).toBe(42);
    expect(snap.id).toContain(":42");
    expect(snap.id).not.toContain(":periodic");
  });

  it("skips unknown pool (market not in DB)", async () => {
    const db = makeFakeDb();
    // Do NOT seed any markets

    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(0);
    expect(db.readPoolState).not.toHaveBeenCalled();
  });

  it("handles zero totalSupply gracefully (no division by zero)", async () => {
    const db = makeFakeDb({
      readPoolState: vi.fn(async () => ({
        totalAssets: 0n,
        totalSupply: 0n,
        issuanceRate: 0n,
      })),
    });

    await seedMaplePools(db as unknown as MapleDb, [POOL_1], {
      blockNumber: 19000000n,
      blockTimestamp: 1700000000n,
    });

    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 19000100n,
      blockTimestamp: 1700001200n,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    // sharePrice should be 0 when totalSupply is 0
    expect(snap.sharePrice).toBe(0);
    // projected APY is 0 (totalAssets is 0)
    expect(snap.supplyApy).toBe(0);
    // realized APY is null (sharePrice is 0 -> pricePrev <= 0)
    expect(snap.supplyApyRealized).toBeNull();
  });
});

describe("Maple golden block (real mainnet pool state)", () => {
  // TODO: fill with verified mainnet pool state from Etherscan / Maple subgraph.
  // Placeholder uses realistic Maple "Cash Management USDC" pool values.
  // A typical Cash Management pool has:
  //   totalAssets ≈ 50M USDC (6 decimals → 50_000_000_000_000)
  //   totalSupply ≈ 48.5M shares (18 decimals → 48_500_000n * 10n**18n)
  //   issuanceRate ≈ 1_585_489_599_188 (WAD-scaled per-second, ≈ 5% APY)
  // Prior state: 24 hours earlier, sharePrice = 1.030928 (USDC per share)
  // Block: 21500000 (placeholder)
  it("reproduces the APY from a real pool state snapshot", async () => {
    const totalAssets = 50_000_000_000_000n;           // 50M USDC (6 decimals)
    const totalSupply = 48_500_000n * 10n ** 18n;      // 48.5M shares (WAD)
    // issuanceRate = assets accrued per second (raw units, not WAD-scaled rate)
    // For 5% APY on 50M USDC: 50e12 * 0.05 / 31_536_000 ≈ 79_274
    const issuanceRate = 79_274n;                      // ≈ 5% APY

    // sharePrice = totalAssets * WAD / totalSupply
    // = 50e12 * 1e18 / 48.5e24 ≈ 1.030928...
    const expectedSharePrice = Number(totalAssets) * 1e18 / Number(totalSupply);

    // Prior state: 24 hours ago, slightly lower share price
    const priorTimestamp = 1734000000n;
    const currentTimestamp = 1734086400n; // +86400 seconds (24h)
    // For 5% realized APY over 24h: ratio = (1.05)^(1/365) ≈ 1.0001336
    // So priorSharePrice = currentSharePrice / 1.0001336
    const priorSharePrice = expectedSharePrice / 1.0001336;

    const db = makeFakeDb({
      readPoolState: vi.fn(async () => ({
        totalAssets,
        totalSupply,
        issuanceRate,
      })),
      getLastPoolState: vi.fn(async () => ({
        lastBlockTimestamp: priorTimestamp,
        lastSharePrice: priorSharePrice,
      })),
    });

    await seedMaplePools(db as unknown as MapleDb, [POOL_1], {
      blockNumber: 21500000n,
      blockTimestamp: priorTimestamp,
    });

    await handleMapleSnapshot(db as unknown as MapleDb, {
      pool: POOL_1,
      blockNumber: 21500700n,
      blockTimestamp: currentTimestamp,
      source: "periodic",
      txHash: null,
      logIndex: null,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];

    // Projected APY: issuanceRate * SECONDS_PER_YEAR / totalAssets
    // = 79_274 * 31_536_000 / 50_000_000_000_000 ≈ 0.05 (5%)
    expect(snap.supplyApy).toBeCloseTo(0.05, 2);

    // Share price should match our computed value
    expect(snap.sharePrice).toBeCloseTo(expectedSharePrice, 4);

    // Realized APY should be in the same ballpark (~5%)
    expect(snap.supplyApyRealized).not.toBeNull();
    expect(snap.supplyApyRealized).toBeGreaterThan(0.04);
    expect(snap.supplyApyRealized).toBeLessThan(0.06);

    // Maple-specific fields
    expect(snap.borrowApy).toBeNull();
    expect(snap.issuanceRate).toBe(issuanceRate);
    expect(snap.totalSupplyAssets).toBe(totalAssets);
  });
});
