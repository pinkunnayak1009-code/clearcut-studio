/**
 * High-precision Canvas compositor for background replacement,
 * alpha halo cleanup, edge-only feathering, studio shadows, and auto-trimming.
 */

const GRADIENT_PRESET_MAP = {
  "linear-gradient(135deg, #6366f1 0%, #a855f7 50%, #ec4899 100%)": [
    [0, "#6366f1"],
    [0.5, "#a855f7"],
    [1, "#ec4899"],
  ],
  "linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)": [
    [0, "#0ea5e9"],
    [1, "#2563eb"],
  ],
  "linear-gradient(135deg, #f97316 0%, #db2777 100%)": [
    [0, "#f97316"],
    [1, "#db2777"],
  ],
  "linear-gradient(135deg, #10b981 0%, #06b6d4 100%)": [
    [0, "#10b981"],
    [1, "#06b6d4"],
  ],
  "linear-gradient(135deg, #1e293b 0%, #090d16 100%)": [
    [0, "#1e293b"],
    [1, "#090d16"],
  ],
  "linear-gradient(135deg, #fdfbfb 0%, #ebedee 100%)": [
    [0, "#fdfbfb"],
    [1, "#ebedee"],
  ],
  "linear-gradient(135deg, #fde68a 0%, #fca5a5 100%)": [
    [0, "#fde68a"],
    [1, "#fca5a5"],
  ],
  "linear-gradient(135deg, #c7d2fe 0%, #fbcfe8 100%)": [
    [0, "#c7d2fe"],
    [1, "#fbcfe8"],
  ],
};

/**
 * Computes the tight bounding box of non-transparent pixels in an image.
 */
export function computeTrimBounds(imageSource, alphaThreshold = 14) {
  const w = imageSource.width;
  const h = imageSource.height;
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(imageSource, 0, 0);

  const { data } = ctx.getImageData(0, 0, w, h);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { sx: 0, sy: 0, sw: w, sh: h };
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const pad = Math.round(Math.max(boxW, boxH) * 0.04);

  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const ex = Math.min(w, maxX + 1 + pad);
  const ey = Math.min(h, maxY + 1 + pad);

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

function drawBackground(ctx, width, height, options) {
  const { bgType, bgColor, bgGradient, bgImage, bgFit } = options;

  if (bgType === "transparent") {
    return;
  }

  if (bgType === "solid") {
    ctx.fillStyle = bgColor || "#ffffff";
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (bgType === "gradient") {
    const stops = GRADIENT_PRESET_MAP[bgGradient] || [
      [0, "#6366f1"],
      [1, "#ec4899"],
    ];
    const grad = ctx.createLinearGradient(0, 0, width, height);
    for (const [offset, color] of stops) {
      grad.addColorStop(offset, color);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (bgType === "image" && bgImage) {
    const imgW = bgImage.naturalWidth || bgImage.width;
    const imgH = bgImage.naturalHeight || bgImage.height;
    if (!imgW || !imgH) return;

    const scale =
      bgFit === "contain"
        ? Math.min(width / imgW, height / imgH)
        : Math.max(width / imgW, height / imgH);

    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const dx = (width - drawW) / 2;
    const dy = (height - drawH) / 2;

    if (bgFit === "contain") {
      ctx.fillStyle = "#0b0f19";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bgImage, dx, dy, drawW, drawH);
  }
}

/**
 * Tightens semi-transparent edge alpha via a smoothstep curve to eliminate
 * residual background halos while preserving natural hair/fur transitions.
 */
function applyAlphaCleanup(ctx, width, height, dehaloStrength) {
  if (!dehaloStrength || dehaloStrength <= 0) return;

  const strength = Math.min(1, Math.max(0, dehaloStrength / 100));
  const lowCut = strength * 68;
  const highCut = 255 - strength * 22;
  const span = Math.max(1, highCut - lowCut);

  // Build 256-entry lookup table for instant O(n) processing
  const lut = new Uint8ClampedArray(256);
  for (let a = 0; a < 256; a++) {
    if (a <= lowCut) {
      lut[a] = 0;
    } else if (a >= highCut) {
      lut[a] = 255;
    } else {
      const t = (a - lowCut) / span;
      lut[a] = Math.round(t * t * (3 - 2 * t) * 255);
    }
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const { data } = imageData;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a > 0 && a < 255) {
      data[i] = lut[a];
    }
  }
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Produces a foreground canvas with halo cleanup and edge-only alpha feathering.
 */
function buildForegroundLayer(foreground, bounds, dehaloStrength, featherPx) {
  const { sx, sy, sw, sh } = bounds;
  const layer = document.createElement("canvas");
  layer.width = sw;
  layer.height = sh;
  const ctx = layer.getContext("2d", { willReadFrequently: dehaloStrength > 0 });

  ctx.drawImage(foreground, sx, sy, sw, sh, 0, 0, sw, sh);
  applyAlphaCleanup(ctx, sw, sh, dehaloStrength);

  if (featherPx > 0) {
    const mask = document.createElement("canvas");
    mask.width = sw;
    mask.height = sh;
    const mCtx = mask.getContext("2d");
    mCtx.filter = `blur(${featherPx}px)`;
    mCtx.drawImage(layer, 0, 0);

    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }

  return layer;
}

/**
 * Renders the final composited image onto targetCanvas and returns { width, height }.
 */
export function renderComposite(targetCanvas, foreground, trimBounds, options) {
  const bounds =
    options.autoTrim && trimBounds
      ? trimBounds
      : { sx: 0, sy: 0, sw: foreground.width, sh: foreground.height };

  const { sw, sh } = bounds;
  targetCanvas.width = sw;
  targetCanvas.height = sh;

  const ctx = targetCanvas.getContext("2d");
  ctx.clearRect(0, 0, sw, sh);

  if (options.bgType === "transparent" && options.format === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, sw, sh);
  } else {
    drawBackground(ctx, sw, sh, options);
  }

  const fgLayer = buildForegroundLayer(
    foreground,
    bounds,
    options.dehaloStrength ?? 25,
    options.featherPx || 0
  );

  if (options.shadowStrength > 0) {
    const scaleFactor = Math.max(sw, sh) / 1000;
    const blur = Math.max(8, Math.round((options.shadowStrength / 100) * 44 * scaleFactor));
    const offsetY = Math.round((options.shadowStrength / 100) * 20 * scaleFactor);
    const alpha = Math.min(0.65, (options.shadowStrength / 100) * 0.54);

    ctx.save();
    ctx.shadowColor = `rgba(0, 0, 0, ${alpha.toFixed(2)})`;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = offsetY;
    ctx.drawImage(fgLayer, 0, 0);
    ctx.restore();
  } else {
    ctx.drawImage(fgLayer, 0, 0);
  }

  return { width: sw, height: sh };
}

export function canvasToBlob(canvas, format = "image/png", quality = 0.94) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode image."));
      },
      format,
      quality
    );
  });
}
