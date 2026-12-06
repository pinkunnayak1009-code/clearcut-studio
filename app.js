import { renderComposite, computeTrimBounds, canvasToBlob } from "./compositor.js";
import { createSampleImageBlob } from "./sample.js";

const BG_REMOVAL_ESM = "https://esm.sh/@imgly/background-removal@1.7.0";
const MODEL_PUBLIC_PATH =
  "https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/";
const FAST_MODEL = "isnet_quint8";
const HD_MODEL = "isnet_fp16";
const INFERENCE_MAX_DIM = 1024;
const MAX_HISTORY = 6;

let bgLibPromise = null;
const warmupPromises = new Map();
const readyModels = new Set();
let activeProgressListener = null;

function getBgLib() {
  if (!bgLibPromise) {
    bgLibPromise = import(BG_REMOVAL_ESM);
  }
  return bgLibPromise;
}

const state = {
  model: FAST_MODEL,
  device: "cpu",
  viewMode: "compare", // compare | result | original
  splitRatio: 0.5,
  stageBackdrop: "checker-dark",

  // Active image state
  activeItemId: null,
  fileName: "image",
  originalFile: null,
  originalUrl: null,
  foregroundBitmap: null,
  trimBounds: null,
  isProcessing: false,

  // Studio compositor options
  bgType: "transparent",
  bgColor: "#ffffff",
  bgGradient: "linear-gradient(135deg, #6366f1 0%, #a855f7 50%, #ec4899 100%)",
  bgImage: null,
  bgFit: "cover",
  dehaloStrength: 25,
  featherPx: 0,
  shadowStrength: 0,
  autoTrim: false,

  // Export options
  format: "image/png",
  quality: 0.94,

  // Session history
  history: [],
};

// DOM References
const els = {
  uploadView: document.getElementById("uploadView"),
  editorView: document.getElementById("editorView"),
  dropZone: document.getElementById("dropZone"),
  fileInput: document.getElementById("fileInput"),
  btnBrowse: document.getElementById("btnBrowse"),
  btnTrySample: document.getElementById("btnTrySample"),
  btnNewImage: document.getElementById("btnNewImage"),

  enginePill: document.getElementById("enginePill"),
  engineStatusText: document.getElementById("engineStatusText"),
  engineStatusPct: document.getElementById("engineStatusPct"),

  stageViewport: document.getElementById("stageViewport"),
  compareContainer: document.getElementById("compareContainer"),
  resultCanvas: document.getElementById("resultCanvas"),
  originalOverlay: document.getElementById("originalOverlay"),
  originalImage: document.getElementById("originalImage"),
  compareDivider: document.getElementById("compareDivider"),

  processingOverlay: document.getElementById("processingOverlay"),
  progressTitle: document.getElementById("progressTitle"),
  progressDetail: document.getElementById("progressDetail"),
  progressBar: document.getElementById("progressBar"),
  progressPercent: document.getElementById("progressPercent"),

  imageDimensions: document.getElementById("imageDimensions"),
  exportDimensions: document.getElementById("exportDimensions"),
  processTime: document.getElementById("processTime"),
  stageDots: document.querySelectorAll(".stage-dot"),
  precisionButtons: document.querySelectorAll(".prec-btn"),

  historyStrip: document.getElementById("historyStrip"),
  historyList: document.getElementById("historyList"),

  bgLabel: document.getElementById("bgLabel"),
  bgTabs: document.querySelectorAll(".bg-tab"),
  bgPanels: {
    transparent: document.getElementById("bgPanelTransparent"),
    solid: document.getElementById("bgPanelSolid"),
    gradient: document.getElementById("bgPanelGradient"),
    image: document.getElementById("bgPanelImage"),
  },
  solidSwatches: document.getElementById("solidSwatches"),
  gradientSwatches: document.getElementById("gradientSwatches"),
  customColorInput: document.getElementById("customColorInput"),
  bgImageInput: document.getElementById("bgImageInput"),
  btnUploadBgImage: document.getElementById("btnUploadBgImage"),
  bgImageFitRow: document.getElementById("bgImageFitRow"),
  bgFitSelect: document.getElementById("bgFitSelect"),

  dehaloRange: document.getElementById("dehaloRange"),
  dehaloVal: document.getElementById("dehaloVal"),
  featherRange: document.getElementById("featherRange"),
  featherVal: document.getElementById("featherVal"),
  shadowRange: document.getElementById("shadowRange"),
  shadowVal: document.getElementById("shadowVal"),
  autoTrimToggle: document.getElementById("autoTrimToggle"),
  btnResetRefinements: document.getElementById("btnResetRefinements"),

  formatPills: document.querySelectorAll(".format-pill"),
  qualityRow: document.getElementById("qualityRow"),
  qualityRange: document.getElementById("qualityRange"),
  qualityVal: document.getElementById("qualityVal"),
  btnDownload: document.getElementById("btnDownload"),
  btnCopy: document.getElementById("btnCopy"),

  viewButtons: document.querySelectorAll(".seg-btn"),
  toastRegion: document.getElementById("toastRegion"),
};

function showToast(message, type = "info", durationMs = 3600) {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastRegion.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

/**
 * Registers the lightweight COOP/COEP Service Worker on static hosts (GitHub Pages)
 * so SharedArrayBuffer unlocks multi-threaded WASM SIMD across all CPU cores.
 */
async function ensureCrossOriginIsolation() {
  if (
    window.crossOriginIsolated ||
    !window.isSecureContext ||
    !("serviceWorker" in navigator) ||
    !window.location.protocol.startsWith("http")
  ) {
    return false;
  }

  if (sessionStorage.getItem("coi-reloaded") === "1") {
    return false;
  }

  try {
    const reg = await navigator.serviceWorker.register("./coi-sw.js");
    if (reg.active && !navigator.serviceWorker.controller) {
      sessionStorage.setItem("coi-reloaded", "1");
      window.location.reload();
      return true;
    }

    const waitReady = new Promise((resolve) => {
      const sw = reg.installing || reg.waiting;
      if (!sw) {
        resolve(false);
        return;
      }
      sw.addEventListener("statechange", () => {
        if (sw.state === "activated") {
          resolve(true);
        }
      });
    });

    const activated = await Promise.race([
      waitReady,
      new Promise((r) => setTimeout(() => r(false), 600)),
    ]);

    if (activated && !window.crossOriginIsolated) {
      sessionStorage.setItem("coi-reloaded", "1");
      window.location.reload();
      return true;
    }
  } catch {
    // Graceful no-op when SW cannot register (e.g., sandboxed iframe previews)
  }
  return false;
}

/**
 * Shared config builder so preload() and segmentForeground() produce the exact
 * same JSON.stringify cache key inside @imgly/background-removal.
 */
function buildModelConfig(model, device, onProgress) {
  return {
    publicPath: MODEL_PUBLIC_PATH,
    model,
    device,
    rescale: true,
    output: {
      format: "image/x-rgba8",
      quality: 1,
    },
    progress: (key, current, total) => {
      if (onProgress) onProgress(key, current, total);
      if (activeProgressListener) activeProgressListener(key, current, total);
    },
  };
}

function updateEnginePill(status, text, pctText = "") {
  els.enginePill.classList.remove("loading", "ready", "error");
  els.enginePill.classList.add(status);
  els.engineStatusText.textContent = text;
  els.engineStatusPct.textContent = pctText;
}

function getThreadLabel() {
  if (window.crossOriginIsolated) {
    const cores = navigator.hardwareConcurrency || 4;
    return `${cores}× SIMD`;
  }
  return "WASM";
}

/**
 * Automatically downloads & caches the lightweight Fast model on page load
 * so inference starts immediately when the user drops an image.
 */
function startAutoWarmup(model = FAST_MODEL) {
  if (readyModels.has(model)) return Promise.resolve();
  if (warmupPromises.has(model)) return warmupPromises.get(model);

  const label = model === HD_MODEL ? "HD" : "Fast";
  updateEnginePill("loading", `Warming ${label} AI…`, "0%");

  const handleWarmupProgress = (key, current, total) => {
    if (key.startsWith("fetch:") && total > 0) {
      const pct = Math.min(99, Math.round((current / total) * 100));
      updateEnginePill("loading", `Warming ${label} AI…`, `${pct}%`);
    }
  };

  const promise = (async () => {
    const { preload } = await getBgLib();
    await preload(buildModelConfig(model, state.device, handleWarmupProgress));
    readyModels.add(model);
    updateEnginePill("ready", "AI Engine Ready", getThreadLabel());
  })().catch((err) => {
    console.warn("Background model warmup paused:", err);
    warmupPromises.delete(model);
    updateEnginePill("error", "AI loads on first image", "");
  });

  warmupPromises.set(model, promise);
  return promise;
}

function setViewMode(mode) {
  state.viewMode = mode;
  els.viewButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === mode);
  });
  updateCompareVisuals();
}

function setPrecisionButtons(model) {
  state.model = model;
  els.precisionButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.model === model);
  });
}

function updateCompareVisuals() {
  const pct = Math.round(state.splitRatio * 100);
  if (state.viewMode === "compare") {
    els.originalOverlay.classList.remove("hidden");
    els.compareDivider.classList.remove("hidden");
    els.originalOverlay.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    els.compareDivider.style.left = `${pct}%`;
    els.compareDivider.setAttribute("aria-valuenow", String(pct));
  } else if (state.viewMode === "original") {
    els.originalOverlay.classList.remove("hidden");
    els.compareDivider.classList.add("hidden");
    els.originalOverlay.style.clipPath = "inset(0 0 0 0)";
  } else {
    els.originalOverlay.classList.add("hidden");
    els.compareDivider.classList.add("hidden");
  }
}

function updateStageProgress(key, current, total) {
  let pct = 18;
  let title = "Removing background…";
  let detail =
    state.model === HD_MODEL
      ? "Running HD neural matting pass."
      : "Running instant multi-threaded AI.";

  if (key.startsWith("fetch:")) {
    const assetName = key.replace("fetch:", "").split("/").pop();
    pct = total > 0 ? Math.min(88, Math.round((current / total) * 100)) : 32;
    title = "Caching AI model (one-time)…";
    detail = `Downloading ${assetName} (${pct}%)`;
  } else if (key === "compute:decode") {
    pct = 35;
    title = "Preparing image…";
  } else if (key === "compute:inference") {
    pct = 66;
    title = state.model === HD_MODEL ? "Running HD segmentation…" : "Segmenting subject…";
  } else if (key === "compute:mask") {
    pct = 88;
    title = "Applying full-resolution mask…";
  } else if (key === "compute:encode") {
    pct = 97;
    title = "Finalizing studio cutout…";
  }

  els.progressTitle.textContent = title;
  els.progressDetail.textContent = detail;
  els.progressBar.style.width = `${pct}%`;
  els.progressPercent.textContent = `${pct}%`;
}

function setProcessingUI(active) {
  state.isProcessing = active;
  els.processingOverlay.classList.toggle("hidden", !active);
  els.btnDownload.disabled = active || !state.foregroundBitmap;
  els.btnCopy.disabled = active || !state.foregroundBitmap;
  els.precisionButtons.forEach((b) => {
    b.disabled = active || !state.originalFile;
  });
}

let rafRenderId = 0;

function scheduleComposite() {
  if (rafRenderId) cancelAnimationFrame(rafRenderId);
  rafRenderId = requestAnimationFrame(() => {
    rafRenderId = 0;
    refreshComposite();
  });
}

function refreshComposite() {
  if (!state.foregroundBitmap) return;
  const dims = renderComposite(els.resultCanvas, state.foregroundBitmap, state.trimBounds, {
    bgType: state.bgType,
    bgColor: state.bgColor,
    bgGradient: state.bgGradient,
    bgImage: state.bgImage,
    bgFit: state.bgFit,
    dehaloStrength: state.dehaloStrength,
    featherPx: state.featherPx,
    shadowStrength: state.shadowStrength,
    autoTrim: state.autoTrim,
    format: state.format,
  });
  els.exportDimensions.textContent = `${dims.width} × ${dims.height}`;
}

function parseRgbaDimensions(mimeType, fallbackW, fallbackH) {
  const wMatch = /width\s*=\s*(\d+)/i.exec(mimeType || "");
  const hMatch = /height\s*=\s*(\d+)/i.exec(mimeType || "");
  return {
    width: wMatch ? parseInt(wMatch[1], 10) : fallbackW,
    height: hMatch ? parseInt(hMatch[1], 10) : fallbackH,
  };
}

/**
 * Fast zero-PNG-overhead segmentation pipeline:
 * 1. Hardware-scales oversized images to <=1024px on GPU Canvas.
 * 2. Passes raw RGBA bytes directly to segmentForeground (skips JS resize & PNG encode).
 * 3. Composites the returned alpha mask back onto the full native resolution photo.
 */
async function runFastSegmentation(fileOrBlob, model) {
  activeProgressListener = updateStageProgress;
  let originalBitmap = null;

  try {
    if (!readyModels.has(model) && warmupPromises.has(model)) {
      await warmupPromises.get(model);
    }

    const { segmentForeground } = await getBgLib();
    originalBitmap = await createImageBitmap(fileOrBlob);
    const origW = originalBitmap.width;
    const origH = originalBitmap.height;

    const scale = Math.min(1, INFERENCE_MAX_DIM / Math.max(origW, origH));
    const workW = Math.max(1, Math.round(origW * scale));
    const workH = Math.max(1, Math.round(origH * scale));

    const workCanvas = document.createElement("canvas");
    workCanvas.width = workW;
    workCanvas.height = workH;
    const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });
    workCtx.imageSmoothingEnabled = true;
    workCtx.imageSmoothingQuality = "high";
    workCtx.drawImage(originalBitmap, 0, 0, workW, workH);

    const workData = workCtx.getImageData(0, 0, workW, workH);
    const rawInputBlob = new Blob([workData.data.buffer], {
      type: `image/x-rgba8;width=${workW};height=${workH}`,
    });

    const maskBlob = await segmentForeground(
      rawInputBlob,
      buildModelConfig(model, state.device, updateStageProgress)
    );
    readyModels.add(model);
    updateEnginePill("ready", "AI Engine Ready", getThreadLabel());

    const { width: maskW, height: maskH } = parseRgbaDimensions(
      maskBlob.type,
      workW,
      workH
    );
    const maskBytes = new Uint8ClampedArray(await maskBlob.arrayBuffer());
    const maskImageData = new ImageData(maskBytes, maskW, maskH);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = maskW;
    maskCanvas.height = maskH;
    maskCanvas.getContext("2d").putImageData(maskImageData, 0, 0);

    // Apply mask onto full native resolution image via GPU Canvas
    const fgCanvas = document.createElement("canvas");
    fgCanvas.width = origW;
    fgCanvas.height = origH;
    const fgCtx = fgCanvas.getContext("2d");
    fgCtx.drawImage(originalBitmap, 0, 0, origW, origH);
    fgCtx.globalCompositeOperation = "destination-in";
    fgCtx.imageSmoothingEnabled = true;
    fgCtx.imageSmoothingQuality = "high";
    fgCtx.drawImage(maskCanvas, 0, 0, origW, origH);
    fgCtx.globalCompositeOperation = "source-over";

    return await createImageBitmap(fgCanvas);
  } finally {
    if (originalBitmap?.close) originalBitmap.close();
    activeProgressListener = null;
  }
}

async function handleImageInput(fileOrBlob, fileName = "image") {
  if (state.isProcessing) {
    showToast("Please wait for the current cutout to finish.", "info");
    return;
  }

  if (!fileOrBlob || !fileOrBlob.type.startsWith("image/")) {
    showToast("Please choose a valid image file (PNG, JPG, WebP).", "error");
    return;
  }

  const cleanName = fileName.replace(/\.[^/.]+$/, "") || "image";
  const originalUrl = URL.createObjectURL(fileOrBlob);

  els.uploadView.classList.add("hidden");
  els.editorView.classList.remove("hidden");
  els.btnNewImage.classList.remove("hidden");

  state.originalFile = fileOrBlob;
  state.fileName = cleanName;
  state.originalUrl = originalUrl;
  state.foregroundBitmap = null;
  state.trimBounds = null;

  els.originalImage.src = originalUrl;
  els.processTime.classList.add("hidden");

  const img = new Image();
  img.onload = () => {
    els.imageDimensions.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    els.exportDimensions.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    els.resultCanvas.width = img.naturalWidth;
    els.resultCanvas.height = img.naturalHeight;
    const ctx = els.resultCanvas.getContext("2d");
    ctx.clearRect(0, 0, img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, 0, 0);
  };
  img.src = originalUrl;

  setProcessingUI(true);
  updateStageProgress(readyModels.has(state.model) ? "compute:decode" : "fetch:init", 0, 0);

  const startedAt = performance.now();
  try {
    const foregroundBitmap = await runFastSegmentation(fileOrBlob, state.model);
    const trimBounds = computeTrimBounds(foregroundBitmap);
    const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);

    state.foregroundBitmap = foregroundBitmap;
    state.trimBounds = trimBounds;

    els.processTime.textContent = `${elapsedSec}s`;
    els.processTime.classList.remove("hidden");

    pushHistory({
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      name: cleanName,
      file: fileOrBlob,
      originalUrl,
      foregroundBitmap,
      trimBounds,
      width: foregroundBitmap.width,
      height: foregroundBitmap.height,
      elapsedSec,
    });

    setViewMode(state.autoTrim ? "result" : "compare");
    refreshComposite();
    showToast(`Cutout ready in ${elapsedSec}s`, "success");
  } catch (err) {
    console.error("Background removal failed:", err);
    showToast(`Processing failed: ${err?.message || "Unknown error"}`, "error", 5000);
  } finally {
    setProcessingUI(false);
  }
}

function pushHistory(entry) {
  state.activeItemId = entry.id;
  state.history.unshift(entry);
  if (state.history.length > MAX_HISTORY) {
    const removed = state.history.pop();
    if (removed?.originalUrl) URL.revokeObjectURL(removed.originalUrl);
    if (removed?.foregroundBitmap?.close) removed.foregroundBitmap.close();
  }
  renderHistoryStrip();
}

function renderHistoryStrip() {
  if (state.history.length <= 1) {
    els.historyStrip.classList.add("hidden");
    return;
  }
  els.historyStrip.classList.remove("hidden");
  els.historyList.innerHTML = "";

  for (const item of state.history) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `history-thumb ${item.id === state.activeItemId ? "active" : ""}`;
    btn.title = `${item.name} (${item.width}×${item.height})`;
    const thumbImg = document.createElement("img");
    thumbImg.src = item.originalUrl;
    thumbImg.alt = item.name;
    btn.appendChild(thumbImg);
    btn.addEventListener("click", () => selectHistoryItem(item.id));
    els.historyList.appendChild(btn);
  }
}

function selectHistoryItem(id) {
  const item = state.history.find((h) => h.id === id);
  if (!item || state.isProcessing) return;

  state.activeItemId = item.id;
  state.fileName = item.name;
  state.originalFile = item.file;
  state.originalUrl = item.originalUrl;
  state.foregroundBitmap = item.foregroundBitmap;
  state.trimBounds = item.trimBounds;

  els.originalImage.src = item.originalUrl;
  els.imageDimensions.textContent = `${item.width} × ${item.height}`;
  els.processTime.textContent = `${item.elapsedSec}s`;
  els.processTime.classList.remove("hidden");

  renderHistoryStrip();
  refreshComposite();
}

// Upload & Drag/Drop listeners
els.dropZone.addEventListener("click", (e) => {
  if (e.target.closest("#btnTrySample")) return;
  els.fileInput.click();
});

els.dropZone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.btnBrowse.addEventListener("click", (e) => {
  e.stopPropagation();
  els.fileInput.click();
});

els.fileInput.addEventListener("change", () => {
  const file = els.fileInput.files?.[0];
  if (file) handleImageInput(file, file.name);
  els.fileInput.value = "";
});

els.btnTrySample.addEventListener("click", async (e) => {
  e.stopPropagation();
  try {
    const blob = await createSampleImageBlob();
    await handleImageInput(blob, "studio-camera-sample.png");
  } catch {
    showToast("Could not create sample image.", "error");
  }
});

els.btnNewImage.addEventListener("click", () => {
  els.fileInput.click();
});

["dragenter", "dragover"].forEach((evtName) => {
  els.dropZone.addEventListener(evtName, (e) => {
    e.preventDefault();
    els.dropZone.classList.add("drag-over");
  });
});

["dragleave", "drop"].forEach((evtName) => {
  els.dropZone.addEventListener(evtName, (e) => {
    e.preventDefault();
    els.dropZone.classList.remove("drag-over");
  });
});

els.dropZone.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleImageInput(file, file.name);
});

els.stageViewport.addEventListener("dragover", (e) => e.preventDefault());
els.stageViewport.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) handleImageInput(file, file.name);
});

document.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        handleImageInput(file, "pasted-image.png");
        break;
      }
    }
  }
});

// Fast / HD Precision toggle in Editor Toolbar
els.precisionButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextModel = btn.dataset.model;
    if (!nextModel || nextModel === state.model || state.isProcessing) return;
    setPrecisionButtons(nextModel);
    if (state.originalFile) {
      handleImageInput(state.originalFile, state.fileName);
    }
  });
});

// View modes & stage backdrop switch
els.viewButtons.forEach((btn) => {
  btn.addEventListener("click", () => setViewMode(btn.dataset.view));
});

els.stageDots.forEach((dot) => {
  dot.addEventListener("click", () => {
    const bg = dot.dataset.stageBg;
    state.stageBackdrop = bg;
    els.stageDots.forEach((d) => d.classList.toggle("active", d === dot));
    els.stageViewport.classList.remove("checker-dark", "checker-light", "matte");
    els.stageViewport.classList.add(bg);
  });
});

// Interactive Before/After Slider
let draggingSlider = false;

function updateSliderFromPointer(clientX) {
  const rect = els.compareContainer.getBoundingClientRect();
  if (!rect.width) return;
  state.splitRatio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  updateCompareVisuals();
}

els.compareDivider.addEventListener("pointerdown", (e) => {
  draggingSlider = true;
  els.compareDivider.setPointerCapture(e.pointerId);
  updateSliderFromPointer(e.clientX);
});

els.compareDivider.addEventListener("pointermove", (e) => {
  if (!draggingSlider) return;
  updateSliderFromPointer(e.clientX);
});

els.compareDivider.addEventListener("pointerup", () => {
  draggingSlider = false;
});

els.compareDivider.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") {
    state.splitRatio = Math.max(0, state.splitRatio - 0.05);
    updateCompareVisuals();
  } else if (e.key === "ArrowRight") {
    state.splitRatio = Math.min(1, state.splitRatio + 0.05);
    updateCompareVisuals();
  }
});

// Background Tabs & Swatches
const BG_LABELS = {
  transparent: "Transparent",
  solid: "Solid Color",
  gradient: "Gradient",
  image: "Custom Photo",
};

els.bgTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const type = tab.dataset.bgTab;
    state.bgType = type;
    els.bgLabel.textContent = BG_LABELS[type];
    els.bgTabs.forEach((t) => t.classList.toggle("active", t === tab));
    Object.entries(els.bgPanels).forEach(([key, panel]) => {
      panel.classList.toggle("hidden", key !== type);
    });
    if (state.viewMode === "original") setViewMode("result");
    refreshComposite();
  });
});

els.solidSwatches.addEventListener("click", (e) => {
  const swatch = e.target.closest("[data-color]");
  if (!swatch) return;
  state.bgColor = swatch.dataset.color;
  els.solidSwatches.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
  swatch.classList.add("active");
  refreshComposite();
});

els.customColorInput.addEventListener("input", (e) => {
  state.bgColor = e.target.value;
  els.solidSwatches.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
  els.customColorInput.parentElement.classList.add("active");
  scheduleComposite();
});

els.gradientSwatches.addEventListener("click", (e) => {
  const swatch = e.target.closest("[data-grad]");
  if (!swatch) return;
  state.bgGradient = swatch.dataset.grad;
  els.gradientSwatches.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
  swatch.classList.add("active");
  refreshComposite();
});

els.btnUploadBgImage.addEventListener("click", () => els.bgImageInput.click());

els.bgImageInput.addEventListener("change", () => {
  const file = els.bgImageInput.files?.[0];
  if (!file) return;
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    state.bgImage = img;
    els.bgImageFitRow.classList.remove("hidden");
    refreshComposite();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast("Could not load background photo.", "error");
  };
  img.src = url;
  els.bgImageInput.value = "";
});

els.bgFitSelect.addEventListener("change", (e) => {
  state.bgFit = e.target.value;
  refreshComposite();
});

// Refinements
els.dehaloRange.addEventListener("input", (e) => {
  state.dehaloStrength = parseInt(e.target.value, 10);
  els.dehaloVal.textContent = `${state.dehaloStrength}%`;
  scheduleComposite();
});

els.featherRange.addEventListener("input", (e) => {
  state.featherPx = parseFloat(e.target.value);
  els.featherVal.textContent = `${state.featherPx} px`;
  scheduleComposite();
});

els.shadowRange.addEventListener("input", (e) => {
  state.shadowStrength = parseInt(e.target.value, 10);
  els.shadowVal.textContent = `${state.shadowStrength}%`;
  scheduleComposite();
});

els.autoTrimToggle.addEventListener("change", (e) => {
  state.autoTrim = e.target.checked;
  if (state.autoTrim && state.viewMode === "compare") {
    setViewMode("result");
  }
  refreshComposite();
});

els.btnResetRefinements.addEventListener("click", () => {
  state.dehaloStrength = 25;
  state.featherPx = 0;
  state.shadowStrength = 0;
  state.autoTrim = false;
  els.dehaloRange.value = "25";
  els.dehaloVal.textContent = "25%";
  els.featherRange.value = "0";
  els.featherVal.textContent = "0 px";
  els.shadowRange.value = "0";
  els.shadowVal.textContent = "0%";
  els.autoTrimToggle.checked = false;
  refreshComposite();
});

// Export Controls
els.formatPills.forEach((pill) => {
  pill.addEventListener("click", () => {
    state.format = pill.dataset.format;
    els.formatPills.forEach((p) => p.classList.toggle("active", p === pill));
    els.qualityRow.classList.toggle("hidden", state.format === "image/png");
    refreshComposite();
  });
});

els.qualityRange.addEventListener("input", (e) => {
  const pct = parseInt(e.target.value, 10);
  state.quality = pct / 100;
  els.qualityVal.textContent = `${pct}%`;
});

els.btnDownload.addEventListener("click", async () => {
  if (!state.foregroundBitmap) return;
  try {
    const ext =
      state.format === "image/png" ? "png" : state.format === "image/webp" ? "webp" : "jpg";
    const blob = await canvasToBlob(els.resultCanvas, state.format, state.quality);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${state.fileName}-cutout.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Downloaded ${a.download}`, "success");
  } catch {
    showToast("Failed to export image.", "error");
  }
});

els.btnCopy.addEventListener("click", async () => {
  if (!state.foregroundBitmap) return;
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    showToast("Image clipboard copy is not supported in this browser.", "error");
    return;
  }
  try {
    const blob = await canvasToBlob(els.resultCanvas, "image/png", 1);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showToast("Copied PNG to clipboard.", "success");
  } catch {
    showToast("Clipboard permission denied. Use Download instead.", "error");
  }
});

// Boot: enable multi-threaded WASM SIMD via Service Worker, then warm up Fast AI immediately
(async function boot() {
  const reloading = await ensureCrossOriginIsolation();
  if (!reloading) {
    startAutoWarmup(FAST_MODEL);
  }
})();
