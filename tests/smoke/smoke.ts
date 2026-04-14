// tests/smoke/smoke.ts
// Smoke test: run after `docker compose up` has been running for ≥ 30 minutes.
// Asserts at least one row per protocol, that live-window rows are recent,
// and that Maple has periodic snapshots.
//
// Usage:
//   DATABASE_URL=postgresql://ponder:ponder@localhost:5432/ponder npx tsx tests/smoke/smoke.ts

import postgres from "postgres";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://ponder:ponder@localhost:5432/ponder";

const FIFTEEN_MINUTES = 15 * 60;

async function main() {
  const sql = postgres(DATABASE_URL);

  const protocols = ["aave-v3", "morpho-blue", "maple-v2"] as const;
  const failures: string[] = [];

  for (const p of protocols) {
    // Total count across both sources.
    const countRows = await sql<
      { count: string }[]
    >`SELECT count(*)::text FROM apy_snapshot WHERE protocol = ${p}`;
    const count = Number(countRows[0]!.count);

    // Freshness check uses source='event' only, per spec Section 8.3.
    const eventRows = await sql<
      { latest: string | null }[]
    >`SELECT max(block_timestamp)::text AS latest
      FROM apy_snapshot WHERE protocol = ${p} AND source = 'event'`;
    const latestEvent = Number(eventRows[0]!.latest ?? 0);
    const lagSec = Math.floor(Date.now() / 1000) - latestEvent;

    if (count === 0) {
      failures.push(`${p}: no rows at all`);
    } else if (latestEvent === 0) {
      failures.push(`${p}: no source='event' rows (only periodic)`);
    } else if (lagSec > FIFTEEN_MINUTES) {
      failures.push(
        `${p}: latest event-source row is ${lagSec}s old (>${FIFTEEN_MINUTES}s threshold)`,
      );
    } else {
      console.log(`OK ${p}: ${count} rows, freshest event ${lagSec}s old`);
    }
  }

  const mapleRows = await sql<
    { count: string }[]
  >`SELECT count(*)::text FROM apy_snapshot WHERE protocol = 'maple-v2' AND source = 'periodic'`;
  if (Number(mapleRows[0]!.count) === 0) {
    failures.push("maple-v2: no periodic-source rows");
  } else {
    console.log(`OK maple-v2 periodic: ${mapleRows[0]!.count} rows`);
  }

  await sql.end();

  if (failures.length > 0) {
    console.error("\nSMOKE FAILURES:");
    for (const f of failures) console.error("  -", f);
    process.exit(1);
  }
  console.log("\nall smoke checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
