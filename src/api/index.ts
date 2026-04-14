// src/api/index.ts
// Ponder auto-mounts this Hono app. `/status` and `/graphql` are provided
// by Ponder itself; we add `/health` as a simple operator-facing wrapper
// over `/status`.

import { Hono } from "hono";

const app = new Hono();

app.get("/health", async (c) => {
  try {
    // Ponder's built-in /status endpoint returns per-chain block + ready info.
    // Shape (as of Ponder 0.8): { mainnet: { id, block: {number, timestamp}, ready } }
    const res = await fetch("http://localhost:42069/status");
    if (!res.ok) {
      return c.json({ ok: false, reason: "status_fetch_failed" }, 503);
    }
    const status = (await res.json()) as Record<
      string,
      { block?: { number?: number; timestamp?: number }; ready?: boolean }
    >;
    const chain = status.mainnet ?? Object.values(status)[0];
    return c.json({
      ok: Boolean(chain?.ready),
      last_indexed_block: chain?.block?.number ?? null,
      last_indexed_timestamp: chain?.block?.timestamp ?? null,
    });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 500);
  }
});

export default app;
