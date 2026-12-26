import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachVlessRelay, VLESS_PATH } from './vlessRelay.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const startedAtMs = Date.now();

async function startServer() {
  const app = express();

  // Required behind Google Cloud Run HTTPS reverse proxy
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const parseIntEnv = (name: string, min: number): number | undefined => {
    const raw = process.env[name];
    if (raw === undefined || raw.trim() === '') return undefined;
    const val = Number(raw);
    return Number.isFinite(val) && val >= min ? Math.floor(val) : undefined;
  };

  const maxConnections = parseIntEnv('VLESS_MAX_CONNECTIONS', 1);
  const upstreamPoolSize = parseIntEnv('VLESS_UPSTREAM_POOL_SIZE', 0);
  const upstreamPoolIdleMs = parseIntEnv('VLESS_UPSTREAM_POOL_IDLE_MS', 1_000);
  const pingIntervalMs = parseIntEnv('VLESS_PING_INTERVAL_MS', 0);
  const maxMissedPongs = parseIntEnv('VLESS_MAX_MISSED_PONGS', 1);
  const tcpKeepAliveInitialDelayMs = parseIntEnv('VLESS_TCP_KEEP_ALIVE_MS', 1_000);
  const handshakeTimeoutMs = parseIntEnv('VLESS_HANDSHAKE_TIMEOUT_MS', 500);

  const server = http.createServer(app);
  const relay = attachVlessRelay(server, {
    path: VLESS_PATH,
    upstreamUrl: process.env.XRAY_UPSTREAM_WS_URL,
    ...(maxConnections !== undefined ? { maxConnections } : {}),
    ...(upstreamPoolSize !== undefined ? { upstreamPoolSize } : {}),
    ...(upstreamPoolIdleMs !== undefined ? { upstreamPoolIdleMs } : {}),
    ...(pingIntervalMs !== undefined ? { pingIntervalMs } : {}),
    ...(maxMissedPongs !== undefined ? { maxMissedPongs } : {}),
    ...(tcpKeepAliveInitialDelayMs !== undefined ? { tcpKeepAliveInitialDelayMs } : {}),
    ...(handshakeTimeoutMs !== undefined ? { handshakeTimeoutMs } : {}),
  });

  app.get('/healthz', (_req, res) => {
    const stats = relay.getStats();
    res.status(200).json({
      status: 'ok',
      service: 'spectrezones',
      websocketPath: VLESS_PATH,
      activeConnections: stats.activeConnections,
      maxConnections: stats.maxConnections,
      totalConnections: stats.totalConnections,
      rejectedConnections: stats.rejectedConnections,
      pausedConnections: stats.pausedConnections,
      pendingQueueBytes: stats.totalPendingBytes,
      pendingQueueFrames: stats.totalPendingFrames,
      poolSize: stats.poolSize,
      poolMaxSize: stats.poolMaxSize,
      poolHits: stats.poolHits,
      poolMisses: stats.poolMisses,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'spectrezones',
      timestamp: new Date().toISOString(),
    });
  });

  // Plain HTTP requests to /vless must upgrade to WebSocket instead of hitting the SPA
  app.all(VLESS_PATH, (_req, res) => {
    res.setHeader('Upgrade', 'websocket');
    res.setHeader('Connection', 'Upgrade');
    res.status(426).json({
      error: 'Upgrade Required',
      message: 'This endpoint accepts WebSocket connections only.',
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          index: false,
          maxAge: '1h',
        }),
      );
      app.use((req, res, next) => {
        if (
          req.method !== 'GET' ||
          req.path.startsWith('/api/') ||
          req.path === '/healthz' ||
          req.path === VLESS_PATH
        ) {
          return next();
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      console.warn('dist directory not found. Run npm run build first.');
    }
  }

  // Keep HTTP keep-alive aligned with Cloud Run reverse proxy defaults
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  server.listen(port, '0.0.0.0', () => {
    const publicUrl = process.env.PUBLIC_APP_URL || process.env.APP_URL || `http://localhost:${port}`;
    console.log(`SpectreZones ready on port ${port} (${publicUrl}) — WebSocket ${VLESS_PATH}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, closing HTTP and WebSocket servers...`);
    void relay.close().finally(() => {
      server.closeIdleConnections();
      server.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 5_000).unref();
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start SpectreZones server:', err);
  process.exit(1);
});
