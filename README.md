# ClearCut Studio

A privacy-first, high-precision AI background removal studio built with vanilla ES modules, HTML5 Canvas, and `@imgly/background-removal`.

## Features
- **Fast Multi-Threaded AI**: Automatically downloads and warms up the lightweight `isnet_quint8` (~44 MB) model on load, enables `SharedArrayBuffer` multi-threaded WASM SIMD via `coi-sw.js`, and uses a zero-PNG-encode 1024px mask pipeline applied at full native resolution.
- **1-Tap HD Upgrade**: Switch between **Fast** (`isnet_quint8`) and **HD** (`isnet_fp16`) directly in the editor toolbar whenever extra hair/fur detail is needed.
- **100% On-Device Privacy**: All neural segmentation and compositing run inside your browser; images never leave your device.
- **Precision Refinements**: Sub-pixel **Halo Cleanup** smoothstep alpha decontamination, edge-only feathering, natural studio drop shadows, and one-click auto-trim.
- **Interactive Stage**: Draggable before/after split comparison slider plus dark/light checkerboard and matte backdrop inspection modes.
- **Instant Studio Backdrops**: Transparent alpha, curated solids + custom color picker, studio gradients, or custom photo backgrounds (`cover` / `contain`).
- **Multi-Format Export**: Download as PNG, WebP, or JPEG, or copy PNG directly to clipboard.

## Local Preview
Serve the directory with any static HTTP server:
```bash
python3 -m http.server 8080
```

## GitHub Pages Deployment
Includes `.github/workflows/deploy.yml` for zero-config GitHub Pages deployment on push to `main`.
