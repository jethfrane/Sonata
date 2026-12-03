// @ts-check
// Client-side Audio-to-Chords: validates audio files (magic bytes, 25 MB, 10 min),
// decodes in-memory via AudioContext with anti-aliased downsampling, analyzes in a Web Worker
// (with automatic main-thread fallback), and formats into clean, timestamp-free Sonata charts.

import { segmentBarsIntoSections, analyzePcmToChords } from "./audio-chords-dsp.js";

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

/**
 * Format detected sections or chord events into clean, timestamp-free Sonata chart syntax
 * (`## Intro`, `## Verse 1`, `## Chorus`, `## Bridge`, `## Outro` with space-separated chords).
 * @param {{ sections?: Array<{ section: string, lines: string[] }>, events?: Array<{ chord: string, beats?: number, rms?: number }>, keyName?: string, bpm?: number }} data
 * @returns {string}
 */
export function formatChordsAsSonata(data) {
  let sections = data?.sections;
  if ((!sections || !sections.length) && Array.isArray(data?.events) && data.events.length) {
    /** @type {Array<{ token: string, primary: string, rms: number }>} */
    const bars = [];
    let i = 0;
    while (i < data.events.length) {
      const cur = data.events[i];
      const beats = Math.max(1, Math.min(4, Math.round(cur.beats || 4)));
      if (beats <= 2 && i + 1 < data.events.length && Math.round(data.events[i + 1].beats || 4) <= 2) {
        const nxt = data.events[i + 1];
        bars.push({
          token: cur.chord === nxt.chord ? cur.chord : `${cur.chord} - ${nxt.chord}`,
          primary: cur.chord,
          rms: ((cur.rms ?? 0.5) + (nxt.rms ?? 0.5)) * 0.5
        });
        i += 2;
      } else {
        bars.push({ token: cur.chord, primary: cur.chord, rms: cur.rms ?? 0.5 });
        i += 1;
      }
    }
    sections = segmentBarsIntoSections(bars);
  }
  if (!sections || !sections.length) return "";
  return sections
    .map((s) => `## ${s.section}\n${s.lines.join("\n")}`)
    .join("\n\n");
}

/**
 * Anti-aliased downsampling of an AudioBuffer to mono TARGET_SAMPLE_RATE Float32Array.
 * Box-averaging across each decimation window prevents high-frequency cymbal/sibilance aliasing.
 * @param {AudioBuffer} buf
 */
function downsampleMono(buf) {
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const ratio = buf.sampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(buf.length / ratio));
  const out = new Float32Array(outLen);
  const srcLen = buf.length;
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(srcLen, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    if (ch1) {
      for (let j = start; j < end; j++) sum += (ch0[j] + ch1[j]) * 0.5;
    } else {
      for (let j = start; j < end; j++) sum += ch0[j];
    }
    out[i] = sum / (end - start);
  }
  return out;
}

/**
 * Run DSP in a Web Worker, falling back to direct execution if Worker creation/loading fails.
 * @param {Float32Array} pcm
 * @param {(pct: number, label: string) => void} report
 */
async function runDspWithFallback(pcm, report) {
  if (typeof Worker === "function") {
    try {
      const pcmCopy = new Float32Array(pcm);
      return await new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./audio-chords.worker.js", import.meta.url), { type: "module" });
        worker.onmessage = (e) => {
          const msg = e.data;
          if (msg?.type === "progress") report(msg.pct, msg.label || "Analyzing…");
          else if (msg?.type === "done") { worker.terminate(); resolve(msg); }
          else if (msg?.type === "error") { worker.terminate(); reject(new Error(msg.error || "analysis-failed")); }
        };
        worker.onerror = () => { worker.terminate(); reject(new Error("worker-failed")); };
        worker.postMessage({ pcm: pcmCopy, sampleRate: TARGET_SAMPLE_RATE }, [pcmCopy.buffer]);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "worker-failed") throw err;
    }
  }
  return analyzePcmToChords(pcm, TARGET_SAMPLE_RATE, report);
}

/**
 * Analyze a local audio File 100% client-side.
 * @param {File} file
 * @param {{ onProgress?: (pct: number, label: string) => void }} [opts]
 * @returns {Promise<{ title: string, manualKey: string, keyName: string, bpm: number, durationSec: number, chords: string[], body: string }>}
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
  /** @type {Float32Array} */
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

  report(35, "Detecting key, tempo & chords…");
  const result = await runDspWithFallback(pcm, report);

  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s{2,}/g, " ").trim() || "Audio Import";
  const body = formatChordsAsSonata(result);
  if (!body) throw new Error("analysis-failed");

  const shortKey = String(result.keyName || "C:major")
    .replace(":major", "")
    .replace(":minor", "m");

  return {
    title,
    manualKey: result.keyName,
    keyName: shortKey,
    bpm: result.bpm,
    durationSec: Math.round(durationSec),
    chords: result.chords || [],
    body
  };
}

/**
 * Extract section headings with explicit timestamps if a user manually wrote them (e.g. `## Chorus (1:05)`).
 * Generated Sonata charts never add timestamps to headings.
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
