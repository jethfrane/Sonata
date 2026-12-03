// @ts-check
// Web Worker entry point for client-side Audio-to-Chords DSP analysis.
import { analyzePcmToChords } from "./audio-chords-dsp.js";

self.onmessage = (e) => {
  try {
    const { pcm, sampleRate } = e.data;
    const res = analyzePcmToChords(pcm, sampleRate, (pct, label) => {
      self.postMessage({ type: "progress", pct, label });
    });
    self.postMessage({ type: "done", ...res });
  } catch (err) {
    self.postMessage({ type: "error", error: err instanceof Error ? err.message : "analysis-failed" });
  }
};
