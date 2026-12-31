// @ts-check
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { BRAND_CONFIG } from "../js/core/brand.js";

const ICONS = path.resolve("public/icons");
const C = BRAND_CONFIG.colors;
const iconDarkSvg = fs.readFileSync(path.join(ICONS, "icon-dark.svg"), "utf8");
const maskSvg = fs.readFileSync(path.join(ICONS, "icon-maskable.svg"), "utf8");
const ogBasePath = path.join(ICONS, "og-banner-base.png");
const ogBaseDataUri = fs.existsSync(ogBasePath)
  ? `data:image/png;base64,${fs.readFileSync(ogBasePath).toString("base64")}`
  : "";

/** Preserved Gemini master rasters (never overwritten by this script). */
const PRESERVED_MASTERS = [
  "icon-32.png",
  "icon-192.png",
  "icon-512.png",
  "icon-1024.png",
  "icon-light-512.png",
  "icon-light-1024.png",
  "apple-touch-icon.png"
];

/** @param {string} inner */
function shortcutSvg(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.surfaceDark}"/><stop offset="1" stop-color="${C.backgroundDark}"/></linearGradient></defs><rect width="192" height="192" rx="44" fill="url(#g)"/><rect x="6" y="6" width="180" height="180" rx="39" fill="none" stroke="${C.accentDark}" stroke-opacity=".32" stroke-width="3"/><g fill="none" stroke="${C.backgroundLight}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`;
}

const SHORTCUTS = {
  "shortcut-new.png": shortcutSvg(`<path d="M96 52v88M52 96h88"/>`),
  "shortcut-metro.png": shortcutSvg(`<path d="M62 142h68l-14-88H76z"/><path d="M96 122l28-56" stroke="${C.accentDark}"/><circle cx="96" cy="122" r="7" fill="${C.chordDark}" stroke="none"/>`),
  "shortcut-tuner.png": shortcutSvg(`<path d="M68 48v52a28 28 0 0 0 56 0V48"/><path d="M96 128v24"/>`),
  "shortcut-theory.png": shortcutSvg(`<circle cx="96" cy="96" r="42"/><circle cx="96" cy="96" r="14" fill="${C.chordDark}" stroke="none"/>`)
};

const hostLabel = BRAND_CONFIG.origin.replace(/^https?:\/\//, "").replace(/\/$/, "");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();

  /** @param {string} svg @param {number} size @param {string} outFile @param {boolean} [opaque] */
  async function renderSvg(svg, size, outFile, opaque = false) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<!doctype html><style>html,body{margin:0;padding:0;background:${opaque ? C.backgroundDark : "transparent"};overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(ICONS, outFile), omitBackground: !opaque });
  }

  // Verify Gemini master rasters remain intact
  for (const file of PRESERVED_MASTERS) {
    if (!fs.existsSync(path.join(ICONS, file))) {
      throw new Error(`Missing preserved Gemini master asset: public/icons/${file}`);
    }
  }

  // Render Android maskable icon and PWA shortcut icons
  await renderSvg(maskSvg, 512, "icon-maskable-512.png", true);
  for (const [name, svg] of Object.entries(SHORTCUTS)) {
    await renderSvg(svg, 192, name);
  }

  // Composite Sonata logo + bold title + tagline + domain pill onto the clean left 55% of og-banner-base.png
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(`<!doctype html>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 1200px;
      height: 630px;
      background: ${C.backgroundDark};
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      color: ${C.backgroundLight};
      overflow: hidden;
    }
    .canvas {
      position: relative;
      width: 1200px;
      height: 630px;
      background: ${C.backgroundDark}${ogBaseDataUri ? ` url("${ogBaseDataUri}") center / cover no-repeat` : ""};
      display: flex;
      align-items: center;
    }
    .copy {
      position: relative;
      width: 660px;
      padding: 64px 56px 64px 72px;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 24px;
    }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 24px;
    }
    .logo {
      width: 108px;
      height: 108px;
      flex: none;
      border-radius: 24px;
      overflow: hidden;
      box-shadow: 0 14px 36px rgba(0, 0, 0, .52);
    }
    .logo svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    h1 {
      margin: 0;
      font-size: 76px;
      line-height: 1;
      font-weight: 800;
      letter-spacing: -0.035em;
      color: ${C.backgroundLight};
    }
    .tagline {
      margin: 0;
      font-size: 28px;
      line-height: 1.38;
      font-weight: 500;
      color: #C7CBD4;
      max-width: 530px;
    }
    .tagline strong {
      color: ${C.backgroundLight};
      font-weight: 650;
    }
    .meta-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 6px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 10px 20px;
      border-radius: 999px;
      background: rgba(74, 199, 181, .14);
      border: 1px solid rgba(74, 199, 181, .38);
      color: ${C.accentDark};
      font-size: 20px;
      font-weight: 650;
      letter-spacing: -0.01em;
    }
    .pill .dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: ${C.chordDark};
    }
    .badge {
      padding: 10px 16px;
      border-radius: 999px;
      background: rgba(255, 255, 255, .05);
      border: 1px solid rgba(255, 255, 255, .11);
      color: #9BA1AE;
      font-size: 18px;
      font-weight: 600;
    }
  </style>
  <div class="canvas">
    <div class="copy">
      <div class="brand-row">
        <div class="logo">${iconDarkSvg}</div>
        <h1>${BRAND_CONFIG.name}</h1>
      </div>
      <p class="tagline"><strong>${BRAND_CONFIG.copy.heroSubtitle}</strong> Fretboard, tuner &amp; click tracks — free, no account needed.</p>
      <div class="meta-row">
        <span class="pill"><span class="dot"></span>${hostLabel}</span>
        <span class="badge">v${BRAND_CONFIG.version}</span>
      </div>
    </div>
  </div>`);
  await page.screenshot({ path: path.join(ICONS, "og-image.png") });
  console.log("Generated icon-maskable-512.png, shortcut-*.png, and og-image.png (preserved Gemini masters)");
} finally {
  await browser.close();
}
