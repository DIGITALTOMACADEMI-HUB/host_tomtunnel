import type http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import type { Duplex } from 'node:stream';
import WebSocket, { WebSocketServer, type RawData } from 'ws';

export const VLESS_PATH = '/vless';
export const DEFAULT_UPSTREAM_URL = 'wss://freeinternet.joeltom.xyz/vless';

const DEFAULT_MAX_CONNECTIONS = 2_000;
const DEFAULT_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_PENDING_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_PRE_OPEN_BYTES = 256 * 1024;
const DEFAULT_MAX_PENDING_FRAMES = 256;
const DEFAULT_MAX_BUFFERED_CHUNKS = 4_096;
const DEFAULT_MAX_FRAGMENTS = 1_024;
const DEFAULT_BACKPRESSURE_HIGH_WATER_MARK = 1 * 1024 * 1024;
const DEFAULT_BACKPRESSURE_LOW_WATER_MARK = 256 * 1024;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;
const DEFAULT_TCP_KEEP_ALIVE_MS = 15_000;
const DEFAULT_PING_INTERVAL_MS = 30_000;
const DEFAULT_MAX_MISSED_PONGS = 2;
const DEFAULT_MAX_CACHED_TLS_SESSIONS = 512;
const DEFAULT_UPSTREAM_POOL_SIZE = 4;
const DEFAULT_UPSTREAM_POOL_IDLE_MS = 45_000;
const POOL_REFILL_ERROR_BACKOFF_MS = 5_000;

// Pre-allocated send options avoid per-frame object allocations on the hot path
const BINARY_SEND_OPTS = { binary: true } as const;
const TEXT_SEND_OPTS = { binary: false } as const;

export type RelayLogLevel = 'info' | 'warn' | 'error';

const LOG_LEVEL_PRIORITY: Record<RelayLogLevel, number> = {
  info: 1,
  warn: 2,
  error: 3,
};

export interface RelayLogEvent {
  component: 'vless-relay';
  level: RelayLogLevel;
  event:
    | 'connection_incoming'
    | 'connection_rejected'
    | 'upstream_connected'
    | 'handshake_failed'
    | 'close_normal'
    | 'close_abnormal'
    | 'tls_error'
    | 'socket_error'
    | 'idle_timeout'
    | 'backpressure_pause'
    | 'backpressure_resume'
    | 'queue_limit_exceeded'
    | 'server_error'
    | 'relay_shutdown';
  timestamp: string;
  connId?: string;
  activeConnections?: number;
  [key: string]: unknown;
}

export type RelayLogger = (entry: RelayLogEvent) => void;

export interface VlessRelayOptions {
  upstreamUrl?: string;
  path?: string;
  maxConnections?: number;
  handshakeTimeoutMs?: number;
  tcpKeepAliveInitialDelayMs?: number;
  pingIntervalMs?: number;
  maxMissedPongs?: number;
  upstreamPoolSize?: number;
  upstreamPoolIdleMs?: number;
  maxPayloadBytes?: number;
  maxPendingBytes?: number;
  maxPreOpenBytes?: number;
  maxPendingFrames?: number;
  backpressureHighWaterMarkBytes?: number;
  backpressureLowWaterMarkBytes?: number;
  allowInsecureLocalUpstream?: boolean;
  minLogLevel?: RelayLogLevel;
  logger?: RelayLogger;
}

export interface VlessRelayStats {
  activeConnections: number;
  maxConnections: number;
  totalConnections: number;
  rejectedConnections: number;
  pausedConnections: number;
  totalPendingBytes: number;
  totalPendingFrames: number;
  poolSize: number;
  poolMaxSize: number;
  poolHits: number;
  poolMisses: number;
  poolDiscarded: number;
}

export interface VlessRelayHandle {
  getActiveConnections: () => number;
  getStats: () => VlessRelayStats;
  close: () => Promise<void>;
}

const TLS_ERROR_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REJECTED',
  'CERT_REVOKED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'ERR_TLS_PROTOCOL_VERSION',
]);

function defaultLogger(entry: RelayLogEvent): void {
  const line = JSON.stringify(entry);
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

function resolveDefaultLogLevel(): RelayLogLevel {
  const raw = process.env.VLESS_LOG_LEVEL?.trim().toLowerCase();
  if (raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return process.env.NODE_ENV === 'production' ? 'warn' : 'info';
}

export function isTlsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (TLS_ERROR_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_')) {
      return true;
    }
  }
  const msg = (err as { message?: unknown }).message;
  if (typeof msg === 'string') {
    return /certificate|tls|ssl|altname|self[- ]signed/i.test(msg);
  }
  return false;
}

/**
 * Validates the backend-only upstream WebSocket URL.
 * Enforces wss:// in production; ws:// is allowed only for explicit local test runs.
 */
export function resolveUpstreamUrl(
  rawUrl: string | undefined,
  allowInsecureLocal = false,
): string {
  const candidate = (rawUrl && rawUrl.trim()) || DEFAULT_UPSTREAM_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid XRAY_UPSTREAM_WS_URL configuration.');
  }

  const isLocalHost =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1';

  if (parsed.protocol === 'wss:') {
    return parsed.toString();
  }
  if (parsed.protocol === 'ws:' && allowInsecureLocal && isLocalHost) {
    return parsed.toString();
  }

  throw new Error('XRAY_UPSTREAM_WS_URL must use wss://.');
}

/**
 * Enables low-latency TCP_NODELAY and TCP KeepAlive on net.Socket / tls.TLSSocket.
 */
function tuneTcpSocket(socket: Duplex | undefined, keepAliveDelayMs: number): void {
  if (!socket) return;
  const tcp = socket as Partial<net.Socket>;
  try {
    if (typeof tcp.setNoDelay === 'function') {
      tcp.setNoDelay(true);
    }
    if (typeof tcp.setKeepAlive === 'function') {
      tcp.setKeepAlive(true, keepAliveDelayMs);
    }
  } catch {
    // Socket may already be destroyed during rapid disconnects
  }
}

function getUnderlyingSocket(ws: WebSocket): Duplex | undefined {
  return (ws as unknown as { _socket?: Duplex })._socket;
}

/**
 * Returns a wire-safe RFC 6455 close code or null if the received code
 * is reserved and must not be echoed on the wire (1004, 1005, 1006, 1015).
 */
function getSafeCloseCode(code: number): number | null {
  if (code >= 3000 && code <= 4999) {
    return code;
  }
  if (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) {
    return code;
  }
  return null;
}

function isNormalCloseCode(code: number): boolean {
  return code === 1000 || code === 1001;
}

function safeCloseSocket(
  ws: WebSocket,
  code?: number,
  reason?: Buffer | string,
): void {
  if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
    return;
  }

  if (ws.readyState === WebSocket.CONNECTING) {
    ws.terminate();
    return;
  }

  const safeCode = typeof code === 'number' ? getSafeCloseCode(code) : null;
  if (safeCode === null) {
    ws.close();
    return;
  }

  let safeReason = '';
  if (reason) {
    const raw = Buffer.isBuffer(reason) ? reason : Buffer.from(reason, 'utf8');
    // RFC 6455 limits close reason payloads to 123 UTF-8 bytes
    safeReason = raw.subarray(0, 123).toString('utf8');
  }
  ws.close(safeCode, safeReason);
}

function rejectUpgrade(
  socket: Duplex,
  statusLine: string,
  body: string,
  extraHeaders = '',
): void {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  const contentLength = Buffer.byteLength(body, 'utf8');
  socket.write(
    `HTTP/1.1 ${statusLine}\r\n` +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${contentLength}\r\n` +
      extraHeaders +
      'Connection: close\r\n' +
      '\r\n' +
      body,
  );
  socket.destroy();
}

function getRawDataByteLength(data: RawData): number {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (Array.isArray(data)) {
    let total = 0;
    for (let i = 0; i < data.length; i += 1) {
      total += data[i].byteLength;
    }
    return total;
  }
  return 0;
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function getSanitizedErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // Strip any accidental URLs or query strings from log messages
  return raw.replace(/wss?:\/\/[^\s)]+/gi, '[upstream-url]').slice(0, 200);
}

function parseUpgradePathAndQuery(
  rawUrl: string | undefined,
  relayPath: string,
): { matched: boolean; invalid: boolean; search: string } {
  const url = rawUrl ?? '/';
  // Fast zero-allocation path for exact /vless requests without query string
  if (url === relayPath) {
    return { matched: true, invalid: false, search: '' };
  }
  // Fast path when URL starts with /vless?
  const relayLen = relayPath.length;
  if (url.length > relayLen && url.startsWith(relayPath) && url.charCodeAt(relayLen) === 63 /* ? */) {
    return { matched: true, invalid: false, search: url.slice(relayLen) };
  }
  try {
    const parsed = new URL(url, 'http://localhost');
    if (parsed.pathname === relayPath) {
      return { matched: true, invalid: false, search: parsed.search };
    }
    return { matched: false, invalid: false, search: '' };
  } catch {
    return { matched: false, invalid: true, search: '' };
  }
}

interface PooledUpstream {
  ws: WebSocket;
  openedAtMs: number;
  idleTimer: NodeJS.Timeout;
  onMessage: () => void;
  onClose: () => void;
  onError: () => void;
}

interface ActivePair {
  connId: string;
  client: WebSocket;
  upstream: WebSocket;
  checkHeartbeat: (nowMs: number) => void;
  isPaused: () => boolean;
  getPendingBytes: () => number;
  getPendingFrames: () => number;
  shutdown: () => void;
}

export function attachVlessRelay(
  server: http.Server,
  options: VlessRelayOptions = {},
): VlessRelayHandle {
  const relayPath = options.path ?? VLESS_PATH;
  const maxConnections = Math.max(1, options.maxConnections ?? DEFAULT_MAX_CONNECTIONS);
  const handshakeTimeoutMs = Math.max(500, options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS);
  const tcpKeepAliveMs = Math.max(1_000, options.tcpKeepAliveInitialDelayMs ?? DEFAULT_TCP_KEEP_ALIVE_MS);
  const pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
  const maxMissedPongs = Math.max(1, options.maxMissedPongs ?? DEFAULT_MAX_MISSED_PONGS);
  const upstreamPoolSize = Math.max(0, options.upstreamPoolSize ?? DEFAULT_UPSTREAM_POOL_SIZE);
  const upstreamPoolIdleMs = Math.max(1_000, options.upstreamPoolIdleMs ?? DEFAULT_UPSTREAM_POOL_IDLE_MS);
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const maxPendingBytes = options.maxPendingBytes ?? DEFAULT_MAX_PENDING_BYTES;
  const maxPreOpenBytes = Math.min(
    options.maxPreOpenBytes ?? DEFAULT_MAX_PRE_OPEN_BYTES,
    maxPendingBytes,
  );
  const maxPendingFrames = options.maxPendingFrames ?? DEFAULT_MAX_PENDING_FRAMES;
  const highWaterMarkBytes =
    options.backpressureHighWaterMarkBytes ?? DEFAULT_BACKPRESSURE_HIGH_WATER_MARK;
  const lowWaterMarkBytes = Math.min(
    options.backpressureLowWaterMarkBytes ?? DEFAULT_BACKPRESSURE_LOW_WATER_MARK,
    Math.max(1, highWaterMarkBytes - 1),
  );
  const minLogLevel = options.minLogLevel ?? resolveDefaultLogLevel();
  const minLogPriority = LOG_LEVEL_PRIORITY[minLogLevel];
  const log = options.logger ?? defaultLogger;

  const upstreamUrl = resolveUpstreamUrl(
    options.upstreamUrl ?? process.env.XRAY_UPSTREAM_WS_URL,
    Boolean(options.allowInsecureLocalUpstream),
  );
  const upstreamBaseUrl = new URL(upstreamUrl);
  const upstreamOriginWithPath =
    `${upstreamBaseUrl.protocol}//${upstreamBaseUrl.host}${upstreamBaseUrl.pathname}`;
  const usesTls = upstreamBaseUrl.protocol === 'wss:';

  // Shared HTTPS agent enables TLS session ticket reuse across bursts without disabling verification.
  // keepAlive is false because WebSocket upgrades take exclusive ownership of each socket.
  const tlsAgent = usesTls
    ? new https.Agent({
        keepAlive: false,
        maxCachedSessions: DEFAULT_MAX_CACHED_TLS_SESSIONS,
        rejectUnauthorized: true,
      })
    : undefined;

  const emit = (
    level: RelayLogLevel,
    event: RelayLogEvent['event'],
    fields: Record<string, unknown> = {},
    force = false,
  ) => {
    if (!force && LOG_LEVEL_PRIORITY[level] < minLogPriority) {
      return;
    }
    log({
      component: 'vless-relay',
      level,
      event,
      timestamp: new Date().toISOString(),
      ...fields,
    });
  };

  // clientTracking: false avoids duplicating activePairs inside wss.clients
  const wss = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: maxPayloadBytes,
    maxBufferedChunks: DEFAULT_MAX_BUFFERED_CHUNKS,
    maxFragments: DEFAULT_MAX_FRAGMENTS,
  });

  const activePairs = new Set<ActivePair>();
  let connSeq = 0;
  let totalConnections = 0;
  let rejectedConnections = 0;
  let lastRejectLogMs = 0;
  let heartbeatSweepTimer: NodeJS.Timeout | null = null;
  let shuttingDown = false;

  // Demand-driven pool of unused, already-OPEN upstream WebSockets (exclusive 1-to-1 ownership).
  // Never refilled while activePairs.size === 0 so idle Cloud Run instances keep 0 permanent sockets.
  const idlePool: PooledUpstream[] = [];
  const connectingPoolSockets = new Set<WebSocket>();
  let poolHits = 0;
  let poolMisses = 0;
  let poolDiscarded = 0;
  let poolBackoffUntilMs = 0;

  const createUpstreamSocket = (targetUrl: string): WebSocket =>
    new WebSocket(targetUrl, {
      perMessageDeflate: false,
      maxPayload: maxPayloadBytes,
      maxBufferedChunks: DEFAULT_MAX_BUFFERED_CHUNKS,
      maxFragments: DEFAULT_MAX_FRAGMENTS,
      handshakeTimeout: handshakeTimeoutMs,
      followRedirects: false,
      // Strict TLS validation: never disable certificate verification
      ...(usesTls ? { rejectUnauthorized: true, agent: tlsAgent } : {}),
    });

  const discardPooledEntry = (entry: PooledUpstream, terminateSocket: boolean) => {
    clearTimeout(entry.idleTimer);
    entry.ws.off('message', entry.onMessage);
    entry.ws.off('close', entry.onClose);
    entry.ws.off('error', entry.onError);
    if (terminateSocket && entry.ws.readyState !== WebSocket.CLOSED) {
      entry.ws.terminate();
    }
  };

  const removeFromPool = (entry: PooledUpstream, terminateSocket: boolean) => {
    const idx = idlePool.indexOf(entry);
    if (idx !== -1) {
      idlePool.splice(idx, 1);
      poolDiscarded += 1;
    }
    discardPooledEntry(entry, terminateSocket);
  };

  const drainIdlePool = () => {
    while (idlePool.length > 0) {
      const entry = idlePool.pop();
      if (entry) {
        discardPooledEntry(entry, true);
      }
    }
    for (const ws of connectingPoolSockets) {
      ws.terminate();
    }
    connectingPoolSockets.clear();
  };

  const schedulePoolRefill = () => {
    if (
      shuttingDown ||
      upstreamPoolSize <= 0 ||
      activePairs.size === 0 ||
      Date.now() < poolBackoffUntilMs
    ) {
      return;
    }

    while (idlePool.length + connectingPoolSockets.size < upstreamPoolSize) {
      const ws = createUpstreamSocket(upstreamUrl);
      connectingPoolSockets.add(ws);

      const onInitialError = (err: Error) => {
        connectingPoolSockets.delete(ws);
        ws.off('open', onOpen);
        ws.off('close', onInitialClose);
        poolBackoffUntilMs = Date.now() + POOL_REFILL_ERROR_BACKOFF_MS;
        const tlsErr = isTlsError(err);
        if (tlsErr) {
          emit('error', 'tls_error', {
            side: 'upstream_pool',
            errorCode: getErrorCode(err),
            message: getSanitizedErrorMessage(err),
          });
        }
        ws.terminate();
      };

      const onInitialClose = () => {
        connectingPoolSockets.delete(ws);
        ws.off('open', onOpen);
        ws.off('error', onInitialError);
      };

      const onOpen = () => {
        connectingPoolSockets.delete(ws);
        ws.off('error', onInitialError);
        ws.off('close', onInitialClose);

        if (shuttingDown || idlePool.length >= upstreamPoolSize) {
          ws.terminate();
          return;
        }

        tuneTcpSocket(getUnderlyingSocket(ws), tcpKeepAliveMs);

        const entry: PooledUpstream = {
          ws,
          openedAtMs: Date.now(),
          idleTimer: setTimeout(() => {
            removeFromPool(entry, true);
          }, upstreamPoolIdleMs),
          onMessage: () => {
            // An unused VLESS upstream must never emit bytes before a client sends its header.
            // Discard immediately so no unexpected state can ever reach a client.
            removeFromPool(entry, true);
          },
          onClose: () => {
            removeFromPool(entry, false);
            if (!shuttingDown && activePairs.size > 0) {
              schedulePoolRefill();
            }
          },
          onError: () => {
            removeFromPool(entry, true);
            poolBackoffUntilMs = Date.now() + POOL_REFILL_ERROR_BACKOFF_MS;
          },
        };
        entry.idleTimer.unref();

        ws.on('message', entry.onMessage);
        ws.once('close', entry.onClose);
        ws.once('error', entry.onError);
        idlePool.push(entry);
      };

      ws.once('open', onOpen);
      ws.once('error', onInitialError);
      ws.once('close', onInitialClose);
    }
  };

  const acquirePooledUpstream = (): WebSocket | null => {
    const now = Date.now();
    // Pop LIFO to pick the freshest open TCP/TLS socket first
    while (idlePool.length > 0) {
      const entry = idlePool.pop();
      if (!entry) break;
      discardPooledEntry(entry, false);
      if (
        entry.ws.readyState === WebSocket.OPEN &&
        now - entry.openedAtMs < upstreamPoolIdleMs
      ) {
        poolHits += 1;
        return entry.ws;
      }
      poolDiscarded += 1;
      if (entry.ws.readyState !== WebSocket.CLOSED) {
        entry.ws.terminate();
      }
    }
    return null;
  };

  const ensureHeartbeatSweep = () => {
    if (pingIntervalMs <= 0 || heartbeatSweepTimer !== null) return;
    heartbeatSweepTimer = setInterval(() => {
      if (activePairs.size === 0) {
        if (heartbeatSweepTimer) {
          clearInterval(heartbeatSweepTimer);
          heartbeatSweepTimer = null;
        }
        return;
      }
      const now = Date.now();
      for (const pair of activePairs) {
        pair.checkHeartbeat(now);
      }
    }, pingIntervalMs);
    heartbeatSweepTimer.unref();
  };

  const stopHeartbeatSweepIfIdle = () => {
    if (activePairs.size === 0 && heartbeatSweepTimer !== null) {
      clearInterval(heartbeatSweepTimer);
      heartbeatSweepTimer = null;
    }
  };

  const handleConnection = (clientWs: WebSocket, search: string) => {
    connSeq += 1;
    totalConnections += 1;
    const connId = `c-${connSeq}`;
    const connectedAtMs = Date.now();

    // Only reuse pre-established upstream sockets for canonical /vless (no client query string)
    let upstreamOpened = false;
    let upstreamWs: WebSocket;
    const canUsePool = upstreamPoolSize > 0 && search === '';
    const pooled = canUsePool ? acquirePooledUpstream() : null;

    if (pooled) {
      upstreamWs = pooled;
      upstreamOpened = true;
    } else {
      if (canUsePool) {
        poolMisses += 1;
      }
      // Preserve optional client query string (e.g., ?ed=2048) without logging it
      const targetUrl = search ? `${upstreamOriginWithPath}${search}` : upstreamUrl;
      upstreamWs = createUpstreamSocket(targetUrl);
    }

    let closed = false;
    let clientPaused = false;
    let upstreamPaused = false;

    const pendingFromClient: Array<{ data: RawData; isBinary: boolean; size: number }> = [];
    let pendingFromClientBytes = 0;

    let c2uInFlightBytes = 0;
    let c2uInFlightFrames = 0;
    let u2cInFlightBytes = 0;
    let u2cInFlightFrames = 0;

    let clientMissedPongs = 0;
    let upstreamMissedPongs = 0;
    let clientLastActivityMs = connectedAtMs;
    let upstreamLastActivityMs = connectedAtMs;

    let drainTargetClient: Duplex | undefined;
    let drainTargetUpstream: Duplex | undefined;

    const onClientDrain = () => maybeResumeUpstream();
    const onUpstreamDrain = () => maybeResumeClient();

    const bindClientDrain = () => {
      const clientSock = getUnderlyingSocket(clientWs);
      if (clientSock && !drainTargetClient) {
        drainTargetClient = clientSock;
        drainTargetClient.on('drain', onClientDrain);
      }
    };

    const bindUpstreamDrain = () => {
      const upstreamSock = getUnderlyingSocket(upstreamWs);
      if (upstreamSock && !drainTargetUpstream) {
        drainTargetUpstream = upstreamSock;
        drainTargetUpstream.on('drain', onUpstreamDrain);
      }
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;

      if (drainTargetClient) {
        drainTargetClient.off('drain', onClientDrain);
        drainTargetClient = undefined;
      }
      if (drainTargetUpstream) {
        drainTargetUpstream.off('drain', onUpstreamDrain);
        drainTargetUpstream = undefined;
      }

      pendingFromClient.length = 0;
      pendingFromClientBytes = 0;
      c2uInFlightBytes = 0;
      c2uInFlightFrames = 0;
      u2cInFlightBytes = 0;
      u2cInFlightFrames = 0;
      clientPaused = false;
      upstreamPaused = false;

      activePairs.delete(pair);
      stopHeartbeatSweepIfIdle();
    };

    const failBoth = (code: number, reason: string) => {
      cleanup();
      safeCloseSocket(clientWs, code, reason);
      safeCloseSocket(upstreamWs, code, reason);
    };

    const pauseClient = (bufferedBytes: number) => {
      if (clientPaused || closed) return;
      clientPaused = true;
      clientWs.pause();
      emit('info', 'backpressure_pause', {
        connId,
        direction: 'client_to_upstream',
        bufferedBytes,
      });
    };

    const maybeResumeClient = () => {
      if (!clientPaused || closed) return;
      const queued = Math.max(upstreamWs.bufferedAmount, c2uInFlightBytes) + pendingFromClientBytes;
      if (queued <= lowWaterMarkBytes) {
        clientPaused = false;
        clientWs.resume();
        emit('info', 'backpressure_resume', {
          connId,
          direction: 'client_to_upstream',
          bufferedBytes: queued,
        });
      }
    };

    const pauseUpstream = (bufferedBytes: number) => {
      if (upstreamPaused || closed) return;
      upstreamPaused = true;
      upstreamWs.pause();
      emit('info', 'backpressure_pause', {
        connId,
        direction: 'upstream_to_client',
        bufferedBytes,
      });
    };

    const maybeResumeUpstream = () => {
      if (!upstreamPaused || closed) return;
      const queued = Math.max(clientWs.bufferedAmount, u2cInFlightBytes);
      if (queued <= lowWaterMarkBytes) {
        upstreamPaused = false;
        upstreamWs.resume();
        emit('info', 'backpressure_resume', {
          connId,
          direction: 'upstream_to_client',
          bufferedBytes: queued,
        });
      }
    };

    const forwardToUpstream = (data: RawData, isBinary: boolean, size: number) => {
      if (closed || upstreamWs.readyState !== WebSocket.OPEN) return;

      const buffered = upstreamWs.bufferedAmount;
      const sendOpts = isBinary ? BINARY_SEND_OPTS : TEXT_SEND_OPTS;

      // Fast path when uncongested: avoid per-frame closure and Writable callback allocation
      if (c2uInFlightFrames === 0 && buffered + size <= lowWaterMarkBytes) {
        upstreamWs.send(data, sendOpts);
        const afterFastBytes = upstreamWs.bufferedAmount;
        if (afterFastBytes >= highWaterMarkBytes) {
          pauseClient(afterFastBytes);
        }
        return;
      }

      const totalQueuedBytes = Math.max(buffered, c2uInFlightBytes) + size;
      if (c2uInFlightFrames >= maxPendingFrames || totalQueuedBytes > maxPendingBytes) {
        emit('warn', 'queue_limit_exceeded', {
          connId,
          direction: 'client_to_upstream',
          pendingFrames: c2uInFlightFrames,
          pendingBytes: totalQueuedBytes,
        });
        failBoth(1013, 'Upstream queue limit exceeded');
        return;
      }

      c2uInFlightFrames += 1;
      c2uInFlightBytes += size;

      upstreamWs.send(data, sendOpts, (err) => {
        c2uInFlightFrames = Math.max(0, c2uInFlightFrames - 1);
        c2uInFlightBytes = Math.max(0, c2uInFlightBytes - size);
        if (err) {
          if (closed) return;
          emit('error', 'socket_error', {
            connId,
            side: 'upstream',
            errorCode: getErrorCode(err),
            message: getSanitizedErrorMessage(err),
          });
          failBoth(1011, 'Relay send error');
          return;
        }
        maybeResumeClient();
      });

      const afterSendBytes = Math.max(upstreamWs.bufferedAmount, c2uInFlightBytes);
      if (afterSendBytes >= highWaterMarkBytes) {
        pauseClient(afterSendBytes);
      }
    };

    const forwardToClient = (data: RawData, isBinary: boolean, size: number) => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;

      const buffered = clientWs.bufferedAmount;
      const sendOpts = isBinary ? BINARY_SEND_OPTS : TEXT_SEND_OPTS;

      // Fast path when uncongested: avoid per-frame closure and Writable callback allocation
      if (u2cInFlightFrames === 0 && buffered + size <= lowWaterMarkBytes) {
        clientWs.send(data, sendOpts);
        const afterFastBytes = clientWs.bufferedAmount;
        if (afterFastBytes >= highWaterMarkBytes) {
          pauseUpstream(afterFastBytes);
        }
        return;
      }

      const totalQueuedBytes = Math.max(buffered, u2cInFlightBytes) + size;
      if (u2cInFlightFrames >= maxPendingFrames || totalQueuedBytes > maxPendingBytes) {
        emit('warn', 'queue_limit_exceeded', {
          connId,
          direction: 'upstream_to_client',
          pendingFrames: u2cInFlightFrames,
          pendingBytes: totalQueuedBytes,
        });
        failBoth(1013, 'Client queue limit exceeded');
        return;
      }

      u2cInFlightFrames += 1;
      u2cInFlightBytes += size;

      clientWs.send(data, sendOpts, (err) => {
        u2cInFlightFrames = Math.max(0, u2cInFlightFrames - 1);
        u2cInFlightBytes = Math.max(0, u2cInFlightBytes - size);
        if (err) {
          if (closed) return;
          emit('error', 'socket_error', {
            connId,
            side: 'client',
            errorCode: getErrorCode(err),
            message: getSanitizedErrorMessage(err),
          });
          failBoth(1011, 'Relay send error');
          return;
        }
        maybeResumeUpstream();
      });

      const afterSendBytes = Math.max(clientWs.bufferedAmount, u2cInFlightBytes);
      if (afterSendBytes >= highWaterMarkBytes) {
        pauseUpstream(afterSendBytes);
      }
    };

    const checkHeartbeat = (now: number) => {
      if (closed) return;

      // Skip pings on actively flowing connections to avoid unnecessary frames and mobile wakeups
      if (
        clientWs.readyState === WebSocket.OPEN &&
        now - clientLastActivityMs >= pingIntervalMs
      ) {
        if (clientMissedPongs >= maxMissedPongs) {
          emit('warn', 'idle_timeout', {
            connId,
            side: 'client',
            missedPongs: clientMissedPongs,
            idleMs: now - clientLastActivityMs,
          });
          cleanup();
          clientWs.terminate();
          safeCloseSocket(upstreamWs, 1001, 'Client heartbeat timeout');
          return;
        }
        clientMissedPongs += 1;
        try {
          clientWs.ping();
        } catch {
          // Close/error handlers will clean up
        }
      }

      if (
        upstreamWs.readyState === WebSocket.OPEN &&
        now - upstreamLastActivityMs >= pingIntervalMs
      ) {
        if (upstreamMissedPongs >= maxMissedPongs) {
          emit('warn', 'idle_timeout', {
            connId,
            side: 'upstream',
            missedPongs: upstreamMissedPongs,
            idleMs: now - upstreamLastActivityMs,
          });
          cleanup();
          upstreamWs.terminate();
          safeCloseSocket(clientWs, 1001, 'Upstream heartbeat timeout');
          return;
        }
        upstreamMissedPongs += 1;
        try {
          upstreamWs.ping();
        } catch {
          // Close/error handlers will clean up
        }
      }
    };

    const pair: ActivePair = {
      connId,
      client: clientWs,
      upstream: upstreamWs,
      checkHeartbeat,
      isPaused: () => clientPaused || upstreamPaused,
      getPendingBytes: () => pendingFromClientBytes + c2uInFlightBytes + u2cInFlightBytes,
      getPendingFrames: () => pendingFromClient.length + c2uInFlightFrames + u2cInFlightFrames,
      shutdown: () => {
        const wasClosed = closed;
        cleanup();
        if (!wasClosed) {
          safeCloseSocket(clientWs, 1001, 'Server shutting down');
          safeCloseSocket(upstreamWs, 1001, 'Server shutting down');
        }
      },
    };
    activePairs.add(pair);
    ensureHeartbeatSweep();

    emit('info', 'connection_incoming', {
      connId,
      pooled: Boolean(pooled),
      activeConnections: activePairs.size,
    });

    bindClientDrain();

    clientWs.on('pong', () => {
      clientMissedPongs = 0;
      clientLastActivityMs = Date.now();
    });
    clientWs.on('ping', () => {
      clientMissedPongs = 0;
      clientLastActivityMs = Date.now();
    });

    upstreamWs.on('pong', () => {
      upstreamMissedPongs = 0;
      upstreamLastActivityMs = Date.now();
    });
    upstreamWs.on('ping', () => {
      upstreamMissedPongs = 0;
      upstreamLastActivityMs = Date.now();
    });

    if (pooled) {
      // Already OPEN & TCP-tuned: bind drain and replenish pool asynchronously for next client
      bindUpstreamDrain();
      emit('info', 'upstream_connected', {
        connId,
        pooled: true,
        handshakeMs: 0,
        activeConnections: activePairs.size,
      });
      schedulePoolRefill();
    } else {
      upstreamWs.once('open', () => {
        upstreamOpened = true;
        upstreamMissedPongs = 0;
        upstreamLastActivityMs = Date.now();

        tuneTcpSocket(getUnderlyingSocket(upstreamWs), tcpKeepAliveMs);
        bindUpstreamDrain();

        if (closed || clientWs.readyState !== WebSocket.OPEN) {
          safeCloseSocket(upstreamWs, 1000, 'Client closed before upstream ready');
          cleanup();
          return;
        }

        emit('info', 'upstream_connected', {
          connId,
          pooled: false,
          handshakeMs: Date.now() - connectedAtMs,
          activeConnections: activePairs.size,
        });

        const queuedCount = pendingFromClient.length;
        if (queuedCount > 0) {
          for (let i = 0; i < queuedCount && !closed; i += 1) {
            const frame = pendingFromClient[i];
            pendingFromClientBytes = Math.max(0, pendingFromClientBytes - frame.size);
            forwardToUpstream(frame.data, frame.isBinary, frame.size);
          }
          pendingFromClient.length = 0;
        }
        pendingFromClientBytes = 0;
        maybeResumeClient();

        // Warm pool lazily once real traffic succeeds (never keeps idle permanent sockets)
        if (upstreamPoolSize > 0) {
          schedulePoolRefill();
        }
      });
    }

    // Client -> Upstream raw forwarding without interpreting payload
    clientWs.on('message', (data: RawData, isBinary: boolean) => {
      if (closed) return;
      clientMissedPongs = 0;
      clientLastActivityMs = Date.now();

      const size = getRawDataByteLength(data);

      if (upstreamWs.readyState === WebSocket.OPEN) {
        forwardToUpstream(data, isBinary, size);
        return;
      }

      if (upstreamWs.readyState === WebSocket.CONNECTING) {
        if (
          pendingFromClient.length >= maxPendingFrames ||
          pendingFromClientBytes + size > maxPreOpenBytes
        ) {
          emit('warn', 'queue_limit_exceeded', {
            connId,
            direction: 'client_to_upstream_preopen',
            pendingFrames: pendingFromClient.length,
            pendingBytes: pendingFromClientBytes + size,
          });
          failBoth(1013, 'Upstream buffering limit exceeded');
          return;
        }
        pendingFromClient.push({ data, isBinary, size });
        pendingFromClientBytes += size;
        if (pendingFromClientBytes >= highWaterMarkBytes) {
          pauseClient(pendingFromClientBytes);
        }
      }
    });

    // Upstream -> Client raw forwarding without interpreting payload
    upstreamWs.on('message', (data: RawData, isBinary: boolean) => {
      if (closed) return;
      upstreamMissedPongs = 0;
      upstreamLastActivityMs = Date.now();

      const size = getRawDataByteLength(data);
      forwardToClient(data, isBinary, size);
    });

    clientWs.on('close', (code: number, reason: Buffer) => {
      const wasClosed = closed;
      cleanup();
      if (!wasClosed) {
        emit(
          isNormalCloseCode(code) ? 'info' : 'warn',
          isNormalCloseCode(code) ? 'close_normal' : 'close_abnormal',
          {
            connId,
            side: 'client',
            code,
            durationMs: Date.now() - connectedAtMs,
            activeConnections: activePairs.size,
          },
        );
        safeCloseSocket(upstreamWs, code, reason);
      }
    });

    upstreamWs.on('close', (code: number, reason: Buffer) => {
      const wasClosed = closed;
      cleanup();
      if (!wasClosed) {
        emit(
          isNormalCloseCode(code) ? 'info' : 'warn',
          isNormalCloseCode(code) ? 'close_normal' : 'close_abnormal',
          {
            connId,
            side: 'upstream',
            code,
            durationMs: Date.now() - connectedAtMs,
            activeConnections: activePairs.size,
          },
        );
        safeCloseSocket(clientWs, code, reason);
      }
    });

    clientWs.on('error', (err) => {
      emit('error', 'socket_error', {
        connId,
        side: 'client',
        errorCode: getErrorCode(err),
        message: getSanitizedErrorMessage(err),
      });
      failBoth(1011, 'Client socket error');
    });

    upstreamWs.on('error', (err) => {
      const tlsErr = isTlsError(err);
      if (tlsErr) {
        emit('error', 'tls_error', {
          connId,
          errorCode: getErrorCode(err),
          message: getSanitizedErrorMessage(err),
        });
      }
      if (!upstreamOpened) {
        emit('error', 'handshake_failed', {
          connId,
          errorCode: getErrorCode(err),
          isTlsError: tlsErr,
          handshakeMs: Date.now() - connectedAtMs,
          message: getSanitizedErrorMessage(err),
        });
      } else {
        emit('error', 'socket_error', {
          connId,
          side: 'upstream',
          errorCode: getErrorCode(err),
          isTlsError: tlsErr,
          message: getSanitizedErrorMessage(err),
        });
      }
      failBoth(1011, tlsErr ? 'Upstream TLS verification error' : 'Upstream connection error');
    });
  };

  const onUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {
      socket.destroy();
    });

    const parsed = parseUpgradePathAndQuery(req.url, relayPath);
    if (parsed.invalid) {
      rejectUpgrade(socket, '400 Bad Request', 'Invalid request URL');
      return;
    }
    if (!parsed.matched) {
      rejectUpgrade(socket, '404 Not Found', 'WebSocket endpoint not found');
      return;
    }

    if (activePairs.size >= maxConnections) {
      rejectedConnections += 1;
      const now = Date.now();
      if (now - lastRejectLogMs >= 1_000) {
        lastRejectLogMs = now;
        emit('warn', 'connection_rejected', {
          reason: 'max_connections_reached',
          activeConnections: activePairs.size,
          maxConnections,
          rejectedConnections,
        });
      }
      rejectUpgrade(socket, '503 Service Unavailable', 'Relay at capacity', 'Retry-After: 5\r\n');
      return;
    }

    // Optimize incoming client TCP socket once before upgrade completes
    tuneTcpSocket(socket, tcpKeepAliveMs);

    // Invoke handleConnection directly (avoids WeakMap indirection and wss.emit hop)
    wss.handleUpgrade(req, socket, head, (clientWs) => {
      handleConnection(clientWs, parsed.search);
    });
  };

  server.on('upgrade', onUpgrade);

  wss.on('error', (err) => {
    emit('error', 'server_error', {
      errorCode: getErrorCode(err),
      message: getSanitizedErrorMessage(err),
    });
  });

  const getStats = (): VlessRelayStats => {
    let pausedConnections = 0;
    let totalPendingBytes = 0;
    let totalPendingFrames = 0;
    for (const pair of activePairs) {
      if (pair.isPaused()) pausedConnections += 1;
      totalPendingBytes += pair.getPendingBytes();
      totalPendingFrames += pair.getPendingFrames();
    }
    return {
      activeConnections: activePairs.size,
      maxConnections,
      totalConnections,
      rejectedConnections,
      pausedConnections,
      totalPendingBytes,
      totalPendingFrames,
      poolSize: idlePool.length,
      poolMaxSize: upstreamPoolSize,
      poolHits,
      poolMisses,
      poolDiscarded,
    };
  };

  return {
    getActiveConnections: () => activePairs.size,
    getStats,
    close: async () => {
      shuttingDown = true;
      server.off('upgrade', onUpgrade);
      if (heartbeatSweepTimer) {
        clearInterval(heartbeatSweepTimer);
        heartbeatSweepTimer = null;
      }
      drainIdlePool();

      const count = activePairs.size;
      const pairsSnapshot = Array.from(activePairs);
      for (const pair of pairsSnapshot) {
        pair.shutdown();
      }
      activePairs.clear();
      tlsAgent?.destroy();
      emit('info', 'relay_shutdown', { closedConnections: count }, true);

      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          for (const pair of pairsSnapshot) {
            pair.client.terminate();
            pair.upstream.terminate();
          }
          resolve();
        }, 2_000);
        forceTimer.unref();

        wss.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    },
  };
}
