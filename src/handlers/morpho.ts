// src/handlers/morpho.ts
// Binds Morpho Blue CreateMarket + AccrueInterest to the pure logic layer.
// Ponder invokes this module by side-effect import from src/index.ts.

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
    // insertStablecoin is a no-op — AAVE setup handler seeds stablecoins.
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
      const result = await withRetry(() =>
        context.client.readContract({
          abi: MorphoBlueAbi,
          address: MORPHO_BLUE.SINGLETON,
          functionName: "market",
          args: [id],
          blockNumber,
        }),
      ) as readonly [bigint, bigint, bigint, bigint, bigint, bigint];
      return {
        totalSupplyAssets: result[0],
        totalBorrowAssets: result[2],
        fee: result[5],
      };
    },
  };
}

ponder.on("MorphoBlueDiscovery:CreateMarket", async ({ event, context }) => {
  await handleCreateMarket(makeDb(context), {
    id: event.args.id,
    marketParams: event.args.marketParams,
    blockNumber: event.block.number,
    blockTimestamp: event.block.timestamp,
  });
});

ponder.on("MorphoBlue:AccrueInterest", async ({ event, context }) => {
  await handleAccrueInterest(makeDb(context), {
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
