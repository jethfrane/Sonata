// @ts-check
import assert from "node:assert/strict";
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:5391/";

const LINES = Array.from({ length: 80 }, (_, i) =>
  i % 4 === 0 ? `## Section ${Math.floor(i / 4) + 1}\nG          C          D          G` : `Line ${i + 1} amazing grace how sweet the sound`
).join("\n");

async function runDevice(browserType, deviceName, label) {
  const browser = await browserType.launch();
  try {
    const context = await browser.newContext({ ...devices[deviceName] });
    const page = await context.newPage();
    /** @type {string[]} */
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.evaluate((body) => {
      const s = window.__sonata.store.createSong({ title: "Long Scroll Test", body, manualKey: "G:major" });
      window.__sonata.store.open(s.id);
      window.__sonata.app.show("editor");
    }, LINES);

    await page.waitForSelector('#view-editor[data-view-panel="editor"]');
    // Switch to Edit pane on mobile
    await page.click('button[data-pane="edit"]');
    await page.waitForTimeout(150);

    // Tap textarea near line 70
    const ta = page.locator("#songBody");
    const box = await ta.boundingBox();
    assert.ok(box && box.height > 800, `${label}: textarea should autosize > 800px`);

    await page.evaluate(() => {
      const el = /** @type {HTMLTextAreaElement} */ (document.getElementById("songBody"));
      const lines = el.value.split("\n");
      const pos = lines.slice(0, 70).join("\n").length;
      el.focus();
      el.setSelectionRange(pos, pos);
      const y = Math.max(0, el.offsetTop + (el.scrollHeight * 0.8) - 240);
      window.scrollTo({ top: y, behavior: "instant" });
    });
    await page.waitForTimeout(100);

    const lineHeight = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById("songBody")).lineHeight) || 24);
    const maxDrift = 2 * lineHeight;

    let beforeY = await page.evaluate(() => window.scrollY);
    assert.ok(beforeY > 200, `${label}: expected scrolled down before typing (got ${beforeY})`);

    // Type 20 characters (this may trigger followCaret to bring line 70 into view)
    await page.keyboard.type("hello world test 123");
    await page.waitForTimeout(100);
    let afterY = await page.evaluate(() => window.scrollY);
    assert.ok(afterY > 200, `${label}: typing jumped to top (${afterY})`);
    // Now that the caret is in view, subsequent edits should not jump
    beforeY = afterY;
    const chips = page.locator("#chordBar [data-chord]");
    const chipCount = await chips.count();
    assert.ok(chipCount >= 3, `${label}: expected >= 3 chord bar chips`);
    for (let i = 0; i < 3; i++) {
      await chips.nth(i).dispatchEvent("click");
      await page.waitForTimeout(50);
    }
    afterY = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: chord-bar chips jumped scrollY from ${beforeY} to ${afterY}`);

    // Tap mobile quick bar (#kbAccessory) chip if visible
    const kbBtn = page.locator("#kbAccessory [data-chord]").first();
    if (await kbBtn.isVisible().catch(() => false)) {
      beforeY = await page.evaluate(() => window.scrollY);
      await kbBtn.dispatchEvent("click");
      await page.waitForTimeout(60);
      afterY = await page.evaluate(() => window.scrollY);
      assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: #kbAccessory chip jumped scrollY from ${beforeY} to ${afterY}`);
    }

    // Press undo
    beforeY = afterY;
    await page.locator("#undoBtn").dispatchEvent("click");
    await page.waitForTimeout(100);
    afterY = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: undo jumped scrollY from ${beforeY} to ${afterY}`);

    // Tap key +1 then -1
    beforeY = afterY;
    await page.locator("#keyUpBtn").dispatchEvent("click");
    await page.waitForTimeout(50);
    await page.locator("#keyDownBtn").dispatchEvent("click");
    await page.waitForTimeout(50);
    afterY = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: transpose jumped scrollY from ${beforeY} to ${afterY}`);

    // Open and close Key sheet
    beforeY = afterY;
    await page.locator("#keyPill").dispatchEvent("click");
    await page.waitForSelector("#sheet[open]");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    afterY = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: Key sheet close jumped scrollY from ${beforeY} to ${afterY}`);

    // Emit song-open (simulating remote/tab sync)
    beforeY = afterY;
    const selBefore = await page.evaluate(() => /** @type {HTMLTextAreaElement} */ (document.getElementById("songBody")).selectionStart);
    await page.evaluate(() => window.__sonata.store.emit("song-open", window.__sonata.store.active()));
    await page.waitForTimeout(100);
    afterY = await page.evaluate(() => window.scrollY);
    const selAfter = await page.evaluate(() => /** @type {HTMLTextAreaElement} */ (document.getElementById("songBody")).selectionStart);
    assert.ok(Math.abs(afterY - beforeY) <= maxDrift, `${label}: song-open jumped scrollY from ${beforeY} to ${afterY}`);
    assert.equal(selAfter, selBefore, `${label}: song-open reset selectionStart from ${selBefore} to ${selAfter}`);

    assert.equal(errors.length, 0, `${label}: page errors: ${errors.join("; ")}`);
    console.log(`  ✓ ${label}: editor scroll & caret preserved across typing, chips, undo, transpose, sheet, and song-open`);
  } finally {
    await browser.close();
  }
}

await runDevice(webkit, "iPhone 13", "iPhone 13 (WebKit)");
await runDevice(chromium, "Pixel 7", "Pixel 7 (Chromium)");
