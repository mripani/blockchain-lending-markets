// tests/unit/apy.test.ts
import { describe, it, expect } from "vitest";
import {
  aaveApyFromRay,
  morphoBorrowApy,
  morphoSupplyApy,
  mapleProjectedApy,
  mapleRealizedApy,
} from "../../src/lib/apy.js";

const SECONDS_PER_YEAR = 31_536_000;
const RAY = 10n ** 27n;

describe("aaveApyFromRay", () => {
  // AAVE v3's liquidityRate / variableBorrowRate is the ANNUAL rate in RAY.
  // For 5% APR: the on-chain value is 0.05 * 1e27 = 5e25.
  // Verified against AAVE v3 MathUtils.sol, which divides by SECONDS_PER_YEAR
  // only when applying interest over a time delta.

  it("returns 0 for a zero rate", () => {
    expect(aaveApyFromRay(0n)).toBe(0);
  });

  it("converts a 5% annual ray rate to compounded APY", () => {
    const rateRay = (5n * RAY) / 100n; // 0.05 * 1e27
    const apy = aaveApyFromRay(rateRay);
    // Per-second compounded: (1 + 0.05/N)^N - 1 ≈ 0.05127 for N = SECONDS_PER_YEAR
    expect(apy).toBeGreaterThan(0.0512);
    expect(apy).toBeLessThan(0.0514);
  });

  it("handles a 100% annual rate (RAY itself) without overflow", () => {
    // 100% APR → (1 + 1/N)^N - 1 ≈ e - 1 ≈ 1.71828
    const rateRay = RAY;
    const apy = aaveApyFromRay(rateRay);
    expect(apy).toBeGreaterThan(1.71);
    expect(apy).toBeLessThan(1.72);
  });
});

describe("morphoBorrowApy", () => {
  it("returns 0 for a zero rate", () => {
    expect(morphoBorrowApy(0n)).toBe(0);
  });

  it("annualizes a per-second WAD-scaled rate with continuous compounding", () => {
    // 5% per-year → per-second = 0.05 / SECONDS_PER_YEAR, WAD-scaled
    const WAD = 10n ** 18n;
    const perSecond = (5n * WAD) / (100n * BigInt(SECONDS_PER_YEAR));
    const apy = morphoBorrowApy(perSecond);
    // Morpho uses (1 + r)^N - 1 with r already per-second compounded
    expect(apy).toBeGreaterThan(0.0512);
    expect(apy).toBeLessThan(0.0514);
  });
});

describe("morphoSupplyApy", () => {
  it("derives supply from borrow via utilization and fee", () => {
    // borrowApy = 10%, utilization = 50%, fee = 10% → supply = 10% * 0.5 * 0.9 = 4.5%
    const supply = morphoSupplyApy(0.10, 0.50, 0.10);
    expect(supply).toBeCloseTo(0.045, 10);
  });

  it("returns 0 when utilization is 0", () => {
    expect(morphoSupplyApy(0.10, 0.0, 0.0)).toBe(0);
  });
});

describe("mapleProjectedApy", () => {
  it("returns 0 when totalAssets is 0", () => {
    expect(mapleProjectedApy(1000n, 0n)).toBe(0);
  });

  it("annualizes issuanceRate / totalAssets", () => {
    // issuanceRate = 1e18 per second (large for illustration),
    // totalAssets = 1e18 * SECONDS_PER_YEAR → annualRate = 1.0 (100% APY)
    const totalAssets = BigInt(SECONDS_PER_YEAR) * 10n ** 18n;
    const issuanceRate = 10n ** 18n;
    expect(mapleProjectedApy(issuanceRate, totalAssets)).toBeCloseTo(1.0, 6);
  });
});

describe("mapleRealizedApy", () => {
  it("annualizes share-price delta over elapsed seconds", () => {
    // Share price grows 1% in 30 days → annualized ~12.7% APY
    const thirtyDays = 30 * 24 * 3600;
    const apy = mapleRealizedApy(1.0, 1.01, thirtyDays);
    // (1.01)^(365/30) - 1 ≈ 0.1295
    expect(apy).toBeGreaterThan(0.12);
    expect(apy).toBeLessThan(0.14);
  });

  it("returns null when elapsedSeconds is non-positive", () => {
    expect(mapleRealizedApy(1.0, 1.01, 0)).toBeNull();
    expect(mapleRealizedApy(1.0, 1.01, -10)).toBeNull();
  });
});

describe("golden values (synthetic, formula-drift regression)", () => {
  // The expected values below were computed by hand from the formulas
  // in Section 4 of the spec and the exact inputs shown. If these fail,
  // the spec formula changed OR the implementation drifted — investigate
  // before updating the expectations. These tests do NOT catch on-chain
  // encoding mistakes (ray vs WAD, Maple scaling) — the per-protocol
  // handler chunks add real-tx golden tests that do.

  it("AAVE: 1% annual rate in RAY compounds to ~1.005% APY", () => {
    // AAVE stores the annual rate scaled by RAY. 1% = 0.01 * 1e27 = 1e25.
    const rateRay = RAY / 100n;
    const apy = aaveApyFromRay(rateRay);
    expect(apy).toBeGreaterThan(0.01000);
    expect(apy).toBeLessThan(0.01006);
  });

  it("Morpho: supplyApy = borrowApy * util * (1 - fee) composes correctly", () => {
    const borrowApy = morphoBorrowApy(3_022_265_994n); // ~10% APY in per-second WAD
    const supplyApy = morphoSupplyApy(borrowApy, 0.8, 0.05);
    expect(borrowApy).toBeGreaterThan(0.099);
    expect(borrowApy).toBeLessThan(0.101);
    // 0.10 * 0.8 * 0.95 = 0.076
    expect(supplyApy).toBeGreaterThan(0.0755);
    expect(supplyApy).toBeLessThan(0.0765);
  });

  it("Maple: projectedApy annualizes issuanceRate / totalAssets (scale-agnostic)", () => {
    // Scale-agnostic: issuance_rate units and totalAssets units must match;
    // the function is dimensionless. Handlers (Chunk 5) must pass both
    // in the same scale.
    const issuanceRate = 10n ** 18n;
    const totalAssets = BigInt(SECONDS_PER_YEAR) * 10n ** 18n;
    expect(mapleProjectedApy(issuanceRate, totalAssets)).toBeCloseTo(1.0, 6);
  });
});
