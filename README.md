# ClearCut Studio

A privacy-first, client-side AI background removal studio built with vanilla ES modules, HTML5 Canvas, and `@imgly/background-removal`.

## Features
- **100% On-Device AI**: Runs neural segmentation locally in your browser via WebAssembly / WebGPU—images never leave your device.
- **Before / After Comparison Slider**: Interactive split-screen slider plus Result-only and Original-only views.
- **Studio Background Replacement**: Transparent, Solid Colors (with custom color picker), Gradients, and Custom Photo backgrounds (`cover` / `contain`).
- **Refinements**: Edge alpha feathering, natural drop shadow, and one-click auto-trim around the subject.
- **Multi-Format Export**: Download as PNG, WebP, or JPEG, or copy PNG directly to clipboard.
- **Session History**: Quickly switch between processed images in the current session.

## Local Preview
Serve the directory with any static HTTP server:
```bash
python3 -m http.server 8080
```

## GitHub Pages Deployment
Includes `.github/workflows/deploy.yml` for zero-config GitHub Pages deployment on push to `main`.
