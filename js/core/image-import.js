// @ts-check
// Lazy-loaded QR & OCR image import engine (0 bytes in first-load bundle).

export const MAX_IMPORT_IMAGES = 10;

/**
 * Decode a QR code from an image file using the browser's native BarcodeDetector.
 * @param {File|Blob} file
 * @returns {Promise<string>}
 */
export async function decodeQrFromImage(file) {
  const BD = /** @type {any} */ (globalThis).BarcodeDetector;
  if (!BD) return "";
  try {
    const detector = new BD({ formats: ["qr_code"] });
    const bmp = await createImageBitmap(file);
    try {
      const codes = await detector.detect(bmp);
      const raw = codes?.[0]?.rawValue || "";
      return String(raw).trim();
    } finally {
      bmp.close?.();
    }
  } catch {
    return "";
  }
}

/**
 * Upscale small screenshots and boost grayscale contrast for cleaner chord OCR.
 * @param {File|Blob} file
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function preprocessImageForOcr(file) {
  const bmp = await createImageBitmap(file);
  try {
    const scale = bmp.width < 1400 ? Math.min(2, 2400 / Math.max(1, bmp.width)) : 1;
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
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
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    onProgress?.({ index: i + 1, total: list.length, pct: 0 });
    const qr = await decodeQrFromImage(f);
    if (qr) {
      out.push({ kind: "qr", name: f.name || `image-${i + 1}`, text: qr });
      continue;
    }
    const text = await ocrChordImage(f, (pct) => onProgress?.({ index: i + 1, total: list.length, pct }));
    if (text) out.push({ kind: "chart", name: f.name || `image-${i + 1}`, text });
  }
  return out;
}
