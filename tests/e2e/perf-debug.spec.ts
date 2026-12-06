import { expect, test } from '@playwright/test';

interface Task {
  start: number;
  duration: number;
}

test('perf diagnostics', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText('70,615 bars · 2,452 signals', {
    timeout: 30_000,
  });

  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect(page.locator('footer')).toContainText('353,004 bars · 12,356 signals', {
    timeout: 45_000,
  });

  await page.evaluate(() => {
    (window as unknown as { tasks: Task[] }).tasks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        (window as unknown as { tasks: Task[] }).tasks.push({
          start: Math.round(entry.startTime),
          duration: Math.round(entry.duration),
        });
      }
    }).observe({ entryTypes: ['longtask'] });
  });

  const clear = () =>
    page.evaluate(() => {
      (window as unknown as { tasks: Task[] }).tasks = [];
    });
  const read = () =>
    page.evaluate(() => (window as unknown as { tasks: Task[] }).tasks.slice());

  const matrix: Array<[string, string]> = [
    ['1D', '311 bars · 8 signals'],
    ['4h', '1,592 bars · 57 signals'],
    ['1h', '5,888 bars · 207 signals'],
    ['15m', '23,540 bars · 786 signals'],
    ['5m', '70,615 bars · 2,452 signals'],
    ['1m', '353,004 bars · 12,356 signals'],
  ];

  for (const [timeframe, expected] of matrix) {
    await clear();
    const started = Date.now();
    await page.getByRole('button', { name: timeframe, exact: true }).click();
    await expect(page.locator('footer')).toContainText(expected, { timeout: 25_000 });
    await page.waitForTimeout(250);
    const tasks = await read();
    console.log(
      `[perf] ${timeframe} wall=${Date.now() - started} tasks=${JSON.stringify(
        tasks.map((task) => task.duration),
      )}`,
    );
  }

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await transport.getByRole('button', { name: '100×' }).click();

  await clear();
  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(1_200);
  await transport.getByRole('button', { name: 'Pause replay' }).click();
  console.log(`[perf] play tasks=${JSON.stringify((await read()).map((t) => t.duration))}`);

  await clear();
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
  console.log(`[perf] scrub tasks=${JSON.stringify((await read()).map((t) => t.duration))}`);

  const final = await page.evaluate(() => {
    const tasks = (window as unknown as { tasks: Task[] }).tasks;
    return { count: tasks.length };
  });
  console.log(`[perf] final ${JSON.stringify(final)}`);
});
