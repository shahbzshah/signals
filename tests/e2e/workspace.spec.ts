import { expect, test, type Page } from '@playwright/test';

interface LongTaskEntry {
  start: number;
  duration: number;
}

declare global {
  interface Window {
    __longTasks?: LongTaskEntry[];
  }
}

const FOOTER = 'footer';

async function openWorkspace(page: Page) {
  await page.goto('/');
  await expect(page.locator(FOOTER)).toContainText('70,615 bars · 2,452 signals', {
    timeout: 30_000,
  });
  await expect(page.getByRole('region', { name: 'Signal feed' })).toContainText('Time');
}

async function watchLongTasks(page: Page) {
  await page.evaluate(() => {
    const entries: LongTaskEntry[] = [];
    window.__longTasks = entries;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        entries.push({ start: Math.round(entry.startTime), duration: Math.round(entry.duration) });
      }
    }).observe({ entryTypes: ['longtask'] });
  });
}

async function longTasks(page: Page): Promise<LongTaskEntry[]> {
  return page.evaluate(() => window.__longTasks ?? []);
}

function toEpochMs(text: string): number {
  const match = /(\d{2}) ([A-Z][a-z]{2}) (\d{4})(?:,?\s+)(\d{2}):(\d{2})/.exec(text);
  if (!match) return Number.NaN;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months.indexOf(match[2] ?? '');
  return Date.UTC(
    Number(match[3]),
    month,
    Number(match[1]),
    Number(match[4]),
    Number(match[5]),
  );
}

test('boots on the 5m dataset with design-token compliance', async ({ page }) => {
  await openWorkspace(page);

  await expect(page.getByRole('button', { name: '5m', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('header')).toContainText('XAU/USD');
  await expect(page.getByRole('region', { name: 'Signal feed' })).toContainText('2,452');
  await expect(page.getByRole('region', { name: 'Zone state' })).toContainText(
    'Confirmed zero side',
  );
  await expect(page.getByRole('region', { name: 'Signal alerts' })).toContainText('Synth chime');

  const tokens = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const numeric = document.querySelector('.numeric');
    const violations: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      const style = getComputedStyle(element);
      if (style.backgroundImage.includes('gradient')) {
        violations.push(`gradient:${element.tagName}.${element.className}`);
      }
      if (style.backdropFilter !== 'none') {
        violations.push(`backdrop:${element.tagName}.${element.className}`);
      }
      if (element.textContent && /\p{Extended_Pictographic}/u.test(element.textContent)) {
        violations.push(`emoji:${element.tagName}`);
      }
    }
    return {
      background: body.backgroundColor,
      text: body.color,
      font: numeric ? getComputedStyle(numeric).fontFamily : '',
      violations: [...new Set(violations)].slice(0, 8),
    };
  });

  expect(tokens.background).toBe('rgb(11, 13, 16)');
  expect(tokens.text).toBe('rgb(230, 234, 240)');
  expect(tokens.font).toContain('JetBrains Mono');
  expect(tokens.violations).toEqual([]);
});

test('timeframe switches match engine fixture counts', async ({ page }) => {
  await openWorkspace(page);

  const matrix: Array<[string, string]> = [
    ['1D', '311 bars · 8 signals'],
    ['4h', '1,592 bars · 57 signals'],
    ['1h', '5,888 bars · 207 signals'],
    ['15m', '23,540 bars · 786 signals'],
    ['5m', '70,615 bars · 2,452 signals'],
  ];

  for (const [timeframe, expected] of matrix) {
    await page.getByRole('button', { name: timeframe, exact: true }).click();
    await expect(page.locator(FOOTER)).toContainText(expected, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: timeframe, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }

  // Selecting 1m promotes the source to the 1-minute dataset automatically.
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect(page.locator(FOOTER)).toContainText('1m source', { timeout: 30_000 });
  await expect(page.locator(FOOTER)).toContainText('353,004 bars · 12,356 signals', {
    timeout: 30_000,
  });
  await expect(page.getByLabel('Dataset source')).toHaveValue('gold-1m-1y');
});

test('first-per-zone recomputes signals and resets to defaults', async ({ page }) => {
  await openWorkspace(page);

  const macdTrigger = page
    .locator('header')
    .getByRole('button')
    .filter({ hasText: 'MACD 12' });

  await macdTrigger.click();
  const dialog = page.getByRole('dialog', { name: 'Engine parameters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('switch', { name: 'First per zone only' }).click();
  await dialog.getByRole('button', { name: 'Apply' }).click();

  await expect(page.locator(FOOTER)).toContainText('1,584 signals', { timeout: 20_000 });
  await expect(macdTrigger).toContainText('1/Z');

  await macdTrigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /reset defaults/i }).click();
  await dialog.getByRole('button', { name: 'Apply' }).click();

  await expect(page.locator(FOOTER)).toContainText('2,452 signals', { timeout: 20_000 });
  await expect(macdTrigger).not.toContainText('1/Z');
});

test('signal feed row centers the chart on that candle', async ({ page }) => {
  await openWorkspace(page);

  const feed = page.getByRole('region', { name: 'Signal feed' });
  const scroller = feed.locator('.overflow-y-auto');
  await scroller.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.5;
  });
  await page.waitForTimeout(350);

  const rows = feed.locator('.signal-row');
  const rowCount = await rows.count();
  expect(rowCount).toBeGreaterThan(3);
  const target = rows.nth(Math.floor(rowCount / 2));
  const title = await target.getAttribute('title');
  const expected = /^\d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}/.exec(title ?? '')?.[0] ?? '';
  expect(expected).not.toBe('');

  await target.click();
  await page.waitForTimeout(700);

  const chart = page.locator('.chart-shell');
  const plot = await page.evaluate(() => {
    const canvases = [...document.querySelectorAll<HTMLCanvasElement>('.chart-shell canvas')];
    const rects = canvases
      .map((canvas) => canvas.getBoundingClientRect())
      .filter((rect) => rect.width > 200 && rect.height > 120)
      .sort((a, b) => b.width * b.height - a.width * a.height);
    const first = rects[0];
    return first ? { x: first.x, y: first.y, width: first.width, height: first.height } : null;
  });
  expect(plot).not.toBeNull();
  if (!plot) return;

  await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height / 2);
  await page.waitForTimeout(250);

  const readout = await chart.innerText();
  const hovered = /(\d{2} [A-Z][a-z]{2} \d{4})\s+(\d{2}:\d{2})\s+UTC/.exec(readout);
  expect(hovered).not.toBeNull();
  if (!hovered) return;

  const clickedAt = toEpochMs(expected);
  const hoveredAt = toEpochMs(`${hovered[1]} ${hovered[2]}`);
  expect(Number.isFinite(clickedAt)).toBe(true);
  expect(Number.isFinite(hoveredAt)).toBe(true);
  expect(Math.abs(hoveredAt - clickedAt)).toBeLessThanOrEqual(30 * 60_000);
});

test('replay transport plays, steps, jumps, and reveals the feed', async ({ page }) => {
  await openWorkspace(page);

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await expect(transport).toContainText('90.0%');

  const slider = transport.getByRole('slider', { name: 'Replay position' });
  const initial = Number(await slider.inputValue());
  expect(initial).toBeGreaterThan(63_000);

  await transport.getByRole('button', { name: '100×' }).click();
  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(700);
  await transport.getByRole('button', { name: 'Pause replay' }).click();

  const advanced = Number(await slider.inputValue());
  expect(advanced).toBeGreaterThan(initial + 20);

  await transport.getByRole('button', { name: 'Step forward one bar' }).click();
  await expect.poll(async () => Number(await slider.inputValue())).toBe(advanced + 1);

  const jump = transport.getByRole('textbox', { name: 'Jump to UTC date and time' });
  await jump.fill('2026-01-05 12:00');
  await jump.press('Enter');
  await expect(transport).toContainText('05 Jan 2026 12:00 UTC');

  const feedText = await page.getByRole('region', { name: 'Signal feed' }).innerText();
  const revealed = /([\d,]+) \/ 2,452/.exec(feedText);
  expect(revealed).not.toBeNull();
  const revealedCount = Number((revealed?.[1] ?? '0').replaceAll(',', ''));
  expect(revealedCount).toBeGreaterThan(100);
  expect(revealedCount).toBeLessThan(2_000);

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(transport).toBeHidden();
  await expect(page.locator(FOOTER)).toContainText('PROVISIONAL POINT 1');
});

test('timeframe switching, scrubbing, and replay stay under 50 ms tasks', async ({ page }) => {
  await openWorkspace(page);

  // Warm the 1-minute dataset once so the measurement covers steady-state
  // switching rather than first-load network and parser work.
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect(page.locator(FOOTER)).toContainText('353,004 bars · 12,356 signals', {
    timeout: 45_000,
  });

  await watchLongTasks(page);

  const matrix: Array<[string, string]> = [
    ['1D', '311 bars · 8 signals'],
    ['4h', '1,592 bars · 57 signals'],
    ['1h', '5,888 bars · 207 signals'],
    ['15m', '23,540 bars · 786 signals'],
    ['5m', '70,615 bars · 2,452 signals'],
    ['1m', '353,004 bars · 12,356 signals'],
  ];

  for (const [timeframe, expected] of matrix) {
    await page.getByRole('button', { name: timeframe, exact: true }).click();
    await expect(page.locator(FOOTER)).toContainText(expected, { timeout: 25_000 });
  }

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await transport.getByRole('button', { name: '100×' }).click();
  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(1_200);
  await transport.getByRole('button', { name: 'Pause replay' }).click();

  await page.evaluate(async () => {
    const slider = document.querySelector<HTMLInputElement>('input[aria-label="Replay position"]');
    if (!slider) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const max = Number(slider.max);
    const targets = [0.05, 0.14, 0.3, 0.44, 0.58, 0.71, 0.83, 0.9, 0.62, 0.36];
    for (const target of targets) {
      setter?.call(slider, String(Math.round(max * target)));
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  });

  const tasks = await longTasks(page);
  const violations = tasks.filter((task) => task.duration > 50);
  expect(violations, JSON.stringify(violations)).toEqual([]);
});
