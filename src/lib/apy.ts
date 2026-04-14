// src/lib/apy.ts
// Pure APY math for AAVE v3, Morpho Blue, and Maple v2.
// All functions take on-chain raw values and return decimal APY
// (0.05 = 5%). Uses Number for the final compounding step because
// APY values fit comfortably in double precision and JS lacks
// native bigint exponentiation over fractional exponents.

export const SECONDS_PER_YEAR = 31_536_000;
const RAY = 10n ** 27n;
const WAD = 10n ** 18n;

/**
 * AAVE v3 liquidityRate / variableBorrowRate are per-year LINEAR rates
 * scaled by RAY (1e27). Protocol compounds per-second:
 *   APY = (1 + (rateRay / RAY) / SECONDS_PER_YEAR)^SECONDS_PER_YEAR - 1
 */
export function aaveApyFromRay(rateRay: bigint): number {
  if (rateRay === 0n) return 0;
  // Convert to per-year linear rate as a float (safe: rateRay/RAY is small).
  const rPerYear = Number(rateRay) / Number(RAY);
  const x = rPerYear / SECONDS_PER_YEAR;
  return Math.pow(1 + x, SECONDS_PER_YEAR) - 1;
}

/**
 * Morpho Blue's IRM returns a per-second rate scaled by WAD (1e18).
 * Per-second compounding over a year:
 *   APY = (1 + rateWad/WAD)^SECONDS_PER_YEAR - 1
 */
export function morphoBorrowApy(rateWad: bigint): number {
  if (rateWad === 0n) return 0;
  const rPerSecond = Number(rateWad) / Number(WAD);
  return Math.pow(1 + rPerSecond, SECONDS_PER_YEAR) - 1;
}

/**
 * Morpho Blue supply APY derived from borrow APY, utilization, and fee,
 * all as decimal floats in [0, 1]:
 *   supplyApy = borrowApy * utilization * (1 - fee)
 */
export function morphoSupplyApy(
  borrowApy: number,
  utilization: number,
  fee: number,
): number {
  return borrowApy * utilization * (1 - fee);
}

/**
 * Maple projected supply APY from LoanManager.issuanceRate (per-second
 * interest accrual, WAD-scaled assets per second) and Pool.totalAssets.
 *   projectedApy = (issuanceRate * SECONDS_PER_YEAR) / totalAssets
 */
export function mapleProjectedApy(
  issuanceRate: bigint,
  totalAssets: bigint,
): number {
  if (totalAssets === 0n) return 0;
  const numerator = Number(issuanceRate) * SECONDS_PER_YEAR;
  const denominator = Number(totalAssets);
  return numerator / denominator;
}

/**
 * Maple realized supply APY from consecutive share-price observations.
 * Returns null if no meaningful time has elapsed.
 *   realizedApy = (price_now / price_prev)^(SECONDS_PER_YEAR / elapsed) - 1
 */
export function mapleRealizedApy(
  pricePrev: number,
  priceNow: number,
  elapsedSeconds: number,
): number | null {
  if (elapsedSeconds <= 0) return null;
  if (pricePrev <= 0) return null;
  const ratio = priceNow / pricePrev;
  return Math.pow(ratio, SECONDS_PER_YEAR / elapsedSeconds) - 1;
}
