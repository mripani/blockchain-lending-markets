// abis/MapleLoanManager.ts
export const MapleLoanManagerAbi = [
  {
    type: "event",
    name: "IssuanceParamsUpdated",
    inputs: [
      { name: "domainEnd", type: "uint256", indexed: false },
      { name: "issuanceRate", type: "uint256", indexed: false },
      { name: "accountedInterest", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "function",
    name: "issuanceRate",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;
