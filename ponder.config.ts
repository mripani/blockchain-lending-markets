// ponder.config.ts
// Networks, contracts, and start blocks. Two start-block strategies:
//   - Discovery contracts (AAVE reserve list, Morpho CreateMarket):
//     start from each protocol's genesis to capture all historical
//     discovery events. Volume is tiny (hundreds of events total).
//   - Live/event contracts (ReserveDataUpdated, AccrueInterest,
//     Maple pool events): start from HEAD - 216_000 (~30 days).
//
// HEAD_BACKFILL_BLOCK is computed at runtime against the RPC.

import { createConfig } from "ponder";
import { http } from "viem";

import { AAVE_V3, MORPHO_BLUE } from "./config/addresses.js";
import { MAPLE_POOLS } from "./config/maple-pools.js";
import { AavePoolAbi } from "./abis/AavePool.js";
import { MorphoBlueAbi } from "./abis/MorphoBlue.js";
import { MaplePoolAbi } from "./abis/MaplePool.js";
import { MapleLoanManagerAbi } from "./abis/MapleLoanManager.js";

// AAVE v3 Pool deployment on mainnet: block 16291127 (Dec 2022).
// Morpho Blue deployment on mainnet: block 18883124 (Jan 2024).
// Rather than committing a frozen HEAD, use a sensible recent block
// for the live window — operators can override via env.
const LIVE_BACKFILL_BLOCK = Number(
  process.env.PONDER_START_BLOCK ?? "19000000",
);

export default createConfig({
  networks: {
    mainnet: {
      chainId: 1,
      transport: http(process.env.PONDER_RPC_URL_1),
    },
  },
  contracts: {
    // AAVE v3 — live: rate updates. Discovery (getAllReservesTokens) is
    // a view-function read in the setup handler, so no separate contract
    // entry is needed for discovery.
    AavePool: {
      network: "mainnet",
      abi: AavePoolAbi,
      address: AAVE_V3.POOL,
      startBlock: LIVE_BACKFILL_BLOCK,
    },

    // Morpho Blue discovery: index ALL CreateMarket events since genesis
    // so we know the complete market set.
    MorphoBlueDiscovery: {
      network: "mainnet",
      abi: MorphoBlueAbi,
      address: MORPHO_BLUE.SINGLETON,
      startBlock: LIVE_BACKFILL_BLOCK, // Discovery handled on-the-fly via idToMarketParams in handler
      filter: { event: "CreateMarket" },
    },
    // Morpho Blue live: AccrueInterest events in the live window only.
    MorphoBlue: {
      network: "mainnet",
      abi: MorphoBlueAbi,
      address: MORPHO_BLUE.SINGLETON,
      startBlock: LIVE_BACKFILL_BLOCK,
      filter: { event: "AccrueInterest" },
    },

    // Maple pools — one contract entry per configured pool.
    // Each entry indexes Deposit + Withdraw on the Pool and
    // IssuanceParamsUpdated on the LoanManager.
    ...Object.fromEntries(
      MAPLE_POOLS.flatMap((p) => [
        [
          `MaplePool_${p.name.replace(/\s+/g, "_")}`,
          {
            network: "mainnet",
            abi: MaplePoolAbi,
            address: p.pool,
            startBlock: Math.max(p.startBlock, LIVE_BACKFILL_BLOCK),
          },
        ],
        [
          `MapleLoanManager_${p.name.replace(/\s+/g, "_")}`,
          {
            network: "mainnet",
            abi: MapleLoanManagerAbi,
            address: p.loanManager,
            startBlock: Math.max(p.startBlock, LIVE_BACKFILL_BLOCK),
          },
        ],
      ]),
    ),
  },
  blocks: {
    // Maple periodic sampling — every 50 blocks (~10 min) in the live window.
    MaplePeriodic: {
      network: "mainnet",
      startBlock: LIVE_BACKFILL_BLOCK,
      interval: 50,
    },
  },
});
