import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '127.0.0.1';

const SOURCES = [
  {
    id: 'gold-5m-1y',
    label: '5m',
    filename: 'gold-5m-1y.json',
    timeframeSeconds: 300,
    default: true,
  },
  {
    id: 'gold-1m-1y',
    label: '1m',
    filename: 'gold-1m-1y.json',
    timeframeSeconds: 60,
    default: false,
  },
];

const HEADER_BYTES = 16;
const FIELD_BYTES = 8;
const FIELD_COUNT = 6;

/**
 * Convert a chronological JSON candle array into aligned Float64 blocks:
 * header(16) | time(n) | open(n) | high(n) | low(n) | close(n) | volume(n)
 * Every block is 8-byte aligned, so the worker can view the buffer without copying.
 */
function encodeDataset(source) {
  const filePath = path.join(root, source.filename);
  const stat = fs.statSync(filePath);
  const startedAt = performance.now();
  const raw = fs.readFileSync(filePath, 'utf8');
  const rows = JSON.parse(raw);

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Dataset ${source.filename} is not a non-empty JSON array`);
  }

  const count = rows.length;
  if (count > 0xffffffff) {
    throw new Error(`Dataset ${source.filename} exceeds the uint32 candle limit`);
  }

  const expectedBytes = HEADER_BYTES + count * FIELD_BYTES * FIELD_COUNT;
  const buffer = Buffer.allocUnsafe(expectedBytes);
  buffer.write('XAU1', 0, 'ascii');
  buffer.writeUInt32LE(1, 4);
  buffer.writeUInt32LE(count, 8);
  buffer.writeUInt32LE(0, 12);

  const stride = count * FIELD_BYTES;
  const timeOffset = HEADER_BYTES;
  const openOffset = timeOffset + stride;
  const highOffset = openOffset + stride;
  const lowOffset = highOffset + stride;
  const closeOffset = lowOffset + stride;
  const volumeOffset = closeOffset + stride;

  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  let priceLow = Number.POSITIVE_INFINITY;
  let priceHigh = Number.NEGATIVE_INFINITY;
  let previous = Number.NEGATIVE_INFINITY;

  for (let index = 0; index < count; index += 1) {
    const row = rows[index];
    const epoch = Number(row.epoch);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    const volume = Number(row.volume);

    if (
      !Number.isFinite(epoch) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume)
    ) {
      throw new Error(`Non-finite candle value at index ${index} in ${source.filename}`);
    }
    if (epoch <= previous) {
      throw new Error(`Unsorted candle time at index ${index} in ${source.filename}`);
    }

    const offset = index * FIELD_BYTES;
    buffer.writeDoubleLE(epoch, timeOffset + offset);
    buffer.writeDoubleLE(open, openOffset + offset);
    buffer.writeDoubleLE(high, highOffset + offset);
    buffer.writeDoubleLE(low, lowOffset + offset);
    buffer.writeDoubleLE(close, closeOffset + offset);
    buffer.writeDoubleLE(volume, volumeOffset + offset);

    if (first === Number.POSITIVE_INFINITY) first = epoch;
    previous = epoch;
    last = epoch;
    if (low < priceLow) priceLow = low;
    if (high > priceHigh) priceHigh = high;
  }

  const meta = {
    id: source.id,
    label: source.label,
    bars: count,
    timeframeSeconds: source.timeframeSeconds,
    first,
    last,
    priceLow,
    priceHigh,
    bytes: expectedBytes,
    default: source.default,
  };

  const etag = `"${count.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}-${expectedBytes.toString(16)}"`;
  const elapsed = Math.round(performance.now() - startedAt);

  return { meta, buffer, etag, elapsed };
}

const datasets = new Map();
for (const source of SOURCES) {
  const encoded = encodeDataset(source);
  datasets.set(source.id, encoded);
  console.log(
    `[data] ${source.id}: ${encoded.meta.bars.toLocaleString('en-US')} bars, ` +
      `${(encoded.meta.bytes / 1024 / 1024).toFixed(1)} MB binary, ${encoded.elapsed} ms`,
  );
}

const app = express();
app.disable('x-powered-by');

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, datasets: [...datasets.keys()] });
});

app.get('/api/datasets', (_request, response) => {
  response.json([...datasets.values()].map((dataset) => dataset.meta));
});

app.get('/api/datasets/:id/binary', (request, response) => {
  const dataset = datasets.get(request.params.id);
  if (!dataset) {
    response.status(404).json({ error: `Unknown dataset: ${request.params.id}` });
    return;
  }

  response.setHeader('Content-Type', 'application/octet-stream');
  response.setHeader('Content-Length', String(dataset.buffer.length));
  response.setHeader('Cache-Control', isProd ? 'public, max-age=31536000, immutable' : 'no-cache');
  response.setHeader('ETag', dataset.etag);

  if (request.headers['if-none-match'] === dataset.etag) {
    response.status(304).end();
    return;
  }

  response.end(dataset.buffer);
});

app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'Unknown API route' });
});

if (isProd) {
  const dist = path.join(root, 'dist');
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((request, response, next) => {
    if (request.method !== 'GET') {
      next();
      return;
    }
    // The document must never be cached: it names the current hashed JS
    // bundle, and a stale copy (notably in the Android WebView, which kept
    // serving the pre-divider build) leaves the app frozen on an old release.
    // Revalidation is cheap — sendFile still answers 304 when unchanged.
    response.setHeader('Cache-Control', 'no-cache');
    response.sendFile(path.join(dist, 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

app.use((error, _request, response, _next) => {
  console.error('[server]', error);
  if (response.headersSent) return;
  response.status(500).json({ error: 'Internal server error' });
});

app.listen(port, host, () => {
  console.log(`[app] XAU/USD workspace at http://${host}:${port} (${isProd ? 'production' : 'development'})`);
});
