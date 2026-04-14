// src/index.ts
// Registers handlers for every tracked protocol via side-effect imports.
// Ponder scans this file on `ponder start` / `ponder dev`.

import "./handlers/aave.js";
import "./handlers/morpho.js";
// Maple handler is added in a later chunk.
