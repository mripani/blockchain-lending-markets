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
