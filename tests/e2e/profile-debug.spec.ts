import { expect, test, type Page } from '@playwright/test';

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
}

interface Profile {
  nodes: ProfileNode[];
  samples: number[];
  timeDeltas: number[];
}

const FOOTER = 'footer';

async function openWorkspace(page: Page) {
  await page.goto('/');
  await expect(page.locator(FOOTER)).toContainText('70,615 bars · 2,452 signals', {
    timeout: 30_000,
  });
  await expect(page.getByRole('region', { name: 'Signal feed' })).toContainText('Time');
}

async function startProfile(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval', { interval: 250 });
  await client.send('Profiler.start');
  return client;
}

async function stopAndPrint(client: import('@playwright/test').CDPSession, label: string) {
  const { profile } = (await client.send('Profiler.stop')) as { profile: Profile };
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const totals = new Map<string, number>();
  for (let index = 0; index < profile.samples.length; index += 1) {
    const node = byId.get(profile.samples[index]);
    if (!node) continue;
    const frame = node.callFrame;
    const key = `${frame.functionName || '(anonymous)'} ${frame.url.split('/').slice(-1)[0]}:${frame.lineNumber + 1}`;
    totals.set(key, (totals.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000);
  }
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  console.log(`\n[profile ${label}]`);
  for (const [key, ms] of top) console.log(`  ${ms.toFixed(1).padStart(8)}ms  ${key}`);
}

test('profile diagnostics', async ({ page }) => {
  await openWorkspace(page);
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect(page.locator(FOOTER)).toContainText('353,004 bars · 12,356 signals', {
    timeout: 45_000,
  });
  await page.waitForTimeout(1_000);

  await page.evaluate(() => {
    const tasks: Array<{ start: number; duration: number; footAt: number }> = [];
    (window as unknown as { __tasks: typeof tasks }).__tasks = tasks;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        tasks.push({ start: Math.round(entry.startTime), duration: Math.round(entry.duration), footAt: 0 });
      }
    }).observe({ entryTypes: ['longtask'] });
  });

  for (let run = 0; run < 3; run += 1) {
    const client = await startProfile(page);
    const started = await page.evaluate(() => performance.now());
    await page.getByRole('button', { name: '5m', exact: true }).click();
    await expect(page.locator('footer')).toContainText('70,615 bars · 2,452 signals', {
      timeout: 25_000,
    });
    const footed = await page.evaluate(() => performance.now());
    await page.waitForTimeout(500);
    const tasks = await page.evaluate(() => (window as unknown as { __tasks: Array<{ start: number; duration: number }> }).__tasks.splice(0));
    console.log(
      `[switch ${run}] click=${started.toFixed(0)} footer=${footed.toFixed(0)} tasks=${JSON.stringify(
        tasks.map((task) => ({ start: task.start, duration: task.duration, afterClick: Math.round(task.start - started), afterFoot: Math.round(task.start - footed) })),
      )}`,
    );
    await stopAndPrint(client, `switch 1m->5m #${run}`);

    await page.getByRole('button', { name: '1m', exact: true }).click();
    await expect(page.locator('footer')).toContainText('353,004 bars · 12,356 signals', {
      timeout: 45_000,
    });
    await page.waitForTimeout(500);
  }

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await transport.getByRole('button', { name: '100×' }).click();
  await page.waitForTimeout(300);

  const client = await startProfile(page);
  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(2_500);
  await transport.getByRole('button', { name: 'Pause replay' }).click();
  await page.waitForTimeout(300);
  await stopAndPrint(client, 'replay 100x 2.5s');

  const playTasks = await page.evaluate(() =>
    (window as unknown as { __tasks: Array<{ start: number; duration: number }> }).__tasks,
  );
  console.log(`[play tasks] ${JSON.stringify(playTasks)}`);
});
