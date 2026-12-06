import { expect, test, type Page } from '@playwright/test';

interface Task {
  start: number;
  duration: number;
}

async function watch(page: Page) {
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
}

async function clear(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { tasks: Task[] }).tasks = [];
  });
}

async function read(page: Page) {
  return page.evaluate(() => (window as unknown as { tasks: Task[] }).tasks.slice());
}

async function replayOnce(page: Page, label: string) {
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await transport.getByRole('button', { name: '100×' }).click();
  await clear(page);
  const started = await page.evaluate(() => performance.now());
  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(1_200);
  await transport.getByRole('button', { name: 'Pause replay' }).click();
  const tasks = await read(page);
  const measures = await page.evaluate(() => {
    const entries = performance
      .getEntriesByType('measure')
      .filter((entry) => entry.name === 'diag:cursor')
      .map((entry) => ({
        start: Math.round(entry.startTime),
        duration: Math.round(entry.duration),
      }))
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 8);
    performance.clearMarks();
    performance.clearMeasures();
    return entries;
  });
  console.log(
    `[${label}] start=${started.toFixed(0)} tasks=${JSON.stringify(
      tasks.map((task) => ({ offset: Math.round(task.start - started), duration: task.duration })),
    )} measures=${JSON.stringify(measures)}`,
  );
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(transport).toBeHidden();
}

test('perf isolation', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText('70,615 bars · 2,452 signals', {
    timeout: 30_000,
  });
  await watch(page);

  await replayOnce(page, '5m first replay');
  await page.waitForTimeout(1_000);
  await replayOnce(page, '5m second replay');

  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect(page.locator('footer')).toContainText('353,004 bars · 12,356 signals', {
    timeout: 45_000,
  });
  await page.waitForTimeout(300);

  await replayOnce(page, '1m immediately');
  await page.waitForTimeout(3_000);
  await replayOnce(page, '1m settled');
});
