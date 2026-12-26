import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import WebSocket, { WebSocketServer } from 'ws';
import {
  attachVlessRelay,
  isTlsError,
  resolveUpstreamUrl,
  VLESS_PATH,
  type RelayLogEvent,
  type VlessRelayHandle,
} from '../vlessRelay.ts';

function listenOnRandomPort(server: http.Server | https.Server): Promise<number> {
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3_000,
  intervalMs = 15,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(intervalMs);
  }
  assert.fail(`Condition was not met within ${timeoutMs}ms`);
}

function closeServer(server: http.Server | https.Server | WebSocketServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function generateSelfSignedCert(): { key: Buffer; cert: Buffer; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spectrezones-tls-test-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
    dir,
  };
}

describe('VLESS WebSocket Relay', () => {
  let upstreamHttp: http.Server;
  let upstreamWss: WebSocketServer;
  let upstreamPort: number;

  let proxyHttp: http.Server;
  let relay: VlessRelayHandle;
  let proxyPort: number;
  const proxyLogs: RelayLogEvent[] = [];

  before(async () => {
    // Local mock upstream WebSocket server echoing binary payloads verbatim
    upstreamHttp = http.createServer();
    upstreamWss = new WebSocketServer({
      server: upstreamHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
    });
    upstreamWss.on('connection', (ws) => {
      ws.on('message', (data, isBinary) => {
        // Special control marker used strictly by close-propagation test
        if (isBinary && Buffer.isBuffer(data) && data.equals(Buffer.from([0xde, 0xad]))) {
          ws.close(4001, 'Upstream closed');
          return;
        }
        ws.send(data, { binary: isBinary });
      });
    });
    upstreamPort = await listenOnRandomPort(upstreamHttp);

    // Express + HTTP server mirroring server.ts
    const app = express();
    proxyHttp = http.createServer(app);
    relay = attachVlessRelay(proxyHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      logger: (entry) => proxyLogs.push(entry),
    });

    app.get('/healthz', (_req, res) => {
      const stats = relay.getStats();
      res.status(200).json({
        status: 'ok',
        service: 'spectrezones',
        websocketPath: VLESS_PATH,
        activeConnections: stats.activeConnections,
        totalConnections: stats.totalConnections,
        pausedConnections: stats.pausedConnections,
        pendingQueueBytes: stats.totalPendingBytes,
        pendingQueueFrames: stats.totalPendingFrames,
      });
    });

    app.all(VLESS_PATH, (_req, res) => {
      res.setHeader('Upgrade', 'websocket');
      res.setHeader('Connection', 'Upgrade');
      res.status(426).json({ error: 'Upgrade Required' });
    });

    proxyPort = await listenOnRandomPort(proxyHttp);
  });

  after(async () => {
    await relay.close();
    await closeServer(proxyHttp);
    await closeServer(upstreamWss);
    await closeServer(upstreamHttp);
  });

  it('validates upstream URL strictly requiring wss:// by default', () => {
    assert.equal(
      resolveUpstreamUrl('wss://vps.spectrezones.top/vless'),
      'wss://vps.spectrezones.top/vless',
    );
    assert.throws(() => resolveUpstreamUrl('ws://vps.spectrezones.top/vless'));
    assert.throws(() => resolveUpstreamUrl('http://vps.spectrezones.top/vless'));
    assert.throws(() => resolveUpstreamUrl('not-a-url'));
  });

  it('serves /healthz JSON with safe counters and without leaking upstream URL', async () => {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/healthz`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'spectrezones');
    assert.equal(body.websocketPath, '/vless');
    assert.equal(typeof body.activeConnections, 'number');
    assert.equal(typeof body.totalConnections, 'number');
    assert.equal(typeof body.pausedConnections, 'number');
    assert.equal(typeof body.pendingQueueBytes, 'number');
    assert.equal(typeof body.pendingQueueFrames, 'number');
    assert.equal(JSON.stringify(body).includes('127.0.0.1'), false);
    assert.equal(JSON.stringify(body).includes('vps.spectrezones.top'), false);
  });

  it('returns 426 for plain HTTP GET /vless', async () => {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/vless`);
    assert.equal(res.status, 426);
  });

  it('rejects WebSocket upgrades on paths other than /vless', async () => {
    for (const badPath of ['/', '/ws', '/vless2', '/vless/extra', '/api/health']) {
      const status = await new Promise<number | null>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}${badPath}`);
        ws.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? null);
          ws.terminate();
        });
        ws.on('open', () => {
          ws.close();
          resolve(101);
        });
        ws.on('error', () => {
          // Handled via unexpected-response
        });
      });
      assert.equal(status, 404, `Expected 404 for WebSocket path ${badPath}`);
    }
  });

  it('relays raw binary frames bidirectionally without alteration or secret logging', async () => {
    const fakeUuid = '11111111-2222-3333-4444-555555555555';
    const logStart = proxyLogs.length;
    const client = new WebSocket(`ws://127.0.0.1:${proxyPort}/vless?ed=2048&token=${fakeUuid}`);
    const frame1 = Buffer.from([0x00, 0x01, 0x02, 0xff, 0x80, 0x7f, 0xaa, 0x55]);
    const frame2 = Buffer.alloc(65536);
    for (let i = 0; i < frame2.length; i += 1) {
      frame2[i] = i % 256;
    }
    const frame3 = Buffer.from(fakeUuid, 'utf8');

    const received: Array<{ data: Buffer; isBinary: boolean }> = [];

    await new Promise<void>((resolve, reject) => {
      client.on('open', () => {
        client.send(frame1, { binary: true });
        client.send(frame2, { binary: true });
        client.send(frame3, { binary: true });
      });
      client.on('message', (data, isBinary) => {
        received.push({ data: data as Buffer, isBinary });
        if (received.length === 3) resolve();
      });
      client.on('error', reject);
    });

    assert.equal(received[0].isBinary, true);
    assert.deepEqual(received[0].data, frame1);
    assert.equal(received[1].isBinary, true);
    assert.deepEqual(received[1].data, frame2);
    assert.equal(received[2].isBinary, true);
    assert.deepEqual(received[2].data, frame3);

    await new Promise<void>((resolve) => {
      client.once('close', () => resolve());
      client.close(1000, 'Done');
    });

    await waitFor(() => relay.getActiveConnections() === 0);

    const newLogs = proxyLogs.slice(logStart);
    assert.ok(newLogs.some((entry) => entry.event === 'connection_incoming'));
    assert.ok(newLogs.some((entry) => entry.event === 'upstream_connected'));
    assert.ok(newLogs.some((entry) => entry.event === 'close_normal'));

    const serialized = JSON.stringify(newLogs);
    assert.equal(serialized.includes(fakeUuid), false, 'UUID must never appear in logs');
    assert.equal(serialized.includes('ed=2048'), false, 'Query string must never appear in logs');
  });

  it('propagates close code and reason from upstream to client', async () => {
    const client = new WebSocket(`ws://127.0.0.1:${proxyPort}/vless`);
    const closeInfo = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
      client.on('open', () => {
        client.send(Buffer.from([0xde, 0xad]), { binary: true });
      });
      client.on('close', (code, reason) => {
        resolve({ code, reason: reason.toString('utf8') });
      });
      client.on('error', reject);
    });

    assert.equal(closeInfo.code, 4001);
    assert.equal(closeInfo.reason, 'Upstream closed');
    await waitFor(() => relay.getActiveConnections() === 0);
  });

  it('handles unreachable upstream cleanly without crashing the server', async () => {
    const logs: RelayLogEvent[] = [];
    const badHttp = http.createServer();
    const badRelay = attachVlessRelay(badHttp, {
      path: VLESS_PATH,
      upstreamUrl: 'ws://127.0.0.1:1/vless',
      allowInsecureLocalUpstream: true,
      handshakeTimeoutMs: 2_000,
      logger: (entry) => logs.push(entry),
    });
    const badPort = await listenOnRandomPort(badHttp);

    const closeCode = await new Promise<number>((resolve) => {
      const client = new WebSocket(`ws://127.0.0.1:${badPort}/vless`);
      client.on('close', (code) => resolve(code));
      client.on('error', () => {
        // Expected on upstream failure
      });
    });

    assert.equal(closeCode, 1011);
    assert.equal(badRelay.getActiveConnections(), 0);
    assert.ok(logs.some((entry) => entry.event === 'handshake_failed'));
    await badRelay.close();
    await closeServer(badHttp);
  });

  it('keeps healthy idle connections alive via Ping/Pong and reaps unresponsive clients', async () => {
    const logs: RelayLogEvent[] = [];
    const upstreamCloseCodes: number[] = [];

    const hbUpstreamHttp = http.createServer();
    const hbUpstreamWss = new WebSocketServer({
      server: hbUpstreamHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
    });
    hbUpstreamWss.on('connection', (ws) => {
      ws.on('close', (code) => {
        upstreamCloseCodes.push(code);
      });
    });
    const hbUpstreamPort = await listenOnRandomPort(hbUpstreamHttp);

    const hbHttp = http.createServer();
    const hbRelay = attachVlessRelay(hbHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${hbUpstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      pingIntervalMs: 50,
      maxMissedPongs: 2,
      logger: (entry) => logs.push(entry),
    });
    const hbPort = await listenOnRandomPort(hbHttp);

    try {
      // 1. Healthy idle client responds to pings automatically and stays open
      const healthyClient = new WebSocket(`ws://127.0.0.1:${hbPort}/vless`);
      let healthyPings = 0;
      healthyClient.on('ping', () => {
        healthyPings += 1;
      });
      await new Promise<void>((resolve, reject) => {
        healthyClient.once('open', () => resolve());
        healthyClient.once('error', reject);
      });
      await delay(380);
      assert.equal(healthyClient.readyState, WebSocket.OPEN);
      assert.ok(healthyPings >= 3, `Expected >= 3 pings, got ${healthyPings}`);

      await new Promise<void>((resolve) => {
        healthyClient.once('close', () => resolve());
        healthyClient.close(1000, 'Idle ok');
      });
      await waitFor(() => hbRelay.getActiveConnections() === 0);
      await waitFor(() => upstreamCloseCodes.length === 1);
      assert.equal(upstreamCloseCodes[0], 1000);

      // 2. Unresponsive client suppresses Pong and gets terminated with idle_timeout
      const deadClient = new WebSocket(`ws://127.0.0.1:${hbPort}/vless`, { autoPong: false });
      const deadClosed = new Promise<void>((resolve) => {
        deadClient.once('close', () => resolve());
      });
      deadClient.on('error', () => {
        // Expected on forced terminate
      });

      await deadClosed;
      await waitFor(() => hbRelay.getActiveConnections() === 0);
      await waitFor(() => upstreamCloseCodes.length === 2);

      assert.equal(upstreamCloseCodes[1], 1001);
      assert.ok(
        logs.some((entry) => entry.event === 'idle_timeout' && entry.side === 'client'),
        'Expected idle_timeout event for unresponsive client',
      );
      const stats = hbRelay.getStats();
      assert.equal(stats.totalPendingBytes, 0);
      assert.equal(stats.totalPendingFrames, 0);
    } finally {
      await hbRelay.close();
      await closeServer(hbHttp);
      await closeServer(hbUpstreamWss);
      await closeServer(hbUpstreamHttp);
    }
  });

  it('cleans up active connections and queues after abrupt socket termination', async () => {
    const client = new WebSocket(`ws://127.0.0.1:${proxyPort}/vless`);
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve());
      client.once('error', reject);
    });

    await waitFor(() => relay.getActiveConnections() === 1);
    client.terminate();

    await waitFor(() => relay.getActiveConnections() === 0);
    const stats = relay.getStats();
    assert.equal(stats.pausedConnections, 0);
    assert.equal(stats.totalPendingBytes, 0);
    assert.equal(stats.totalPendingFrames, 0);
  });

  it('applies backpressure pause/resume without losing binary data', async () => {
    const logs: RelayLogEvent[] = [];
    const bpUpstreamHttp = http.createServer();
    const bpUpstreamWss = new WebSocketServer({
      server: bpUpstreamHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
    });

    const receivedChunks: Buffer[] = [];
    const totalFrames = 24;
    const frameSize = 4096;

    bpUpstreamWss.on('connection', (ws) => {
      ws.on('message', (data, isBinary) => {
        assert.equal(isBinary, true);
        receivedChunks.push(Buffer.from(data as Buffer));
      });
    });
    const bpUpstreamPort = await listenOnRandomPort(bpUpstreamHttp);

    const bpHttp = http.createServer();
    const bpRelay = attachVlessRelay(bpHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${bpUpstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      backpressureHighWaterMarkBytes: 8 * 1024,
      backpressureLowWaterMarkBytes: 2 * 1024,
      maxPendingBytes: 512 * 1024,
      maxPendingFrames: 128,
      logger: (entry) => logs.push(entry),
    });
    const bpPort = await listenOnRandomPort(bpHttp);

    const sentChunks: Buffer[] = [];
    for (let i = 0; i < totalFrames; i += 1) {
      const buf = Buffer.alloc(frameSize, i & 0xff);
      sentChunks.push(buf);
    }

    const client = new WebSocket(`ws://127.0.0.1:${bpPort}/vless`);
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => {
        for (const chunk of sentChunks) {
          client.send(chunk, { binary: true });
        }
        resolve();
      });
      client.once('error', reject);
    });

    await waitFor(() => receivedChunks.length === totalFrames, 5_000);
    assert.deepEqual(Buffer.concat(receivedChunks), Buffer.concat(sentChunks));

    assert.ok(
      logs.some((entry) => entry.event === 'backpressure_pause'),
      'Expected backpressure_pause event during high-water burst',
    );
    assert.ok(
      logs.some((entry) => entry.event === 'backpressure_resume'),
      'Expected backpressure_resume event after buffer drained',
    );

    await new Promise<void>((resolve) => {
      client.once('close', () => resolve());
      client.close(1000, 'Done');
    });
    await waitFor(() => bpRelay.getActiveConnections() === 0);

    await bpRelay.close();
    await closeServer(bpHttp);
    await closeServer(bpUpstreamWss);
    await closeServer(bpUpstreamHttp);
  });

  it('enforces strict byte and frame queue limits during slow upstream handshakes', async () => {
    const delayedHttp = http.createServer();
    const delayedWss = new WebSocketServer({
      server: delayedHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
      verifyClient: (_info, done) => {
        setTimeout(() => done(true), 250);
      },
    });
    const delayedPort = await listenOnRandomPort(delayedHttp);

    // 1. Byte queue limit
    const byteLogs: RelayLogEvent[] = [];
    const byteHttp = http.createServer();
    const byteRelay = attachVlessRelay(byteHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${delayedPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      maxPendingBytes: 1024,
      maxPendingFrames: 64,
      backpressureHighWaterMarkBytes: 2048,
      backpressureLowWaterMarkBytes: 512,
      logger: (entry) => byteLogs.push(entry),
    });
    const bytePort = await listenOnRandomPort(byteHttp);

    const byteCloseCode = await new Promise<number>((resolve) => {
      const client = new WebSocket(`ws://127.0.0.1:${bytePort}/vless`);
      client.on('open', () => {
        client.send(Buffer.alloc(1500, 0x42), { binary: true });
      });
      client.on('close', (code) => resolve(code));
      client.on('error', () => {
        // Expected on close
      });
    });

    assert.equal(byteCloseCode, 1013);
    assert.ok(byteLogs.some((entry) => entry.event === 'queue_limit_exceeded'));
    await waitFor(() => byteRelay.getActiveConnections() === 0);

    await byteRelay.close();
    await closeServer(byteHttp);

    // 2. Frame queue limit
    const frameLogs: RelayLogEvent[] = [];
    const frameHttp = http.createServer();
    const frameRelay = attachVlessRelay(frameHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${delayedPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      maxPendingBytes: 1024 * 1024,
      maxPendingFrames: 3,
      logger: (entry) => frameLogs.push(entry),
    });
    const framePort = await listenOnRandomPort(frameHttp);

    const frameCloseCode = await new Promise<number>((resolve) => {
      const client = new WebSocket(`ws://127.0.0.1:${framePort}/vless`);
      client.on('open', () => {
        for (let i = 0; i < 6; i += 1) {
          client.send(Buffer.from([i]), { binary: true });
        }
      });
      client.on('close', (code) => resolve(code));
      client.on('error', () => {
        // Expected on close
      });
    });

    assert.equal(frameCloseCode, 1013);
    assert.ok(frameLogs.some((entry) => entry.event === 'queue_limit_exceeded'));
    await waitFor(() => frameRelay.getActiveConnections() === 0);

    await frameRelay.close();
    await closeServer(frameHttp);
    await closeServer(delayedWss);
    await closeServer(delayedHttp);
  });

  it('rejects untrusted self-signed TLS certificates strictly', async () => {
    assert.equal(isTlsError({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), true);
    assert.equal(isTlsError({ code: 'CERT_HAS_EXPIRED' }), true);
    assert.equal(isTlsError({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }), true);
    assert.equal(isTlsError(new Error('self-signed certificate in certificate chain')), true);
    assert.equal(isTlsError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }), false);

    const { key, cert, dir } = generateSelfSignedCert();
    const tlsUpstream = https.createServer({ key, cert });
    const tlsUpstreamWss = new WebSocketServer({
      server: tlsUpstream,
      path: VLESS_PATH,
      perMessageDeflate: false,
    });
    const tlsPort = await listenOnRandomPort(tlsUpstream);

    const tlsLogs: RelayLogEvent[] = [];
    const tlsProxyHttp = http.createServer();
    const tlsRelay = attachVlessRelay(tlsProxyHttp, {
      path: VLESS_PATH,
      upstreamUrl: `wss://127.0.0.1:${tlsPort}${VLESS_PATH}`,
      logger: (entry) => tlsLogs.push(entry),
    });
    const tlsProxyPort = await listenOnRandomPort(tlsProxyHttp);

    try {
      const closeCode = await new Promise<number>((resolve) => {
        const client = new WebSocket(`ws://127.0.0.1:${tlsProxyPort}/vless`);
        client.on('close', (code) => resolve(code));
        client.on('error', () => {
          // Expected on TLS failure
        });
      });

      assert.equal(closeCode, 1011);
      assert.equal(tlsRelay.getActiveConnections(), 0);
      assert.ok(tlsLogs.some((entry) => entry.event === 'tls_error'));
      assert.ok(
        tlsLogs.some((entry) => entry.event === 'handshake_failed' && entry.isTlsError === true),
      );
    } finally {
      await tlsRelay.close();
      await closeServer(tlsProxyHttp);
      await closeServer(tlsUpstreamWss);
      await closeServer(tlsUpstream);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates multiple concurrent WebSocket sessions cleanly', async () => {
    const sessionCount = 5;
    const results = await Promise.all(
      Array.from({ length: sessionCount }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const client = new WebSocket(`ws://127.0.0.1:${proxyPort}/vless`);
          const payload = Buffer.alloc(1024, idx + 1);
          payload.writeUInt32BE(idx * 1000 + 42, 0);

          client.on('open', () => {
            client.send(payload, { binary: true });
          });
          client.on('message', (data, isBinary) => {
            try {
              assert.equal(isBinary, true);
              assert.deepEqual(data as Buffer, payload);
              client.close(1000, 'Session done');
            } catch (err) {
              reject(err);
            }
          });
          client.on('close', () => resolve());
          client.on('error', reject);
        });
      }),
    );

    assert.equal(results.length, sessionCount);
    await waitFor(() => relay.getActiveConnections() === 0);
  });

  it('shuts down gracefully closing active sessions with code 1001', async () => {
    const logs: RelayLogEvent[] = [];
    const sdHttp = http.createServer();
    const sdRelay = attachVlessRelay(sdHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      logger: (entry) => logs.push(entry),
    });
    const sdPort = await listenOnRandomPort(sdHttp);

    const client = new WebSocket(`ws://127.0.0.1:${sdPort}/vless`);
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve());
      client.once('error', reject);
    });
    await waitFor(() => sdRelay.getActiveConnections() === 1);

    const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      client.once('close', (code, reason) => {
        resolve({ code, reason: reason.toString('utf8') });
      });
    });

    await sdRelay.close();
    const closeInfo = await closePromise;

    assert.equal(closeInfo.code, 1001);
    assert.equal(closeInfo.reason, 'Server shutting down');
    assert.equal(sdRelay.getActiveConnections(), 0);
    assert.ok(logs.some((entry) => entry.event === 'relay_shutdown'));

    await closeServer(sdHttp);
  });

  it('rejects excess connections with HTTP 503 when maxConnections is reached', async () => {
    const logs: RelayLogEvent[] = [];
    const capHttp = http.createServer();
    const capRelay = attachVlessRelay(capHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      maxConnections: 2,
      logger: (entry) => logs.push(entry),
    });
    const capPort = await listenOnRandomPort(capHttp);

    const openClients: WebSocket[] = [];
    try {
      for (let i = 0; i < 2; i += 1) {
        const ws = new WebSocket(`ws://127.0.0.1:${capPort}${VLESS_PATH}`);
        openClients.push(ws);
        await new Promise<void>((resolve, reject) => {
          ws.once('open', () => resolve());
          ws.once('error', reject);
        });
      }

      const rejected = await new Promise<{ status: number | undefined; retryAfter: string | undefined }>(
        (resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${capPort}${VLESS_PATH}`);
          ws.on('unexpected-response', (_req, res) => {
            resolve({
              status: res.statusCode,
              retryAfter: res.headers['retry-after'],
            });
            ws.terminate();
          });
          ws.on('error', () => {
            // Handled by unexpected-response
          });
        },
      );

      assert.equal(rejected.status, 503);
      assert.equal(rejected.retryAfter, '5');
      assert.equal(capRelay.getStats().rejectedConnections, 1);
      assert.ok(logs.some((entry) => entry.event === 'connection_rejected'));
    } finally {
      await Promise.all(
        openClients.map(
          (ws) =>
            new Promise<void>((resolve) => {
              if (ws.readyState === WebSocket.CLOSED) return resolve();
              ws.once('close', () => resolve());
              ws.close(1000, 'done');
            }),
        ),
      );
      await capRelay.close();
      await closeServer(capHttp);
    }
  });

  it('enforces dedicated maxPreOpenBytes cap independently from active maxPendingBytes', async () => {
    const delayedHttp = http.createServer();
    const delayedWss = new WebSocketServer({
      server: delayedHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
      verifyClient: (_info, done) => {
        setTimeout(() => done(true), 250);
      },
    });
    const delayedPort = await listenOnRandomPort(delayedHttp);

    const logs: RelayLogEvent[] = [];
    const preHttp = http.createServer();
    const preRelay = attachVlessRelay(preHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${delayedPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      maxPendingBytes: 1024 * 1024,
      maxPreOpenBytes: 512,
      logger: (entry) => logs.push(entry),
    });
    const prePort = await listenOnRandomPort(preHttp);

    try {
      const closeCode = await new Promise<number>((resolve) => {
        const client = new WebSocket(`ws://127.0.0.1:${prePort}${VLESS_PATH}`);
        client.on('open', () => {
          client.send(Buffer.alloc(1024, 0x55), { binary: true });
        });
        client.on('close', (code) => resolve(code));
        client.on('error', () => {
          // Expected on close
        });
      });

      assert.equal(closeCode, 1013);
      assert.ok(
        logs.some(
          (entry) =>
            entry.event === 'queue_limit_exceeded' &&
            entry.direction === 'client_to_upstream_preopen',
        ),
      );
    } finally {
      await preRelay.close();
      await closeServer(preHttp);
      await closeServer(delayedWss);
      await closeServer(delayedHttp);
    }
  });

  it('filters info logs when minLogLevel is warn while keeping warn, error, and shutdown', async () => {
    const logs: RelayLogEvent[] = [];
    const logHttp = http.createServer();
    const logRelay = attachVlessRelay(logHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      minLogLevel: 'warn',
      logger: (entry) => logs.push(entry),
    });
    const logPort = await listenOnRandomPort(logHttp);

    try {
      const client = new WebSocket(`ws://127.0.0.1:${logPort}${VLESS_PATH}`);
      await new Promise<void>((resolve, reject) => {
        client.once('open', () => {
          client.send(Buffer.from([0x01, 0x02, 0x03]), { binary: true });
        });
        client.once('message', () => {
          client.close(1000, 'done');
        });
        client.once('close', () => resolve());
        client.once('error', reject);
      });
      await waitFor(() => logRelay.getActiveConnections() === 0);

      assert.equal(
        logs.some((e) => e.event === 'connection_incoming' || e.event === 'upstream_connected'),
        false,
        'info logs must be suppressed when minLogLevel is warn',
      );
    } finally {
      await logRelay.close();
      await closeServer(logHttp);
    }

    assert.ok(
      logs.some((e) => e.event === 'relay_shutdown'),
      'relay_shutdown event must always be emitted',
    );
  });

  it('reuses pre-established upstream pool sockets exclusively without cross-client leakage or query bypass', async () => {
    const logs: RelayLogEvent[] = [];
    const seenUrls: string[] = [];
    const poolUpstreamHttp = http.createServer();
    const poolUpstreamWss = new WebSocketServer({
      server: poolUpstreamHttp,
      perMessageDeflate: false,
      clientTracking: false,
    });
    poolUpstreamWss.on('connection', (ws, req) => {
      seenUrls.push(req.url ?? '');
      ws.on('message', (data, isBinary) => {
        ws.send(data, { binary: isBinary });
      });
    });
    const poolUpstreamPort = await listenOnRandomPort(poolUpstreamHttp);

    const poolHttp = http.createServer();
    const poolRelay = attachVlessRelay(poolHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${poolUpstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      upstreamPoolSize: 3,
      upstreamPoolIdleMs: 5_000,
      logger: (entry) => logs.push(entry),
    });
    const poolPort = await listenOnRandomPort(poolHttp);

    try {
      // 1. First client opens cold upstream (miss) and triggers lazy pool warm-up
      const c1 = new WebSocket(`ws://127.0.0.1:${poolPort}${VLESS_PATH}`);
      await new Promise<void>((resolve, reject) => {
        c1.once('open', () => c1.send(Buffer.from('client-1-token'), { binary: true }));
        c1.once('message', (data) => {
          assert.equal(data.toString(), 'client-1-token');
          resolve();
        });
        c1.once('error', reject);
      });

      await waitFor(() => poolRelay.getStats().poolSize === 3);
      assert.equal(poolRelay.getStats().poolMisses, 1);

      // 2. Next client on canonical /vless MUST hit the pool with 0ms upstream handshake
      const c2 = new WebSocket(`ws://127.0.0.1:${poolPort}${VLESS_PATH}`);
      await new Promise<void>((resolve, reject) => {
        c2.once('open', () => c2.send(Buffer.from('client-2-token'), { binary: true }));
        c2.once('message', (data) => {
          assert.equal(data.toString(), 'client-2-token');
          resolve();
        });
        c2.once('error', reject);
      });
      assert.equal(poolRelay.getStats().poolHits, 1);
      assert.ok(
        logs.some((e) => e.event === 'upstream_connected' && e.pooled === true && e.handshakeMs === 0),
      );

      // 3. Client with query string bypasses pool and preserves query string verbatim
      const hitsBeforeQuery = poolRelay.getStats().poolHits;
      const c3 = new WebSocket(`ws://127.0.0.1:${poolPort}${VLESS_PATH}?ed=2048`);
      await new Promise<void>((resolve, reject) => {
        c3.once('open', () => c3.send(Buffer.from('client-3-query'), { binary: true }));
        c3.once('message', (data) => {
          assert.equal(data.toString(), 'client-3-query');
          resolve();
        });
        c3.once('error', reject);
      });
      assert.equal(poolRelay.getStats().poolHits, hitsBeforeQuery);
      assert.ok(seenUrls.includes(`${VLESS_PATH}?ed=2048`));

      // Close all clients cleanly and ensure pool drains on shutdown
      await Promise.all(
        [c1, c2, c3].map(
          (ws) =>
            new Promise<void>((resolve) => {
              ws.once('close', () => resolve());
              ws.close(1000);
            }),
        ),
      );
      await waitFor(() => poolRelay.getActiveConnections() === 0);
    } finally {
      await poolRelay.close();
      assert.equal(poolRelay.getStats().poolSize, 0);
      await closeServer(poolHttp);
      await closeServer(poolUpstreamWss);
      await closeServer(poolUpstreamHttp);
    }
  });

  it('discards tainted or expired idle pooled sockets and never keeps permanent idle connections', async () => {
    const upstreamSockets: WebSocket[] = [];
    const taintHttp = http.createServer();
    const taintWss = new WebSocketServer({
      server: taintHttp,
      path: VLESS_PATH,
      perMessageDeflate: false,
      clientTracking: false,
    });
    taintWss.on('connection', (ws) => {
      upstreamSockets.push(ws);
      ws.on('message', (data, isBinary) => {
        ws.send(data, { binary: isBinary });
      });
    });
    const taintUpPort = await listenOnRandomPort(taintHttp);

    const proxy = http.createServer();
    const pRelay = attachVlessRelay(proxy, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${taintUpPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      upstreamPoolSize: 2,
      upstreamPoolIdleMs: 1_000,
      logger: () => {},
    });
    const pPort = await listenOnRandomPort(proxy);

    try {
      // Keep one active client so pool warms up
      const anchor = new WebSocket(`ws://127.0.0.1:${pPort}${VLESS_PATH}`);
      await new Promise<void>((resolve, reject) => {
        anchor.once('open', () => resolve());
        anchor.once('error', reject);
      });
      await waitFor(() => pRelay.getStats().poolSize === 2);

      // Inject unsolicited data on idle upstream socket — must be discarded immediately
      const idleSocket = upstreamSockets[1];
      idleSocket.send(Buffer.from('TAINTED-DATA'), { binary: true });
      await waitFor(() => pRelay.getStats().poolDiscarded >= 1);

      // Close anchor so activeConnections === 0; remaining idle sockets must expire without refill
      await new Promise<void>((resolve) => {
        anchor.once('close', () => resolve());
        anchor.close(1000);
      });
      await waitFor(() => pRelay.getActiveConnections() === 0);
      await waitFor(() => pRelay.getStats().poolSize === 0, 2_500);
      await delay(150);
      assert.equal(pRelay.getStats().poolSize, 0);
    } finally {
      await pRelay.close();
      await closeServer(proxy);
      await closeServer(taintWss);
      await closeServer(taintHttp);
    }
  });

  it('handles 10, 20, and 40 simultaneous connections and rapid reconnects with zero cross-talk', async () => {
    const runBatch = async (count: number) => {
      await Promise.all(
        Array.from({ length: count }, (_, idx) => {
          return new Promise<void>((resolve, reject) => {
            const client = new WebSocket(`ws://127.0.0.1:${proxyPort}${VLESS_PATH}`, {
              perMessageDeflate: false,
            });
            const payload = Buffer.alloc(256, (count + idx) & 0xff);
            payload.writeUInt32BE(count * 10_000 + idx, 0);

            client.once('open', () => {
              client.send(payload, { binary: true });
            });
            client.once('message', (data, isBinary) => {
              try {
                assert.equal(isBinary, true);
                assert.deepEqual(data as Buffer, payload);
                client.close(1000, 'ok');
              } catch (err) {
                reject(err);
              }
            });
            client.once('close', () => resolve());
            client.once('error', reject);
          });
        }),
      );
      await waitFor(() => relay.getActiveConnections() === 0);
    };

    for (const tier of [10, 20, 40]) {
      await runBatch(tier);
    }

    // Sequential reconnects
    for (let i = 0; i < 5; i += 1) {
      await runBatch(1);
    }
  });

  it('skips redundant heartbeat pings while traffic is actively flowing', async () => {
    const activeHttp = http.createServer();
    const activeRelay = attachVlessRelay(activeHttp, {
      path: VLESS_PATH,
      upstreamUrl: `ws://127.0.0.1:${upstreamPort}${VLESS_PATH}`,
      allowInsecureLocalUpstream: true,
      pingIntervalMs: 80,
      maxMissedPongs: 2,
      upstreamPoolSize: 0,
      logger: () => {},
    });
    const activePort = await listenOnRandomPort(activeHttp);

    try {
      const client = new WebSocket(`ws://127.0.0.1:${activePort}${VLESS_PATH}`);
      let pingsReceived = 0;
      client.on('ping', () => {
        pingsReceived += 1;
      });
      await new Promise<void>((resolve, reject) => {
        client.once('open', () => resolve());
        client.once('error', reject);
      });

      const timer = setInterval(() => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(Buffer.from([0x01, 0x02]), { binary: true });
        }
      }, 25);
      await delay(280);
      clearInterval(timer);

      assert.equal(pingsReceived, 0, `Expected 0 pings during active traffic, got ${pingsReceived}`);
      assert.equal(client.readyState, WebSocket.OPEN);

      await new Promise<void>((resolve) => {
        client.once('close', () => resolve());
        client.close(1000);
      });
      await waitFor(() => activeRelay.getActiveConnections() === 0);
    } finally {
      await activeRelay.close();
      await closeServer(activeHttp);
    }
  });
});
