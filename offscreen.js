// Offscreen document: turns screenshots/images into a PDF and gives back a blob: URL to download.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  handle(msg).then(
    (r) => sendResponse({ ok: true, ...r }),
    (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }),
  );
  return true;
});

async function handle(msg) {
  switch (msg.type) {
    case 'image-to-pdf': {
      const jpeg = msg.mime === 'image/jpeg' && msg.base64 && !msg.crop
        ? base64ToBytes(msg.base64)
        : await toJpeg(msg.dataUrl || `data:${msg.mime || 'image/png'};base64,${msg.base64}`, msg.crop);
      const pdf = GsaPdf.fromJpeg(jpeg, { title: msg.title });
      return { url: URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' })), bytes: pdf.length };
    }
    case 'compose-pdf': {
      const jpeg = await composePage(msg);
      const pdf = GsaPdf.fromJpeg(jpeg, { title: msg.title });
      return { url: URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' })), bytes: pdf.length };
    }
    case 'bytes-to-url': {
      const bytes = base64ToBytes(msg.base64);
      return { url: URL.createObjectURL(new Blob([bytes], { type: msg.mime || 'application/octet-stream' })) };
    }
    case 'revoke':
      setTimeout(() => URL.revokeObjectURL(msg.url), 10000);
      return {};
    default:
      throw new Error(`Unknown request: ${msg.type}`);
  }
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// {base64, mime} or {dataUrl, crop} → ImageBitmap (cropped if asked)
async function loadImage(img) {
  const blob = img.base64
    ? new Blob([base64ToBytes(img.base64)], { type: img.mime || 'image/png' })
    : await (await fetch(img.dataUrl)).blob();
  if (!img.crop) return createImageBitmap(blob);
  const full = await createImageBitmap(blob);
  const k = full.width / img.crop.viewportWidth;
  const sx = Math.max(0, Math.round(img.crop.x * k));
  const sy = Math.max(0, Math.round(img.crop.y * k));
  const sw = Math.min(full.width - sx, Math.round((img.crop.x + img.crop.width) * k) - sx);
  const sh = Math.min(full.height - sy, Math.round((img.crop.y + img.crop.height) * k) - sy);
  if (sw < 1 || sh < 1) throw new Error('Nothing to capture — the certificate is off-screen.');
  const out = await createImageBitmap(full, sx, sy, sw, sh);
  full.close();
  return out;
}

// ---------- colour helpers ----------
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;
function parseColor(c) {
  const m = String(c || '').match(/rgba?\(([^)]+)\)/);
  if (m) return m[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number);
  const h = String(c || '').match(/^#([0-9a-f]{6})$/i);
  return h ? [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16)) : null;
}
const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function samplePixels(bmp, maxSide = 160) {
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

// Most prominent vivid colour on the certificate (lime on Gray Swan) — used for accents.
function pickAccent(bmp) {
  const { data } = samplePixels(bmp);
  const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    const v = max / 255; const s = max ? (max - min) / max : 0;
    if (s < 0.55 || v < 0.55) continue;
    let h;
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    const bin = bins[Math.floor((((h * 60) + 360) % 360) / 15)];
    const w = s * v;
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  const best = bins.reduce((a, x) => (x.w > a.w ? x : a));
  return best.w > 2 ? [best.r / best.w, best.g / best.w, best.b / best.w].map(Math.round) : null;
}

// Logo → single-colour silhouette canvas (works for transparent PNGs and logos on a solid box).
function silhouette(bmp, color, maxSide = 900) {
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const at = (x, y) => (y * c.width + x) * 4;
  const corners = [at(0, 0), at(c.width - 1, 0), at(0, c.height - 1), at(c.width - 1, c.height - 1)];
  const opaque = corners.every((i) => d[i + 3] > 200);
  const bgL = opaque ? corners.reduce((s, i) => s + luminance([d[i], d[i + 1], d[i + 2]]), 0) / 4 : 0;
  for (let i = 0; i < d.length; i += 4) {
    let a = d[i + 3] / 255;
    if (opaque) a = Math.min(1, Math.abs(luminance([d[i], d[i + 1], d[i + 2]]) - bgL) * 2.5);
    d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, opaque };
}

// The site logo bitmap (for the header): wordmark or symbol, transparent or a solid app-icon
// tile, light or dark.
function iconLogo(bmp) {
  const { data, w, h } = samplePixels(bmp, 96);
  const at = (x, y) => data[(y * w + x) * 4 + 3];
  const opaque = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)].every((a) => a > 200);
  let lum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 128) { lum += luminance([data[i], data[i + 1], data[i + 2]]); n++; }
  }
  return {
    img: bmp,
    w: bmp.width,
    h: bmp.height,
    opaque,
    lum: n ? lum / n : 0.5,
    wordmark: bmp.width / bmp.height >= 2.2,
  };
}

// ---------- page layout ----------
// Certificate (+ details below it), optional watermark, on the popup's background colour.
async function composePage({ main: mainImg, details: detailsImg, background, portrait, watermark }) {
  const main = await loadImage(mainImg);
  const details = detailsImg ? await loadImage(detailsImg) : null;
  // The site's logo (from its navbar / app icon) — not the emblem printed on the certificate.
  let logo = null;
  if (watermark && watermark.logo) {
    try { logo = iconLogo(await createImageBitmap(await (await fetch(watermark.logo)).blob())); } catch { logo = null; }
  }

  let bg = parseColor(background);
  if (!bg) { // no page colour known: use the certificate's corner pixel
    const { data } = samplePixels(main, 8);
    bg = [data[0], data[1], data[2]];
  }
  const dark = luminance(bg) < 0.5;
  const ink = dark ? [255, 255, 255] : [17, 24, 39];
  const accent = (watermark && pickAccent(main)) || (dark ? [212, 255, 0] : [190, 18, 60]);

  const U = main.width / 100; // layout unit: 1% of the certificate's width
  const margin = Math.round(U * 6);
  const gap = Math.round(U * 4.5);
  const headerH = watermark ? Math.round(U * 8) : 0;
  const footerH = watermark ? Math.round(U * 7) : 0;
  const contentW = Math.max(main.width, details ? details.width : 0);
  const contentH = main.height + (details ? gap + details.height : 0);
  const W = contentW + margin * 2;
  let H = margin * 2 + headerH + footerH + contentH;
  if (portrait) H = Math.max(H, Math.round(W * Math.SQRT2)); // at least A4-portrait tall

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = rgba(bg, 1);
  ctx.fillRect(0, 0, W, H);

  const top = margin + headerH + Math.round((H - margin * 2 - headerH - footerH - contentH) / 2);
  const left = margin + Math.round((contentW - main.width) / 2);

  if (watermark) drawBackdrop(ctx, { W, H, U, ink, accent, top, left, main });

  ctx.drawImage(main, left, top);
  if (details) ctx.drawImage(details, margin + Math.round((contentW - details.width) / 2), top + main.height + gap);

  if (watermark) {
    drawHeaderFooter(ctx, { W, H, U, margin, headerH, footerH, ink, accent, logo, watermark });
    drawOverlay(ctx, { W, H, U, ink, watermark });
  }

  main.close();
  details?.close();
  if (logo && logo.img.close) logo.img.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  return new Uint8Array(await blob.arrayBuffer());
}

const MONO = '"Cascadia Mono", Consolas, "Courier New", monospace';
const SANS = '"Segoe UI", Arial, Helvetica, sans-serif';

// Under the content: faint grid, accent glow, corner pixel motifs, thin frame with brackets.
function drawBackdrop(ctx, { W, H, U, ink, accent, top, left, main }) {
  ctx.save();
  ctx.strokeStyle = rgba(ink, 0.035);
  ctx.lineWidth = Math.max(1, U * 0.08);
  const step = U * 2.5;
  ctx.beginPath();
  for (let x = step; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = step; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();

  const cx = W / 2;
  const cy = top + main.height * 0.45;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, W * 0.75);
  glow.addColorStop(0, rgba(accent, 0.13));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // soft neon halo right behind the certificate
  ctx.shadowColor = rgba(accent, 0.35);
  ctx.shadowBlur = U * 5;
  ctx.fillStyle = rgba(ink, 0.02);
  ctx.fillRect(left, top, main.width, main.height);
  ctx.shadowColor = 'transparent';

  // pixel staircase in each corner (echoes the certificate's own corners)
  const P = [[1, 1, 0, 1, 0, 0, 1], [1, 0, 1, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]];
  const s = U * 1.1;
  const inset = U * 1.6;
  for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    P.forEach((row, j) => row.forEach((on, i) => {
      if (!on) return;
      const x = fx ? W - inset - (i + 1) * s : inset + i * s;
      const y = fy ? H - inset - (j + 1) * s : inset + j * s;
      ctx.fillStyle = rgba(accent, (i + j) % 3 === 0 ? 0.55 : 0.3);
      ctx.fillRect(x, y, s * 0.92, s * 0.92);
    }));
  }

  // thin frame + bright corner brackets
  const f = U * 3.2;
  ctx.strokeStyle = rgba(ink, 0.12);
  ctx.lineWidth = Math.max(1, U * 0.1);
  ctx.strokeRect(f, f, W - 2 * f, H - 2 * f);
  ctx.strokeStyle = rgba(accent, 0.85);
  ctx.lineWidth = U * 0.3;
  const L = U * 4;
  ctx.beginPath();
  for (const [x, y, dx, dy] of [[f, f, 1, 1], [W - f, f, -1, 1], [f, H - f, 1, -1], [W - f, H - f, -1, -1]]) {
    ctx.moveTo(x, y + dy * L); ctx.lineTo(x, y); ctx.lineTo(x + dx * L, y);
  }
  ctx.stroke();
  ctx.restore();
}

function spaced(ctx, text, x, y, tracking, align = 'left') {
  const chars = [...text];
  const width = chars.reduce((w, ch) => w + ctx.measureText(ch).width + tracking, -tracking);
  let cx = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
  for (const ch of chars) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + tracking; }
  return width;
}

// Header (logo + brand · CERTIFICATE) and footer (ID · export date) in the page margins.
function drawHeaderFooter(ctx, { W, H, U, margin, headerH, footerH, ink, accent, logo, watermark }) {
  ctx.save();
  ctx.textBaseline = 'middle';
  const hy = margin + headerH * 0.4;
  let x = margin;
  let showBrand = true;
  if (logo && Math.min(logo.w, logo.h) >= 24) {
    let lh = headerH * (logo.wordmark ? 0.46 : 0.62);
    let lw = lh * (logo.w / logo.h);
    if (lw > W * 0.42) { lw = W * 0.42; lh = lw * (logo.h / logo.w); }
    const bgLum = luminance(ink) > 0.5 ? 0.1 : 0.9; // page is dark when ink is light
    const invisible = !logo.opaque && Math.abs(logo.lum - bgLum) < 0.25;
    if (logo.wordmark) showBrand = false; // the wordmark already says the name
    if (invisible) { // e.g. the dark variant of the logo on our dark page → draw it in the ink colour
      ctx.drawImage(silhouette(logo.img, ink, 1600).canvas, x, hy - lh / 2, lw, lh);
    } else if (logo.opaque) { // a square app icon: show it as a small rounded tile, not stretched
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, hy - lh / 2, lw, lh, lh * 0.22);
      ctx.clip();
      ctx.drawImage(logo.img, x, hy - lh / 2, lw, lh);
      ctx.restore();
    } else {
      ctx.drawImage(logo.img, x, hy - lh / 2, lw, lh);
    }
    x += lw + U * 1.6;
  }
  if (showBrand) {
    ctx.fillStyle = rgba(ink, 0.92);
    ctx.font = `700 ${U * 2.1}px ${SANS}`;
    spaced(ctx, watermark.brand || 'CERTIFICATE', x, hy, U * 0.35);
  }
  ctx.fillStyle = rgba(accent, 1);
  ctx.font = `600 ${U * 1.5}px ${MONO}`;
  spaced(ctx, 'CERTIFICATE', W - margin, hy, U * 0.45, 'right');
  // rule under the header: faint line with an accent segment
  const ry = margin + headerH * 0.85;
  ctx.fillStyle = rgba(ink, 0.14);
  ctx.fillRect(margin, ry, W - 2 * margin, Math.max(1, U * 0.12));
  ctx.fillStyle = rgba(accent, 1);
  ctx.fillRect(margin, ry - U * 0.1, U * 12, U * 0.32);

  // footer
  const fy = H - margin - footerH * 0.35;
  const fr = H - margin - footerH * 0.8;
  ctx.fillStyle = rgba(ink, 0.14);
  ctx.fillRect(margin, fr, W - 2 * margin, Math.max(1, U * 0.12));
  ctx.font = `500 ${U * 1.35}px ${MONO}`;
  ctx.fillStyle = rgba(ink, 0.6);
  spaced(ctx, watermark.id ? `ID ${watermark.id}` : (watermark.brand || ''), margin, fy, U * 0.3);
  ctx.fillStyle = rgba(ink, 0.45);
  spaced(ctx, `EXPORTED ${watermark.date || ''}`.trim(), W - margin, fy, U * 0.3, 'right');
  // little pixel row in the middle of the footer
  const n = 9;
  const s = U * 0.7;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = rgba(accent, i % 2 ? 0.35 : 0.85);
    ctx.fillRect(W / 2 - (n * s * 1.6) / 2 + i * s * 1.6, fy - s / 2, s, s);
  }
  ctx.restore();
}

// On top of everything, very faint: diagonal "BRAND • ID" microtext.
function drawOverlay(ctx, { W, H, U, ink, watermark }) {
  ctx.save();
  const phrase = [watermark.brand, watermark.id].filter(Boolean).join('  •  ');
  if (phrase) {
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.font = `600 ${U * 1.5}px ${MONO}`;
    ctx.fillStyle = rgba(ink, 0.045);
    ctx.textBaseline = 'middle';
    const unit = `${phrase}  •  `;
    const unitW = ctx.measureText(unit).width;
    const R = Math.hypot(W, H) / 2 + unitW;
    const rowGap = U * 7;
    for (let y = -R, row = 0; y < R; y += rowGap, row++) {
      for (let x = -R - (row % 2) * unitW / 2; x < R; x += unitW) ctx.fillText(unit, x, y);
    }
  }
  ctx.restore();
}

// Decode any image the browser understands, optionally crop it, and re-encode as JPEG on white.
// (createImageBitmap/OffscreenCanvas work in this hidden document; <img>.decode() does not.)
async function toJpeg(src, crop) {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  let sx = 0;
  let sy = 0;
  let sw = bmp.width;
  let sh = bmp.height;
  if (crop) {
    const k = bmp.width / crop.viewportWidth;
    sx = Math.max(0, Math.round(crop.x * k));
    sy = Math.max(0, Math.round(crop.y * k));
    sw = Math.min(bmp.width - sx, Math.round((crop.x + crop.width) * k) - sx);
    sh = Math.min(bmp.height - sy, Math.round((crop.y + crop.height) * k) - sy);
  }
  if (sw < 1 || sh < 1) throw new Error('Nothing to capture — the certificate is off-screen.');
  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  return new Uint8Array(await blob.arrayBuffer());
}
