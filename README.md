# PackForm

PackForm is an interactive full-stack 3D bag packing studio built with **React**, **TypeScript**, **Babylon.js**, **Express**, and **server-side Gemini Vision photo analysis**. Upload photos of your bag, pockets, and gear—or start from calibrated presets—then compute, validate, inspect, and fine-tune multi-pocket 3D packing arrangements with real-time collision detection, center-of-gravity balancing, and exportable step-by-step packing instructions.

---

## Table of Contents

- [Core Features](#core-features)
  - [1. Interactive 3D Viewport (Babylon.js)](#1-interactive-3d-viewport-babylonjs)
  - [2. Bag & Pocket Studio](#2-bag--pocket-studio)
  - [3. Gear Inventory & Flat-Lay Photo Scanning](#3-gear-inventory--flat-lay-photo-scanning)
  - [4. Multi-Pocket 3D Bin Packing Engine](#4-multi-pocket-3d-bin-packing-engine)
  - [5. Real-Time Validation & Safety Checks](#5-real-time-validation--safety-checks)
  - [6. Playback, Undo/Redo & Keyboard Shortcuts](#6-playback-undoredo--keyboard-shortcuts)
  - [7. Packing Checklist, Exports & Plan Comparison](#7-packing-checklist-exports--plan-comparison)
  - [8. Measurement Library & Local Persistence](#8-measurement-library--local-persistence)
- [Backend API & Security](#backend-api--security)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Automated Testing](#automated-testing)
- [Physical Modeling Notes & Limitations](#physical-modeling-notes--limitations)

---

## Core Features

### 1. Interactive 3D Viewport (Babylon.js)

PackForm renders a calibrated metric 3D studio (`1 unit = 1 cm`, resting on `Y = 0`) using Babylon.js PBR materials, three-point studio lighting, and soft exponential shadow maps.

- **True Base-Size Geometry & Exact Rotation:** Item meshes (`box`, `cylinder`, `capsule`, `flat`) are built in their unrotated effective dimensions and oriented via extrinsic `X → Y → Z` quaternions (`qZ * qY * qX`), matching the solver's axis-aligned bounding box (AABB) extents in `src/lib/packing/orientations.ts`.
- **Smooth Drag-and-Drop Manipulation:**
  - Drag items across the **XZ** horizontal plane (default) or switch to **Lift Y** mode (or hold **Shift** while dragging) for vertical movement.
  - Optional **0.5 cm grid snapping** for clean manual alignment.
  - Drag callbacks are throttled with `requestAnimationFrame` while keeping GPU mesh movement immediate.
  - Automatic pocket reassignment occurs when dragging an item near another pocket (unless the exploded view is active).
  - The top-right status readout displays `Dragging…` during active drags and switches back to committed `Valid` / issue count on release.
- **Camera & View Controls:**
  - Smoothly animated camera presets: **Iso**, **Front**, **Top**, and **Side**.
  - **X-Ray** mode lowers bag shell and compartment opacity to inspect deep interior packing.
  - **Explode** slider (`0` to `1`) separates pockets along their anatomical axes (`laptop` back, `front`/`top` forward, `side`/`shoe` laterally) so nested items remain reachable and visible.
  - **Grid** toggle shows or hides the 200 × 200 cm radial metric floor grid (5 cm minor / 10 cm major lines).
  - **CoG** toggle renders a 3D Center-of-Gravity plumb sphere, vertical drop line, and floor ring reflecting the global empty-bag + cargo mass center.
  - **Bag Photo Decal:** Optionally projects an uploaded bag reference photo onto the front face of the translucent 3D shell.
- **World-Space Overlay Cages:** Selected, locked, colliding, out-of-bounds, fragile-violating, and unstable items display crisp axis-aligned wireframe cages in a dedicated overlay layer:
  - **Red cage & link line:** Pairwise item collision (including cross-pocket overlaps).
  - **Orange-red cage:** Boundary overflow (pocket or bag interior envelope) or heavy-on-fragile stacking violation.
  - **Amber cage:** Unstable elevated overhang (`< 45%` bottom support).
  - **Orange cage:** Currently selected item.
  - **Slate cage:** Locked placement.
- **Pocket Highlighting:** Hovering or expanding a pocket highlights it in 3D; invalid pockets (overlapping another pocket or overflowing the bag interior) are tinted amber/red.
- **Context Menu & Graceful Fallback:** Selecting any item opens a bottom floating bar with pocket transfer, **Rot Y** (`90°`), **Tilt X** (`90°`), **Drop** (gravity settle), and **Lock/Unlock**. Includes WebGL context-loss handling and a clean fallback summary card if WebGL is unavailable.

---

### 2. Bag & Pocket Studio

Manage outer shell specifications and individual compartments in the **Bag & Pockets** tab.

- **Calibrated Bag Presets:**
  - **Transit 40L Carry-On** (`34 × 52 × 24 cm`, `1,480 g` empty, `12 kg` max load, 5 pockets)
  - **Metro 24L Tech Pack** (`30 × 46 × 19 cm`, `980 g` empty, `8 kg` max load, 4 pockets including a `25 cm` tall external side water pocket sized for a 750 ml bottle)
  - **Weekender 55L Duffel** (`58 × 30 × 34 cm`, `1,240 g` empty, `18 kg` max load, 3 pockets including end shoe tunnel and external organizer)
- **Bag Photo Scanning:** Upload a photo of any backpack, carry-on, duffel, or sling (with an optional scale/context note). Server-side vision analysis estimates outer dimensions, empty/max weight, dominant shell color, material, confidence score, and 3–6 sized compartments positioned cleanly inside the bag envelope.
- **Individual Pocket Photo Scanning:** Scan a single pouch, sleeve, or organizer compartment to append a sized pocket option directly to your current bag.
- **Custom Pocket Configuration:**
  - Add blank pockets, edit names, remove compartments (keeps at least 1), and tune `W / H / D` plus relative `Off X / Base Y / Off Z` coordinates.
  - Supported pocket types: **Main Cavity** (`main`), **Laptop Sleeve** (`laptop`), **Front Pocket** (`front`), **Top Stash** (`top`), **Side Sleeve** (`side`), **Shoe Tunnel** (`shoe`), and **Mesh Organizer** (`mesh`).
  - External pockets (`external: true` or `type === 'side'`) are exempt from the main bag interior envelope check, accounting for outer side bottle sleeves and protruding zip organizers.
  - Wall thickness (`wallThicknessCm`, default `0.5 cm`) is subtracted on each side when validating internal pockets against the outer shell envelope.
- **Measurement Provenance & Confirmation:** AI-estimated bags and pockets display an inline amber confirmation strip with the estimated confidence percentage and a one-click **Confirm** button. Manually editing any outer bag or pocket dimension automatically upgrades `measurementSource` from `'ai_estimate'` to `'user_confirmed'`.

---

### 3. Gear Inventory & Flat-Lay Photo Scanning

Organize every item you plan to pack in the **Items** tab.

- **Preloaded Starter Loadout:** Ships with 13 realistic travel items (packing cubes, travel sneakers, dopp kit, rolled shell jacket, mirrorless camera case, 14-inch laptop, 11-inch tablet, charger & cable pouch, A5 notebook, sunglasses hard case, passport wallet, and 750 ml insulated bottle).
- **Single-Item & Flat-Lay Photo Detection:** Upload a photo of one item or up to 10 items laid out together (with an optional scale hint such as a phone or 1 L bottle). Vision analysis detects distinct items, estimates dimensions (`cm`), weight (`g`), 3D shape, dominant color, category, and physical packing flags with per-item confidence scores.
- **Manual Item Creation & Editing:**
  - Full control over `W / H / D` (`cm`), `Weight` (`g`), `Quantity` (`1–10` in UI, up to `12` instances expanded by the engine), **Shape** (`box`, `cylinder`, `capsule`, `flat`), **Category** (`apparel`, `electronics`, `toiletries`, `footwear`, `liquids`, `camera`, `documents`, `accessories`, `gear`), color swatch, and **Preferred Pocket** (`auto` or a specific compartment).
  - **Physical Constraint Flags:**
    - `Allow rotation`: Permits 90-degree multi-axis re-orientation.
    - `Keep upright`: Locks tilt so only horizontal Y-axis spins are allowed.
    - `Fragile`: Prevents heavy non-fragile items (`≥ 350 g`) from stacking on top and strictly disables compression (`compressible: false`, `compressionRatio: 0`).
    - `Compressible`: Allows soft apparel/pouches to shrink up to `35%` along depth (and slightly in width/height) when compression is toggled on.
- **Search, Filtering & Locking:** Search by item name or category, filter by assigned/preferred pocket or **Unpacked**, expand inline editors, lock/unlock specific placements before re-packing, and confirm photo-estimated measurements (auto-confirmed on manual dimension or weight edits).

---

### 4. Multi-Pocket 3D Bin Packing Engine

The packing engine lives under `src/lib/packing/` (re-exported via `src/lib/binPacking.ts`) as a modular, deterministic, constraint-aware solver.

- **Bag Weight Limits:** Configure structural `maxWeightG` (total empty bag + cargo exceeding it marks the plan `invalid`) and optional preferred carry target `preferredMaxWeightG` (exceeding it while `≤ maxWeightG` marks a `warning`).
- **Pre-Solve Pocket Validation (`pocketValidation.ts`):** Detects pockets that exceed the bag interior envelope or intersect other pockets before packing begins. Invalid pockets are excluded from automatic packing by default (`excludedPocketIds`) unless `allowInvalidPockets: true` is explicitly passed.
- **Locked-Placement Validation Stage (`collision.ts`):** Never blindly trusts previously locked placements. Before entering the obstacle map, every locked item is checked for:
  - Missing item in the current gear list (`missing_item`)
  - Mismatched `instanceId` → `itemId` / `copyIndex` mapping (`identity_mismatch`)
  - Duplicate locked `instanceId` entries (`duplicate_instance`)
  - Missing target pocket (`missing_pocket`)
  - Dimension mismatch after item editing (`dimension_mismatch`)
  - Pocket overflow (`out_of_pocket`) or bag envelope overflow (`out_of_bag`)
  - Overlap with another accepted locked item (`collision`)
  - Invalid locks are released with explicit conflict messages so they can be safely re-packed.
- **Global Spatial Occupancy (`solver.ts`):** Maintains a single shared obstacle registry across **all** pockets so overlapping pocket geometry can never produce undetected cross-pocket item collisions.
- **Shape-Aware Overlap Refinement (`geometry.ts`):** Checks exact AABB overlap first, then applies normalized Minkowski ellipse separation for pairs of upright cylinders so diagonal bottle corner clearance does not cause false-positive collisions.
- **Three Packing Strategies:**
  - **Volume Heuristic (`volume`):** Multi-start Extreme-Point heuristic optimizing low placement, tight wall/face contact, and 6-axis rotation (alternate passes drop the flat-height bias so soft rolls can stand vertically inside narrow side gaps).
  - **Weight Balanced (`weight`):** Optimizes the **global Center of Gravity**—combining approximated empty bag mass, placed cargo, and the candidate item—keeping heavy items low and near the back panel.
  - **Quick Access (`access`):** Routes documents, accessories, and fragile gear toward front, top, and upper layers while keeping deep cavities for bulkier base cargo.
- **Multi-Start Deterministic Search & Shared Relocation Scoring:**
  - Runs 4 deterministic item orderings per strategy (`strategy`, `volume_desc`, `heavy_flat_first`, `base_area_desc`).
  - Uses a shared `evaluateCandidate()` scorer across both the primary pass and the secondary relocation pass (`refineByRelocation`), enforcing identical containment, cross-pocket collision, fragile stacking, liquid separation, bottom-support `< 45%`, and global CoG scoring.
  - Ranks runs lexicographically by `(packedCount desc, hardErrorCount asc, warningCount asc, objectiveBonus desc)`.
- **Soft Separation & Stability Scoring:**
  - Adds a separation penalty (`+650`) when a liquid would sit within `1.5 cm` of electronics or camera gear in the same pocket, and lowers liquid affinity for `laptop` compartments.
  - Adds an overhang penalty (`+420`) for elevated items with less than `45%` bottom support area.
- **Gravity Settling (`gravity.ts`):** Drops items onto the pocket floor or onto same-pocket items directly underneath (`dropItemToSurfaceDetailed`), validating containment and global cross-pocket collision before accepting the drop.
- **Authoritative Metrics (`metrics.ts`):** Always derives `unpackedInstanceIds` directly from the expanded manifest vs. active placements, and reports total/per-pocket capacity, utilization percentage, cargo weight, **Modeled balance** (using optional custom `emptyBagCog` or default center-back/48% height estimate plus cargo), cargo-only CoG, runtime (`ms`), and validation status.
- **On-Demand Strategy Comparison:** The **Packer** tab computes and caches a side-by-side comparison across **Volume**, **Weight**, and **Access** on demand (fit count, volume %, balance %, validation check) instead of re-running 12 solver passes on unrelated edits or while dragging. Click any row to apply that strategy immediately.

---

### 5. Real-Time Validation & Safety Checks

Every edit, drag, rotation, gravity drop, or re-pack runs `detectCollisions()` across the entire bag and reports an authoritative status:

- **`valid`:** Zero errors or warnings.
- **`warning`:** Non-fatal safety or geometry issues detected:
  - **Fragile stacking violations:** Heavy non-fragile item (`≥ 350 g`) resting directly on a fragile item.
  - **Pocket geometry issues:** Overlapping pockets or internal pockets extending past the bag interior wall thickness.
  - **Stability warnings:** Elevated items resting on `< 45%` of their bottom footprint area.
  - **Liquid hazard warnings:** Items in the `liquids` category placed within `1.5 cm` of `electronics` or `camera` items inside the same pocket.
  - **Preferred carry weight warning:** Total weight (empty bag + cargo) exceeding optional `preferredMaxWeightG` while remaining within `maxWeightG`.
- **`invalid`:** Hard physical failures:
  - Pairwise item collisions (same-pocket or cross-pocket, with exact overlap extents in cm and volume in cm³).
  - Boundary overflows (item exceeding its pocket bounds or the bag interior envelope, reporting overflow axes and max cm).
  - **Maximum bag weight exceeded:** Total weight (empty bag + cargo) exceeding `maxWeightG`.

All active issues appear both in the **Packer → Constraint validation** breakdown and in the live bottom-right viewport alert toast with a one-click **Resolve issues** button.

---

### 6. Playback, Undo/Redo & Keyboard Shortcuts

- **Step-by-Step Packing Sequence:** Placements receive a deep-to-front `packOrder` (prioritizing deeper `accessPriority`, lower `Y`, and rear `Z`). Use the **Play/Pause** button or range slider in the **Packer** tab to watch the bag fill step by step in 3D.
- **Undo / Redo History:** Maintains up to 30 snapshots strictly outside React state updaters via synchronous `dragSession.ts` helpers so continuous pointer drags collapse into a single undo transaction without losing the final pointer position under React batching.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+Z` / `Cmd+Z` | Undo last placement change |
| `Ctrl+Shift+Z` / `Cmd+Shift+Z` | Redo |
| `R` | Rotate selected item `90°` horizontally (Y axis) |
| `Shift+R` | Tilt selected item `90°` forward (X axis) |
| `D` | Drop selected item onto surface below (gravity) |
| `Shift` (hold while dragging) | Drag selected item vertically along the Y axis |
| `Escape` | Deselect active item |

---

### 7. Packing Checklist, Exports & Plan Comparison

The **Manifest** tab turns your 3D packing arrangement into an actionable packing guide:

- **Interactive Packing Checklist:** Ordered by step number with completion checkboxes, pocket assignments, effective dimensions, weight, and `compressed` notes. Clicking any row selects and highlights the item in 3D.
- **Export Formats:**
  - **Markdown (`.md`):** Formatted packing summary with bag dimensions, utilization, total weight breakdown, global balance score, validation status, step-by-step table (with `Fragile`, `Upright`, `Compressed`, `Locked` flags), and an unpacked items list.
  - **CSV (`.csv`):** Spreadsheet-ready manifest including `Step`, `Item`, `Category`, `Pocket`, dimensions, weight, `Pos_X/Y/Z`, `Rot_X/Y/Z`, flags, and measurement `Source` (RFC-4180 escaped).
  - **JSON (`.json`):** Full portable payload with timestamp, bag spec, metrics, item catalog, and ordered placements.
  - **Print Sheet:** Uses print-optimized styling (`no-print` hides chrome/viewport controls) for clean physical printouts.
- **Saved Plan Comparison:** Save named layout snapshots and compare them side-by-side (`Plan`, `Vol`, `Bal`, `Wt`, strategy, piece count, and validation status). Click any snapshot to restore it instantly, or delete obsolete layouts.

---

### 8. Measurement Library & Local Persistence

- **Saved Bags & Gear Library (`src/lib/library.ts`):** Save custom-measured bags and favorite gear items locally for fast reuse across packing sessions, with confirmation status preserved.
- **Browser Storage Keys:**
  - `packform_studio_v1`: Debounced workspace state (active bag, gear items, placements, unpacked IDs, strategy, compression toggle, and saved plan snapshots). Recomputes `unpackedInstanceIds` authoritatively on load.
  - `packform_library_v1`: Local bag library (up to 20 saved bags) and gear item library (up to 60 saved items).
- **Strict Workspace Validation (`src/lib/workspaceStorage.ts`):** `parseWorkspaceSnapshot()` validates JSON structure, positive numeric dimensions, pockets, items, placements, and snapshots before hydrating state—safely falling back to calibrated presets if browser storage is corrupt or outdated.
- Storage quota errors (for example, from multiple large inline photos) are safely ignored without crashing the app.

---

## Backend API & Security

The Express server (`server.ts`) serves both the API routes and the frontend (mounting Vite middleware in development and serving `/dist` in production).

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Lightweight health check (`{ ok: true }`) |
| `/api/analyze-photo` | `POST` | Analyzes base64 images via Gemini (`gemini-helium`) for `mode: 'bag' \| 'pocket' \| 'items'` |

### Request Payload (`POST /api/analyze-photo`)

```json
{
  "mode": "bag | pocket | items",
  "imageBase64": "<data URL or raw base64>",
  "mimeType": "image/jpeg",
  "contextHint": "Optional scale note (max 200 chars)"
}
```

### Server-Side Hardening

- **Sliding-Window Rate Limiting:** `20` requests per `10 minutes` per client IP (`429`), using `createRateLimiter()` (expired-bucket pruning + `1,000`-key memory cap; single-node in-memory state clears on restart) and bounded-hop `X-Forwarded-For` extraction (`TRUST_PROXY_HOPS`, default `1`; set `0` to disable proxy trust) that rejects malformed header tokens and spoofed leading entries.
- **Settlement-Bound Concurrency Guard:** Max `4` simultaneous in-flight vision requests (`503`). Slots remain occupied after a `25 s` caller timeout until the underlying Gemini request promise actually settles.
- **Magic-Byte Image Validation:** Inspects file signatures directly (`JPEG`, `PNG`, `WebP`, `GIF`), enforces payload size limits (`< 7.5 MB` / `10.5M` base64 chars), and rejects empty or mismatched payloads (`400`).
- **Timeout Guard:** `25 s` model timeout (`504`).
- **Strict Output Validation:** Rejects non-finite or out-of-range measurements instead of silently clamping bad estimates (`422`), enforces allowed enum sets and hex colors, and caps returned items (`10`) and pockets (`8`).
- **Fragile Invariant Enforcement:** Ensures `fragile: true` always forces `compressible: false` and `compressionRatio: 0`.
- **Sanitized Error Responses:** Full diagnostics stay in server logs; clients receive clean, actionable error messages without stack traces or internal secrets.

---

## Tech Stack

- **Frontend:** React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Lucide React
- **3D Engine:** Babylon.js (`@babylonjs/core` v9.40)
- **Backend:** Express 4, `tsx` (dev), Node.js (prod), `dotenv`
- **AI Vision:** `@google/genai` (Interactions API with `gemini-helium`, server-side only)
- **Testing:** Node.js built-in test runner (`node:test`) via `tsx`

---

## Project Structure

```text
├── server.ts                          # Express server, hardened /api/analyze-photo, Vite/dist serving
├── metadata.json                      # App metadata & capabilities
├── index.html                         # HTML entry point
├── package.json                       # Scripts & dependencies
├── tsconfig.json                      # TypeScript config
├── vite.config.ts                     # Vite + Tailwind config
└── src/
    ├── App.tsx                        # Studio shell, history, drag transactions, library & shortcuts
    ├── main.tsx                       # React root
    ├── index.css                      # Tailwind v4 & print styles
    ├── data/
    │   └── presets.ts                 # 3 calibrated bag presets, 13 starter items, color palettes
    ├── types/
    │   └── packing.ts                 # Shared TypeScript interfaces for bags, items, validation & exports
    ├── components/
    │   ├── BabylonViewport.tsx        # 3D scene, PBR materials, drag behavior, overlays & CoG marker
    │   ├── BagPocketPanel.tsx         # Bag/pocket scanning, presets, dimensions, saved bag library
    │   ├── ItemsPanel.tsx             # Flat-lay scanning, item editor, filters, saved gear library
    │   ├── PackerPanel.tsx            # Strategies, comparison table, playback, CoG chart & validation
    │   ├── ManifestPanel.tsx          # Checklist, MD/CSV/JSON/Print exports & saved plan comparison
    │   └── PhotoUploadZone.tsx        # Drag-and-drop photo uploader with hint input
    └── lib/
        ├── binPacking.ts              # Barrel export for the packing engine & exporters
        ├── dragSession.ts             # Synchronous drag & undo/redo transaction helpers
        ├── imageUtils.ts              # Client photo resizing & /api/analyze-photo wrapper
        ├── library.ts                 # localStorage bag & gear measurement library helpers
        ├── serverGuards.ts            # Settlement-bound concurrency limiter, bounded rate limiter & IP parser
        ├── workspaceStorage.ts        # Strict browser-storage snapshot validator & fallback helper
        └── packing/
            ├── geometry.ts            # Bounds, AABB helpers, compression, gap distance, cylinder refinement
            ├── orientations.ts        # Extrinsic XYZ rotation extents & 90° rotation helper
            ├── pocketValidation.ts    # Bag interior envelope & pairwise pocket overlap checks
            ├── collision.ts           # Global collision, lock identity/dup validation, weight/fragile/hazard checks
            ├── gravity.ts             # Taper/shape-aware surface drop & exact-face clearance-aware auto-fix
            ├── metrics.ts             # Modeled global CoG (with custom emptyBagCog), utilization & pocket load
            ├── solver.ts              # Multi-start solver, shared candidate evaluator, relocation & comparison
            ├── suggestions.ts         # Deterministic what-if fixes for unpacked or overweight loads
            ├── export.ts              # Markdown & CSV packing instruction builders
            └── __tests__/
                └── packing.test.ts    # 48 automated unit, property, regression & performance tests
```

---

## Getting Started

### Prerequisites

- Node.js 22+
- A Gemini API key (optional—required only for `/api/analyze-photo` photo scanning; all 3D packing, presets, editing, validation, library, and export features work without an API key)

### Environment Variables

Configure these in `.env` (see `.env.example`):

```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Express + Vite development server on port `3000` (`tsx server.ts`) |
| `npm run build` | Builds the production frontend bundle into `dist/` |
| `npm start` | Runs the production Express server (`node server.ts`) |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Runs the automated packing engine, fit-realism, units, suggestions, airline, persistence, drag-session, and server-guard suite (`48` tests) |
| `npm run clean` | Removes build artifacts (`dist`, `server.js`) |

---

## Automated Testing

Run the test suite with:

```bash
npm test
```

The suite (`src/lib/packing/__tests__/packing.test.ts`) verifies **48** test cases across packing geometry, tapered openings, clearance buffers, shape checks, weight limits, what-if suggestions, unit conversions, airline compliance, trip templates, lock integrity, drag synchronization, persistence validation, server guards, and scale (`50` / `100` / `250` item instances):

- Exact fit, `0.1 cm` pocket overflow, face-touching clearance, `0.1 cm` overlap, diagonal upright cylinder/capsule vs. cylinder/box refinement, and approximate tapered pocket opening (`topTaperCm`) checks
- Overlapping-pocket reporting, default exclusion (`excludedPocketIds`), cross-pocket collision prevention under `allowInvalidPockets: true`, and `clearanceBufferCm` auto-pack spacing
- Bag interior envelope overflow, cross-pocket gravity rejection, tapered-opening and shape-aware gravity drop validation, clearance-aware `findNearestValidPlacement()` with exact obstacle-face/boundary candidates before grid fallback, base-preserving cylinder rotation, and hard fragile-stacking/no-compression rules
- Authoritative `unpackedInstanceIds` derivation, preset bag × strategy validation matrix, reusable trip templates, airline carry-on compliance (with `bulgeAllowanceCm`), and randomized property tests (standard + rotated mixed shapes)
- Locked-placement `dimension_mismatch`, `identity_mismatch`, and `duplicate_instance` rejection
- Bag `maxWeightG` (`invalid`) and `preferredMaxWeightG` (`warning`) checks, multi-quantity extreme loads, and custom `emptyBagCog` overrides
- Shared relocation support scoring, `< 45%` overhang warnings, liquid-near-electronics hazards, `compareStrategies()`, and Markdown/CSV exports
- Synchronous drag/undo transactions, corrupt/outdated `localStorage` snapshot rejection, settlement-bound concurrency guard (including repeated timeouts and rejected promises), bounded-cardinality rate limiting + fresh-instance reset, and bounded-hop/malformed `X-Forwarded-For` IP parsing
- Scale smoke test across `50`, `100`, and `250` item instances confirming zero overlaps and zero boundary violations

GitHub Actions (`.github/workflows/ci.yml`) runs `npm install --no-audit --no-fund`, `npm run lint`, `npm test`, and `npm run build` on Node.js 22 (matching the repository's `bun.lock` layout without requiring a `package-lock.json`).

---

## Physical Modeling Notes & Limitations

- **Geometrically Valid Under the Model vs. Physically Verified:** A `valid` status confirms the plan satisfies the solver's modeled bounding-box, containment, weight, stacking, and separation constraints. It does **not** guarantee physical fit inside a real soft-sided, curved, or tapered bag—always verify tight clearances physically.
- **Approximate Tapered Opening (`topTaperCm`):** Pocket taper is modeled as a conservative symmetric narrowing evaluated at the top height of each placed item rather than an exact tapered 3D solid.
- **Modeled Balance Score:** The balance percentage and empty-bag CoG (defaulting to centered X, 48% height, rear Z bias, with optional per-bag override) are geometric modeling objectives, not validated ergonomic measurements.
- **Photo Measurements Are Estimates:** Single-camera photos have inherent depth and scale ambiguity. Selecting a scale reference in the photo improves AI estimates but does not guarantee calibrated measurements. Always review AI-estimated dimensions (marked `Est. XX%`) and confirm tight fits with a ruler or tape measure.
- **Axis-Aligned Rigid/Semi-Rigid Envelopes:** Pockets and items are modeled as axis-aligned boxes (with elliptical horizontal refinement for upright cylinders/capsules against each other and against boxes). Real soft-sided bags can bulge, flex, or deform depending on neighboring items.
- **3D Screenshots Include Active Labels:** When **Labels** are enabled in the viewport, PNG screenshot captures composite projected item name/weight badges onto the exported image alongside the 3D scene.
- **Local-Only Persistence:** Workspaces, snapshots, and saved libraries are stored in the browser's `localStorage` without user accounts or cloud sync. Rate limiting is process-local in memory and resets on server restart.
