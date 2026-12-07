/* Local Playwright probe: divider drag + chart drag on the live site.
 * Uses real mouse events (not synthetic drags) so a failure here is a
 * real code bug, not a probe artifact. Usage:
 *   node probe-drag.mjs [url] */
import { chromium } from 'playwright-core';

const SITE_URL = process.argv[2] ?? 'https://xau-signals-f8jp.onrender.com/';

const proxyUrl = new URL(process.env.HTTPS_PROXY ?? '');
const isLocal = SITE_URL.includes('127.0.0.1') || SITE_URL.includes('localhost');
const browser = await chromium.launch({
  executablePath:
    process.env.PLAYWRIGHT_CHROMIUM ??
    '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  headless: true,
  proxy:
    !isLocal && proxyUrl.hostname
      ? {
          server: `${proxyUrl.protocol}//${proxyUrl.hostname}:${proxyUrl.port}`,
          username: decodeURIComponent(proxyUrl.username),
          password: decodeURIComponent(proxyUrl.password),
        }
      : undefined,
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
page.on('pageerror', (error) => console.log('PAGE ERROR:', String(error).slice(0, 300)));
page.on('console', (message) => {
  if (message.type() === 'error') console.log('CONSOLE ERROR:', message.text().slice(0, 300));
});

await page.goto(SITE_URL, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(8000);

const readState = () =>
  page.evaluate(() => {
    const separator = document.querySelector('[role="separator"]');
    const sepBox = separator?.getBoundingClientRect();
    const grid = separator?.parentElement;
    const cols = grid ? getComputedStyle(grid).gridTemplateColumns : '';
    const overlay = document.querySelector('.chart-shell .absolute.left-3.top-2');
    return {
      dividerX: sepBox ? Math.round(sepBox.left + sepBox.width / 2) : null,
      panelWidth: sepBox ? Math.round(1920 - (sepBox.left + sepBox.width)) : null,
      gridCols: cols,
      overlayText: overlay?.textContent?.trim() ?? null,
    };
  });

console.log('initial:', JSON.stringify(await readState()));

// --- Divider drag: left 200px from the divider centre ---
{
  const before = await readState();
  const sep = await page.$('[role="separator"]');
  const box = await sep.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(cx - (200 * i) / 10, cy);
    await page.waitForTimeout(50);
  }
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = await readState();
  console.log(`divider drag left 200px: before panel=${before.panelWidth} dividerX=${before.dividerX} -> after panel=${after.panelWidth} dividerX=${after.dividerX}`);
}

// --- Chart drag left 300px (from chart centre) ---
// Measure the hovered bar at a FIXED screen point (750,350) before and
// after, so the reading isolates the view shift (not the cursor move).
{
  await page.mouse.move(750, 350);
  await page.waitForTimeout(400);
  const before = await readState();
  await page.mouse.down();
  for (let i = 1; i <= 15; i += 1) {
    await page.mouse.move(750 - (300 * i) / 15, 350);
    await page.waitForTimeout(80);
  }
  await page.mouse.up();
  await page.waitForTimeout(800);
  await page.mouse.move(750, 350);
  await page.waitForTimeout(400);
  const after = await readState();
  console.log(`chart drag left 300px: hovered at (750,350) before="${before.overlayText}" -> after="${after.overlayText}"`);
}

// --- Chart drag right 300px back ---
{
  await page.mouse.move(750, 350);
  await page.waitForTimeout(400);
  const before = await readState();
  await page.mouse.down();
  for (let i = 1; i <= 15; i += 1) {
    await page.mouse.move(750 - 300 + (300 * i) / 15, 350);
    await page.waitForTimeout(80);
  }
  await page.mouse.up();
  await page.waitForTimeout(800);
  await page.mouse.move(750, 350);
  await page.waitForTimeout(400);
  const after = await readState();
  console.log(`chart drag right 300px: hovered at (750,350) before="${before.overlayText}" -> after="${after.overlayText}"`);
}

await browser.close();
