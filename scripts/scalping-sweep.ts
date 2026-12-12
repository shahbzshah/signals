import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  computeScalpCandidates,
  qualifyScalpProfile,
  simulateScalp,
  summarizeScalp,
  type FoldResult,
  type ScalpCandidate,
  type ScalpExit,
  type ScalpSimSettings,
  type ScalpTrade,
} from '../src/engine/scalping';
import type { CandleSeries } from '../src/engine/types';

/**
 * Walk-forward sweep for the 5m-context / 1m-entry scalping model.
 * Run: npx tsx scripts/scalping-sweep.ts
 *
 * Fixtures are local and gitignored; the script reports clearly when missing.
 * No network access, no live strategy is changed.
 */

interface Asset {
  id: string;
  file: string;
  /** Round-trip cost as a fraction of notional. */
  costPct: number;
  sessions: { name: string; startMin: number; endMin: number }[];
}

const ASSETS: Asset[] = [
  {
    id: 'gold',
    file: 'gold-1m-1y.json',
    costPct: 0.0001,
    sessions: [
      { name: 'london', startMin: 7 * 60, endMin: 11 * 60 },
      { name: 'ny', startMin: 13 * 60 + 30, endMin: 17 * 60 },
    ],
  },
  {
    id: 'btc',
    file: 'btc-1m-1y.json',
    costPct: 0.0005,
    sessions: [
      { name: 'asia', startMin: 0, endMin: 4 * 60 },
      { name: 'london', startMin: 7 * 60, endMin: 11 * 60 },
      { name: 'ny', startMin: 13 * 60 + 30, endMin: 18 * 60 },
    ],
  },
];

interface Config {
  key: string;
  oversold: number;
  overbought: number;
  stopAtr: number;
  targetR: number;
  exit: ScalpExit;
  session: string;
}

const RSI_PAIRS: [number, number][] = [
  [3, 97],
  [5, 95],
  [10, 90],
];
const STOPS = [1.5, 2];
const TARGETS = [0.33, 0.42, 0.5];
const EXITS: { name: string; exit: ScalpExit }[] = [
  { name: 'bracket', exit: { kind: 'bracket' } },
  { name: 'time5', exit: { kind: 'time', bars: 5 } },
  { name: 'be03', exit: { kind: 'breakeven', triggerR: 0.3 } },
];

function configsFor(asset: Asset): Config[] {
  const configs: Config[] = [];
  for (const [oversold, overbought] of RSI_PAIRS) {
    for (const stopAtr of STOPS) {
      for (const targetR of TARGETS) {
        for (const { name, exit } of EXITS) {
          for (const session of [{ name: 'all', startMin: 0, endMin: 1440 }, ...asset.sessions]) {
            configs.push({
              key: `${oversold}/${overbought}|${stopAtr}|${targetR}|${name}|${session.name}`,
              oversold,
              overbought,
              stopAtr,
              targetR,
              exit,
              session: `${session.startMin}-${session.endMin}`,
            });
          }
        }
      }
    }
  }
  return configs;
}

function loadSeries(file: string): CandleSeries {
  const rows = JSON.parse(readFileSync(file, 'utf8')) as {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
  const count = rows.length;
  const time = new Float64Array(count);
  const open = new Float64Array(count);
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  const close = new Float64Array(count);
  const volume = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]!;
    time[index] = row.epoch;
    open[index] = row.open;
    high[index] = row.high;
    low[index] = row.low;
    close[index] = row.close;
    volume[index] = row.volume;
  }
  return { length: count, time, open, high, low, close, volume };
}

function sessionFor(asset: Asset, config: Config): (epochSeconds: number) => boolean {
  const [startMin, endMin] = config.session.split('-').map(Number) as [number, number];
  if (startMin === 0 && endMin === 1440) return () => true;
  return (epochSeconds) => {
    const date = new Date(epochSeconds * 1000);
    const minute = date.getUTCHours() * 60 + date.getUTCMinutes();
    return minute >= startMin && minute < endMin;
  };
}

function settingsFor(asset: Asset, config: Config, costPct = asset.costPct): ScalpSimSettings {
  return {
    stopAtr: config.stopAtr,
    targetR: config.targetR,
    exit: config.exit,
    costPct,
    session: sessionFor(asset, config),
  };
}

function foldFrom(label: string, key: string, trades: ScalpTrade[]): FoldResult {
  const stats = summarizeScalp(trades);
  return {
    label,
    settingsKey: key,
    trades: stats.trades,
    wins: stats.wins,
    resolved: stats.resolved,
    winRate: stats.winRate,
    netExpR: stats.netExpR,
    profitFactor: stats.profitFactor,
    wilsonLow: stats.wilsonLow,
    wilsonHigh: stats.wilsonHigh,
  };
}

interface SweepRow {
  key: string;
  trades: number;
  winRate: number;
  netExpR: number;
  profitFactor: number;
}

/** Best config on a training slice: highest net expectancy above a minimum sample. */
function selectBest(
  series: CandleSeries,
  cache: Map<string, ScalpCandidate[]>,
  asset: Asset,
  configs: Config[],
  trainEnd: number,
): SweepRow | null {
  let best: SweepRow | null = null;
  for (const config of configs) {
    const cacheKey = `${config.oversold}/${config.overbought}`;
    let candidates = cache.get(cacheKey);
    if (!candidates) {
      candidates = computeScalpCandidates(series, {
        oversold: config.oversold,
        overbought: config.overbought,
      });
      cache.set(cacheKey, candidates);
    }
    const trades = simulateScalp(series, candidates, settingsFor(asset, config), trainEnd);
    if (trades.length < 25) continue;
    const stats = summarizeScalp(trades);
    if (stats.netExpR <= 0) continue;
    if (!best || stats.netExpR > best.netExpR) {
      best = {
        key: config.key,
        trades: stats.trades,
        winRate: stats.winRate,
        netExpR: stats.netExpR,
        profitFactor: stats.profitFactor,
      };
    }
  }
  return best;
}

function configByKey(configs: Config[], key: string): Config | null {
  return configs.find((config) => config.key === key) ?? null;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function ci(fold: FoldResult): string {
  if (fold.wilsonLow === undefined || fold.wilsonHigh === undefined) return '';
  return ` (95% CI ${pct(fold.wilsonLow)}-${pct(fold.wilsonHigh)})`;
}

function assetReport(asset: Asset) {
  if (!existsSync(asset.file)) {
    return { asset: asset.id, status: 'fixture-missing', file: asset.file };
  }
  const series = loadSeries(asset.file);
  const configs = configsFor(asset);
  const cache = new Map<string, ScalpCandidate[]>();
  const boundaries = [0.5, 0.75, 1].map((fraction) => Math.floor(series.length * fraction));

  const [trainEndA, testEndA] = [boundaries[0]!, boundaries[1]!];
  const [trainEndB, testEndB] = [boundaries[1]!, boundaries[2]!];

  const bestA = selectBest(series, cache, asset, configs, trainEndA);
  const bestB = selectBest(series, cache, asset, configs, trainEndB);
  if (!bestA || !bestB) {
    return { asset: asset.id, status: 'no-candidate-in-training', bestA, bestB };
  }

  const configA = configByKey(configs, bestA.key)!;
  const configB = configByKey(configs, bestB.key)!;
  const candidatesA = cache.get(`${configA.oversold}/${configA.overbought}`) ?? [];
  const candidatesB = cache.get(`${configB.oversold}/${configB.overbought}`) ?? [];

  // Each test slice starts flat: only candidates inside it are simulated, so a
  // trade opened before the boundary cannot block or leak into the result.
  const inSlice = (candidates: ScalpCandidate[], from: number, to: number) =>
    candidates.filter((candidate) => candidate.barIndex >= from && candidate.barIndex < to);

  const testA = simulateScalp(
    series,
    inSlice(candidatesA, trainEndA, testEndA),
    settingsFor(asset, configA),
    testEndA,
  );
  const testB = simulateScalp(
    series,
    inSlice(candidatesB, trainEndB, testEndB),
    settingsFor(asset, configB),
    testEndB,
  );

  const foldA = foldFrom('oos-A', bestA.key, testA);
  const foldB = foldFrom('oos-B', bestB.key, testB);

  // Reported either way; qualification still rejects unstable settings.
  const combined = foldFrom('combined', foldA.settingsKey, [...testA, ...testB]);
  const qualification = qualifyScalpProfile([foldA, foldB], combined);

  // Cost sensitivity: same folds at double the assumed cost.
  const doubled = (config: Config, trades: ScalpTrade[]) => {
    const again = simulateScalp(
      series,
      cache.get(`${config.oversold}/${config.overbought}`) ?? [],
      settingsFor(asset, config, asset.costPct * 2),
      config === configA ? testEndA : testEndB,
    ).filter((trade) => trade.entryBar >= (config === configA ? trainEndA : trainEndB));
    const stats = summarizeScalp(again);
    return { trades: stats.trades, winRate: stats.winRate, netExpR: stats.netExpR };
  };

  return {
    asset: asset.id,
    status: 'ok',
    bars: series.length,
    costPct: asset.costPct,
    searched: configs.length,
    foldA: { train: bestA, oos: foldA },
    foldB: { train: bestB, oos: foldB },
    stable: foldA.settingsKey === foldB.settingsKey,
    combined,
    qualification,
    doubledCost: {
      foldA: doubled(configA, testA),
      foldB: doubled(configB, testB),
    },
  };
}

const reports = ASSETS.map(assetReport);

for (const report of reports) {
  console.log(`\n=== ${report.asset} (${'status' in report ? report.status : ''}) ===`);
  if (!('foldA' in report)) {
    console.log(JSON.stringify(report, null, 2));
    continue;
  }
  for (const [label, fold] of [
    ['A (train 0-50%, test 50-75%)', report.foldA],
    ['B (train 0-75%, test 75-100%)', report.foldB],
  ] as const) {
    console.log(
      `${label}\n  train ${fold.train.key}\n    n=${fold.train.trades} win=${pct(fold.train.winRate)} net=${fold.train.netExpR.toFixed(3)}R\n  OOS   n=${fold.oos.trades} win=${pct(fold.oos.winRate)}${ci(fold.oos)} net=${fold.oos.netExpR.toFixed(3)}R pf=${fold.oos.profitFactor.toFixed(2)}`,
    );
  }
  console.log(
    `  combined OOS: n=${report.combined.trades} win=${pct(report.combined.winRate)}${ci(report.combined)} net=${report.combined.netExpR.toFixed(3)}R pf=${report.combined.profitFactor.toFixed(2)}`,
  );
  console.log(`  stable settings: ${report.stable}`);
  console.log(
    `  doubled-cost net: ${report.doubledCost.foldA.netExpR.toFixed(3)}R / ${report.doubledCost.foldB.netExpR.toFixed(3)}R`,
  );
  console.log(
    `  QUALIFIED: ${report.qualification.qualified} — ${report.qualification.reason}`,
  );
}

console.log(
  '\nNDX: not evaluated — no 1m fixture and no confirmed round-trip cost. Cost scenarios (5m ATR stop) are not a substitute.',
);

const outDir = path.join(process.cwd(), 'test-results');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, 'scalping-sweep.json'), JSON.stringify(reports, null, 2));
console.log(`\nwrote ${path.join('test-results', 'scalping-sweep.json')}`);
