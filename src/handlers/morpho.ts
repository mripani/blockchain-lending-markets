// src/handlers/morpho.ts
// Binds Morpho Blue AccrueInterest to the pure logic layer.
// Auto-discovers markets on first AccrueInterest via idToMarketParams RPC,
// eliminating the need for a slow historical CreateMarket event scan.

import { ponder } from "ponder:registry";
import { market, apySnapshot } from "ponder:schema";
import { MorphoBlueAbi } from "../../abis/MorphoBlue.js";
import { MORPHO_BLUE } from "../../config/addresses.js";
import {
  handleCreateMarket,
  handleAccrueInterest,
  type MorphoDb,
} from "./morpho-logic.js";
import { withRetry } from "../lib/retry.js";

function makeDb(context: any): MorphoDb {
  return {
    insertStablecoin: async () => {},
    upsertMarket: async (row) => {
      await context.db.insert(market).values(row).onConflictDoNothing();
    },
    insertSnapshot: async (row) => {
      await context.db.insert(apySnapshot).values(row).onConflictDoNothing();
    },
    getMarket: async (id: string) => {
      return await context.db.find(market, { id });
    },
    readMarketState: async (id: `0x${string}`, blockNumber: bigint) => {
      const result = (await withRetry(() =>
        context.client.readContract({
          abi: MorphoBlueAbi,
          address: MORPHO_BLUE.SINGLETON,
          functionName: "market",
          args: [id],
          blockNumber,
        }),
      )) as readonly [bigint, bigint, bigint, bigint, bigint, bigint];
      return {
        totalSupplyAssets: result[0],
        totalBorrowAssets: result[2],
        fee: result[5],
      };
    },
  };
}

// Auto-discover a market's params via RPC if we haven't seen it before.
async function ensureMarketExists(
  db: MorphoDb,
  context: any,
  marketId: `0x${string}`,
  blockNumber: bigint,
  blockTimestamp: bigint,
): Promise<void> {
  const existing = await db.getMarket(`morpho-blue:${marketId.toLowerCase()}`);
  if (existing) return;

  // First time seeing this market — read params from contract.
  const params = (await withRetry(() =>
    context.client.readContract({
      abi: MorphoBlueAbi,
      address: MORPHO_BLUE.SINGLETON,
      functionName: "idToMarketParams",
      args: [marketId],
      blockNumber,
    }),
  )) as readonly [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`, bigint];

  await handleCreateMarket(db, {
    id: marketId,
    marketParams: {
      loanToken: params[0],
      collateralToken: params[1],
      oracle: params[2],
      irm: params[3],
      lltv: params[4],
    },
    blockNumber,
    blockTimestamp,
  });
}

// Keep CreateMarket handler for any new markets created in the live window.
ponder.on("MorphoBlueDiscovery:CreateMarket", async ({ event, context }) => {
  await handleCreateMarket(makeDb(context), {
    id: event.args.id,
    marketParams: event.args.marketParams,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MorphoBlue:AccrueInterest", async ({ event, context }) => {
  const db = makeDb(context);

  // Auto-discover market on first encounter (avoids slow historical scan).
  await ensureMarketExists(
    db,
    context,
    event.args.id,
    event.block.number,
    event.block.timestamp,
  );

  await handleAccrueInterest(db, {
    id: event.args.id,
    prevBorrowRate: event.args.prevBorrowRate,
    interest: event.args.interest,
    feeShares: event.args.feeShares,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
    txHash: event.transaction.hash,
    logIndex: event.log.logIndex,
  });
});
