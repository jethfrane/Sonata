// @ts-check
// Lazy-loaded QR & OCR image import engine (0 bytes in first-load bundle).

export const MAX_IMPORT_IMAGES = 10;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_OCR_DIM = 2400;

/** Zero out a temporary canvas backing store so large image buffers are freed immediately. @param {HTMLCanvasElement|null} canvas */
function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Decode a QR code from an image file using BarcodeDetector, falling back to jsQR.
 * @param {File|Blob} file
 * @returns {Promise<string>}
 */
export async function decodeQrFromImage(file) {
  if (file.size > MAX_IMAGE_BYTES) throw new Error("image-too-large");
  const bmp = await createImageBitmap(file);
  try {
    const BD = /** @type {any} */ (globalThis).BarcodeDetector;
    if (BD) {
      try {
        const detector = new BD({ formats: ["qr_code"] });
        const codes = await detector.detect(bmp);
        const raw = String(codes?.[0]?.rawValue || "").trim();
        if (raw) return raw;
      } catch { /* fall through to jsQR */ }
    }
    const maxDim = Math.max(1, bmp.width, bmp.height);
    const scale = maxDim > 1200 ? 1200 / maxDim : 1;
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    try {
      const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
      ctx.drawImage(bmp, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const mod = await import("jsqr");
      const jsQR = /** @type {any} */ (mod.default || mod);
      const code = jsQR(imgData.data, w, h);
      return String(code?.data || "").trim();
    } finally {
      releaseCanvas(canvas);
    }
  } catch {
    return "";
  } finally {
    bmp.close?.();
  }
}

/**
 * Upscale small screenshots (and cap oversized ones) with grayscale contrast for cleaner chord OCR.
 * @param {File|Blob} file
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function preprocessImageForOcr(file) {
  if (file.size > MAX_IMAGE_BYTES) throw new Error("image-too-large");
  const bmp = await createImageBitmap(file);
  try {
    const maxDim = Math.max(1, bmp.width, bmp.height);
    const scale = maxDim > MAX_OCR_DIM
      ? MAX_OCR_DIM / maxDim
      : (bmp.width < 1400 ? Math.min(2, MAX_OCR_DIM / maxDim) : 1);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
      d[i] = d[i + 1] = d[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  } finally {
    bmp.close?.();
  }
}

/**
 * Run on-device Tesseract.js OCR on a chord chart image.
 * @param {File|Blob} file
 * @param {(pct: number) => void} [onProgress]
 * @returns {Promise<string>}
 */
export async function ocrChordImage(file, onProgress) {
  const canvas = await preprocessImageForOcr(file);
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m) => {
      if (onProgress && m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress(Math.round(m.progress * 100));
      }
    }
  });
  try {
    const res = await worker.recognize(canvas);
    return String(res?.data?.text || "").trim();
  } finally {
    releaseCanvas(canvas);
    await worker.terminate();
  }
}

/**
 * Scan up to MAX_IMPORT_IMAGES files: QR codes first, otherwise OCR chord text.
 * @param {File[]} files
 * @param {(info: { index: number, total: number, pct: number }) => void} [onProgress]
 * @returns {Promise<Array<{ kind: "qr"|"chart", name: string, text: string }>>}
 */
export async function processImportImages(files, onProgress) {
  const list = files.slice(0, MAX_IMPORT_IMAGES);
  /** @type {Array<{ kind: "qr"|"chart", name: string, text: string }>} */
  const out = [];
  /** @type {any} */
  let worker = null;
  let currentIndex = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      currentIndex = i + 1;
      onProgress?.({ index: currentIndex, total: list.length, pct: 0 });
      const qr = await decodeQrFromImage(f);
      if (qr) {
        out.push({ kind: "qr", name: f.name || `image-${i + 1}`, text: qr });
        continue;
      }
      const canvas = await preprocessImageForOcr(f);
      try {
        if (!worker) {
          const { createWorker } = await import("tesseract.js");
          worker = await createWorker("eng", 1, {
            logger: (m) => {
              if (onProgress && m.status === "recognizing text" && typeof m.progress === "number") {
                onProgress({ index: currentIndex, total: list.length, pct: Math.round(m.progress * 100) });
              }
            }
          });
        }
        const res = await worker.recognize(canvas);
        const text = String(res?.data?.text || "").trim();
        if (text) out.push({ kind: "chart", name: f.name || `image-${i + 1}`, text });
      } finally {
        releaseCanvas(canvas);
      }
    }
    return out;
  } finally {
    if (worker) await worker.terminate();
  }
}
