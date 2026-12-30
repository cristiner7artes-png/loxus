import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import type {
  Candle,
  PhantomAdaptiveEvent,
  PhantomContinuousStatus,
  PhantomLabMethod,
  PhantomOperationRecord,
  PhantomPairQuote,
  PhantomRiskConfig,
  PhantomSessionState,
  PhantomStrategyRecord,
  Timeframe,
} from '../../src/types/loxus.ts';
import {
  DERIV_LEGACY_WS_BASE,
  DERIV_OPTIONS_PUBLIC_WS,
  getAuthenticatedWsTarget,
  getDerivAppId,
  getStoredDerivCredential,
  updateStoredDerivBalance,
} from './derivAdapter.ts';
import { broadcastToUser } from './executionEngine.ts';
import {
  PHANTOM_FOREX_DEFAULT_PAIRS,
  buildForexFeatureContext,
  evaluateGenomeAtIndex,
  evolvePhantomStrategyVersion,
  formatForexPairName,
  recomputeStrategyApprovalStatus,
  runPhantomStrategyLab,
} from './phantomStrategyLab.ts';

interface PendingRpc {
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ForexContractSpec {
  symbol: string;
  available: boolean;
  supportsCallPut: boolean;
  supportsMultiplier: boolean;
  defaultMultiplier: number;
  maxMultiplier: number;
  multiplierRange: number[];
  minMinutes: number;
  maxMinutes: number;
  minSeconds: number;
  maxSeconds: number;
  allowedUnits: Array<'s' | 'm' | 'h' | 'd'>;
  fetchedAt: number;
}

interface ForexPairStream {
  symbol: string;
  displayName: string;
  pip: number;
  candlesByTf: Record<Timeframe, Candle[]>;
  lastPrice: number | null;
  lastEpoch: number | null;
  lastTickMs: number;
  subscriptionId: string | null;
  loading: boolean;
}

interface PhantomUserAuthClient {
  ws: WebSocket | null;
  connecting: boolean;
  connected: boolean;
  authorized: boolean;
  reqSeq: number;
  pending: Map<number, PendingRpc>;
  pingTimer?: NodeJS.Timeout;
  subscribedContracts: Set<string>;
}

interface UserPhantomRuntime {
  userId: string;
  labMethod: PhantomLabMethod | null;
  labRunning: boolean;
  labStatusMessage: string;
  labLastRunAt: string | null;
  demoValidationRunning: boolean;
  demoValidationStrategyId: string | null;
  demoBlockedCycles: number;
  continuousStatus: PhantomContinuousStatus;
  continuousStatusMessage: string;
  selectedStrategyId: string | null;
  selectedPair: string;
  riskConfig: PhantomRiskConfig;
  strategies: PhantomStrategyRecord[];
  operations: PhantomOperationRecord[];
  openOperations: Map<string, PhantomOperationRecord>;
  adaptiveEvents: PhantomAdaptiveEvent[];
  peakBalanceUsd: number;
  consecutiveLosses: number;
  executingLock: boolean;
  lastEntryMsByPair: Map<string, number>;
  loopTimer?: NodeJS.Timeout;
  demoTimer?: NodeJS.Timeout;
}

// ============================================================================
// Shared Deriv Public Forex WebSocket Stream Pool
// ============================================================================

let publicWs: WebSocket | null = null;
let publicWsConnected = false;
let publicWsConnecting = false;
let publicPingTimer: NodeJS.Timeout | undefined;
let publicReconnectTimer: NodeJS.Timeout | undefined;
let publicReqSeq = 100;
const publicPending = new Map<number, PendingRpc>();
const pairStreams = new Map<string, ForexPairStream>();
const contractSpecCache = new Map<string, ForexContractSpec>();
let cachedForexSymbols: { symbols: Array<{ symbol: string; displayName: string; pip: number }>; expiresAt: number } | null = null;

const phantomRuntimes = new Map<string, UserPhantomRuntime>();
const phantomAuthClients = new Map<string, PhantomUserAuthClient>();

function getOrCreatePairStream(symbol: string): ForexPairStream {
  let s = pairStreams.get(symbol);
  if (!s) {
    s = {
      symbol,
      displayName: formatForexPairName(symbol),
      pip: symbol.includes('JPY') ? 0.001 : 0.00001,
      candlesByTf: { '1m': [], '5m': [], '15m': [] },
      lastPrice: null,
      lastEpoch: null,
      lastTickMs: 0,
      subscriptionId: null,
      loading: false,
    };
    pairStreams.set(symbol, s);
  }
  return s;
}

function tfToGranularity(tf: Timeframe): number {
  if (tf === '5m') return 300;
  if (tf === '15m') return 900;
  return 60;
}

function parseDurationTokenToMinutes(token: unknown): { minutes: number; seconds: number; unit: 's' | 'm' | 'h' | 'd' } | null {
  if (typeof token !== 'string') return null;
  const m = token.trim().match(/^(\d+)\s*([smhd])$/i);
  if (!m) return null;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase() as 's' | 'm' | 'h' | 'd';
  if (!Number.isFinite(val) || val <= 0) return null;
  if (unit === 's') return { minutes: Math.max(1, Math.ceil(val / 60)), seconds: val, unit };
  if (unit === 'm') return { minutes: val, seconds: val * 60, unit };
  if (unit === 'h') return { minutes: val * 60, seconds: val * 3600, unit };
  return { minutes: val * 1440, seconds: val * 86400, unit };
}

function ensurePublicForexWs(): Promise<void> {
  if (publicWsConnected && publicWs && publicWs.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  if (publicWsConnecting) {
    return new Promise((resolve, reject) => {
      const check = setInterval(() => {
        if (publicWsConnected && publicWs?.readyState === WebSocket.OPEN) {
          clearInterval(check);
          resolve();
        } else if (!publicWsConnecting && !publicWsConnected) {
          clearInterval(check);
          reject(new Error('Falha ao abrir feed Forex público da Deriv.'));
        }
      }, 150);
      setTimeout(() => {
        clearInterval(check);
        reject(new Error('Tempo limite no stream Forex público da Deriv.'));
      }, 8500);
    });
  }

  publicWsConnecting = true;

  return new Promise((resolve, reject) => {
    const endpoints = [
      DERIV_OPTIONS_PUBLIC_WS,
      `${DERIV_LEGACY_WS_BASE}?app_id=${encodeURIComponent(getDerivAppId())}`,
    ];
    let idx = 0;

    const tryNext = () => {
      if (idx >= endpoints.length) {
        publicWsConnecting = false;
        publicWsConnected = false;
        reject(new Error('Endpoints WebSocket Forex da Deriv indisponíveis.'));
        return;
      }

      const url = endpoints[idx++];
      const ws = new WebSocket(url);
      let opened = false;

      const openTimeout = setTimeout(() => {
        if (!opened) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          tryNext();
        }
      }, 6500);

      ws.on('open', () => {
        opened = true;
        clearTimeout(openTimeout);
        publicWs = ws;
        publicWsConnected = true;
        publicWsConnecting = false;

        if (publicPingTimer) clearInterval(publicPingTimer);
        publicPingTimer = setInterval(() => {
          if (publicWs && publicWs.readyState === WebSocket.OPEN) {
            publicWs.send(JSON.stringify({ ping: 1 }));
          }
        }, 25000);

        for (const stream of pairStreams.values()) {
          stream.subscriptionId = null;
        }
        resolve();
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
          if (reqId !== null && publicPending.has(reqId)) {
            const p = publicPending.get(reqId)!;
            publicPending.delete(reqId);
            clearTimeout(p.timer);
            if (msg.error && typeof msg.error === 'object') {
              p.reject(new Error((msg.error as { message?: string }).message || 'Erro Deriv Forex WS.'));
            } else {
              p.resolve(msg);
            }
            return;
          }

          if (msg.msg_type === 'tick' && msg.tick && typeof msg.tick === 'object') {
            const tick = msg.tick as { symbol?: string; epoch?: number; quote?: number; id?: string };
            if (tick.symbol && Number.isFinite(Number(tick.quote)) && Number.isFinite(Number(tick.epoch))) {
              handleIncomingForexTick(
                tick.symbol,
                Number(tick.epoch),
                Number(tick.quote),
                tick.id
              );
            }
          }
        } catch {
          // ignore malformed tick
        }
      });

      ws.on('error', () => {
        if (!opened) {
          clearTimeout(openTimeout);
          try {
            ws.close();
          } catch {
            // ignore
          }
          tryNext();
        }
      });

      ws.on('close', () => {
        if (!opened) return;
        if (publicWs && ws !== publicWs) return;
        publicWs = null;
        publicWsConnected = false;
        publicWsConnecting = false;
        if (publicPingTimer) {
          clearInterval(publicPingTimer);
          publicPingTimer = undefined;
        }
        for (const [id, p] of publicPending.entries()) {
          clearTimeout(p.timer);
          p.reject(new Error('Conexão pública Forex da Deriv encerrada.'));
          publicPending.delete(id);
        }
        for (const stream of pairStreams.values()) {
          stream.subscriptionId = null;
        }
        if (phantomRuntimes.size > 0 && !publicReconnectTimer) {
          publicReconnectTimer = setTimeout(() => {
            publicReconnectTimer = undefined;
            void ensurePublicForexWs()
              .then(() => {
                for (const sym of PHANTOM_FOREX_DEFAULT_PAIRS.slice(0, 4)) {
                  void subscribeForexPair(sym, '5m').catch(() => undefined);
                }
              })
              .catch(() => undefined);
          }, 3000);
        }
      });
    };

    tryNext();
  });
}

async function sendPublicForexRpc(
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<Record<string, unknown>> {
  await ensurePublicForexWs();
  if (!publicWs || publicWs.readyState !== WebSocket.OPEN) {
    throw new Error('Stream público Forex da Deriv indisponível.');
  }
  const reqId = ++publicReqSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      publicPending.delete(reqId);
      reject(new Error('Tempo limite ao consultar mercado Forex da Deriv.'));
    }, timeoutMs);
    publicPending.set(reqId, { resolve, reject, timer });
    publicWs!.send(JSON.stringify({ ...payload, req_id: reqId }));
  });
}

function handleIncomingForexTick(
  symbol: string,
  epoch: number,
  quote: number,
  subId?: string
) {
  const stream = getOrCreatePairStream(symbol);
  if (subId) stream.subscriptionId = subId;
  stream.lastPrice = quote;
  stream.lastEpoch = epoch;
  stream.lastTickMs = Date.now();

  for (const tf of ['1m', '5m', '15m'] as Timeframe[]) {
    const gran = tfToGranularity(tf);
    const bucket = Math.floor(epoch / gran) * gran;
    const arr = stream.candlesByTf[tf];
    const last = arr[arr.length - 1];
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, quote);
      last.low = Math.min(last.low, quote);
      last.close = quote;
    } else if (!last || bucket > last.time) {
      arr.push({
        time: bucket,
        open: quote,
        high: quote,
        low: quote,
        close: quote,
        volume: 0,
      });
      if (arr.length > 650) arr.splice(0, arr.length - 650);
    }
  }

  for (const rt of phantomRuntimes.values()) {
    if (rt.selectedPair === symbol) {
      const candles = stream.candlesByTf[rt.riskConfig.timeframe];
      broadcastToUser(rt.userId, 'phantom:tick', {
        symbol,
        price: quote,
        epoch,
        candle: candles[candles.length - 1] ?? null,
        wsConnected: publicWsConnected,
        feedLive: true,
      });
    }
  }
}

export async function discoverDerivForexPairs(): Promise<
  Array<{ symbol: string; displayName: string; pip: number }>
> {
  if (cachedForexSymbols && cachedForexSymbols.expiresAt > Date.now()) {
    return cachedForexSymbols.symbols;
  }
  try {
    const res = await sendPublicForexRpc({ active_symbols: 'brief' });
    const raw = (res.active_symbols as Array<Record<string, unknown>>) || [];
    const list = raw
      .filter((item) => {
        if (!item) return false;
        const mkt = String(item.market || '');
        const sym = String(item.underlying_symbol ?? item.symbol ?? '');
        return mkt === 'forex' && sym.length > 0 && !Number(item.is_trading_suspended);
      })
      .map((item) => {
        const symbol = String(item.underlying_symbol ?? item.symbol ?? '');
        return {
          symbol,
          displayName: String(
            item.underlying_symbol_name || item.display_name || formatForexPairName(symbol)
          ),
          pip: Number(item.pip_size ?? item.pip ?? (symbol.includes('JPY') ? 0.001 : 0.00001)),
        };
      });

    if (list.length > 0) {
      const prio = new Map<string, number>(
        PHANTOM_FOREX_DEFAULT_PAIRS.map((s, idx) => [s, idx])
      );
      list.sort((a, b) => {
        const pa = prio.get(a.symbol) ?? 999;
        const pb = prio.get(b.symbol) ?? 999;
        if (pa !== pb) return pa - pb;
        return a.displayName.localeCompare(b.displayName);
      });
      const sliced = list.slice(0, 16);
      cachedForexSymbols = { symbols: sliced, expiresAt: Date.now() + 5 * 60 * 1000 };
      return sliced;
    }
  } catch {
    // fallback below
  }

  return PHANTOM_FOREX_DEFAULT_PAIRS.map((s) => ({
    symbol: s,
    displayName: formatForexPairName(s),
    pip: s.includes('JPY') ? 0.001 : 0.00001,
  }));
}

async function fetchForexContractSpec(symbol: string): Promise<ForexContractSpec> {
  const cached = contractSpecCache.get(symbol);
  if (cached && cached.fetchedAt > Date.now() - 4 * 60 * 1000) {
    return cached;
  }

  try {
    const res = await sendPublicForexRpc({ contracts_for: symbol });
    const contractsFor = res.contracts_for as
      | { available?: Array<Record<string, unknown>> }
      | undefined;
    const list = Array.isArray(contractsFor?.available) ? contractsFor!.available : [];
    const callPut = list.filter((c) => {
      const ct = String(c.contract_type || '');
      return ct === 'CALL' || ct === 'PUT';
    });
    const mult = list.filter((c) => {
      const ct = String(c.contract_type || '');
      return ct === 'MULTUP' || ct === 'MULTDOWN';
    });

    let minMin = 15;
    let maxMin = 1440;
    let minSec = 900;
    let maxSec = 86400;
    const units = new Set<'s' | 'm' | 'h' | 'd'>();

    if (callPut.length > 0) {
      let foundMin = Infinity;
      let foundMax = 0;
      for (const c of callPut) {
        const minP = parseDurationTokenToMinutes(c.min_contract_duration);
        const maxP = parseDurationTokenToMinutes(c.max_contract_duration);
        if (minP) {
          units.add(minP.unit);
          foundMin = Math.min(foundMin, minP.minutes);
          minSec = Math.min(minSec, minP.seconds);
        }
        if (maxP) {
          units.add(maxP.unit);
          foundMax = Math.max(foundMax, maxP.minutes);
          maxSec = Math.max(maxSec, maxP.seconds);
        }
      }
      if (Number.isFinite(foundMin)) minMin = Math.max(1, foundMin);
      if (foundMax > 0) maxMin = Math.max(minMin, foundMax);
    }

    let defaultMult = 100;
    let maxMult = 100;
    let multRange: number[] = [100, 200, 300];
    if (mult.length > 0) {
      const firstRange = mult[0].multiplier_range;
      if (Array.isArray(firstRange) && firstRange.length > 0) {
        const parsedMults = firstRange.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
        if (parsedMults.length > 0) {
          multRange = parsedMults;
          maxMult = Math.max(...parsedMults);
          defaultMult = parsedMults.includes(200)
            ? 200
            : parsedMults.includes(100)
              ? 100
              : parsedMults[Math.min(1, parsedMults.length - 1)];
        }
      }
    }

    const spec: ForexContractSpec = {
      symbol,
      available: callPut.length > 0 || mult.length > 0,
      supportsCallPut: callPut.length > 0,
      supportsMultiplier: mult.length > 0,
      defaultMultiplier: defaultMult,
      maxMultiplier: maxMult,
      multiplierRange: multRange,
      minMinutes: minMin,
      maxMinutes: maxMin,
      minSeconds: minSec,
      maxSeconds: maxSec,
      allowedUnits: units.size > 0 ? Array.from(units) : ['m'],
      fetchedAt: Date.now(),
    };
    contractSpecCache.set(symbol, spec);
    return spec;
  } catch {
    return {
      symbol,
      available: false,
      supportsCallPut: false,
      supportsMultiplier: false,
      defaultMultiplier: 100,
      maxMultiplier: 100,
      multiplierRange: [100, 200, 300],
      minMinutes: 15,
      maxMinutes: 1440,
      minSeconds: 900,
      maxSeconds: 86400,
      allowedUnits: ['m'],
      fetchedAt: Date.now(),
    };
  }
}

export async function subscribeForexPair(
  symbol: string,
  timeframe: Timeframe,
  count = 450
): Promise<ForexPairStream> {
  const stream = getOrCreatePairStream(symbol);
  if (stream.loading) return stream;
  const existing = stream.candlesByTf[timeframe];
  if (
    existing.length >= Math.max(120, count - 80) &&
    stream.subscriptionId &&
    publicWsConnected &&
    Date.now() - stream.lastTickMs < 35000
  ) {
    return stream;
  }

  stream.loading = true;
  try {
    const gran = tfToGranularity(timeframe);
    const [candleRes, tickSubRes] = await Promise.all([
      sendPublicForexRpc({
        ticks_history: symbol,
        adjust_start_time: 1,
        count,
        end: 'latest',
        style: 'candles',
        granularity: gran,
      }),
      stream.subscriptionId
        ? Promise.resolve(null)
        : sendPublicForexRpc({
            ticks: symbol,
            subscribe: 1,
          }).catch(() => null),
    ]);

    const rawCandles = candleRes.candles as
      | Array<{ epoch: number; open: number; high: number; low: number; close: number }>
      | undefined;
    if (Array.isArray(rawCandles) && rawCandles.length > 0) {
      stream.candlesByTf[timeframe] = rawCandles.map((c) => ({
        time: Number(c.epoch),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: 0,
      }));
      const last = rawCandles[rawCandles.length - 1];
      stream.lastPrice = Number(last.close);
      stream.lastEpoch = Number(last.epoch);
      stream.lastTickMs = Date.now();
    }

    if (tickSubRes && tickSubRes.subscription && typeof tickSubRes.subscription === 'object') {
      const subId = (tickSubRes.subscription as { id?: string }).id;
      if (subId) stream.subscriptionId = subId;
    }
  } catch {
    // non-fatal; feedLive stays false if unavailable
  } finally {
    stream.loading = false;
  }

  return stream;
}

const deepHistoryCache = new Map<string, { candles: Candle[]; fetchedAt: number }>();

async function fetchPaginatedForexCandles(
  symbol: string,
  timeframe: Timeframe,
  targetCandles = 2600
): Promise<Candle[]> {
  const cacheKey = `${symbol}_${timeframe}`;
  const cached = deepHistoryCache.get(cacheKey);
  if (cached && cached.candles.length >= Math.min(1400, targetCandles * 0.6) && Date.now() - cached.fetchedAt < 4 * 60 * 1000) {
    return cached.candles;
  }

  const gran = tfToGranularity(timeframe);
  const maxPages = timeframe === '1m' ? 5 : timeframe === '5m' ? 3 : 2;
  let all: Candle[] = [];
  let endToken: string | number = 'latest';

  for (let p = 0; p < maxPages; p++) {
    const res = await sendPublicForexRpc({
      ticks_history: symbol,
      adjust_start_time: 1,
      count: 1000,
      end: endToken,
      style: 'candles',
      granularity: gran,
    }).catch(() => null);
    const rawCandles = res?.candles as
      | Array<{ epoch: number; open: number; high: number; low: number; close: number }>
      | undefined;
    if (!Array.isArray(rawCandles) || rawCandles.length === 0) break;

    const mapped: Candle[] = rawCandles.map((c) => ({
      time: Number(c.epoch),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: 0,
    }));
    all = [...mapped, ...all];
    if (all.length >= targetCandles || rawCandles.length < 300) break;
    endToken = mapped[0].time - 1;
  }

  const seen = new Set<number>();
  const deduped = all
    .filter((c) => {
      if (seen.has(c.time)) return false;
      seen.add(c.time);
      return true;
    })
    .sort((a, b) => a.time - b.time);

  if (deduped.length > 0) {
    deepHistoryCache.set(cacheKey, { candles: deduped, fetchedAt: Date.now() });
    const stream = getOrCreatePairStream(symbol);
    stream.candlesByTf[timeframe] = deduped.slice(-650);
    const last = deduped[deduped.length - 1];
    stream.lastPrice = last.close;
    stream.lastEpoch = last.time;
    stream.lastTickMs = Date.now();
  }

  return deduped;
}

async function fetchCandlesForAllPairs(
  pairs: string[],
  timeframe: Timeframe,
  count = 2600
): Promise<Map<string, Candle[]>> {
  const map = new Map<string, Candle[]>();
  const results = await Promise.all(
    pairs.map(async (sym) => {
      try {
        const candles =
          count > 950
            ? await fetchPaginatedForexCandles(sym, timeframe, count)
            : (await subscribeForexPair(sym, timeframe, count)).candlesByTf[timeframe];
        await fetchForexContractSpec(sym);
        return { sym, candles };
      } catch {
        return null;
      }
    })
  );

  for (const r of results) {
    if (r && r.candles.length >= 120) {
      map.set(r.sym, r.candles);
    }
  }
  return map;
}

// ============================================================================
// Authenticated Deriv WebSocket Client (Per User)
// ============================================================================

function getOrCreateAuthClient(userId: string): PhantomUserAuthClient {
  let c = phantomAuthClients.get(userId);
  if (!c) {
    c = {
      ws: null,
      connecting: false,
      connected: false,
      authorized: false,
      reqSeq: 2000,
      pending: new Map(),
      subscribedContracts: new Set(),
    };
    phantomAuthClients.set(userId, c);
  }
  return c;
}

async function ensurePhantomAuthWs(userId: string): Promise<PhantomUserAuthClient> {
  const cred = getStoredDerivCredential(userId);
  if (!cred) {
    throw new Error('Conecte sua conta Deriv (Token API com Read e Trade) antes de operar.');
  }

  const client = getOrCreateAuthClient(userId);
  if (client.connected && client.authorized && client.ws?.readyState === WebSocket.OPEN) {
    return client;
  }
  if (client.connecting) {
    return new Promise((resolve, reject) => {
      const check = setInterval(() => {
        if (client.connected && client.authorized && client.ws?.readyState === WebSocket.OPEN) {
          clearInterval(check);
          resolve(client);
        } else if (!client.connecting && !client.connected) {
          clearInterval(check);
          reject(new Error('Falha ao autenticar WebSocket Deriv para o LOXUS PHANTOM.'));
        }
      }, 150);
      setTimeout(() => {
        clearInterval(check);
        reject(new Error('Tempo limite na autenticação WebSocket da Deriv.'));
      }, 9000);
    });
  }

  client.connecting = true;
  try {
    const target = await getAuthenticatedWsTarget(cred);
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(target.wsUrl);
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('Tempo limite ao autenticar conta Deriv.'));
        }
      }, 9000);

      const finishReady = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.ws = ws;
        client.connected = true;
        client.authorized = true;
        client.connecting = false;
        if (client.pingTimer) clearInterval(client.pingTimer);
        client.pingTimer = setInterval(() => {
          if (client.ws && client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(JSON.stringify({ ping: 1 }));
          }
        }, 25000);
        ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++client.reqSeq }));
        resolve();
      };

      ws.on('open', () => {
        if (target.authorizeToken) {
          ws.send(JSON.stringify({ authorize: target.authorizeToken, req_id: 1 }));
        } else {
          finishReady();
        }
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;

          if (!settled && target.authorizeToken && msg.msg_type === 'authorize') {
            if (msg.error && typeof msg.error === 'object') {
              settled = true;
              clearTimeout(timer);
              reject(new Error((msg.error as { message?: string }).message || 'Erro de autorização Deriv.'));
              return;
            }
            finishReady();
            return;
          }

          if (reqId !== null && client.pending.has(reqId)) {
            const p = client.pending.get(reqId)!;
            client.pending.delete(reqId);
            clearTimeout(p.timer);
            if (msg.error && typeof msg.error === 'object') {
              p.reject(new Error((msg.error as { message?: string }).message || 'Erro Deriv API.'));
            } else {
              p.resolve(msg);
            }
            return;
          }

          if (msg.msg_type === 'balance' && msg.balance && typeof msg.balance === 'object') {
            const b = Number((msg.balance as { balance?: number }).balance);
            if (Number.isFinite(b)) {
              updateStoredDerivBalance(userId, b);
              const rt = phantomRuntimes.get(userId);
              if (rt) {
                rt.peakBalanceUsd = Math.max(rt.peakBalanceUsd, b);
                broadcastPhantomState(userId);
              }
            }
          }

          if (
            msg.msg_type === 'proposal_open_contract' &&
            msg.proposal_open_contract &&
            typeof msg.proposal_open_contract === 'object'
          ) {
            void handlePhantomContractUpdate(
              userId,
              msg.proposal_open_contract as Record<string, unknown>
            );
          }
        } catch {
          // ignore
        }
      });

      ws.on('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          client.connecting = false;
          reject(new Error('Erro de conexão WebSocket autenticada com a Deriv.'));
        }
      });

      ws.on('close', () => {
        client.connected = false;
        client.authorized = false;
        client.connecting = false;
        if (client.pingTimer) {
          clearInterval(client.pingTimer);
          client.pingTimer = undefined;
        }
        for (const [id, p] of client.pending.entries()) {
          clearTimeout(p.timer);
          p.reject(new Error('Conexão autenticada com a Deriv foi encerrada.'));
          client.pending.delete(id);
        }
        const rt = phantomRuntimes.get(userId);
        if (rt && rt.continuousStatus === 'running') {
          rt.continuousStatus = 'paused';
          rt.continuousStatusMessage =
            'Conexão com a Deriv interrompida. Operações contínuas pausadas por segurança.';
          stopPhantomTimers(rt);
          broadcastPhantomState(userId);
        }
      });
    });
    return client;
  } catch (err) {
    client.connecting = false;
    throw err;
  }
}

async function sendPhantomAuthRpc(
  userId: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<Record<string, unknown>> {
  const client = await ensurePhantomAuthWs(userId);
  if (!client.ws || client.ws.readyState !== WebSocket.OPEN) {
    throw new Error('Conexão autenticada Deriv indisponível.');
  }
  const reqId = ++client.reqSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.pending.delete(reqId);
      reject(new Error('Tempo limite na confirmação de ordem pela Deriv.'));
    }, timeoutMs);
    client.pending.set(reqId, { resolve, reject, timer });
    client.ws!.send(JSON.stringify({ ...payload, req_id: reqId }));
  });
}

// ============================================================================
// Runtime State Management & Hydration
// ============================================================================

function buildDefaultRiskConfig(): PhantomRiskConfig {
  return {
    riskPerTradeUsd: 5,
    dailyLossLimitUsd: 50,
    maxDrawdownPct: 12,
    maxConcurrentOps: 1,
    maxExposureUsd: 15,
    consecutiveLossLimit: 2,
    monitoringWindowTrades: 10,
    minBacktestSample: 12,
    minDemoSample: 5,
    timeframe: '5m',
    durationMinutes: 2,
    accountMode: 'demo',
    realAccountAuthorized: false,
    automationAuthorized: false,
  };
}

export function getOrCreatePhantomRuntime(userId: string): UserPhantomRuntime {
  let rt = phantomRuntimes.get(userId);
  if (!rt) {
    const cred = getStoredDerivCredential(userId);
    rt = {
      userId,
      labMethod: null,
      labRunning: false,
      labStatusMessage:
        'Escolha entre Opção 1 (Buscar Estratégia) ou Opção 2 (Criar Estratégia) para iniciar o laboratório.',
      labLastRunAt: null,
      demoValidationRunning: false,
      demoValidationStrategyId: null,
      demoBlockedCycles: 0,
      continuousStatus: 'idle',
      continuousStatusMessage:
        'Selecione uma estratégia aprovada (>= 90% no Backtest e na Conta DEMO) para operar continuamente.',
      selectedStrategyId: null,
      selectedPair: 'frxEURUSD',
      riskConfig: buildDefaultRiskConfig(),
      strategies: [],
      operations: [],
      openOperations: new Map(),
      adaptiveEvents: [],
      peakBalanceUsd: cred?.balance ?? 0,
      consecutiveLosses: 0,
      executingLock: false,
      lastEntryMsByPair: new Map(),
    };
    phantomRuntimes.set(userId, rt);
  }
  return rt;
}

function stopPhantomTimers(rt: UserPhantomRuntime) {
  if (rt.loopTimer) {
    clearInterval(rt.loopTimer);
    rt.loopTimer = undefined;
  }
  if (rt.demoTimer) {
    clearInterval(rt.demoTimer);
    rt.demoTimer = undefined;
  }
}

export function hydratePhantomData(
  userId: string,
  strategies: PhantomStrategyRecord[],
  operations: PhantomOperationRecord[]
) {
  const rt = getOrCreatePhantomRuntime(userId);

  const stratMap = new Map<string, PhantomStrategyRecord>();
  for (const s of strategies) {
    if (s && s.userId === userId && s.id) stratMap.set(s.id, s);
  }
  for (const existing of rt.strategies) {
    if (!stratMap.has(existing.id)) stratMap.set(existing.id, existing);
  }

  const opMap = new Map<string, PhantomOperationRecord>();
  for (const o of operations) {
    if (o && o.userId === userId && o.id) opMap.set(o.id, o);
  }
  for (const existing of rt.operations) {
    const prev = opMap.get(existing.id);
    if (!prev || existing.orderStatus === 'settled') opMap.set(existing.id, existing);
  }

  rt.operations = Array.from(opMap.values())
    .sort((a, b) => b.executedAt.localeCompare(a.executedAt))
    .slice(0, 250);

  rt.strategies = Array.from(stratMap.values())
    .map((s) =>
      recomputeStrategyApprovalStatus({
        strategy: s,
        operations: rt.operations,
        minDemoSample: rt.riskConfig.minDemoSample,
        monitoringWindowTrades: rt.riskConfig.monitoringWindowTrades,
      })
    )
    .sort((a, b) => {
      const rank = (st: string) =>
        st === 'aprovada' ? 0 : st === 'validando_demo' ? 1 : st === 'suspensa' ? 2 : 3;
      if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
      return b.winRatePct - a.winRatePct;
    })
    .slice(0, 120);

  if (!rt.selectedStrategyId) {
    const firstApproved = rt.strategies.find((s) => s.status === 'aprovada');
    if (firstApproved) rt.selectedStrategyId = firstApproved.id;
  }
}

function buildPairQuotes(rt: UserPhantomRuntime): PhantomPairQuote[] {
  const activeStrategy = rt.strategies.find((s) => s.id === rt.selectedStrategyId) || null;
  const tf = rt.riskConfig.timeframe;

  return PHANTOM_FOREX_DEFAULT_PAIRS.map((sym) => {
    const stream = getOrCreatePairStream(sym);
    const candles = stream.candlesByTf[tf];
    const spec = contractSpecCache.get(sym);
    const contractSupport: PhantomPairQuote['contractSupport'] = spec?.supportsMultiplier
      ? 'MULT'
      : spec?.supportsCallPut
        ? 'CALL_PUT'
        : 'NONE';

    let signal: PhantomPairQuote['signal'] = 'NO_ENTRY';
    let signalReason = 'Aguardando candles Forex da Deriv.';
    let adx14: number | null = null;
    let rsi14: number | null = null;
    let atrPct: number | null = null;
    let trend: PhantomPairQuote['trend'] = 'lateral';

    if (candles.length >= 65) {
      const evalGenome = activeStrategy?.genome ?? {
        emaFast: 8,
        emaMid: 21,
        emaSlow: 50,
        rsiPeriod: 14,
        rsiBuyMax: 65,
        rsiSellMin: 35,
        adxMin: 22,
        atrMinPct: 0.008,
        atrMaxPct: 0.35,
        bbPeriod: 20,
        bbMult: 2,
        bbFilter: 'off',
        macdPreset: 'fast',
        paRule: 'ema_pullback',
        timeframe: tf,
        horizonCandles: 3,
      };
      const ctx = buildForexFeatureContext(candles, evalGenome);
      const res = evaluateGenomeAtIndex(candles, ctx, evalGenome, candles.length - 1);
      signal = activeStrategy ? res.direction : 'NO_ENTRY';
      signalReason = activeStrategy
        ? res.reason
        : 'Selecione uma estratégia aprovada (>= 90%) para gerar sinais de entrada.';
      adx14 = res.adx14 !== null ? Number(res.adx14.toFixed(1)) : null;
      rsi14 = res.rsi14 !== null ? Number(res.rsi14.toFixed(1)) : null;
      atrPct = res.atrPct !== null ? Number(res.atrPct.toFixed(4)) : null;
      trend = res.trend;
    }

    const firstClose = candles.length >= 20 ? candles[candles.length - 20].close : null;
    const lastClose = candles.length > 0 ? candles[candles.length - 1].close : stream.lastPrice;
    const changePct =
      firstClose && lastClose && firstClose > 0
        ? Number((((lastClose - firstClose) / firstClose) * 100).toFixed(3))
        : null;

    const volatilityLabel: PhantomPairQuote['volatilityLabel'] =
      atrPct === null
        ? 'baixa'
        : atrPct > 0.14
          ? 'alta'
          : atrPct >= 0.03
            ? 'moderada'
            : 'baixa';

    return {
      symbol: sym,
      displayName: stream.displayName,
      pip: stream.pip,
      price: lastClose,
      changePct,
      trend,
      adx14,
      rsi14,
      atrPct,
      volatilityLabel,
      contractSupport,
      signal,
      signalReason,
      candlesCount: candles.length,
      lastEpoch: stream.lastEpoch,
    };
  });
}

export async function buildPhantomSessionState(userId: string): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  const cred = getStoredDerivCredential(userId);

  const pairsList = await discoverDerivForexPairs().catch(() => []);
  const targetPairs = pairsList.length > 0 ? pairsList.map((p) => p.symbol) : PHANTOM_FOREX_DEFAULT_PAIRS;
  const activePairs = Array.from(new Set([...PHANTOM_FOREX_DEFAULT_PAIRS, ...targetPairs])).slice(0, 8);

  if (!activePairs.includes(rt.selectedPair)) {
    rt.selectedPair = activePairs[0] || 'frxEURUSD';
  }

  await subscribeForexPair(rt.selectedPair, rt.riskConfig.timeframe, 450).catch(() => undefined);
  await fetchForexContractSpec(rt.selectedPair).catch(() => undefined);

  // Warm up remaining Forex pairs in background if needed
  void Promise.all(
    activePairs.slice(0, 6).map((s) => subscribeForexPair(s, rt.riskConfig.timeframe, 320).catch(() => undefined))
  );

  const balance = cred?.balance ?? 0;
  if (balance > rt.peakBalanceUsd) rt.peakBalanceUsd = balance;
  const drawdownPct =
    rt.peakBalanceUsd > 0 && balance < rt.peakBalanceUsd
      ? Number((((rt.peakBalanceUsd - balance) / rt.peakBalanceUsd) * 100).toFixed(2))
      : 0;

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const dailyPnlUsd = Number(
    rt.operations
      .filter((op) => op.orderStatus === 'settled' && op.executedAt.startsWith(todayPrefix))
      .reduce((acc, op) => acc + op.pnl, 0)
      .toFixed(2)
  );

  const selStream = getOrCreatePairStream(rt.selectedPair);
  const feedLive =
    publicWsConnected &&
    selStream.candlesByTf[rt.riskConfig.timeframe].length > 0 &&
    Date.now() - selStream.lastTickMs < 45000;

  return {
    labMethod: rt.labMethod,
    labRunning: rt.labRunning,
    labStatusMessage: rt.labStatusMessage,
    labLastRunAt: rt.labLastRunAt,
    demoValidationRunning: rt.demoValidationRunning,
    demoValidationStrategyId: rt.demoValidationStrategyId,
    continuousStatus: rt.continuousStatus,
    continuousStatusMessage: rt.continuousStatusMessage,
    selectedStrategyId: rt.selectedStrategyId,
    selectedPair: rt.selectedPair,
    wsConnected: publicWsConnected,
    feedLive,
    derivAccountConnected: Boolean(cred),
    derivAccountMode: !cred ? 'unavailable' : cred.isVirtual ? 'demo' : 'real',
    derivBalance: balance,
    derivCurrency: cred?.currency || 'USD',
    dailyPnlUsd,
    peakBalanceUsd: rt.peakBalanceUsd,
    currentDrawdownPct: drawdownPct,
    consecutiveLosses: rt.consecutiveLosses,
    openContractsCount: rt.openOperations.size,
    riskConfig: rt.riskConfig,
    pairs: buildPairQuotes(rt),
    candles: selStream.candlesByTf[rt.riskConfig.timeframe].slice(-120),
    strategies: rt.strategies,
    openOperations: Array.from(rt.openOperations.values()),
    operations: rt.operations.slice(0, 100),
    adaptiveEvents: rt.adaptiveEvents.slice(0, 40),
  };
}

export async function broadcastPhantomState(userId: string) {
  try {
    const state = await buildPhantomSessionState(userId);
    broadcastToUser(userId, 'phantom:state', { state });
  } catch {
    // ignore background broadcast failure
  }
}

// ============================================================================
// Strategy Lab Actions (Method Selection, Search/Create, Evolve)
// ============================================================================

export async function runPhantomLabAction(params: {
  userId: string;
  method: PhantomLabMethod;
}): Promise<{
  state: PhantomSessionState;
  testedStrategies: PhantomStrategyRecord[];
}> {
  const { userId, method } = params;
  const rt = getOrCreatePhantomRuntime(userId);
  rt.labMethod = method;
  rt.labRunning = true;
  rt.labStatusMessage =
    method === 'search'
      ? 'Opção 1 (Buscar Estratégia): coletando candles Forex reais da Deriv e executando backtesting fora da amostra...'
      : 'Opção 2 (Criar Estratégia): sintetizando combinações próprias de indicadores Forex e validando critério >= 90%...';
  void broadcastPhantomState(userId);

  try {
    const targetDepth = rt.riskConfig.timeframe === '1m' ? 4950 : 2600;
    const candlesByPair = await fetchCandlesForAllPairs(
      PHANTOM_FOREX_DEFAULT_PAIRS,
      rt.riskConfig.timeframe,
      targetDepth
    );
    if (candlesByPair.size === 0) {
      throw new Error(
        'Não foi possível obter histórico suficiente de pares Forex da Deriv no momento. Verifique a conexão e tente novamente.'
      );
    }

    const labRes = runPhantomStrategyLab({
      userId,
      method,
      timeframe: rt.riskConfig.timeframe,
      candlesByPair,
      minBacktestSample: rt.riskConfig.minBacktestSample,
      stakeUsd: rt.riskConfig.riskPerTradeUsd,
      existingStrategies: rt.strategies,
    });

    // Keep newly tested strategies at top alongside previous user strategies (max 100)
    const merged = [...labRes.strategiesTested, ...rt.strategies];
    const dedup = new Map<string, PhantomStrategyRecord>();
    for (const s of merged) {
      if (!dedup.has(s.id)) dedup.set(s.id, s);
    }
    rt.strategies = Array.from(dedup.values()).slice(0, 100);
    rt.labLastRunAt = new Date().toISOString();
    rt.labStatusMessage = labRes.summaryMessage;
    rt.labRunning = false;

    const state = await buildPhantomSessionState(userId);
    broadcastToUser(userId, 'phantom:lab_completed', {
      newStrategies: labRes.strategiesTested,
      state,
    });
    return { state, testedStrategies: labRes.strategiesTested };
  } catch (err) {
    rt.labRunning = false;
    rt.labStatusMessage =
      err instanceof Error ? err.message : 'Erro ao executar Laboratório LOXUS PHANTOM.';
    await broadcastPhantomState(userId);
    throw err;
  }
}

export async function evolvePhantomStrategyAction(params: {
  userId: string;
  strategyId: string;
  trigger: PhantomAdaptiveEvent['trigger'];
}): Promise<{
  newStrategy: PhantomStrategyRecord;
  adaptiveEvent: PhantomAdaptiveEvent;
  state: PhantomSessionState;
}> {
  const { userId, strategyId, trigger } = params;
  const rt = getOrCreatePhantomRuntime(userId);
  const target = rt.strategies.find((s) => s.id === strategyId);
  if (!target) {
    throw new Error('Estratégia não encontrada para evolução de versão.');
  }

  const targetDepth = target.timeframe === '1m' ? 3800 : 2400;
  const candlesByPair = await fetchCandlesForAllPairs(
    PHANTOM_FOREX_DEFAULT_PAIRS,
    target.timeframe,
    targetDepth
  );
  if (candlesByPair.size === 0) {
    throw new Error('Histórico Forex Deriv indisponível para testar nova versão.');
  }

  const evolved = evolvePhantomStrategyVersion({
    userId,
    strategy: target,
    trigger,
    candlesByPair,
    minBacktestSample: rt.riskConfig.minBacktestSample,
    stakeUsd: rt.riskConfig.riskPerTradeUsd,
    existingStrategies: rt.strategies,
  });

  rt.strategies = [evolved.newStrategy, ...rt.strategies].slice(0, 100);
  rt.adaptiveEvents = [evolved.adaptiveEvent, ...rt.adaptiveEvents].slice(0, 50);

  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:lab_completed', {
    newStrategies: [evolved.newStrategy],
    state,
  });
  return { ...evolved, state };
}

// ============================================================================
// Deriv Forex Real Order Placement & Settlement Tracking
// ============================================================================

async function executeDerivForexOrder(params: {
  userId: string;
  strategy: PhantomStrategyRecord;
  pair: string;
  direction: 'BUY' | 'SELL';
  stage: PhantomOperationRecord['stage'];
  reason: string;
}): Promise<{ executed: boolean; operation?: PhantomOperationRecord; error?: string }> {
  const { userId, strategy, pair, direction, stage, reason } = params;
  const rt = getOrCreatePhantomRuntime(userId);
  const cred = getStoredDerivCredential(userId);

  if (!cred || !cred.scopes.includes('trade')) {
    return {
      executed: false,
      error: 'Conecte sua conta Deriv com permissão Trade antes de enviar ordens.',
    };
  }

  // Strict DEMO vs REAL guard
  if (stage === 'demo_validation' && !cred.isVirtual) {
    return {
      executed: false,
      error: 'Etapa 2 exige obrigatoriamente Conta DEMO da Deriv conectada.',
    };
  }
  if (stage === 'continuous_demo' && !cred.isVirtual) {
    return {
      executed: false,
      error: 'Modo configurado para DEMO, mas a conta conectada é REAL. Ajuste a conta ou modo.',
    };
  }
  if (stage === 'continuous_real') {
    if (cred.isVirtual) {
      return {
        executed: false,
        error: 'Modo REAL selecionado, mas a conta Deriv conectada é DEMO.',
      };
    }
    if (!rt.riskConfig.realAccountAuthorized) {
      return {
        executed: false,
        error: 'Autorização expressa obrigatória pendente para operar em Conta REAL.',
      };
    }
  }

  if (rt.executingLock) {
    return { executed: false, error: 'Ordem anterior aguardando confirmação da Deriv.' };
  }

  // Fixed risk only — NEVER martingale or size boost on losses
  const stake = Math.max(
    0.5,
    Math.min(rt.riskConfig.riskPerTradeUsd, cred.balance)
  );
  if (cred.balance < stake) {
    return { executed: false, error: 'Saldo insuficiente na conta Deriv conectada.' };
  }

  const spec = await fetchForexContractSpec(pair);
  if (!spec.available || (!spec.supportsCallPut && !spec.supportsMultiplier)) {
    return {
      executed: false,
      error: `Mercado Forex (${formatForexPairName(pair)}) fechado ou contrato indisponível na Deriv no momento.`,
    };
  }

  const prefersFastContract =
    strategy.genome.contractMode === 'multiplier' ||
    rt.riskConfig.durationMinutes <= 5 ||
    stage === 'demo_validation';
  const useMultiplier =
    spec.supportsMultiplier &&
    (!spec.supportsCallPut ||
      strategy.genome.contractMode === 'multiplier' ||
      (prefersFastContract && spec.minMinutes > rt.riskConfig.durationMinutes));
  const durationMinutes = Math.max(
    spec.minMinutes,
    Math.min(spec.maxMinutes, Math.round(rt.riskConfig.durationMinutes))
  );

  const desiredMult = strategy.genome.multiplier ?? 200;
  const supportedMults = spec.multiplierRange?.length ? spec.multiplierRange : [100, 200, 300];
  const chosenMultiplier = supportedMults.includes(desiredMult)
    ? desiredMult
    : supportedMults.reduce((prev, curr) =>
        Math.abs(curr - desiredMult) < Math.abs(prev - desiredMult) ? curr : prev
      );
  const fastTpPct = strategy.genome.takeProfitPct ?? (prefersFastContract ? 0.1 : 0.35);
  const fastSlPct = strategy.genome.stopLossPct ?? (prefersFastContract ? 0.9 : 0.75);
  const contractType = useMultiplier
    ? direction === 'BUY'
      ? 'MULTUP'
      : 'MULTDOWN'
    : direction === 'BUY'
      ? 'CALL'
      : 'PUT';

  const bucketMs = stage === 'demo_validation' ? 8000 : 15000;
  const idempotencyKey = `ph_${pair}_${strategy.id.slice(0, 16)}_${Math.floor(Date.now() / bucketMs)}`;
  if (rt.operations.some((o) => o.idempotencyKey === idempotencyKey)) {
    return { executed: false, error: 'Proteção anti-duplicidade bloqueou entrada repetida.' };
  }

  rt.executingLock = true;
  try {
    const proposalPayload: Record<string, unknown> = useMultiplier
      ? {
          proposal: 1,
          amount: Number(stake.toFixed(2)),
          basis: 'stake',
          contract_type: contractType,
          currency: cred.currency || 'USD',
          multiplier: chosenMultiplier,
          limit_order: {
            take_profit: Number(Math.max(0.05, stake * fastTpPct).toFixed(2)),
            stop_loss: Number(Math.max(0.05, Math.min(stake, stake * fastSlPct)).toFixed(2)),
          },
          ...(cred.mode === 'options_v1' ? { underlying_symbol: pair } : { symbol: pair }),
        }
      : {
          proposal: 1,
          amount: Number(stake.toFixed(2)),
          basis: 'stake',
          contract_type: contractType,
          currency: cred.currency || 'USD',
          duration: durationMinutes,
          duration_unit: 'm',
          ...(cred.mode === 'options_v1' ? { underlying_symbol: pair } : { symbol: pair }),
        };

    const proposalRes = await sendPhantomAuthRpc(userId, proposalPayload);

    const p = proposalRes.proposal as
      | { id?: string; ask_price?: number; payout?: number; spot?: number }
      | undefined;
    if (!p?.id) {
      return { executed: false, error: 'Deriv não retornou proposta válida para este par Forex.' };
    }

    const askPrice = Number(p.ask_price ?? stake);
    const payout = Number(p.payout ?? (useMultiplier ? askPrice * (1 + fastTpPct) : 0));
    const entryPrice = Number(p.spot ?? getOrCreatePairStream(pair).lastPrice ?? 0);
    if (askPrice > stake * 1.05 || (!useMultiplier && payout <= askPrice)) {
      return { executed: false, error: 'Cotação/payout fora da expectativa matemática mínima.' };
    }

    const buyRes = await sendPhantomAuthRpc(userId, {
      buy: p.id,
      price: askPrice,
    });
    const buy = buyRes.buy as
      | { contract_id?: number; buy_price?: number; payout?: number; balance_after?: number }
      | undefined;
    if (!buy?.contract_id) {
      return { executed: false, error: 'Deriv não confirmou execução da ordem Forex.' };
    }

    const contractId = String(buy.contract_id);
    const buyPrice = Number(buy.buy_price ?? askPrice);
    const confirmedPayout = Number(buy.payout ?? payout);
    if (typeof buy.balance_after === 'number') {
      updateStoredDerivBalance(userId, buy.balance_after);
    }

    const nowIso = new Date().toISOString();
    const op: PhantomOperationRecord = {
      id: `phop_${Date.now()}_${contractId}`,
      userId,
      idempotencyKey,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: strategy.version,
      accountMode: cred.isVirtual ? 'demo' : 'real',
      stage,
      pair,
      timeframe: rt.riskConfig.timeframe,
      direction,
      contractType: useMultiplier ? `${contractType} x${chosenMultiplier}` : `${contractType} ${durationMinutes}m`,
      stake: buyPrice,
      payout: confirmedPayout,
      entryPrice,
      exitPrice: 0,
      result: 'pending',
      pnl: 0,
      orderStatus: 'confirmed',
      brokerOrderId: contractId,
      decisionReason: reason.slice(0, 390),
      executedAt: nowIso,
      settledAt: '',
    };

    rt.operations = [op, ...rt.operations].slice(0, 250);
    rt.openOperations.set(contractId, op);
    rt.lastEntryMsByPair.set(pair, Date.now());

    // Subscribe to real-time settlement stream on Deriv auth WS
    const authClient = await ensurePhantomAuthWs(userId);
    if (!authClient.subscribedContracts.has(contractId) && authClient.ws?.readyState === WebSocket.OPEN) {
      authClient.subscribedContracts.add(contractId);
      authClient.ws.send(
        JSON.stringify({
          proposal_open_contract: 1,
          contract_id: Number(contractId),
          subscribe: 1,
        })
      );
    }

    broadcastToUser(userId, 'phantom:operation_confirmed', { operation: op });
    await broadcastPhantomState(userId);
    return { executed: true, operation: op };
  } catch (err) {
    return {
      executed: false,
      error: err instanceof Error ? err.message : 'Erro ao executar ordem na Deriv.',
    };
  } finally {
    rt.executingLock = false;
  }
}

async function handlePhantomContractUpdate(userId: string, poc: Record<string, unknown>) {
  const contractId = String(poc.contract_id || '');
  if (!contractId) return;

  const rt = phantomRuntimes.get(userId);
  if (!rt) return;

  const openOp = rt.openOperations.get(contractId);
  if (!openOp) return;

  const entryTick = Number(poc.entry_tick ?? poc.entry_spot ?? openOp.entryPrice ?? 0);
  const currentSpot = Number(poc.current_spot ?? poc.exit_tick ?? openOp.exitPrice ?? 0);
  const profit = Number.isFinite(Number(poc.profit)) ? Number(poc.profit) : 0;
  const pocStatus = typeof poc.status === 'string' ? poc.status : '';
  const isSettled = Boolean(
    Number(poc.is_settleable) === 1 ||
      Number(poc.is_sold) === 1 ||
      pocStatus === 'won' ||
      pocStatus === 'lost' ||
      pocStatus === 'sold'
  );

  if (!isSettled) {
    openOp.entryPrice = entryTick || openOp.entryPrice;
    openOp.exitPrice = currentSpot || openOp.exitPrice;
    openOp.pnl = Number(profit.toFixed(2));
    return;
  }

  const finalResult: 'win' | 'loss' | 'cancelled' =
    pocStatus === 'won' || profit > 0
      ? 'win'
      : pocStatus === 'lost' || profit < 0
        ? 'loss'
        : 'cancelled';
  const settledOp: PhantomOperationRecord = {
    ...openOp,
    entryPrice: entryTick || openOp.entryPrice,
    exitPrice: Number(poc.exit_tick ?? currentSpot ?? openOp.exitPrice),
    result: finalResult,
    pnl: Number(profit.toFixed(2)),
    orderStatus: 'settled',
    settledAt: new Date().toISOString(),
  };

  rt.openOperations.delete(contractId);
  rt.operations = rt.operations.map((o) => (o.id === settledOp.id ? settledOp : o));

  if (finalResult === 'loss') {
    rt.consecutiveLosses += 1;
  } else if (finalResult === 'win') {
    rt.consecutiveLosses = 0;
  }

  // Recompute individual strategy metrics strictly
  let updatedStrategy: PhantomStrategyRecord | null = null;
  rt.strategies = rt.strategies.map((s) => {
    if (s.id !== settledOp.strategyId) return s;
    const next = recomputeStrategyApprovalStatus({
      strategy: s,
      operations: rt.operations,
      minDemoSample: rt.riskConfig.minDemoSample,
      monitoringWindowTrades: rt.riskConfig.monitoringWindowTrades,
    });
    updatedStrategy = next;
    return next;
  });

  // Check if Etapa 2 (DEMO validation) just concluded
  if (
    rt.demoValidationRunning &&
    rt.demoValidationStrategyId === settledOp.strategyId &&
    updatedStrategy
  ) {
    if ((updatedStrategy as PhantomStrategyRecord).status === 'aprovada') {
      rt.demoValidationRunning = false;
      rt.demoValidationStrategyId = null;
      if (rt.demoTimer) {
        clearInterval(rt.demoTimer);
        rt.demoTimer = undefined;
      }
      rt.selectedStrategyId = (updatedStrategy as PhantomStrategyRecord).id;
      rt.continuousStatusMessage = `Estratégia ${(updatedStrategy as PhantomStrategyRecord).name} v${(updatedStrategy as PhantomStrategyRecord).version} APROVADA na Etapa 3 com ${(updatedStrategy as PhantomStrategyRecord).winRatePct}%!`;
    } else if ((updatedStrategy as PhantomStrategyRecord).status === 'reprovada') {
      rt.demoValidationRunning = false;
      rt.demoValidationStrategyId = null;
      if (rt.demoTimer) {
        clearInterval(rt.demoTimer);
        rt.demoTimer = undefined;
      }
      rt.continuousStatusMessage = (updatedStrategy as PhantomStrategyRecord).rejectionReason;
    }
  }

  // If continuous ops strategy dropped below 90% or took a loss -> suspend & trigger adaptive version
  if (updatedStrategy && (updatedStrategy as PhantomStrategyRecord).status === 'suspensa') {
    if (rt.continuousStatus === 'running') {
      rt.continuousStatus = 'paused';
      rt.continuousStatusMessage = `Operações contínuas suspensas: ${(updatedStrategy as PhantomStrategyRecord).name} caiu abaixo de 90% na janela de monitoramento e voltou ao laboratório.`;
      stopPhantomTimers(rt);
    }
    try {
      await evolvePhantomStrategyAction({
        userId,
        strategyId: (updatedStrategy as PhantomStrategyRecord).id,
        trigger: 'win_rate_drop',
      });
    } catch {
      // ignore background evolution error
    }
  }

  broadcastToUser(userId, 'phantom:operation_settled', {
    operation: settledOp,
    strategy: updatedStrategy,
  });
  await broadcastPhantomState(userId);
}

// ============================================================================
// Continuous & Demo Validation Execution Cycles
// ============================================================================

async function pollOpenPhantomContracts(userId: string, rt: UserPhantomRuntime) {
  if (rt.openOperations.size === 0) return;
  for (const [contractId, op] of Array.from(rt.openOperations.entries())) {
    const ageMs = Date.now() - new Date(op.executedAt).getTime();
    if (ageMs < 3500) continue;
    const numId = Number(contractId);
    if (!Number.isFinite(numId)) continue;
    try {
      const res = await sendPhantomAuthRpc(
        userId,
        { proposal_open_contract: 1, contract_id: numId },
        6000
      );
      if (res.proposal_open_contract && typeof res.proposal_open_contract === 'object') {
        const poc = res.proposal_open_contract as Record<string, unknown>;
        const isOpen = !Number(poc.is_settleable) && !Number(poc.is_sold) && poc.status === 'open';
        const isMultiplier = op.contractType.startsWith('MULT');
        const validToSell = Boolean(Number(poc.is_valid_to_sell));
        const liveProfit = Number(poc.profit ?? 0);
        const linkedStrat = rt.strategies.find((s) => s.id === op.strategyId);
        const stratTpPct = linkedStrat?.genome.takeProfitPct ?? 0.1;
        const maxHoldBars = linkedStrat?.genome.maxHoldCandles ?? 84;
        const granMs = tfToGranularity(op.timeframe) * 1000;
        const maxHoldMs = Math.max(25 * 60 * 1000, Math.min(90 * 60 * 1000, maxHoldBars * granMs));

        // Let Deriv native TP/SL settle automatically; only lock early if >= 90% of TP reached or hard timeout elapsed
        if (isOpen && isMultiplier && validToSell) {
          const hitNearTpProfit = ageMs >= 60_000 && liveProfit >= op.stake * stratTpPct * 0.92;
          const hitHardTimeCap = ageMs >= maxHoldMs;
          if (hitNearTpProfit || hitHardTimeCap) {
            await sendPhantomAuthRpc(userId, { sell: numId, price: 0 }, 6000).catch(() => undefined);
            const afterRes = await sendPhantomAuthRpc(
              userId,
              { proposal_open_contract: 1, contract_id: numId },
              6000
            ).catch(() => res);
            if (afterRes.proposal_open_contract && typeof afterRes.proposal_open_contract === 'object') {
              await handlePhantomContractUpdate(
                userId,
                afterRes.proposal_open_contract as Record<string, unknown>
              );
              continue;
            }
          }
        }

        await handlePhantomContractUpdate(userId, poc);
      }
    } catch {
      // ignore transient poll error
    }
  }
}

async function runPhantomEvalCycle(userId: string, isDemoStage: boolean) {
  const rt = phantomRuntimes.get(userId);
  if (!rt) return;

  if (isDemoStage && !rt.demoValidationRunning) return;
  if (!isDemoStage && rt.continuousStatus !== 'running') return;

  const targetId = isDemoStage ? rt.demoValidationStrategyId : rt.selectedStrategyId;
  const strategy = rt.strategies.find((s) => s.id === targetId);
  if (!strategy) {
    if (isDemoStage) {
      rt.demoValidationRunning = false;
      rt.demoValidationStrategyId = null;
      if (rt.demoTimer) {
        clearInterval(rt.demoTimer);
        rt.demoTimer = undefined;
      }
      rt.continuousStatusMessage = 'Validação DEMO encerrada: estratégia não encontrada.';
    } else {
      rt.continuousStatus = 'paused';
      rt.continuousStatusMessage = 'Nenhuma estratégia selecionada.';
      stopPhantomTimers(rt);
    }
    await broadcastPhantomState(userId);
    return;
  }

  if (!isDemoStage && strategy.status !== 'aprovada') {
    rt.continuousStatus = 'paused';
    rt.continuousStatusMessage =
      'Operação bloqueada: apenas estratégias com status APROVADA (90%–100% no Backtest + DEMO) podem operar.';
    stopPhantomTimers(rt);
    await broadcastPhantomState(userId);
    return;
  }

  if (!publicWsConnected) {
    await ensurePublicForexWs().catch(() => undefined);
    if (!publicWsConnected) {
      if (isDemoStage) {
        rt.demoBlockedCycles += 1;
        rt.continuousStatusMessage = 'Feed Forex público da Deriv desconectado. Reconectando...';
        if (rt.demoBlockedCycles >= 3) {
          rt.demoValidationRunning = false;
          rt.demoValidationStrategyId = null;
          if (rt.demoTimer) {
            clearInterval(rt.demoTimer);
            rt.demoTimer = undefined;
          }
          rt.continuousStatusMessage =
            'Validação DEMO interrompida: feed Forex público da Deriv indisponível no momento.';
        }
      } else {
        rt.continuousStatus = 'paused';
        rt.continuousStatusMessage = 'Feed Forex da Deriv desconectado. Aguardando reconexão controlada.';
        stopPhantomTimers(rt);
      }
      await broadcastPhantomState(userId);
      return;
    }
  }

  // Risk Guardrails
  const cred = getStoredDerivCredential(userId);
  if (!cred || !cred.scopes.includes('trade') || (isDemoStage && !cred.isVirtual)) {
    rt.continuousStatus = isDemoStage ? rt.continuousStatus : 'paused';
    rt.demoValidationRunning = false;
    rt.demoValidationStrategyId = null;
    rt.continuousStatusMessage = !cred
      ? 'Conta Deriv desconectada.'
      : !cred.scopes.includes('trade')
        ? 'Token Deriv sem permissão Trade.'
        : 'Etapa 2 exige Conta DEMO da Deriv conectada.';
    stopPhantomTimers(rt);
    await broadcastPhantomState(userId);
    return;
  }

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const dailyPnl = rt.operations
    .filter((op) => op.orderStatus === 'settled' && op.executedAt.startsWith(todayPrefix))
    .reduce((acc, op) => acc + op.pnl, 0);

  if (dailyPnl <= -Math.abs(rt.riskConfig.dailyLossLimitUsd)) {
    rt.continuousStatus = 'paused';
    rt.demoValidationRunning = false;
    rt.demoValidationStrategyId = null;
    rt.continuousStatusMessage = `Suspensão automática: limite de perda diária ($${rt.riskConfig.dailyLossLimitUsd}) atingido.`;
    stopPhantomTimers(rt);
    await broadcastPhantomState(userId);
    return;
  }

  if (rt.consecutiveLosses >= rt.riskConfig.consecutiveLossLimit) {
    rt.continuousStatus = 'paused';
    rt.demoValidationRunning = false;
    rt.demoValidationStrategyId = null;
    rt.continuousStatusMessage = `Proteção contra perdas consecutivas (${rt.consecutiveLosses}/${rt.riskConfig.consecutiveLossLimit}) acionada.`;
    stopPhantomTimers(rt);
    await broadcastPhantomState(userId);
    return;
  }

  const ddPct =
    rt.peakBalanceUsd > 0 && cred.balance < rt.peakBalanceUsd
      ? ((rt.peakBalanceUsd - cred.balance) / rt.peakBalanceUsd) * 100
      : 0;
  if (ddPct >= rt.riskConfig.maxDrawdownPct) {
    rt.continuousStatus = 'paused';
    rt.demoValidationRunning = false;
    rt.demoValidationStrategyId = null;
    rt.continuousStatusMessage = `Limite de drawdown (${ddPct.toFixed(1)}% >= ${rt.riskConfig.maxDrawdownPct}%) atingido.`;
    stopPhantomTimers(rt);
    await broadcastPhantomState(userId);
    return;
  }

  // Ensure stalled open contracts get polled and settled cleanly
  await pollOpenPhantomContracts(userId, rt);

  const settledDemoCount = strategy.demoMetrics.trades;
  const remainingDemoNeeded = Math.max(0, rt.riskConfig.minDemoSample - settledDemoCount);
  const demoMaxSlotsByExposure = Math.max(
    1,
    Math.floor(rt.riskConfig.maxExposureUsd / Math.max(0.5, rt.riskConfig.riskPerTradeUsd))
  );
  const effectiveMaxConcurrent = isDemoStage
    ? Math.max(1, Math.min(3, demoMaxSlotsByExposure, Math.max(1, remainingDemoNeeded)))
    : rt.riskConfig.maxConcurrentOps;

  if (rt.openOperations.size >= effectiveMaxConcurrent) {
    const firstOpen = Array.from(rt.openOperations.values())[0];
    const elapsedSec = Math.max(
      0,
      Math.floor((Date.now() - new Date(firstOpen.executedAt).getTime()) / 1000)
    );
    const elapsedMin = Math.floor(elapsedSec / 60);
    const remSec = elapsedSec % 60;
    const pnlTag =
      firstOpen.pnl >= 0 ? `+$${firstOpen.pnl.toFixed(2)}` : `-$${Math.abs(firstOpen.pnl).toFixed(2)}`;
    rt.continuousStatusMessage = `${isDemoStage ? `Etapa 2 (DEMO Deriv · ${rt.openOperations.size} aberta(s))` : 'Operação em andamento'}: validando no tempo real do contrato ${firstOpen.contractType} em ${formatForexPairName(firstOpen.pair)} (${elapsedMin}m${String(remSec).padStart(2, '0')}s decorridos · PnL atual ${pnlTag}).`;
    await broadcastPhantomState(userId);
    return;
  }

  const openExposure = Array.from(rt.openOperations.values()).reduce((a, o) => a + o.stake, 0);
  if (openExposure + rt.riskConfig.riskPerTradeUsd > rt.riskConfig.maxExposureUsd) {
    rt.continuousStatusMessage = `Exposição máxima ($${rt.riskConfig.maxExposureUsd}) em uso. Aguardando liquidação.`;
    await broadcastPhantomState(userId);
    return;
  }

  // Scan Forex pairs cleanly without forcing entries
  const tf = rt.riskConfig.timeframe;
  const now = Date.now();
  let executedAny = false;
  let pairsWithCandles = 0;
  let signalsFound = 0;
  let unavailableCount = 0;
  let lastOrderError: string | null = null;

  const candidatePairs =
    strategy.genome.targetPairs && strategy.genome.targetPairs.length > 0
      ? Array.from(new Set([...strategy.genome.targetPairs, ...PHANTOM_FOREX_DEFAULT_PAIRS]))
      : PHANTOM_FOREX_DEFAULT_PAIRS;
  const openPairsSet = new Set(Array.from(rt.openOperations.values()).map((o) => o.pair));

  for (const sym of candidatePairs) {
    if (openPairsSet.has(sym)) continue;
    const lastEntry = rt.lastEntryMsByPair.get(sym) ?? 0;
    const pairCooldownMs = isDemoStage ? 18000 : 60000;
    if (now - lastEntry < pairCooldownMs) continue;

    let stream = getOrCreatePairStream(sym);
    if (stream.candlesByTf[tf].length < 70 || now - stream.lastTickMs > 45000) {
      stream = await subscribeForexPair(sym, tf, 320).catch(() => stream);
    }

    const candles = stream.candlesByTf[tf];
    if (candles.length < 70) continue;
    pairsWithCandles += 1;

    const ctx = buildForexFeatureContext(candles, strategy.genome);
    // Evaluate strictly the last CLOSED candle to prevent intra-bar repainting and match backtests
    const evalRes = evaluateGenomeAtIndex(candles, ctx, strategy.genome, candles.length - 2);

    if (evalRes.direction === 'NO_ENTRY') continue;
    signalsFound += 1;

    const spec = await fetchForexContractSpec(sym);
    if (!spec.available || (!spec.supportsCallPut && !spec.supportsMultiplier)) {
      unavailableCount += 1;
      lastOrderError = `Mercado Forex (${formatForexPairName(sym)}) fechado ou contrato indisponível na Deriv no momento.`;
      continue;
    }

    const stage: PhantomOperationRecord['stage'] = isDemoStage
      ? 'demo_validation'
      : rt.riskConfig.accountMode === 'real'
        ? 'continuous_real'
        : 'continuous_demo';

    const orderRes = await executeDerivForexOrder({
      userId,
      strategy,
      pair: sym,
      direction: evalRes.direction,
      stage,
      reason: `${strategy.name} v${strategy.version}: ${evalRes.reason}`,
    });

    if (orderRes.executed) {
      rt.selectedPair = sym;
      rt.demoBlockedCycles = 0;
      openPairsSet.add(sym);
      rt.continuousStatusMessage = `Ordem ${evalRes.direction} executada em ${formatForexPairName(sym)} via ${strategy.name} v${strategy.version}.`;
      executedAny = true;
      if (!isDemoStage || rt.openOperations.size >= effectiveMaxConcurrent) {
        break;
      }
    } else if (orderRes.error) {
      lastOrderError = orderRes.error;
      if (orderRes.error.includes('fechado') || orderRes.error.includes('indisponível')) {
        unavailableCount += 1;
      }
    }
  }

  if (!executedAny) {
    if (isDemoStage) {
      const prefix = `Etapa 2 (${strategy.demoMetrics.trades}/${rt.riskConfig.minDemoSample} ops DEMO)`;
      if (signalsFound > 0 && unavailableCount === signalsFound && lastOrderError) {
        rt.demoBlockedCycles += 1;
        if (rt.demoBlockedCycles >= 2) {
          rt.demoValidationRunning = false;
          rt.demoValidationStrategyId = null;
          if (rt.demoTimer) {
            clearInterval(rt.demoTimer);
            rt.demoTimer = undefined;
          }
          rt.continuousStatusMessage = `Validação DEMO pausada: ${lastOrderError} (Forex fecha no fim de semana).`;
        } else {
          rt.continuousStatusMessage = `${prefix}: ${lastOrderError}`;
        }
      } else if (pairsWithCandles === 0) {
        rt.demoBlockedCycles += 1;
        if (rt.demoBlockedCycles >= 3) {
          rt.demoValidationRunning = false;
          rt.demoValidationStrategyId = null;
          if (rt.demoTimer) {
            clearInterval(rt.demoTimer);
            rt.demoTimer = undefined;
          }
          rt.continuousStatusMessage = `${prefix}: sem candles Forex recebidos da Deriv. Verifique se o mercado está aberto e tente novamente.`;
        } else {
          rt.continuousStatusMessage = `${prefix}: aguardando candles Forex em tempo real da Deriv...`;
        }
      } else if (lastOrderError) {
        rt.demoBlockedCycles = 0;
        rt.continuousStatusMessage = `${prefix}: ${lastOrderError}`;
      } else {
        rt.demoBlockedCycles = 0;
        rt.continuousStatusMessage = `${prefix}: escaneando ${pairsWithCandles} pares Forex na Deriv · aguardando confluência >= 90% sem forçar entradas.`;
      }
      await broadcastPhantomState(userId);
    } else if (lastOrderError) {
      rt.continuousStatusMessage = `Escaneando Forex (${strategy.name} v${strategy.version}): ${lastOrderError}`;
      await broadcastPhantomState(userId);
    }
  }
}

// ============================================================================
// Public Controls Exposed to Express Routes
// ============================================================================

export async function updatePhantomSettings(
  userId: string,
  patch: {
    labMethod?: PhantomLabMethod;
    selectedStrategyId?: string;
    selectedPair?: string;
    riskConfig?: Partial<PhantomRiskConfig>;
  }
): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  if (patch.labMethod === 'search' || patch.labMethod === 'create') {
    rt.labMethod = patch.labMethod;
  }
  if (typeof patch.selectedPair === 'string' && patch.selectedPair.trim()) {
    rt.selectedPair = patch.selectedPair.trim();
  }
  if (typeof patch.selectedStrategyId === 'string') {
    const found = rt.strategies.find((s) => s.id === patch.selectedStrategyId);
    if (found) rt.selectedStrategyId = found.id;
  }
  if (patch.riskConfig) {
    const rc = patch.riskConfig;
    if (typeof rc.riskPerTradeUsd === 'number') {
      rt.riskConfig.riskPerTradeUsd = Math.max(0.5, Math.min(5000, Number(rc.riskPerTradeUsd)));
    }
    if (typeof rc.dailyLossLimitUsd === 'number') {
      rt.riskConfig.dailyLossLimitUsd = Math.max(1, Math.min(50000, Number(rc.dailyLossLimitUsd)));
    }
    if (typeof rc.maxDrawdownPct === 'number') {
      rt.riskConfig.maxDrawdownPct = Math.max(1, Math.min(50, Number(rc.maxDrawdownPct)));
    }
    if (typeof rc.maxConcurrentOps === 'number') {
      rt.riskConfig.maxConcurrentOps = Math.max(1, Math.min(5, Math.round(rc.maxConcurrentOps)));
    }
    if (typeof rc.maxExposureUsd === 'number') {
      rt.riskConfig.maxExposureUsd = Math.max(1, Math.min(50000, Number(rc.maxExposureUsd)));
    }
    if (typeof rc.consecutiveLossLimit === 'number') {
      rt.riskConfig.consecutiveLossLimit = Math.max(1, Math.min(10, Math.round(rc.consecutiveLossLimit)));
    }
    if (typeof rc.monitoringWindowTrades === 'number') {
      rt.riskConfig.monitoringWindowTrades = Math.max(5, Math.min(50, Math.round(rc.monitoringWindowTrades)));
    }
    if (rc.timeframe === '1m' || rc.timeframe === '5m' || rc.timeframe === '15m') {
      rt.riskConfig.timeframe = rc.timeframe;
    }
    if (typeof rc.durationMinutes === 'number') {
      rt.riskConfig.durationMinutes = Math.max(1, Math.min(1440, Math.round(rc.durationMinutes)));
    }
    if (typeof rc.minDemoSample === 'number') {
      rt.riskConfig.minDemoSample = Math.max(3, Math.min(20, Math.round(rc.minDemoSample)));
    }
    if (rc.accountMode === 'demo' || rc.accountMode === 'real') {
      rt.riskConfig.accountMode = rc.accountMode;
    }
    if (typeof rc.realAccountAuthorized === 'boolean') {
      rt.riskConfig.realAccountAuthorized = rc.realAccountAuthorized;
    }
    if (typeof rc.automationAuthorized === 'boolean') {
      rt.riskConfig.automationAuthorized = rc.automationAuthorized;
    }
  }
  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:state', { state });
  return state;
}

export async function startPhantomDemoValidation(
  userId: string,
  strategyId: string
): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  const cred = getStoredDerivCredential(userId);
  if (!cred || !cred.isVirtual || !cred.scopes.includes('trade')) {
    throw new Error(
      'Conecte uma conta DEMO da Deriv com permissão Trade para executar a Etapa 2 (Validação DEMO).'
    );
  }
  const strat = rt.strategies.find((s) => s.id === strategyId);
  if (!strat) throw new Error('Estratégia não encontrada.');
  if (!strat.backtestMetrics.passed) {
    throw new Error('Somente estratégias aprovadas na Etapa 1 (Backtest >= 90%) podem entrar na Etapa 2.');
  }

  await ensurePhantomAuthWs(userId);
  await fetchCandlesForAllPairs(PHANTOM_FOREX_DEFAULT_PAIRS, rt.riskConfig.timeframe, 320);

  rt.demoValidationRunning = true;
  rt.demoValidationStrategyId = strat.id;
  rt.demoBlockedCycles = 0;
  rt.continuousStatusMessage = `Etapa 2 rápida ativa na Conta DEMO Deriv para ${strat.name} v${strat.version} (${strat.demoMetrics.trades}/${rt.riskConfig.minDemoSample} ops · meta >= 90%).`;

  if (rt.demoTimer) clearInterval(rt.demoTimer);
  rt.demoTimer = setInterval(() => {
    void runPhantomEvalCycle(userId, true);
  }, 2500);
  void runPhantomEvalCycle(userId, true);

  return buildPhantomSessionState(userId);
}

export async function startPhantomContinuous(userId: string): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  const cred = getStoredDerivCredential(userId);
  if (!cred || !cred.scopes.includes('trade')) {
    throw new Error('Conecte sua conta Deriv com permissão Trade antes de iniciar operações contínuas.');
  }
  if (!rt.riskConfig.automationAuthorized) {
    throw new Error('Marque a autorização da automação antes de iniciar operações contínuas.');
  }
  if (rt.riskConfig.accountMode === 'real') {
    if (cred.isVirtual) {
      throw new Error('Conta selecionada é REAL, mas o token conectado pertence a uma conta DEMO.');
    }
    if (!rt.riskConfig.realAccountAuthorized) {
      throw new Error('Confirme a autorização expressa para operar em Conta REAL.');
    }
  } else if (!cred.isVirtual) {
    throw new Error('Modo selecionado é DEMO, mas a conta conectada na Deriv é REAL.');
  }

  const strat = rt.strategies.find((s) => s.id === rt.selectedStrategyId);
  if (!strat || strat.status !== 'aprovada' || strat.winRatePct < 90 || strat.netPnl <= 0) {
    throw new Error(
      'Nenhuma estratégia APROVADA selecionada. Apenas estratégias com 90%–100% nas Etapas 1, 2 e 3 podem operar.'
    );
  }

  await ensurePhantomAuthWs(userId);
  await fetchCandlesForAllPairs(PHANTOM_FOREX_DEFAULT_PAIRS.slice(0, 6), rt.riskConfig.timeframe, 360);

  rt.continuousStatus = 'running';
  rt.continuousStatusMessage = `Operações contínuas ATIVAS (${rt.riskConfig.accountMode.toUpperCase()}) · ${strat.name} v${strat.version} (${strat.winRatePct}%).`;

  if (rt.loopTimer) clearInterval(rt.loopTimer);
  rt.loopTimer = setInterval(() => {
    void runPhantomEvalCycle(userId, false);
  }, 4000);
  void runPhantomEvalCycle(userId, false);

  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:state', { state });
  return state;
}

export async function pausePhantomContinuous(userId: string): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  rt.continuousStatus = 'paused';
  rt.continuousStatusMessage = 'Operações contínuas PAUSADAS pelo usuário.';
  if (rt.loopTimer) {
    clearInterval(rt.loopTimer);
    rt.loopTimer = undefined;
  }
  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:state', { state });
  return state;
}

export async function resumePhantomContinuous(userId: string): Promise<PhantomSessionState> {
  return startPhantomContinuous(userId);
}

export async function stopPhantomContinuous(userId: string): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  rt.continuousStatus = 'stopped';
  rt.demoValidationRunning = false;
  rt.demoValidationStrategyId = null;
  rt.continuousStatusMessage = 'Operações contínuas PARADAS completamente pelo usuário.';
  stopPhantomTimers(rt);
  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:state', { state });
  return state;
}

export async function emergencyStopPhantom(userId: string): Promise<PhantomSessionState> {
  const rt = getOrCreatePhantomRuntime(userId);
  rt.continuousStatus = 'emergency_stopped';
  rt.demoValidationRunning = false;
  rt.demoValidationStrategyId = null;
  rt.riskConfig.automationAuthorized = false;
  rt.riskConfig.realAccountAuthorized = false;
  rt.continuousStatusMessage =
    'PARADA DE EMERGÊNCIA ACIONADA: automação encerrada imediatamente e novas entradas bloqueadas.';
  stopPhantomTimers(rt);

  for (const op of rt.openOperations.values()) {
    const numId = Number(op.brokerOrderId);
    if (Number.isFinite(numId)) {
      void sendPhantomAuthRpc(userId, { sell: numId, price: 0 }).catch(() => undefined);
    }
  }

  const state = await buildPhantomSessionState(userId);
  broadcastToUser(userId, 'phantom:state', { state });
  return state;
}

export function cleanupPhantomOnDisconnect(userId: string) {
  const rt = phantomRuntimes.get(userId);
  if (rt) {
    rt.continuousStatus = 'stopped';
    rt.demoValidationRunning = false;
    stopPhantomTimers(rt);
  }
  const client = phantomAuthClients.get(userId);
  if (client?.pingTimer) clearInterval(client.pingTimer);
  if (client?.ws) {
    try {
      client.ws.close();
    } catch {
      // ignore
    }
  }
  phantomAuthClients.delete(userId);
}
