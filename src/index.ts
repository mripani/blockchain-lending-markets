// src/index.ts
// Registers handlers for every tracked protocol via side-effect imports.
// Ponder scans this file on `ponder start` / `ponder dev`.

import "./handlers/aave.js";
// Morpho and Maple handlers are added in later chunks.
