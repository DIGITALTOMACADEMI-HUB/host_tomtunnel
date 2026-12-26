import { spawn } from 'node:child_process';
import http from 'node:http';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import WebSocket, { WebSocketServer } from 'ws';
import { attachVlessRelay, VLESS_PATH, type VlessRelayHandle } from '../vlessRelay.ts';

interface WorkerStatsSnapshot {
  activeConnections: number;
  totalConnections: number;
  pausedConnections: number;
  totalPendingBytes: number;
  totalPendingFrames: number;
  rssBytes: number;
  heapUsedBytes: number;
  externalBytes: number;
  arrayBuffersBytes: number;
  cpuUserMicros: number;
  cpuSystemMicros: number;
  elDelayP50Ms: number;
  elDelayP95Ms: number;
  elDelayP99Ms: number;
  elDelayMaxMs: number;
  logCount: number;
}

interface TierResult {
  tier: number;
  established: number;
  connectFailures: number;
  wsErrors: number;
  unexpectedDisconnects: number;
  connectP50Ms: number;
  connectP95Ms: number;
  connectP99Ms: number;
  rttP50Ms: number;
  rttP95Ms: number;
  rttP99Ms: number;
  rttMaxMs: number;
  framesEchoed: number;
  bytesTransferred: number;
  durationSec: number;
  throughputMiBps: number;
  relayCpuPctOneCore: number;
  relayRssMiB: number;
  relayRssDeltaMiB: number;
  relayRssKiBPerConn: number;
  relayHeapUsedMiB: number;
  relayExternalMiB: number;
  relayElP95Ms: number;
  relayElP99Ms: number;
  relayElMaxMs: number;
  peakActive: number;
  peakPaused: number;
  peakPendingBytes: number;
  peakPendingFrames: number;
  logsEmitted: number;
  postTeardownActive: number;
  postTeardownRssMiB: number;
  stable: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function listenOnRandomPort(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to obtain ephemeral port'));
        return;
      }
      resolve(addr.port);
    });
  });
}

function buildPayload(size: number, connIndex: number, seq: number): Buffer {
  const buf = Buffer.allocUnsafe(size);
  buf.writeDoubleBE(performance.now(), 0);
  buf.writeUInt32BE(connIndex, 8);
  buf.writeUInt32BE(seq, 12);
  buf.fill((connIndex + seq) & 0xff, 16);
  return buf;
}

// ---------------------------------------------------------------------------
// Isolated Relay Worker Process (measures ONLY relay CPU/RAM/Event Loop)
// ---------------------------------------------------------------------------
async function runRelayWorker() {
  const upstreamUrl = process.env.LOAD_TEST_UPSTREAM_URL;
  if (!upstreamUrl) {
    throw new Error('LOAD_TEST_UPSTREAM_URL is required for --relay-worker');
  }

  let logCount = 0;
  const elHistogram = monitorEventLoopDelay({ resolution: 10 });
  elHistogram.enable();

  const server = http.createServer();
  const relay: VlessRelayHandle = attachVlessRelay(server, {
    path: VLESS_PATH,
    upstreamUrl,
    allowInsecureLocalUpstream: upstreamUrl.startsWith('ws://127.0.0.1'),
    logger: () => {
      logCount += 1;
    },
  });

  const port = await listenOnRandomPort(server);

  const sendSnapshot = (reqId: number, resetEl = false) => {
    const s = relay.getStats();
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const snap: WorkerStatsSnapshot = {
      activeConnections: s.activeConnections,
      totalConnections: s.totalConnections,
      pausedConnections: s.pausedConnections,
      totalPendingBytes: s.totalPendingBytes,
      totalPendingFrames: s.totalPendingFrames,
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers,
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
      elDelayP50Ms: Number((elHistogram.percentile(50) / 1e6).toFixed(2)),
      elDelayP95Ms: Number((elHistogram.percentile(95) / 1e6).toFixed(2)),
      elDelayP99Ms: Number((elHistogram.percentile(99) / 1e6).toFixed(2)),
      elDelayMaxMs: Number((elHistogram.max / 1e6).toFixed(2)),
      logCount,
    };
    if (resetEl) {
      elHistogram.reset();
    }
    if (process.send) {
      process.send({ type: 'stats', reqId, data: snap });
    }
  };

  process.on('message', (msg: { type?: string; reqId?: number; resetEl?: boolean }) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'stats' && typeof msg.reqId === 'number') {
      sendSnapshot(msg.reqId, Boolean(msg.resetEl));
    } else if (msg.type === 'gc') {
      if (typeof globalThis.gc === 'function') globalThis.gc();
      if (process.send && typeof msg.reqId === 'number') {
        process.send({ type: 'gc_done', reqId: msg.reqId });
      }
    } else if (msg.type === 'shutdown') {
      elHistogram.disable();
      void relay.close().finally(() => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 2_000).unref();
      });
    }
  });

  if (process.send) {
    process.send({ type: 'ready', port });
  }
}

// ---------------------------------------------------------------------------
// Load Generator + Mock Upstream Controller
// ---------------------------------------------------------------------------
async function runController() {
  const label = process.env.LOAD_TEST_LABEL || 'relay-isolated';
  const tiersRaw = process.env.LOAD_TEST_TIERS || '50,100,250,500,1000,1500,2000';
  const tiers = tiersRaw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const holdMs = Number(process.env.LOAD_TEST_HOLD_MS || 2_500);
  const frameIntervalMs = Number(process.env.LOAD_TEST_INTERVAL_MS || 250);
  const frameSizeBytes = Number(process.env.LOAD_TEST_FRAME_BYTES || 4_096);

  // Mock upstream echo server (simulates Caddy -> sing-box WS endpoint)
  const upstreamHttp = http.createServer();
  const upstreamWss = new WebSocketServer({
    server: upstreamHttp,
    path: VLESS_PATH,
    perMessageDeflate: false,
    clientTracking: false,
  });
  upstreamWss.on('connection', (ws) => {
    ws.on('message', (data, isBinary) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data, { binary: isBinary });
      }
    });
  });
  const upstreamPort = await listenOnRandomPort(upstreamHttp);

  // Spawn isolated relay worker
  const worker = spawn(
    process.execPath,
    ['--expose-gc', process.argv[1], '--relay-worker'],
    {
      env: {
        ...process.env,
        LOAD_TEST_UPSTREAM_URL: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  worker.stdout?.pipe(process.stdout);
  worker.stderr?.pipe(process.stderr);

  let reqSeq = 0;
  const pendingStats = new Map<number, (snap: WorkerStatsSnapshot) => void>();
  const pendingGc = new Map<number, () => void>();

  const proxyPort = await new Promise<number>((resolve, reject) => {
    const onExit = (code: number | null) => {
      reject(new Error(`Relay worker exited prematurely with code ${code}`));
    };
    worker.once('exit', onExit);
    worker.on('message', (msg: { type?: string; port?: number; reqId?: number; data?: WorkerStatsSnapshot }) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ready' && typeof msg.port === 'number') {
        worker.off('exit', onExit);
        resolve(msg.port);
      } else if (msg.type === 'stats' && typeof msg.reqId === 'number' && msg.data) {
        const cb = pendingStats.get(msg.reqId);
        if (cb) {
          pendingStats.delete(msg.reqId);
          cb(msg.data);
        }
      } else if (msg.type === 'gc_done' && typeof msg.reqId === 'number') {
        const cb = pendingGc.get(msg.reqId);
        if (cb) {
          pendingGc.delete(msg.reqId);
          cb();
        }
      }
    });
  });

  const getWorkerStats = (resetEl = false): Promise<WorkerStatsSnapshot> =>
    new Promise((resolve) => {
      reqSeq += 1;
      const id = reqSeq;
      pendingStats.set(id, resolve);
      worker.send({ type: 'stats', reqId: id, resetEl });
    });

  const gcWorker = (): Promise<void> =>
    new Promise((resolve) => {
      reqSeq += 1;
      const id = reqSeq;
      pendingGc.set(id, resolve);
      worker.send({ type: 'gc', reqId: id });
    });

  // Warmup single connection
  const warm = new WebSocket(`ws://127.0.0.1:${proxyPort}${VLESS_PATH}`, {
    perMessageDeflate: false,
  });
  await new Promise<void>((resolve, reject) => {
    warm.once('open', () => {
      warm.send(buildPayload(1024, 0, 1), { binary: true });
    });
    warm.once('message', () => {
      warm.close(1000);
      resolve();
    });
    warm.once('error', reject);
  });
  await sleep(150);
  await gcWorker();
  const baselineSnap = await getWorkerStats(true);

  const results: TierResult[] = [];

  for (const tier of tiers) {
    const connectLatencies: number[] = [];
    const rttLatencies: number[] = [];

    let established = 0;
    let connectFailures = 0;
    let wsErrors = 0;
    let unexpectedDisconnects = 0;
    let framesEchoed = 0;
    let bytesTransferred = 0;
    let peakActive = 0;
    let peakPaused = 0;
    let peakPendingBytes = 0;
    let peakPendingFrames = 0;
    let closingIntentionally = false;

    const clients: WebSocket[] = [];
    const sendTimers: NodeJS.Timeout[] = [];
    const tierStartSnap = await getWorkerStats(true);

    // Connect in batches of 50 to avoid artificial local loopback SYN drops
    const batchSize = 50;
    for (let start = 0; start < tier; start += batchSize) {
      const end = Math.min(tier, start + batchSize);
      await Promise.all(
        Array.from({ length: end - start }, (_, offset) => {
          const idx = start + offset;
          return new Promise<void>((resolve) => {
            const t0 = performance.now();
            let settled = false;
            let seq = 0;
            const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}${VLESS_PATH}`, {
              perMessageDeflate: false,
            });
            clients.push(ws);

            const meta = ws as unknown as { __connIdx: number; __nextSeq: () => number };
            meta.__connIdx = idx;
            meta.__nextSeq = () => {
              seq += 1;
              return seq;
            };

            const connectTimer = setTimeout(() => {
              if (!settled) {
                settled = true;
                connectFailures += 1;
                ws.terminate();
                resolve();
              }
            }, 8_000);
            connectTimer.unref();

            ws.once('open', () => {
              clearTimeout(connectTimer);
              if (!settled) {
                settled = true;
                established += 1;
                connectLatencies.push(performance.now() - t0);
                resolve();
              }
            });

            ws.on('message', (data, isBinary) => {
              if (!isBinary) return;
              const buf = data as Buffer;
              if (buf.length >= 16) {
                const sentAt = buf.readDoubleBE(0);
                const rtt = performance.now() - sentAt;
                if (rtt >= 0 && rtt < 60_000 && rttLatencies.length < 30_000) {
                  rttLatencies.push(rtt);
                }
              }
              framesEchoed += 1;
              bytesTransferred += buf.length * 2;
            });

            ws.on('error', () => {
              clearTimeout(connectTimer);
              wsErrors += 1;
              if (!settled) {
                settled = true;
                connectFailures += 1;
                resolve();
              }
            });

            ws.on('close', () => {
              clearTimeout(connectTimer);
              if (!closingIntentionally && settled) {
                unexpectedDisconnects += 1;
              }
              if (!settled) {
                settled = true;
                connectFailures += 1;
                resolve();
              }
            });
          });
        }),
      );
    }

    // Measure relay stats strictly during the sustained bidirectional traffic window
    let polling = true;
    const pollLoop = (async () => {
      while (polling) {
        const s = await getWorkerStats(false);
        if (s.activeConnections > peakActive) peakActive = s.activeConnections;
        if (s.pausedConnections > peakPaused) peakPaused = s.pausedConnections;
        if (s.totalPendingBytes > peakPendingBytes) peakPendingBytes = s.totalPendingBytes;
        if (s.totalPendingFrames > peakPendingFrames) peakPendingFrames = s.totalPendingFrames;
        await sleep(100);
      }
    })();

    const windowStartSnap = await getWorkerStats(true);
    const wallStart = performance.now();

    for (const ws of clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const meta = ws as unknown as { __connIdx: number; __nextSeq: () => number };
      const staggerMs = meta.__connIdx % frameIntervalMs;
      const st = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN || closingIntentionally) return;
        const sendFrame = () => {
          if (ws.readyState !== WebSocket.OPEN || closingIntentionally) return;
          const seq = meta.__nextSeq();
          const size = seq % 4 === 0 ? frameSizeBytes : Math.min(1024, frameSizeBytes);
          ws.send(buildPayload(size, meta.__connIdx, seq), { binary: true });
        };
        sendFrame();
        const iv = setInterval(sendFrame, frameIntervalMs);
        sendTimers.push(iv);
      }, staggerMs);
      sendTimers.push(st);
    }

    await sleep(holdMs);

    const wallElapsedMs = performance.now() - wallStart;
    const windowEndSnap = await getWorkerStats(false);
    polling = false;
    await pollLoop;

    closingIntentionally = true;
    for (const t of sendTimers) {
      clearTimeout(t);
      clearInterval(t);
    }

    await Promise.all(
      clients.map(
        (ws) =>
          new Promise<void>((resolve) => {
            if (ws.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            const guard = setTimeout(() => {
              ws.terminate();
              resolve();
            }, 3_000);
            guard.unref();
            ws.once('close', () => {
              clearTimeout(guard);
              resolve();
            });
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(1000, 'tier-done');
            }
          }),
      ),
    );

    await sleep(300);
    await gcWorker();
    const postSnap = await getWorkerStats(false);

    connectLatencies.sort((a, b) => a - b);
    rttLatencies.sort((a, b) => a - b);

    const durationSec = wallElapsedMs / 1000;
    const cpuDeltaMs =
      (windowEndSnap.cpuUserMicros - windowStartSnap.cpuUserMicros +
        (windowEndSnap.cpuSystemMicros - windowStartSnap.cpuSystemMicros)) /
      1000;
    const relayCpuPctOneCore = Number(((cpuDeltaMs / wallElapsedMs) * 100).toFixed(1));
    const rssDeltaBytes = Math.max(0, windowEndSnap.rssBytes - baselineSnap.rssBytes);
    const errorRate = tier > 0 ? (connectFailures + unexpectedDisconnects) / tier : 0;
    const stable = errorRate <= 0.02 && postSnap.activeConnections === 0;

    const tierResult: TierResult = {
      tier,
      established,
      connectFailures,
      wsErrors,
      unexpectedDisconnects,
      connectP50Ms: percentile(connectLatencies, 50),
      connectP95Ms: percentile(connectLatencies, 95),
      connectP99Ms: percentile(connectLatencies, 99),
      rttP50Ms: percentile(rttLatencies, 50),
      rttP95Ms: percentile(rttLatencies, 95),
      rttP99Ms: percentile(rttLatencies, 99),
      rttMaxMs: percentile(rttLatencies, 100),
      framesEchoed,
      bytesTransferred,
      durationSec: Number(durationSec.toFixed(2)),
      throughputMiBps: Number((bytesTransferred / (1024 * 1024) / durationSec).toFixed(2)),
      relayCpuPctOneCore,
      relayRssMiB: Number((windowEndSnap.rssBytes / (1024 * 1024)).toFixed(1)),
      relayRssDeltaMiB: Number((rssDeltaBytes / (1024 * 1024)).toFixed(1)),
      relayRssKiBPerConn:
        established > 0 ? Number((rssDeltaBytes / 1024 / established).toFixed(1)) : 0,
      relayHeapUsedMiB: Number((windowEndSnap.heapUsedBytes / (1024 * 1024)).toFixed(1)),
      relayExternalMiB: Number((windowEndSnap.externalBytes / (1024 * 1024)).toFixed(1)),
      relayElP95Ms: windowEndSnap.elDelayP95Ms,
      relayElP99Ms: windowEndSnap.elDelayP99Ms,
      relayElMaxMs: windowEndSnap.elDelayMaxMs,
      peakActive,
      peakPaused,
      peakPendingBytes,
      peakPendingFrames,
      logsEmitted: postSnap.logCount - tierStartSnap.logCount,
      postTeardownActive: postSnap.activeConnections,
      postTeardownRssMiB: Number((postSnap.rssBytes / (1024 * 1024)).toFixed(1)),
      stable,
    };

    results.push(tierResult);
    console.log(
      `[${label}] tier=${tier} est=${tierResult.established}/${tier} fail=${tierResult.connectFailures} err=${tierResult.wsErrors} disc=${tierResult.unexpectedDisconnects} ` +
        `connP50/95=${tierResult.connectP50Ms}/${tierResult.connectP95Ms}ms ` +
        `rttP50/95/99=${tierResult.rttP50Ms}/${tierResult.rttP95Ms}/${tierResult.rttP99Ms}ms ` +
        `tput=${tierResult.throughputMiBps}MiB/s cpu=${tierResult.relayCpuPctOneCore}% ` +
        `rss=${tierResult.relayRssMiB}MiB (+${tierResult.relayRssDeltaMiB}MiB, ${tierResult.relayRssKiBPerConn}KiB/c) ` +
        `heap=${tierResult.relayHeapUsedMiB}MiB ext=${tierResult.relayExternalMiB}MiB ` +
        `elP95/99=${tierResult.relayElP95Ms}/${tierResult.relayElP99Ms}ms ` +
        `paused=${tierResult.peakPaused} qB=${tierResult.peakPendingBytes} qF=${tierResult.peakPendingFrames} ` +
        `logs=${tierResult.logsEmitted} postActive=${tierResult.postTeardownActive} postRss=${tierResult.postTeardownRssMiB}MiB stable=${tierResult.stable}`,
    );

    if (!tierResult.stable) {
      console.log(`[${label}] Stopping progression: tier ${tier} was unstable.`);
      break;
    }
  }

  console.log(
    JSON.stringify(
      {
        label,
        nodeVersion: process.version,
        relayBaselineRssMiB: Number((baselineSnap.rssBytes / (1024 * 1024)).toFixed(1)),
        holdMs,
        frameIntervalMs,
        frameSizeBytes,
        results,
      },
      null,
      2,
    ),
  );

  worker.send({ type: 'shutdown' });
  await new Promise<void>((resolve) => {
    worker.once('exit', () => resolve());
    setTimeout(() => {
      worker.kill('SIGTERM');
      resolve();
    }, 2_500).unref();
  });
  await new Promise<void>((resolve) => upstreamWss.close(() => resolve()));
  await new Promise<void>((resolve) => upstreamHttp.close(() => resolve()));
}

if (process.argv.includes('--relay-worker')) {
  runRelayWorker().catch((err) => {
    console.error('Relay worker failed:', err);
    process.exit(1);
  });
} else {
  runController().catch((err) => {
    console.error('Load test failed:', err);
    process.exit(1);
  });
}
