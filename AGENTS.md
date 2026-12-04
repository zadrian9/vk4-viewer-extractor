# AGENTS.md — VK4 Viewer & Extractor

## Scope & Architecture
Client-side React + TypeScript + Vite + Three.js application for inspecting Keyence `.vk4` / `.vk6` confocal laser microscope height maps, running metrology/QC analysis, and exporting calibrated meshes, point clouds, images, and reports with zero backend uploads.

- **Entry & Shell (`src/App.tsx`, `src/index.css`)**: Orchestrates file loading, local-first dual storage (`IndexedDB` + optional File System Access API), lazy RAM eviction (`MAX_HYDRATED_SCANS = 3`), undo/redo calibration history, Light/Dark `.theme-light` overrides, collapsible sidebars, and view modes (`split` | `3d` | `2d` | `compare`).
- **Core Parsing & Processing (`src/core/`)**:
  - `vk4Parser.ts`: Binary `.vk4` / `.vk6` parser (`heightRaw`, `lightRaw`, `colorPeakRgb`, `colorLightRgb`, `nativeHeightLut`, `assemblyInfo`, `embeddedLines`), thumbnail generator, and synthetic calibrated Demo generator (`createDemoVk4Scan`).
  - `processing.ts`: Units conversion, Least-Squares & 3-Point Plane Leveling (`planeAsZero`), `3×3` MAD outlier filter, hole filling, ISO Gaussian smooth/roughness, ISO 25178 stats (`Sz, Sa, Sq, Sp, Sv, Ssk, Sku, Sdr`), Abbott-Firestone Bearing Curve (`computeBearingCurve`), enclosed polygon volume (`computeEnclosedVolume`), and profile sampling.
  - `worker.ts` / `workerClient.ts`: Offloads parsing, processing, single exports, and batch ZIP creation to a Web Worker with automatic main-thread fallback (`vitest`/Node CLI safe).
  - `qc.ts` / `presets.ts`: QC tolerance gates (`localStorage` persisted) + HTML/CSV inspection reports, plus built-in & custom calibration/export presets.
  - `exporters/`: `stl.ts`, `texturedMesh.ts` (`.glb`, `.obj+.mtl+.png`), `pointCloud.ts` (`.ply`, `.xyz`), `csv.ts`, `images.ts` (`Height/RGB/Laser PNG` with optional burned scale bar, `16/32-bit TIFF`, `Metadata JSON`), and `batch.ts`.
  - `storage.ts`: Schema-versioned IndexedDB + File System Access API folder sync (`updatedAt` newest-wins), quota/persistence handling, `.zip` backup/restore, and `BroadcastChannel` multi-tab sync.
- **UI Components (`src/components/`)**: `Viewport2D.tsx`, `Viewport3D.tsx`, `CompareView.tsx`, `ProfileChart.tsx`, `ProcessingPanel.tsx`, `ExportPanel.tsx`, `QcPanel.tsx`, `BearingCurveModal.tsx`, `MetadataStatsPanel.tsx`, `FileSidebar.tsx`, and `StorageUI.tsx`.

## Current Status
All core parser, metrology (ISO 25178, Bearing Curve, Volume, QC reports, Presets), export, local-first dual storage, Light/Dark theme, responsive sidebar/toolbar wrapping, Compare mode, and PWA precache upgrades are implemented and verified.

## Key Invariants & Gotchas
- **Z-Up Coordinate Convention**: 3D Three.js scene and STL/PLY/GLB/OBJ exports use Z-up right-handed metric coordinates with consistent winding (verified via `scripts/verify-vk4.ts` manifold half-edge checks: 0 unmatched / 0 non-manifold edges).
- **ROI-to-Raw Coordinate Mapping**: `threePoints` and `embeddedLines` live in raw scan pixel coordinates and map via `(coord - sourceRoi.x0) / stride` inside `Viewport2D.tsx`. Clearing overlays on ROI/stride changes keeps overlays consistent.
- **Contrast-Synced Exports**: `displayRangeConfig` (`minPct` / `maxPct`) must be passed into `exportHeightPng`, `exportGlb`, `exportObjZip`, and `exportBatchZip` when `matchViewportContrast` is enabled so exports match 2D/3D viewport rendering.
- **Deploy-Safe SW, PWA Lifecycle & Shared-Origin Namespacing**: `vite.config.ts` uses `base: './'` and `swPrecachePlugin()` generates `dist/sw.js` with a build-timestamped `vk4-viewer-*` `CACHE_NAME` and `./assets/*` paths. `activate` deletes only `vk4-viewer-*` caches so sibling apps on `zadrian9.github.io` are untouched. `public/manifest.webmanifest` defines `id: "./"`, `localStorage` keys are prefixed with `vk4_` (`vk4_storage_mode`, `vk4_storage_initialized`, `vk4_theme`, `vk4_qc_rules_v1`, `vk4_custom_presets_v1`), and `src/main.tsx` + `src/App.tsx` implement `beforeinstallprompt` install and `SKIP_WAITING` update prompts.
- **Dual License**: Open-source licensed under GNU AGPLv3 (`LICENSE`), with Commercial License notice in `README.md` (`@zadrian9`).
- **Windows PowerShell**: Use `npm.cmd` and `;` (never `&&`) in PowerShell 5.1 commands. Repo-local git identity must use the noreply email without exposing corporate emails or local sample files (`samples/` is gitignored).

## Dev & Verification Commands
```powershell
npm.cmd install            # Install dependencies
npm.cmd run dev            # Start Vite dev server
npm.cmd run typecheck      # TypeScript type check (tsc --noEmit)
npm.cmd run verify         # Run headless unit & exporter verification suite (npx tsx scripts/verify-vk4.ts)
npm.cmd run build          # Production build -> dist/ (includes hashed bundles + dist/sw.js)
npm.cmd run build:single   # Standalone single-file HTML build -> dist-single/index.html
```
