# VK4 Viewer & Extractor

A 100% client-side web application for opening, inspecting, calibrating, and exporting **Keyence `.vk4` and `.vk6`** laser scanning confocal microscope height maps into **STL**, **GLB / OBJ**, **PLY / XYZ point clouds**, **CSV**, **16/32-bit TIFF**, and **PNG** layers—with zero backend uploads.

> **Live App (GitHub Pages):** `https://zadrian9.github.io/vk4-viewer-extractor/`

## Features

- **Native Binary `.vk4` & `.vk6` Parsing**
  - Reads measurement conditions (`µm/px`, `nm/digit`, objective magnification, capture timestamp, UTF-16 strings), height map, laser intensity, optical RGB (`color_peak` / `color_light`), and embedded Keyence height LUTs directly in a Web Worker.
  - Supports `.vk6` ZIP containers and includes a built-in synthetic calibrated **Demo Scan**.
- **Interactive 2D & 3D Viewports**
  - **2D Inspector**: Smooth zoom/pan, 1-click layer pills (`Height`, `RGB`, `Laser`, `C+L`), `ROI Crop`, `Point-to-Point Ruler` (`XY`, `ΔZ`, `3D`), `3-Point Leveling`, and `Cross-Section Profile` with `A/B` step-height/slope cursors and profile CSV export.
  - **3D Surface & Point Cloud (Three.js Z-up)**: Switchable `Mesh` / `Points` / `Wireframe`, `Optical RGB` draping, live `Z-Exaggeration`, translucent `Z = 0` datum plane, raycasted 3D hover `(X, Y, Z)` probe, camera presets, and PNG snapshot export.
- **Calibration & Metrology Pipeline**
  - Output units (`µm`, `mm`, `nm`) with automatic STL `baseThickness` rescaling.
  - Plane leveling (`Auto Fit` least-squares & `3-Point` plane) with **Set leveled plane to `Z = 0`** and removed `X / Y` tilt readout (`°`).
  - Zero-height masking, `3×3` MAD outlier spike removal, iterative hole-fill interpolation, ISO Gaussian `Smooth` / `Roughness` surface filtering, and a 48-bin height histogram with interactive `Min %` / `Max %` contrast sliders (`2–98%` preset).
  - Live `Sz`, `Sa`, `Sq`, `Min`, `Max`, and `Mean` statistics.
- **Multi-Format Exporters (Offloaded to Web Worker)**
  - **STL**: Binary & ASCII, **Open Surface** or **Watertight Solid** (zero-T-junction stitched walls & bottom cap), **Mesh Downsizing** (`Original`, `2×`, `4×`, `8×` via Area Avg or Direct), and `.stl.zip` compression.
  - **Textured 3D**: Binary glTF 2.0 (`.glb`) and `.obj` + `.mtl` + `.png` (`.zip`) with draped Optical RGB or Height Colormap texture.
  - **Point Clouds**: **PLY** (Binary LE & ASCII, optional RGB + Laser Intensity) and **XYZ**.
  - **CSV**: Both **Point Table** (`X, Y, Z, R, G, B, Intensity`) and **2D Height Matrix** with optional metadata header.
  - **2D & Batch**: Height PNG, Optical RGB PNG, Laser PNG, 16-bit & 32-bit Float TIFF, Metadata JSON, and multi-file **Batch Export (.zip)**.
- **100% Local-First Dual Storage & Offline PWA**
  - **Browser Cache (IndexedDB)** with native raw binary `Blob` storage, live `navigator.storage.estimate()` usage bar, and **Lock Offline Storage** (`navigator.storage.persist()`).
  - **Direct Local Folder (File System Access API)** on desktop Chrome/Edge with serialized file writes, reload reconnect, `updatedAt` newest-wins sync, `.zip` workspace backup/restore, and `BroadcastChannel` multi-tab sync.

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
| `1` – `5` | Switch 2D tool (`Inspect`, `ROI`, `Profile`, `Ruler`, `3-Pt`) |
| `F` | Fit 2D scan to viewport |
| `V` | Cycle layout (`Split 2D+3D` → `3D Only` → `2D Only`) |
| `Esc` | Clear active overlays and reset tool to `Inspect` |

## Deploying to GitHub Pages

1. Push this repository to GitHub with `main` as your default branch.
2. Open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) workflow automatically builds and deploys `./dist` over HTTPS.

## License

Licensed under the **GNU General Public License v3.0** — see [`LICENSE`](LICENSE) for details.

*Disclaimer: This is an independent open-source utility and is not affiliated with, endorsed by, or supported by Keyence Corporation.*
