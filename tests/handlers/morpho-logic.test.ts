// tests/handlers/morpho-logic.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  handleCreateMarket,
  handleAccrueInterest,
  type MorphoDb,
} from "../../src/handlers/morpho-logic.js";

// USDC address (stablecoin in our allowlist)
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
// WETH address (not a stablecoin)
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
// wstETH (collateral)
const WSTETH = "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0";
// Fake IRM address
const IRM = "0x870ac11d48b15db9a138cf899d20f13f79ba00bc";
// Fake oracle address
const ORACLE = "0x48f7e36eb6b826b2df4b2e630b62cd25e89e40e2";

// Fake bytes32 market IDs
const MARKET_ID_1 =
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef" as `0x${string}`;
const MARKET_ID_2 =
  "0xfedcba0987654321fedcba0987654321fedcba0987654321fedcba0987654321" as `0x${string}`;

function makeFakeDb() {
  const markets = new Map<string, any>();
  const snapshots: any[] = [];
  return {
    insertStablecoin: vi.fn(async () => {}),
    upsertMarket: vi.fn(async (row: any) => {
      markets.set(row.id, row);
    }),
    insertSnapshot: vi.fn(async (row: any) => {
      snapshots.push(row);
    }),
    getMarket: vi.fn(async (id: string) => markets.get(id)),
    readMarketState: vi.fn(async () => ({
      totalSupplyAssets: 100_000_000n * 10n ** 6n, // 100M USDC (6 decimals)
      totalBorrowAssets: 70_000_000n * 10n ** 6n, // 70M USDC
      fee: 0n,
    })),
    _state: { markets, snapshots },
  };
}

describe("handleCreateMarket", () => {
  it("saves a stablecoin-loan market with isStablecoin=true", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as unknown as MorphoDb, {
      id: MARKET_ID_1,
      marketParams: {
        loanToken: USDC as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 860000000000000000n, // 86%
      },
      blockNumber: 18883200n,
      blockTimestamp: 1706000000n,
    });

    expect(db.upsertMarket).toHaveBeenCalledOnce();
    const row = db._state.markets.values().next().value;
    expect(row.protocol).toBe("morpho-blue");
    expect(row.isStablecoin).toBe(true);
    expect(row.loanAsset).toBe(USDC);
    expect(row.collateralAsset).toBe(WSTETH.toLowerCase());
    expect(row.morphoMarketId).toBe(MARKET_ID_1.toLowerCase());
    expect(row.irm).toBe(IRM.toLowerCase());
    expect(row.lltv).toBe(860000000000000000n);
  });

  it("saves a non-stablecoin-loan market with isStablecoin=false", async () => {
    const db = makeFakeDb();
    await handleCreateMarket(db as unknown as MorphoDb, {
      id: MARKET_ID_2,
      marketParams: {
        loanToken: WETH as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 945000000000000000n,
      },
      blockNumber: 18883300n,
      blockTimestamp: 1706001000n,
    });

    expect(db.upsertMarket).toHaveBeenCalledOnce();
    const row = db._state.markets.values().next().value;
    expect(row.isStablecoin).toBe(false);
    expect(row.loanAsset).toBe(WETH);
  });
});

describe("handleAccrueInterest", () => {
  it("skips markets whose loan token is not a stablecoin", async () => {
    const db = makeFakeDb();
    // Create a non-stablecoin market first
    await handleCreateMarket(db as unknown as MorphoDb, {
      id: MARKET_ID_2,
      marketParams: {
        loanToken: WETH as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 945000000000000000n,
      },
      blockNumber: 18883300n,
      blockTimestamp: 1706001000n,
    });

    await handleAccrueInterest(db as unknown as MorphoDb, {
      id: MARKET_ID_2,
      prevBorrowRate: 3_000_000_000n,
      interest: 100n,
      feeShares: 0n,
      blockNumber: 19000100n,
      blockTimestamp: 1706100000n,
      txHash: "0xaaa" as `0x${string}`,
      logIndex: 3,
    });

    expect(db._state.snapshots).toHaveLength(0);
    expect(db.readMarketState).not.toHaveBeenCalled();
  });

  it("skips when totalSupplyAssets is zero (empty market)", async () => {
    const db = makeFakeDb();
    // Override readMarketState to return zero supply
    db.readMarketState = vi.fn(async () => ({
      totalSupplyAssets: 0n,
      totalBorrowAssets: 0n,
      fee: 0n,
    }));

    // Create stablecoin market
    await handleCreateMarket(db as unknown as MorphoDb, {
      id: MARKET_ID_1,
      marketParams: {
        loanToken: USDC as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 18883200n,
      blockTimestamp: 1706000000n,
    });

    await handleAccrueInterest(db as unknown as MorphoDb, {
      id: MARKET_ID_1,
      prevBorrowRate: 3_000_000_000n,
      interest: 0n,
      feeShares: 0n,
      blockNumber: 19000100n,
      blockTimestamp: 1706100000n,
      txHash: "0xbbb" as `0x${string}`,
      logIndex: 5,
    });

    expect(db.readMarketState).toHaveBeenCalled();
    expect(db._state.snapshots).toHaveLength(0);
  });

  it("writes a snapshot for an active stablecoin market", async () => {
    const db = makeFakeDb();

    // Create stablecoin market
    await handleCreateMarket(db as unknown as MorphoDb, {
      id: MARKET_ID_1,
      marketParams: {
        loanToken: USDC as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 18883200n,
      blockTimestamp: 1706000000n,
    });

    // prevBorrowRate ~ 3e9 (WAD-scaled per-second ≈ ~10% APY)
    const prevBorrowRate = 3_000_000_000n;

    await handleAccrueInterest(db as unknown as MorphoDb, {
      id: MARKET_ID_1,
      prevBorrowRate,
      interest: 1_000_000n,
      feeShares: 0n,
      blockNumber: 19000100n,
      blockTimestamp: 1706100000n,
      txHash: "0xccc" as `0x${string}`,
      logIndex: 10,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];
    expect(snap.protocol).toBe("morpho-blue");
    expect(snap.source).toBe("event");
    expect(snap.txHash).toBe("0xccc");
    expect(snap.logIndex).toBe(10);

    // Borrow APY: (1 + 3e9/1e18)^31536000 - 1 ≈ 9.94%
    expect(snap.borrowApy).toBeGreaterThan(0.09);
    expect(snap.borrowApy).toBeLessThan(0.11);

    // Supply APY = borrowApy * utilization * (1 - fee)
    // utilization = 70M / 100M = 0.7, fee = 0
    expect(snap.supplyApy).toBeGreaterThan(0.06);
    expect(snap.supplyApy).toBeLessThan(0.08);

    // Utilization = 0.7
    expect(snap.utilization).toBeCloseTo(0.7, 2);

    // Raw on-chain values stored
    expect(snap.totalSupplyAssets).toBe(100_000_000n * 10n ** 6n);
    expect(snap.totalBorrowAssets).toBe(70_000_000n * 10n ** 6n);
    expect(snap.fee).toBe(0n);
  });
});

describe("Morpho golden tx (real mainnet event)", () => {
  // Source: Etherscan, Morpho Blue AccrueInterest event for USDC/wstETH (86% LLTV) market
  // Block: 20000562, Tx: 0x7f5035f63430d5c5b0f3a6649a8458e33bdc65920fad555357e74bc2e4480fc6
  // Log index: 224, 2024-06-02T00:29:23Z
  // Market state at block from Morpho.market(id): totalSupplyAssets=46712821911419, totalBorrowAssets=42592284649031, fee=0
  // Market ID verified via keccak256(abi.encode(loanToken, collateralToken, oracle, irm, lltv))
  const REAL_MARKET_ID = "0xb323495f7e4148be5643a4ea4a8221eef163e4bccfdedc2a6f4696baacbc86cc" as `0x${string}`;

  it("reproduces the APY from a real AccrueInterest event", async () => {
    const db = makeFakeDb();
    db.readMarketState = vi.fn(async () => ({
      totalSupplyAssets: 46_712_821_911_419n, // ~46.71M USDC
      totalBorrowAssets: 42_592_284_649_031n, // ~42.59M USDC
      fee: 0n,
    }));

    await handleCreateMarket(db as unknown as MorphoDb, {
      id: REAL_MARKET_ID,
      marketParams: {
        loanToken: USDC as `0x${string}`,
        collateralToken: WSTETH as `0x${string}`,
        oracle: ORACLE as `0x${string}`,
        irm: IRM as `0x${string}`,
        lltv: 860000000000000000n,
      },
      blockNumber: 18883124n,
      blockTimestamp: 1706000000n,
    });

    await handleAccrueInterest(db as unknown as MorphoDb, {
      id: REAL_MARKET_ID,
      prevBorrowRate: 3_328_068_338n,
      interest: 2_126_197_438n,
      feeShares: 0n,
      blockNumber: 20000562n,
      blockTimestamp: 1717288163n,
      txHash: "0x7f5035f63430d5c5b0f3a6649a8458e33bdc65920fad555357e74bc2e4480fc6" as `0x${string}`,
      logIndex: 224,
    });

    expect(db._state.snapshots).toHaveLength(1);
    const snap = db._state.snapshots[0];

    // borrowApy = ((1 + 3328068338/1e18)^31536000) - 1 ≈ 11.07%
    expect(snap.borrowApy).toBeCloseTo(0.11066, 3);
    // utilization = 42592284649031 / 46712821911419 ≈ 91.18%
    expect(snap.utilization).toBeCloseTo(0.91179, 3);
    // supplyApy = borrowApy * utilization * (1 - 0) ≈ 10.09%
    expect(snap.supplyApy).toBeCloseTo(0.10090, 3);
  });
});
