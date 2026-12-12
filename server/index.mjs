import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createLiveFeed } from './liveFeed.mjs';
import { createYahooFeed } from './yahooFeed.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '127.0.0.1';

const app = express();
app.disable('x-powered-by');

// Live feeds start in the background: gold is Binance-first with Deriv as
// fallback, BTC is Binance-only, Nasdaq-100 polls Yahoo. The HTTP server
// answers immediately while a feed seeds its history.
const feeds = {
  gold: createLiveFeed(),
  btc: createLiveFeed({ symbol: 'BTCUSDT' }),
  ndx: createYahooFeed(),
};
for (const feed of Object.values(feeds)) feed.start();

// ?symbol=gold|btc|ndx (also accepts BTCUSDT / ^NDX style values).
function feedFor(request) {
  const raw = String(request.query.symbol ?? 'gold').toLowerCase();
  if (raw.startsWith('btc')) return feeds.btc;
  if (raw.startsWith('ndx') || raw.includes('ndx')) return feeds.ndx;
  return feeds.gold;
}

app.get('/api/health', (_request, response) => {
  const feed = feedFor(_request).status();
  // Unhealthy until the feed actually connects, or the deploy looks green
  // while the app sits on CONNECTING forever.
  response.status(feed.connected ? 200 : 503).json({
    ok: true,
    live: {
      connected: feed.connected,
      candles: feed.candles,
      lastTickAgeMs: feed.lastTickAgeMs,
    },
    feeds: Object.fromEntries(
      Object.entries(feeds).map(([key, f]) => [key, f.status().connected]),
    ),
  });
});

app.get('/api/live/status', (request, response) => {
  response.json(feedFor(request).status());
});

app.get('/api/live/snapshot', (request, response) => {
  const live = feedFor(request);
  const buffer = live.snapshotBuffer();
  if (!buffer) {
    response.status(503).json({ error: 'Live feed not ready yet' });
    return;
  }

  response.setHeader('Content-Type', 'application/octet-stream');
  response.setHeader('Content-Length', String(buffer.length));
  response.setHeader('Cache-Control', 'no-store');
  response.end(buffer);
});

app.get('/api/live/stream', (request, response) => {
  const live = feedFor(request);
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  response.write(': connected\n\n');
  live.addClient(response);

  request.on('close', () => {
    live.removeClient(response);
    response.end();
  });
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
  console.log(`[app] XAU/USD live workspace at http://${host}:${port} (${isProd ? 'production' : 'development'})`);
});
