# VK4 Viewer & Extractor

A 100% client-side web application for opening, inspecting, calibrating, and exporting **Keyence `.vk4` and `.vk6`** laser scanning confocal microscope height maps into **STL**, **GLB / OBJ**, **PLY / XYZ point clouds**, **CSV**, **16/32-bit TIFF**, and **PNG** layers—with zero backend uploads.

> **Live App (GitHub Pages):** `https://zadrian9.github.io/vk4-viewer-extractor/`

## Features

- **Native Binary `.vk4` & `.vk6` Parsing**
  - Reads measurement conditions (`µm/px`, `nm/digit`, objective magnification, capture timestamp, UTF-16 strings), height map, laser intensity, optical RGB (`color_peak` / `color_light`), embedded Keyence height LUTs, `assembly_info` (stage X/Y), and `line_measure` embedded measurement lines directly in a Web Worker.
  - Supports `.vk6` ZIP containers, generates scan thumbnails, and lazily evicts inactive RAM buffers (`MAX_HYDRATED_SCANS = 3`) while retaining cached blobs in IndexedDB.
  - Includes a built-in synthetic calibrated **Demo Scan**.
- **Interactive 2D, 3D & Comparison Viewports**
  - **2D Inspector**: Smooth zoom/pan, 1-click layer pills (`Height`, `RGB`, `Laser`, `C+L`), `VK4 Lines` toggle, `ROI Crop`, `Point-to-Point Ruler` (`XY`, `ΔZ`, `3D`), `3-Point Leveling`, **Enclosed Polygon Volume** (`Area`, `V+`, `V−`, `Net` vs `Z=0` or `Mean`), and `Cross-Section Profile` with `A/B` step-height/slope cursors and profile CSV export.
  - **3D Surface & Point Cloud (Three.js Z-up)**: Switchable `Mesh` / `Points` / `Wireframe`, `Optical RGB` & `Laser` draping, live `Z-Exaggeration`, translucent `Z = 0` datum plane, `Grid` & `Axes` visibility toggles, raycasted 3D hover `(X, Y, Z)` probe (including adaptive `Points` threshold), camera presets, and PNG snapshot export.
  - **Side-by-Side & Difference Map Comparison (`Compare`)**: Synchronized dual-canvas pan/zoom for Scan A vs Scan B, diverging Blue/White/Red `Diff (A − B)` map, unit normalization, and quantitative delta HUD (`ΔSz`, `ΔSa`, `ΔSq`, `Mean Diff`, `RMS Diff`).
  - **Adaptive Workstation UI**: Scientific **Light / Dark Theme** toggle, collapsible Left & Right sidebars (`[` / `]`, auto-collapse on narrow viewports), and Undo/Redo calibration history (`Ctrl+Z` / `Ctrl+Y`).
- **Calibration, ISO 25178 Metrology & QC**
  - Output units (`µm`, `mm`, `nm`) with automatic STL `baseThickness` rescaling and reusable workflow **Presets** (custom & built-in).
  - Plane leveling (`Auto Fit` least-squares & `3-Point` plane) with **Set leveled plane to `Z = 0`** and removed `X / Y` tilt readout (`°`).
  - Zero-height masking, `3×3` MAD outlier spike removal, iterative hole-fill interpolation, ISO Gaussian `Smooth` / `Roughness` surface filtering, and a 48-bin height histogram with interactive `Min %` / `Max %` contrast sliders (`2–98%` preset).
  - Live **ISO 25178** areal parameters (`Sz`, `Sa`, `Sq`, `Sp`, `Sv`, `Ssk`, `Sku`, `Sdr %`, `Min`, `Max`, `Mean`) plus an interactive **Abbott-Firestone Bearing Area Curve** (`ISO Curve`) modal (`Smr`, `Smc`, `Vmp/Vvv`).
  - **QC Tolerance Gates & Reports**: Live configurable Pass/Fail thresholds for `Sz`, `Sa`, `Sq`, `Sp`, `Sv`, and `Sdr` with downloadable batch **HTML & CSV Inspection Reports**.
- **Multi-Format Exporters (Offloaded to Web Worker)**
  - **STL**: Binary & ASCII, **Open Surface** or **Watertight Solid** (zero-T-junction stitched walls & bottom cap), **Mesh Downsizing** (`Original`, `2×`, `4×`, `8×` via Area Avg or Direct), and `.stl.zip` compression.
  - **Textured 3D**: Binary glTF 2.0 (`.glb`) and `.obj` + `.mtl` + `.png` (`.zip`) with draped Optical RGB or **viewport-contrast-synced** Height Colormap texture.
  - **Point Clouds**: **PLY** (Binary LE & ASCII, optional RGB + Laser Intensity) and **XYZ**.
  - **CSV**: Both **Point Table** (`X, Y, Z, R, G, B, Intensity`) and **2D Height Matrix** with optional metadata header.
  - **2D & Batch**: Contrast-synced Height PNG, Optical RGB PNG, Laser PNG, optional **burned physical scale bar**, 16-bit & 32-bit Float TIFF, Metadata JSON, and Web Worker-offloaded multi-file **Batch Export (.zip)**.
- **100% Local-First Dual Storage & Offline PWA**
  - **Browser Cache (IndexedDB)** with native raw binary `Blob` storage, live `navigator.storage.estimate()` usage bar, and **Lock Offline Storage** (`navigator.storage.persist()`).
  - **Direct Local Folder (File System Access API)** on desktop Chrome/Edge with serialized file writes, reload reconnect, `updatedAt` newest-wins sync, `.zip` workspace backup/restore, `BroadcastChannel` multi-tab sync, and build-timestamped asset precaching (`sw.js`).

## Getting Started

```bash
# Install dependencies
npm install

# Start local dev server
npm run dev

# Run TypeScript check & full verification suite (optional: pass a .vk4/.vk6 path)
npm run typecheck
npm run verify

# Build static production bundle (dist/) or standalone single HTML (dist-single/index.html)
npm run build
npm run build:single
```

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `1` – `6` | Switch 2D tool (`Inspect`, `ROI`, `Profile`, `Ruler`, `3-Pt`, `Volume`) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo calibration & leveling settings |
| `[` / `]` | Toggle Left (Scans & Stats) / Right (Calibrate, Export & QC) sidebars |
| `F` | Fit 2D scan to viewport |
| `V` | Cycle layout (`Split` → `3D` → `2D` → `Compare`) |
| `Esc` | Clear active overlays, close modals, and reset tool to `Inspect` |

## Deploying to GitHub Pages

1. Push this repository to GitHub with `main` as your default branch.
2. Open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) workflow automatically builds and deploys `./dist` over HTTPS.

## License

- **Open Source License:** Licensed under the **GNU Affero General Public License v3.0 (AGPLv3)** — see [`LICENSE`](LICENSE) for the full text.
- **Commercial License:** Proprietary or closed-source commercial use requires a separate Commercial License. Please contact `@zadrian9` on GitHub for licensing inquiries.

*Disclaimer: This is an independent open-source utility and is not affiliated with, endorsed by, or supported by Keyence Corporation.*
