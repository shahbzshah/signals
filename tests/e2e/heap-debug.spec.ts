import { expect, test, type Page } from '@playwright/test';

interface HeapProfileNode {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children: HeapProfileNode[];
}

interface HeapProfile {
  head: HeapProfileNode;
  samples: Array<{ nodeId: number; size: number }>;
}

const FOOTER = 'footer';

async function openWorkspace(page: Page) {
  await page.goto('/');
  await expect(page.locator(FOOTER)).toContainText('70,615 bars · 2,452 signals', {
    timeout: 30_000,
  });
  await expect(page.getByRole('region', { name: 'Signal feed' })).toContainText('Time');
}

test('heap diagnostics', async ({ page }) => {
  await openWorkspace(page);

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const transport = page.getByRole('region', { name: 'Replay transport' });
  await expect(transport).toBeVisible();
  await transport.getByRole('button', { name: '100×' }).click();

  const client = await page.context().newCDPSession(page);
  await client.send('HeapProfiler.enable');
  await client.send('HeapProfiler.startSampling', { samplingInterval: 16384, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });

  await transport.getByRole('button', { name: 'Play replay' }).click();
  await page.waitForTimeout(2_000);
  await transport.getByRole('button', { name: 'Pause replay' }).click();

  const { profile } = (await client.send('HeapProfiler.stopSampling')) as { profile: HeapProfile };

  const totals = new Map<string, number>();
  const walk = (node: HeapProfileNode) => {
    const frame = node.callFrame;
    const key = `${frame.functionName || '(anonymous)'} ${frame.url.split('/').slice(-1)[0]}:${frame.lineNumber + 1}`;
    totals.set(key, (totals.get(key) ?? 0) + node.selfSize);
    for (const child of node.children) walk(child);
  };
  walk(profile.head);
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  console.log('[heap] allocations by self size');
  for (const [key, bytes] of top) console.log(`  ${(bytes / 1024 / 1024).toFixed(2).padStart(8)} MB  ${key}`);
});
