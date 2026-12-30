// @ts-check
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ICONS = path.resolve("public/icons");
const iconSvg = fs.readFileSync(path.join(ICONS, "icon.svg"), "utf8");
const maskSvg = fs.readFileSync(path.join(ICONS, "icon-maskable.svg"), "utf8");

function shortcutSvg(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5B50F0"/><stop offset="1" stop-color="#3A2FB8"/></linearGradient></defs><rect width="192" height="192" rx="44" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`;
}

const SHORTCUTS = {
  "shortcut-new.png": shortcutSvg(`<path d="M96 52v88M52 96h88"/>`),
  "shortcut-metro.png": shortcutSvg(`<path d="M62 142h68l-14-88H76z"/><path d="M96 122l28-56"/><circle cx="96" cy="122" r="6" fill="#FDBA74" stroke="none"/>`),
  "shortcut-tuner.png": shortcutSvg(`<path d="M68 48v52a28 28 0 0 0 56 0V48"/><path d="M96 128v24"/>`),
  "shortcut-theory.png": shortcutSvg(`<circle cx="96" cy="96" r="42"/><circle cx="96" cy="96" r="14" fill="#FDBA74" stroke="none"/>`)
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage();

  async function renderSvg(svg, size, outFile, opaque = false) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<!doctype html><style>html,body{margin:0;padding:0;background:${opaque ? "#4F46E5" : "transparent"};overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(ICONS, outFile), omitBackground: !opaque });
  }

  await renderSvg(iconSvg, 32, "icon-32.png");
  await renderSvg(iconSvg, 192, "icon-192.png");
  await renderSvg(iconSvg, 512, "icon-512.png");
  await renderSvg(maskSvg, 512, "icon-maskable-512.png", true);
  await renderSvg(maskSvg, 180, "apple-touch-icon.png", true);

  for (const [name, svg] of Object.entries(SHORTCUTS)) {
    await renderSvg(svg, 192, name);
  }

  // OG image (1200x630)
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(`<!doctype html><style>
    html,body{margin:0;padding:0;width:1200px;height:630px;background:#F7F6F3;font-family:Inter,system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;color:#1B1A22}
    .card{display:flex;align-items:center;gap:56px;padding:64px 72px;background:#fff;border-radius:36px;border:2px solid #E5E2DA;box-shadow:0 24px 60px rgba(27,26,34,.08)}
    .logo{width:168px;height:168px;flex:none}
    h1{margin:0 0 14px;font-size:76px;font-weight:800;letter-spacing:-0.03em;color:#1B1A22}
    p{margin:0;font-size:30px;line-height:1.35;color:#5D5B68;max-width:620px}
    .tag{display:inline-block;margin-top:22px;padding:8px 18px;border-radius:999px;background:#EEEDFD;color:#4F46E5;font-size:20px;font-weight:600}
  </style><div class="card"><div class="logo">${iconSvg}</div><div><h1>Sonata</h1><p>Chord charts, setlists &amp; music tools. Free, offline.</p><span class="tag">sonata.jethrofrane.xyz</span></div></div>`);
  await page.screenshot({ path: path.join(ICONS, "og-image.png") });
  console.log("Generated icons and og-image.png");
} finally {
  await browser.close();
}
