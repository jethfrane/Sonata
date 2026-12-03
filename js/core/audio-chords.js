// @ts-check
// Client-side Audio-to-Chords: validates audio files (magic bytes, 25 MB, 10 min),
// decodes in-memory via AudioContext, analyzes in a Web Worker, and formats as Sonata rhythm-slash charts.

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_AUDIO_SECONDS = 600; // 10 minutes
const TARGET_SAMPLE_RATE = 11025;
const ALLOWED_EXT = /\.(mp3|wav|m4a|ogg|flac|aac|webm)$/i;

/**
 * Verify file extension/MIME and magic-byte header before decoding.
 * @param {Uint8Array} bytes
 * @param {string} [filename]
 * @param {string} [mime]
 * @returns {{ ok: boolean, reason?: string }}
 */
export function validateAudioHeader(bytes, filename = "", mime = "") {
  if (filename && !ALLOWED_EXT.test(filename) && (!mime || !/^audio\//i.test(mime))) {
    return { ok: false, reason: "unsupported-format" };
  }
  if (!bytes || bytes.length < 12) return { ok: false, reason: "invalid-audio" };
  const b = bytes;
  const isId3 = b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33; // "ID3"
  const isWav = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45; // RIFF....WAVE
  const isFlac = b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43; // fLaC
  const isOgg = b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53; // OggS
  const isFtyp = b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70; // ....ftyp (M4A/MP4)
  const isWebm = b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3; // WebM/Matroska
  const isAiff = b[0] === 0x46 && b[1] === 0x4f && b[2] === 0x52 && b[3] === 0x4d; // FORM (AIFF)
  const isCaf = b[0] === 0x63 && b[1] === 0x61 && b[2] === 0x66 && b[3] === 0x66; // caff (CAF)
  let isMp3Sync = false;
  if (!isId3 && !isWav && !isFlac && !isOgg && !isFtyp && !isWebm && !isAiff && !isCaf) {
    const limit = Math.min(b.length - 1, 4096);
    for (let i = 0; i < limit; i++) {
      if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) { isMp3Sync = true; break; }
    }
  }
  if (!isId3 && !isMp3Sync && !isWav && !isFlac && !isOgg && !isFtyp && !isWebm && !isAiff && !isCaf) {
    return { ok: false, reason: "invalid-audio" };
  }
  return { ok: true };
}

/** @param {number} sec */
function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? "0" : ""}${r}`;
}

/**
 * Format detected chord events into Sonata rhythm-slash style (no vertical bar pipes).
 * @param {{ events: Array<{ chord: string, time: number, beats?: number }>, keyName: string, bpm: number }} data
 * @returns {string}
 */
export function formatChordsAsSonata({ events, keyName, bpm }) {
  if (!events || !events.length) return "";
  const cleanKey = keyName.replace(":major", "").replace(":minor", "m");
  const header = `> Auto-detected from audio · Key of ${cleanKey} · ${bpm} BPM (review & adjust as needed)`;
  const tokens = events.map((e) => {
    const slashes = Math.max(1, Math.min(4, Math.round(e.beats || 4)));
    return `${e.chord}${"/".repeat(Math.max(1, slashes - 1))}`;
  });
  const lines = [];
  for (let i = 0; i < tokens.length; i += 4) {
    lines.push({ time: events[i].time, text: tokens.slice(i, i + 4).join("   ") });
  }
  const sections = [];
  for (let i = 0; i < lines.length; i += 4) {
    const chunk = lines.slice(i, i + 4);
    const label = i === 0 ? `## Intro (${fmtTime(chunk[0].time)})` : `## Section ${Math.floor(i / 4)} (${fmtTime(chunk[0].time)})`;
    sections.push(`${label}\n${chunk.map((l) => l.text).join("\n")}`);
  }
  return `${header}\n\n${sections.join("\n\n")}`;
}

/**
 * Downsample an AudioBuffer to mono TARGET_SAMPLE_RATE Float32Array.
 * @param {AudioBuffer} buf
 */
function downsampleMono(buf) {
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const ratio = buf.sampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.floor(buf.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.floor(i * ratio);
    out[i] = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
  }
  return out;
}

/**
 * Analyze a local audio File 100% client-side in a Web Worker.
 * @param {File} file
 * @param {{ onProgress?: (pct: number, label: string) => void }} [opts]
 * @returns {Promise<{ title: string, manualKey: string, keyName: string, bpm: number, durationSec: number, body: string }>}
 */
export async function analyzeAudioFile(file, opts = {}) {
  const report = opts.onProgress || (() => {});
  if (!file) throw new Error("invalid-audio");
  if (file.size > MAX_AUDIO_BYTES) throw new Error("audio-too-large");

  report(5, "Validating audio…");
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const check = validateAudioHeader(head, file.name, file.type);
  if (!check.ok) throw new Error(check.reason || "invalid-audio");

  report(15, "Decoding audio…");
  const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
  if (!AudioCtx) throw new Error("audio-unsupported");
  const ctx = new AudioCtx();
  let pcm;
  let durationSec = 0;
  try {
    const rawBuf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(rawBuf);
    durationSec = decoded.duration;
    if (durationSec > MAX_AUDIO_SECONDS) throw new Error("audio-too-long");
    pcm = downsampleMono(decoded);
  } finally {
    await ctx.close().catch(() => {});
  }

  report(35, "Detecting chords & tempo…");
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./audio-chords.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg?.type === "progress") report(msg.pct, msg.label || "Analyzing…");
      else if (msg?.type === "done") { worker.terminate(); resolve(msg); }
      else if (msg?.type === "error") { worker.terminate(); reject(new Error(msg.error || "analysis-failed")); }
    };
    worker.onerror = () => { worker.terminate(); reject(new Error("analysis-failed")); };
    worker.postMessage({ pcm, sampleRate: TARGET_SAMPLE_RATE, durationSec }, [pcm.buffer]);
  });

  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Audio Import";
  const body = formatChordsAsSonata(result);
  return {
    title,
    manualKey: result.keyName,
    keyName: result.keyName,
    bpm: result.bpm,
    durationSec: Math.round(durationSec),
    body
  };
}

/**
 * Extract section headings with timestamps (e.g. `## Intro (0:00)`, `## Verse 1 [0:16]`, `## Chorus 1:05`).
 * @param {string} body
 * @returns {Array<{ label: string, time: number, clock: string }>}
 */
export function extractSectionMarkers(body) {
  const out = [];
  for (const raw of String(body || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("##")) continue;
    const heading = line.replace(/^#+\s*/, "").trim();
    const m = heading.match(/^(.*?)\s*(?:[\(\[](\d{1,2}:\d{2}(?::\d{2})?)[\)\]]|(\d{1,2}:\d{2}(?::\d{2})?))\s*$/);
    if (!m) continue;
    const label = m[1].replace(/[-–—:\s]+$/, "").trim() || "Section";
    const clock = m[2] || m[3];
    const parts = clock.split(":").map(Number);
    if (parts.some((n) => !Number.isFinite(n))) continue;
    const time = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    out.push({ label, time, clock });
  }
  return out.sort((a, b) => a.time - b.time);
}
