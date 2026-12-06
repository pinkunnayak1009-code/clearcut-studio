/**
 * Generates a realistic high-contrast sample image locally via Canvas
 * so "Try Sample Image" works offline/CORS-free without external requests.
 */
export function createSampleImageBlob() {
  const width = 900;
  const height = 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  // Warm sunlit room wall background
  const wallGrad = ctx.createLinearGradient(0, 0, width, height * 0.72);
  wallGrad.addColorStop(0, "#1e293b");
  wallGrad.addColorStop(0.55, "#334155");
  wallGrad.addColorStop(1, "#475569");
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft window light beam on wall
  const lightGrad = ctx.createRadialGradient(210, 140, 20, 240, 200, 420);
  lightGrad.addColorStop(0, "rgba(253, 224, 71, 0.32)");
  lightGrad.addColorStop(0.6, "rgba(251, 146, 60, 0.12)");
  lightGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = lightGrad;
  ctx.fillRect(0, 0, width, height);

  // Wooden desk surface
  const deskY = 475;
  const deskGrad = ctx.createLinearGradient(0, deskY, 0, height);
  deskGrad.addColorStop(0, "#9a6b47");
  deskGrad.addColorStop(1, "#5c3b23");
  ctx.fillStyle = deskGrad;
  ctx.fillRect(0, deskY, width, height - deskY);

  // Desk edge highlight
  ctx.fillStyle = "rgba(255, 235, 210, 0.25)";
  ctx.fillRect(0, deskY, width, 3);

  // Background plant leaf silhouettes (out-of-focus props)
  ctx.save();
  ctx.fillStyle = "rgba(22, 101, 52, 0.55)";
  ctx.beginPath();
  ctx.ellipse(115, 290, 58, 120, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(790, 260, 50, 110, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Contact shadow under subject (camera)
  const shadowGrad = ctx.createRadialGradient(450, 540, 30, 450, 540, 200);
  shadowGrad.addColorStop(0, "rgba(15, 10, 5, 0.65)");
  shadowGrad.addColorStop(1, "rgba(15, 10, 5, 0)");
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.ellipse(450, 545, 200, 36, 0, 0, Math.PI * 2);
  ctx.fill();

  // Foreground Subject: Vintage Studio Camera
  // Camera top prism / viewfinder
  ctx.fillStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.moveTo(355, 235);
  ctx.lineTo(395, 188);
  ctx.lineTo(505, 188);
  ctx.lineTo(545, 235);
  ctx.closePath();
  ctx.fill();

  // Shutter dial & mode dial
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(285, 212, 52, 24);
  ctx.fillRect(565, 214, 46, 22);
  ctx.fillStyle = "#ef4444";
  ctx.beginPath();
  ctx.arc(311, 212, 9, 0, Math.PI * 2);
  ctx.fill();

  // Main camera body (metallic silver top + textured charcoal leatherette)
  ctx.fillStyle = "#cbd5e1";
  roundRect(ctx, 250, 235, 400, 68, { tl: 16, tr: 16, bl: 0, br: 0 });
  ctx.fill();

  const bodyGrad = ctx.createLinearGradient(250, 303, 650, 530);
  bodyGrad.addColorStop(0, "#1f2937");
  bodyGrad.addColorStop(0.5, "#111827");
  bodyGrad.addColorStop(1, "#090d16");
  ctx.fillStyle = bodyGrad;
  roundRect(ctx, 250, 300, 400, 235, { tl: 0, tr: 0, bl: 18, br: 18 });
  ctx.fill();

  // Subtle grip texture highlight
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  roundRect(ctx, 260, 312, 82, 210, { tl: 10, tr: 10, bl: 12, br: 12 });
  ctx.fill();

  // Lens outer barrel
  ctx.beginPath();
  ctx.arc(465, 412, 122, 0, Math.PI * 2);
  ctx.fillStyle = "#0f172a";
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = "#94a3b8";
  ctx.stroke();

  // Lens inner ring
  ctx.beginPath();
  ctx.arc(465, 412, 96, 0, Math.PI * 2);
  ctx.fillStyle = "#1e293b";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#475569";
  ctx.stroke();

  // Lens glass gradient reflection
  const glassGrad = ctx.createRadialGradient(440, 385, 8, 465, 412, 78);
  glassGrad.addColorStop(0, "#38bdf8");
  glassGrad.addColorStop(0.35, "#312e81");
  glassGrad.addColorStop(0.75, "#0f172a");
  glassGrad.addColorStop(1, "#020617");
  ctx.beginPath();
  ctx.arc(465, 412, 76, 0, Math.PI * 2);
  ctx.fillStyle = glassGrad;
  ctx.fill();

  // Specular highlights on lens glass
  ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
  ctx.beginPath();
  ctx.ellipse(435, 378, 18, 9, -0.55, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(167, 243, 208, 0.45)";
  ctx.beginPath();
  ctx.arc(492, 444, 11, 0, Math.PI * 2);
  ctx.fill();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not generate sample image"))),
      "image/png"
    );
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r.tl, y);
  ctx.lineTo(x + w - r.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r.tr);
  ctx.lineTo(x + w, y + h - r.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r.br, y + h);
  ctx.lineTo(x + r.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r.bl);
  ctx.lineTo(x, y + r.tl);
  ctx.quadraticCurveTo(x, y, x + r.tl, y);
  ctx.closePath();
}
