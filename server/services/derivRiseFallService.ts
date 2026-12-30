import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import type {
  Candle,
  DerivActiveSymbol,
  DerivContractSpec,
  DerivDurationLimit,
  DerivOpenContract,
  DerivProposalQuote,
  DerivTickPoint,
  OperatorPatternRecord,
  PerfectPatternState,
  RiseFallAdaptiveStat,
  RiseFallAnalysisSnapshot,
  RiseFallChartMarker,
  RiseFallContractType,
  RiseFallDurationUnit,
  RiseFallMode,
  RiseFallOperationRecord,
  RiseFallSessionState,
  RiseFallSignalLogEntry,
  RiseFallStrategyMode,
  StrategyHunterBacktestMetrics,
  StrategyHunterGenome,
  StrategyHunterIndexAssignment,
  StrategyHunterRunSummary,
  StrategyHunterState,
  TradeOperation,
} from '../../src/types/loxus.ts';
import {
  DERIV_LEGACY_WS_BASE,
  DERIV_OPTIONS_PUBLIC_WS,
  getAuthenticatedWsTarget,
  getDerivAppId,
  getDerivIntegrationState,
  getStoredDerivCredential,
  updateStoredDerivBalance,
} from './derivAdapter.ts';
import {
  broadcastToUser,
  buildSnapshotFromSession,
  getOrCreateSession,
  syncSessionConnection,
} from './executionEngine.ts';
import {
  SNIPER_EXTREME_INDICES,
  buildCausalSamplesFromHistory,
  buildOperatorPatternSnapshot,
  evaluateContinuousLearningUpdate,
  evaluateHumanOrSniperPattern,
  optimizeAndValidateModels,
  type LabeledPatternSample,
} from './perfectPatternEngine.ts';
import {
  analyzeRiseFallMarket,
  computeRecoveryStake,
  loadRiseFallBotConfig,
} from './riseFallAnalysisEngine.ts';
import { computeSessionMetrics, evaluateRiskLimits } from './riskManager.ts';
import {
  STRATEGY_HUNTER_INDICES,
  buildCausalHunterBars,
  evaluateStrategyHunterOnLiveSymbol,
  recordStrategyHunterSettlement,
  runStrategyHunterDiscovery,
  type CausalHunterBar,
  type StrategyHunterLiveEval,
} from './strategyHunterEngine.ts';

interface SymbolStreamState {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  subscriptionId: string | null;
  lastTickAtMs: number;
  loading: boolean;
}

interface PendingRpc {
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface UserAuthWsClient {
  ws: WebSocket | null;
  connecting: boolean;
  connected: boolean;
  authorized: boolean;
  reqSeq: number;
  pending: Map<number, PendingRpc>;
  pingTimer?: NodeJS.Timeout;
  reconnectTimer?: NodeJS.Timeout;
  subscribedContracts: Set<string>;
}

interface UserRiseFallRuntime {
  userId: string;
  symbol: string;
  mode: RiseFallMode;
  autoAuthorized: boolean;
  autoRunning: boolean;
  autoSelectAsset: boolean;
  duration: number;
  durationUnit: RiseFallDurationUnit;
  stake: number;
  allowEquals: boolean;
  minConfidence: number;
  recoveryEnabled: boolean;
  recoveryDepth: number;
  recoveryLossesAccumulated: number;
  sessionLosses: number;
  circuitBreakerTripped: boolean;
  statusMessage: string;
  quotes: {
    rise: DerivProposalQuote | null;
    fall: DerivProposalQuote | null;
    error: string | null;
    lastFetchedAt: number;
  };
  analysis: RiseFallAnalysisSnapshot | null;
  openContracts: Map<string, DerivOpenContract>;
  operations: RiseFallOperationRecord[];
  markers: RiseFallChartMarker[];
  adaptiveStats: Map<string, { trades: number; wins: number; netPnl: number }>;
  signalLogs: RiseFallSignalLogEntry[];
  lastLoggedCandleEpoch: number;
  executingLock: boolean;
  lastExecutionMs: number;
  lastSettledMs: number;
  lastAnalysisMs: number;
  evaluatingCycle: boolean;
  pendingCycleEval: boolean;
  autoTimer?: NodeJS.Timeout;
  quoteTimer?: NodeJS.Timeout;
  strategyMode: RiseFallStrategyMode;
  sniperScoreMin: number;
  sniperIndices: string[];
  operatorPatterns: OperatorPatternRecord[];
  historicalSamples: LabeledPatternSample[];
  pendingPatternByContract: Map<string, string>;
  perfectPattern: PerfectPatternState;
  strategyHunterBarsByIndex: Map<string, CausalHunterBar[]>;
  pendingHunterByContract: Map<string, { symbol: string; direction: 'RISE' | 'FALL' }>;
  strategyHunter: StrategyHunterState;
}

const DEFAULT_FALLBACK_SYMBOLS: DerivActiveSymbol[] = [
  {
    symbol: 'R_100',
    displayName: 'Volatility 100 Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.01,
    isTradingSuspended: false,
  },
  {
    symbol: 'R_75',
    displayName: 'Volatility 75 Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.0001,
    isTradingSuspended: false,
  },
  {
    symbol: 'R_50',
    displayName: 'Volatility 50 Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.0001,
    isTradingSuspended: false,
  },
  {
    symbol: 'R_25',
    displayName: 'Volatility 25 Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.001,
    isTradingSuspended: false,
  },
  {
    symbol: 'R_10',
    displayName: 'Volatility 10 Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.001,
    isTradingSuspended: false,
  },
  {
    symbol: '1HZ100V',
    displayName: 'Volatility 100 (1s) Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.01,
    isTradingSuspended: false,
  },
  {
    symbol: '1HZ75V',
    displayName: 'Volatility 75 (1s) Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.01,
    isTradingSuspended: false,
  },
  {
    symbol: '1HZ50V',
    displayName: 'Volatility 50 (1s) Index',
    market: 'synthetic_index',
    marketDisplayName: 'Derived',
    submarketDisplayName: 'Continuous Indices',
    pip: 0.01,
    isTradingSuspended: false,
  },
  {
    symbol: 'frxEURUSD',
    displayName: 'EUR/USD',
    market: 'forex',
    marketDisplayName: 'Forex',
    submarketDisplayName: 'Major Pairs',
    pip: 0.00001,
    isTradingSuspended: false,
  },
  {
    symbol: 'cryBTCUSD',
    displayName: 'BTC/USD',
    market: 'cryptocurrency',
    marketDisplayName: 'Cryptocurrencies',
    submarketDisplayName: 'Cryptocurrencies',
    pip: 0.01,
    isTradingSuspended: false,
  },
];

const DEFAULT_CONTRACT_SPEC = (symbol: string): DerivContractSpec => ({
  symbol,
  available: true,
  supportsCallPut: true,
  supportsAllowEquals: symbol.startsWith('R_') || symbol.startsWith('1HZ'),
  allowedUnits: ['t', 's', 'm'],
  unitLimits: {
    t: { min: 1, max: 10 },
    s: { min: 15, max: 3600 },
    m: { min: 1, max: 1440 },
  },
  payoutCurrency: 'USD',
  note: 'Especificação padrão Deriv Rise/Fall (sincronizando contratos disponíveis).',
});

// Shared Public Market Stream State
let publicWs: WebSocket | null = null;
let publicWsConnecting = false;
let publicWsConnected = false;
let publicPingTimer: NodeJS.Timeout | undefined;
let publicReconnectTimer: NodeJS.Timeout | undefined;
let publicReqSeq = 100;
const publicPending = new Map<number, PendingRpc>();
const publicSubToSymbol = new Map<string, string>();
const symbolStreams = new Map<string, SymbolStreamState>();

let cachedActiveSymbols: { data: DerivActiveSymbol[]; expiresAt: number } | null = null;
const cachedContractSpecs = new Map<string, { data: DerivContractSpec; expiresAt: number }>();

const riseFallSessions = new Map<string, UserRiseFallRuntime>();
const userAuthClients = new Map<string, UserAuthWsClient>();

function parseDurationToken(token: unknown): { value: number; unit: RiseFallDurationUnit } | null {
  if (typeof token !== 'string') return null;
  const m = token.trim().match(/^(\d+)\s*([tsmhd])$/i);
  if (!m) return null;
  const rawVal = Number(m[1]);
  const rawUnit = m[2].toLowerCase();
  if (!Number.isFinite(rawVal) || rawVal <= 0) return null;
  if (rawUnit === 't' || rawUnit === 's' || rawUnit === 'm') {
    return { value: rawVal, unit: rawUnit };
  }
  if (rawUnit === 'h') return { value: rawVal * 60, unit: 'm' };
  if (rawUnit === 'd') return { value: rawVal * 1440, unit: 'm' };
  return null;
}

const MARKET_DISPLAY_LABELS: Record<string, string> = {
  synthetic_index: 'Derived',
  forex: 'Forex',
  cryptocurrency: 'Cryptocurrencies',
  indices: 'Stock Indices',
  commodities: 'Commodities',
};

function normalizeSymbolInput(raw: string): string {
  const s = (raw || '').trim();
  if (s === 'EUR/USD') return 'frxEURUSD';
  if (s === 'BTC/USD') return 'cryBTCUSD';
  if (s === 'ETH/USD') return 'cryETHUSD';
  return s || 'R_100';
}

function getOrCreateSymbolStream(symbol: string): SymbolStreamState {
  let state = symbolStreams.get(symbol);
  if (!state) {
    state = {
      symbol,
      ticks: [],
      candles: [],
      subscriptionId: null,
      lastTickAtMs: 0,
      loading: false,
    };
    symbolStreams.set(symbol, state);
  }
  return state;
}

function anyUserWatchingSymbol(symbol: string): boolean {
  for (const s of riseFallSessions.values()) {
    if (s.symbol === symbol) return true;
    if (s.autoSelectAsset || s.strategyMode !== 'standard') {
      const list =
        s.strategyMode === 'strategy_hunter' ? STRATEGY_HUNTER_INDICES : s.sniperIndices;
      if (list.includes(symbol)) return true;
    }
  }
  return false;
}

const monitoredSubLastAttempt = new Map<string, number>();

function ensureMonitoredIndicesSubscribed(rf: UserRiseFallRuntime) {
  if (!rf.autoSelectAsset && rf.strategyMode === 'standard') return;
  const targets =
    rf.strategyMode === 'strategy_hunter' ? STRATEGY_HUNTER_INDICES : rf.sniperIndices;
  const now = Date.now();
  for (const sym of targets) {
    if (sym === rf.symbol) continue;
    const stream = getOrCreateSymbolStream(sym);
    const fresh =
      stream.subscriptionId &&
      stream.ticks.length >= 25 &&
      now - stream.lastTickAtMs < 30000;
    const lastTry = monitoredSubLastAttempt.get(sym) ?? 0;
    if (!fresh && !stream.loading && now - lastTry > 8000) {
      monitoredSubLastAttempt.set(sym, now);
      void subscribePublicSymbol(sym).catch(() => undefined);
    }
  }
}

function ensurePublicWsConnected(): Promise<void> {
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
          reject(new Error('Não foi possível conectar ao stream público da Deriv.'));
        }
      }, 150);
      setTimeout(() => {
        clearInterval(check);
        reject(new Error('Tempo limite ao abrir stream público da Deriv.'));
      }, 8000);
    });
  }

  publicWsConnecting = true;

  return new Promise((resolve, reject) => {
    const endpoints = [
      DERIV_OPTIONS_PUBLIC_WS,
      `${DERIV_LEGACY_WS_BASE}?app_id=${encodeURIComponent(getDerivAppId())}`,
    ];
    let idx = 0;

    const tryEndpoint = () => {
      if (idx >= endpoints.length) {
        publicWsConnecting = false;
        publicWsConnected = false;
        reject(new Error('Todos os endpoints WebSocket públicos da Deriv falharam.'));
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
          tryEndpoint();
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

        // Resubscribe symbols currently watched by users
        for (const [sym, stream] of symbolStreams.entries()) {
          if (anyUserWatchingSymbol(sym)) {
            stream.subscriptionId = null;
            void subscribePublicSymbol(sym);
          }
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
              const errMsg = (msg.error as { message?: string }).message || 'Erro Deriv WS';
              p.reject(new Error(errMsg));
            } else {
              p.resolve(msg);
            }
            return;
          }

          if (msg.msg_type === 'tick' && msg.tick && typeof msg.tick === 'object') {
            handleIncomingPublicTick(msg.tick as { symbol?: string; epoch?: number; quote?: number; id?: string });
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
          tryEndpoint();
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
        for (const [reqId, p] of publicPending.entries()) {
          clearTimeout(p.timer);
          p.reject(new Error('Conexão pública com a Deriv encerrada.'));
          publicPending.delete(reqId);
        }
        publicSubToSymbol.clear();
        for (const stream of symbolStreams.values()) {
          stream.subscriptionId = null;
        }

        // Notify active sessions of disconnect
        for (const session of riseFallSessions.values()) {
          session.statusMessage = 'Reconectando stream de mercado em tempo real da Deriv...';
          broadcastRiseFallState(session.userId);
        }

        if (riseFallSessions.size > 0 && !publicReconnectTimer) {
          publicReconnectTimer = setTimeout(() => {
            publicReconnectTimer = undefined;
            void ensurePublicWsConnected().catch(() => undefined);
          }, 3000);
        }
      });
    };

    tryEndpoint();
  });
}

async function sendPublicRpc(
  payload: Record<string, unknown>,
  timeoutMs = 9000
): Promise<Record<string, unknown>> {
  await ensurePublicWsConnected();
  if (!publicWs || publicWs.readyState !== WebSocket.OPEN) {
    throw new Error('Stream público da Deriv indisponível.');
  }
  const reqId = ++publicReqSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      publicPending.delete(reqId);
      reject(new Error('Tempo limite ao consultar dados da Deriv.'));
    }, timeoutMs);
    publicPending.set(reqId, { resolve, reject, timer });
    publicWs!.send(JSON.stringify({ ...payload, req_id: reqId }));
  });
}

function handleIncomingPublicTick(tick: { symbol?: string; epoch?: number; quote?: number; id?: string }) {
  const symbol = tick.symbol;
  const epoch = Number(tick.epoch);
  const quote = Number(tick.quote);
  if (!symbol || !Number.isFinite(epoch) || !Number.isFinite(quote)) return;

  const stream = getOrCreateSymbolStream(symbol);
  if (tick.id) {
    stream.subscriptionId = tick.id;
    publicSubToSymbol.set(tick.id, symbol);
  }
  stream.lastTickAtMs = Date.now();
  const point: DerivTickPoint = { epoch, quote, symbol };
  stream.ticks.push(point);
  if (stream.ticks.length > 180) {
    stream.ticks.splice(0, stream.ticks.length - 180);
  }

  // Update real-time 1m candle from real tick
  const candleEpoch = Math.floor(epoch / 60) * 60;
  const lastCandle = stream.candles[stream.candles.length - 1];
  if (lastCandle && lastCandle.time === candleEpoch) {
    lastCandle.high = Math.max(lastCandle.high, quote);
    lastCandle.low = Math.min(lastCandle.low, quote);
    lastCandle.close = quote;
  } else if (!lastCandle || candleEpoch > lastCandle.time) {
    stream.candles.push({
      time: candleEpoch,
      open: quote,
      high: quote,
      low: quote,
      close: quote,
      volume: 0,
    });
    if (stream.candles.length > 90) {
      stream.candles.splice(0, stream.candles.length - 90);
    }
  }

  // Fan out to users watching this symbol (or auto-scanning this index)
  const now = Date.now();
  for (const session of riseFallSessions.values()) {
    const isPrimary = session.symbol === symbol;
    const isMonitoredScan =
      session.autoRunning &&
      (session.autoSelectAsset || session.strategyMode !== 'standard') &&
      (session.strategyMode === 'strategy_hunter'
        ? STRATEGY_HUNTER_INDICES.includes(symbol)
        : session.sniperIndices.includes(symbol));

    if (!isPrimary && !isMonitoredScan) continue;

    if (isPrimary) {
      broadcastToUser(session.userId, 'risefall:tick', {
        symbol,
        tick: point,
        candle: stream.candles[stream.candles.length - 1] ?? null,
        feedLive: true,
      });
    }

    if (now - session.lastAnalysisMs >= 300) {
      session.lastAnalysisMs = now;
      void evaluateRiseFallCycle(session.userId);
    }
  }
}

export async function subscribePublicSymbol(symbol: string): Promise<SymbolStreamState> {
  const norm = normalizeSymbolInput(symbol);
  const stream = getOrCreateSymbolStream(norm);
  if (stream.loading) return stream;
  if (stream.subscriptionId && publicWsConnected && Date.now() - stream.lastTickAtMs < 15000) {
    return stream;
  }

  stream.loading = true;
  try {
    const [tickHistRes, candleHistRes, tickSubRes] = await Promise.all([
      sendPublicRpc({
        ticks_history: norm,
        adjust_start_time: 1,
        count: 150,
        end: 'latest',
        style: 'ticks',
      }),
      sendPublicRpc({
        ticks_history: norm,
        adjust_start_time: 1,
        count: 110,
        end: 'latest',
        style: 'candles',
        granularity: 60,
      }),
      stream.subscriptionId
        ? Promise.resolve(null)
        : sendPublicRpc({
            ticks: norm,
            subscribe: 1,
          }),
    ]);

    const hist = tickHistRes.history as { prices?: number[]; times?: number[] } | undefined;
    if (hist && Array.isArray(hist.prices) && Array.isArray(hist.times)) {
      stream.ticks = hist.times.map((t, i) => ({
        epoch: Number(t),
        quote: Number(hist.prices![i]),
        symbol: norm,
      }));
      if (stream.ticks.length > 0) {
        stream.lastTickAtMs = Date.now();
      }
    }

    const rawCandles = candleHistRes.candles as
      | Array<{ epoch: number; open: number; high: number; low: number; close: number }>
      | undefined;
    if (Array.isArray(rawCandles)) {
      stream.candles = rawCandles.map((c) => ({
        time: Number(c.epoch),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: 0,
      }));
    }

    if (tickSubRes && tickSubRes.subscription && typeof tickSubRes.subscription === 'object') {
      const subId = (tickSubRes.subscription as { id?: string }).id;
      if (subId) {
        stream.subscriptionId = subId;
        publicSubToSymbol.set(subId, norm);
      }
    }
  } catch {
    // will recover on next reconnect or explicit refresh
  } finally {
    stream.loading = false;
  }
  return stream;
}

export async function fetchDerivActiveSymbols(): Promise<DerivActiveSymbol[]> {
  if (cachedActiveSymbols && cachedActiveSymbols.expiresAt > Date.now()) {
    return cachedActiveSymbols.data;
  }

  try {
    const res = await sendPublicRpc({
      active_symbols: 'brief',
    });
    const raw = (res.active_symbols as Array<Record<string, unknown>>) || [];
    const parsed: DerivActiveSymbol[] = raw
      .filter((item) => {
        if (!item) return false;
        const sym = item.underlying_symbol ?? item.symbol;
        return typeof sym === 'string' && sym.length > 0 && !Number(item.is_trading_suspended);
      })
      .filter((item) => {
        const mkt = String(item.market || '');
        return (
          mkt === 'synthetic_index' ||
          mkt === 'forex' ||
          mkt === 'cryptocurrency' ||
          mkt === 'indices'
        );
      })
      .map((item) => {
        const sym = String(item.underlying_symbol ?? item.symbol ?? '');
        const mkt = String(item.market || 'synthetic_index');
        return {
          symbol: sym,
          displayName: String(item.underlying_symbol_name || item.display_name || sym),
          market: mkt,
          marketDisplayName: String(
            item.market_display_name || MARKET_DISPLAY_LABELS[mkt] || 'Derived'
          ),
          submarketDisplayName: String(item.submarket_display_name || item.submarket || ''),
          pip: Number(item.pip_size ?? item.pip ?? 0.01),
          isTradingSuspended: Boolean(item.is_trading_suspended),
        };
      });

    if (parsed.length > 0) {
      const priority = new Map<string, number>([
        ['R_100', 1],
        ['R_75', 2],
        ['R_50', 3],
        ['R_25', 4],
        ['R_10', 5],
        ['1HZ100V', 6],
        ['1HZ75V', 7],
        ['1HZ50V', 8],
        ['1HZ25V', 9],
        ['1HZ10V', 10],
        ['frxEURUSD', 11],
        ['cryBTCUSD', 12],
      ]);
      parsed.sort((a, b) => {
        const pa = priority.get(a.symbol) ?? 999;
        const pb = priority.get(b.symbol) ?? 999;
        if (pa !== pb) return pa - pb;
        return a.displayName.localeCompare(b.displayName);
      });
      const sliced = parsed.slice(0, 45);
      cachedActiveSymbols = { data: sliced, expiresAt: Date.now() + 5 * 60 * 1000 };
      return sliced;
    }
  } catch {
    // fallback below
  }

  return DEFAULT_FALLBACK_SYMBOLS;
}

export async function fetchDerivContractSpec(symbol: string): Promise<DerivContractSpec> {
  const norm = normalizeSymbolInput(symbol);
  const cached = cachedContractSpecs.get(norm);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const res = await sendPublicRpc({
      contracts_for: norm,
    });
    const contractsFor = res.contracts_for as
      | { available?: Array<Record<string, unknown>> }
      | undefined;
    const availableList = Array.isArray(contractsFor?.available) ? contractsFor!.available : [];

    const riseFallContracts = availableList.filter((c) => {
      const ct = String(c.contract_type || '');
      return ct === 'CALL' || ct === 'PUT' || ct === 'CALLE' || ct === 'PUTE';
    });

    const supportsCallPut = riseFallContracts.some(
      (c) => c.contract_type === 'CALL' || c.contract_type === 'PUT'
    );
    const supportsAllowEquals = riseFallContracts.some(
      (c) => c.contract_type === 'CALLE' || c.contract_type === 'PUTE'
    );

    const unitLimits: Partial<Record<RiseFallDurationUnit, DerivDurationLimit>> = {};
    const mergeLimit = (unit: RiseFallDurationUnit, min: number, max: number) => {
      const prev = unitLimits[unit];
      unitLimits[unit] = {
        min: prev ? Math.min(prev.min, min) : min,
        max: prev ? Math.max(prev.max, max) : max,
      };
    };

    for (const c of riseFallContracts) {
      const minParsed = parseDurationToken(c.min_contract_duration);
      const maxParsed = parseDurationToken(c.max_contract_duration);
      if (minParsed && maxParsed && minParsed.unit === maxParsed.unit) {
        mergeLimit(minParsed.unit, minParsed.value, maxParsed.value);
      } else if (minParsed && maxParsed) {
        if (minParsed.unit === 's' && maxParsed.unit === 'm') {
          mergeLimit('s', minParsed.value, 3600);
          mergeLimit('m', 1, Math.min(1440, maxParsed.value));
        } else {
          mergeLimit(
            minParsed.unit,
            minParsed.value,
            minParsed.unit === 't' ? 10 : minParsed.unit === 's' ? 3600 : 1440
          );
        }
      } else if (minParsed) {
        mergeLimit(
          minParsed.unit,
          minParsed.value,
          minParsed.unit === 't' ? 10 : minParsed.unit === 's' ? 3600 : 1440
        );
      }
    }

    const allowedUnits = (['t', 's', 'm'] as RiseFallDurationUnit[]).filter(
      (u) => Boolean(unitLimits[u])
    );

    const spec: DerivContractSpec = {
      symbol: norm,
      available: supportsCallPut,
      supportsCallPut,
      supportsAllowEquals,
      allowedUnits: allowedUnits.length > 0 ? allowedUnits : ['m'],
      unitLimits: Object.keys(unitLimits).length > 0 ? unitLimits : { m: { min: 1, max: 1440 } },
      payoutCurrency: 'USD',
      note: supportsCallPut
        ? supportsAllowEquals
          ? 'Rise/Fall (CALL/PUT) e Allow Equals (CALLE/PUTE) disponíveis pela API da Deriv.'
          : 'Rise/Fall (CALL/PUT) disponível; Allow Equals não oferecido pela Deriv neste ativo.'
        : 'Contratos Rise/Fall indisponíveis para este ativo no momento.',
    };

    cachedContractSpecs.set(norm, { data: spec, expiresAt: Date.now() + 3 * 60 * 1000 });
    return spec;
  } catch {
    return DEFAULT_CONTRACT_SPEC(norm);
  }
}

function getOrCreateUserAuthClient(userId: string): UserAuthWsClient {
  let client = userAuthClients.get(userId);
  if (!client) {
    client = {
      ws: null,
      connecting: false,
      connected: false,
      authorized: false,
      reqSeq: 1000,
      pending: new Map(),
      subscribedContracts: new Set(),
    };
    userAuthClients.set(userId, client);
  }
  return client;
}

async function ensureUserAuthWs(userId: string): Promise<UserAuthWsClient> {
  const cred = getStoredDerivCredential(userId);
  if (!cred) {
    throw new Error('Conecte sua conta da Deriv para autenticar cotações e ordens.');
  }

  const client = getOrCreateUserAuthClient(userId);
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
          reject(new Error('Falha ao conectar WebSocket autenticado da Deriv.'));
        }
      }, 150);
      setTimeout(() => {
        clearInterval(check);
        reject(new Error('Tempo limite ao autenticar WebSocket da Deriv.'));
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
          reject(new Error('Tempo limite na autenticação WebSocket com a Deriv.'));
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

        // Subscribe balance + recover open portfolio contracts
        ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++client.reqSeq }));
        ws.send(JSON.stringify({ portfolio: 1, req_id: ++client.reqSeq }));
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
              const errMsg = (msg.error as { message?: string }).message || 'Erro de autorização Deriv.';
              settled = true;
              clearTimeout(timer);
              reject(new Error(errMsg));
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
              const errMsg = (msg.error as { message?: string }).message || 'Erro na API Deriv.';
              p.reject(new Error(errMsg));
            } else {
              p.resolve(msg);
            }
          }

          if (msg.msg_type === 'balance' && msg.balance && typeof msg.balance === 'object') {
            const bal = Number((msg.balance as { balance?: number }).balance);
            if (Number.isFinite(bal)) {
              updateStoredDerivBalance(userId, bal);
              const execSession = getOrCreateSession(userId);
              syncSessionConnection(execSession);
              broadcastToUser(userId, 'risefall:balance', {
                connection: getDerivIntegrationState(userId),
              });
            }
          }

          if (msg.msg_type === 'portfolio' && msg.portfolio && typeof msg.portfolio === 'object') {
            const contracts = (msg.portfolio as { contracts?: Array<{ contract_id?: number; contract_type?: string }> }).contracts || [];
            for (const c of contracts) {
              const ct = String(c.contract_type || '');
              if (
                c.contract_id &&
                (ct === 'CALL' || ct === 'PUT' || ct === 'CALLE' || ct === 'PUTE')
              ) {
                const cid = String(c.contract_id);
                if (!client.subscribedContracts.has(cid)) {
                  client.subscribedContracts.add(cid);
                  ws.send(
                    JSON.stringify({
                      proposal_open_contract: 1,
                      contract_id: Number(cid),
                      subscribe: 1,
                    })
                  );
                }
              }
            }
          }

          if (
            msg.msg_type === 'proposal_open_contract' &&
            msg.proposal_open_contract &&
            typeof msg.proposal_open_contract === 'object'
          ) {
            handleOpenContractUpdate(userId, msg.proposal_open_contract as Record<string, unknown>);
          }
        } catch {
          // ignore malformed msg
        }
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          client.connecting = false;
          reject(new Error(err.message || 'Erro WebSocket autenticado da Deriv.'));
        }
      });

      ws.on('close', () => {
        if (client.ws && ws !== client.ws) return;
        client.connected = false;
        client.authorized = false;
        client.connecting = false;
        client.ws = null;
        if (client.pingTimer) {
          clearInterval(client.pingTimer);
          client.pingTimer = undefined;
        }
        for (const [rid, p] of client.pending.entries()) {
          clearTimeout(p.timer);
          p.reject(new Error('Conexão autenticada Deriv encerrada.'));
          client.pending.delete(rid);
        }
        client.subscribedContracts.clear();

        const rfSession = riseFallSessions.get(userId);
        if (rfSession && rfSession.autoRunning) {
          rfSession.autoRunning = false;
          rfSession.statusMessage =
            'Automação interrompida: conexão autenticada com a Deriv foi perdida.';
          if (rfSession.autoTimer) {
            clearInterval(rfSession.autoTimer);
            rfSession.autoTimer = undefined;
          }
          broadcastRiseFallState(userId);
        }
      });
    });

    return client;
  } catch (err) {
    client.connecting = false;
    client.connected = false;
    client.authorized = false;
    throw err;
  }
}

async function sendAuthRpc(
  userId: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<Record<string, unknown>> {
  const client = await ensureUserAuthWs(userId);
  if (!client.ws || client.ws.readyState !== WebSocket.OPEN) {
    throw new Error('Sessão WebSocket da Deriv não está aberta.');
  }
  const reqId = ++client.reqSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.pending.delete(reqId);
      reject(new Error('Tempo limite na operação com a Deriv.'));
    }, timeoutMs);
    client.pending.set(reqId, { resolve, reject, timer });
    client.ws!.send(JSON.stringify({ ...payload, req_id: reqId }));
  });
}

function handleOpenContractUpdate(userId: string, poc: Record<string, unknown>) {
  const rfSession = riseFallSessions.get(userId);
  if (!rfSession) return;

  const contractId = String(poc.contract_id || '');
  if (!contractId) return;

  const rawCt = String(poc.contract_type || 'CALL');
  const contractType: RiseFallContractType =
    rawCt === 'CALLE' || rawCt === 'PUTE' || rawCt === 'PUT' ? rawCt : 'CALL';
  const direction: 'RISE' | 'FALL' =
    contractType === 'PUT' || contractType === 'PUTE' ? 'FALL' : 'RISE';
  const allowEquals = contractType === 'CALLE' || contractType === 'PUTE';

  const buyPrice = Number(poc.buy_price ?? 0);
  const payout = Number(poc.payout ?? 0);
  const entrySpot = poc.entry_spot !== undefined && poc.entry_spot !== null ? Number(poc.entry_spot) : null;
  const currentSpot =
    poc.current_spot !== undefined && poc.current_spot !== null ? Number(poc.current_spot) : null;
  const profit = Number(poc.profit ?? 0);
  const profitPct = Number(poc.profit_percentage ?? (buyPrice > 0 ? (profit / buyPrice) * 100 : 0));
  const isSold = Number(poc.is_sold) === 1 || poc.status === 'won' || poc.status === 'lost' || poc.status === 'sold';
  const isValidToSell = Number(poc.is_valid_to_sell) === 1 && !isSold;
  const status: 'open' | 'won' | 'lost' | 'sold' =
    poc.status === 'won'
      ? 'won'
      : poc.status === 'lost'
        ? 'lost'
        : poc.status === 'sold'
          ? 'sold'
          : isSold
            ? profit > 0
              ? 'won'
              : profit < 0
                ? 'lost'
                : 'sold'
            : 'open';

  const existing = rfSession.openContracts.get(contractId);
  const updatedContract: DerivOpenContract = {
    contractId,
    symbol: String(poc.underlying || poc.underlying_symbol || existing?.symbol || rfSession.symbol),
    contractType,
    direction,
    allowEquals,
    duration: existing?.duration ?? rfSession.duration,
    durationUnit: existing?.durationUnit ?? rfSession.durationUnit,
    buyPrice,
    payout,
    entrySpot,
    currentSpot,
    profit: Number(profit.toFixed(2)),
    profitPct: Number(profitPct.toFixed(2)),
    tickCount: Number(poc.tick_count ?? existing?.tickCount ?? 0),
    currentTick: Number(poc.current_tick ?? existing?.currentTick ?? 0),
    dateStart: Number(poc.date_start ?? existing?.dateStart ?? 0),
    dateExpiry: Number(poc.date_expiry ?? existing?.dateExpiry ?? 0),
    isSold,
    isValidToSell,
    status,
    longcode: String(poc.longcode || existing?.longcode || ''),
  };

  if (!isSold) {
    rfSession.openContracts.set(contractId, updatedContract);
    // Update entrySpot on pending operation record if just populated
    const op = rfSession.operations.find((o) => o.brokerOrderId === contractId);
    if (op && entrySpot && op.entrySpot === 0) {
      op.entrySpot = entrySpot;
    }
    broadcastToUser(userId, 'risefall:contract', {
      contract: updatedContract,
      openContracts: Array.from(rfSession.openContracts.values()),
    });
    return;
  }

  // Contract settled!
  rfSession.openContracts.delete(contractId);
  rfSession.lastSettledMs = Date.now();
  const userClient = userAuthClients.get(userId);
  userClient?.subscribedContracts.delete(contractId);

  const settledOp = rfSession.operations.find((o) => o.brokerOrderId === contractId);
  const exitSpot = Number(poc.exit_tick ?? poc.sell_spot ?? currentSpot ?? entrySpot ?? 0);
  const safeProfit = Number.isFinite(profit) ? profit : 0;
  const finalResult: 'win' | 'loss' | 'cancelled' =
    poc.status === 'won' || safeProfit > 0
      ? 'win'
      : poc.status === 'lost' || safeProfit < 0
        ? 'loss'
        : 'cancelled';

  if (settledOp && settledOp.orderStatus !== 'settled') {
    settledOp.entrySpot = entrySpot ?? settledOp.entrySpot;
    settledOp.exitSpot = exitSpot;
    settledOp.pnl = Number(safeProfit.toFixed(2));
    settledOp.result = finalResult;
    settledOp.orderStatus = 'settled';
    settledOp.settledAt = new Date().toISOString();

    // Update adaptive strategy performance stats (only real wins/losses; break-even/ties excluded)
    if (finalResult === 'win' || finalResult === 'loss') {
      const statKey = `${settledOp.asset}:${settledOp.duration}${settledOp.durationUnit}`;
      const prevStat = rfSession.adaptiveStats.get(statKey) || { trades: 0, wins: 0, netPnl: 0 };
      prevStat.trades += 1;
      if (finalResult === 'win') prevStat.wins += 1;
      prevStat.netPnl = Number((prevStat.netPnl + settledOp.pnl).toFixed(2));
      rfSession.adaptiveStats.set(statKey, prevStat);
    }

    // Chart settlement marker
    rfSession.markers.push({
      id: `m_settle_${contractId}`,
      epoch: Math.floor(Date.now() / 1000),
      price: exitSpot || currentSpot || rfSession.analysis?.price || 0,
      stage: 'settled',
      direction,
      result: finalResult === 'cancelled' ? undefined : finalResult,
      label: `${
        finalResult === 'win' ? 'WIN' : finalResult === 'loss' ? 'LOSS' : 'EMPATE'
      } ${settledOp.pnl >= 0 ? '+' : ''}${settledOp.pnl.toFixed(2)}`,
    });
    if (rfSession.markers.length > 40) {
      rfSession.markers.splice(0, rfSession.markers.length - 40);
    }

    // Mirror settlement into unified session operations for global risk/goals tracking
    const execSession = getOrCreateSession(userId);
    const mirrored = execSession.operations.find((o) => o.brokerOrderId === contractId);
    if (mirrored) {
      mirrored.result = finalResult;
      mirrored.pnl = settledOp.pnl;
      mirrored.orderStatus = 'settled';
    }
    syncSessionConnection(execSession);

    const botCfg = loadRiseFallBotConfig();
    if (finalResult === 'win') {
      rfSession.recoveryDepth = 0;
      rfSession.recoveryLossesAccumulated = 0;
    } else if (finalResult === 'loss') {
      rfSession.sessionLosses += 1;
      if (rfSession.recoveryEnabled) {
        const nextAcc = Number((rfSession.recoveryLossesAccumulated + settledOp.stake).toFixed(2));
        if (rfSession.recoveryDepth + 1 > botCfg.recovery.maxDepth) {
          rfSession.recoveryDepth = 0;
          rfSession.recoveryLossesAccumulated = 0;
          rfSession.statusMessage = `Recuperação atingiu nível máximo (${botCfg.recovery.maxDepth}) — série resetada ao stake base.`;
        } else {
          rfSession.recoveryDepth += 1;
          rfSession.recoveryLossesAccumulated = nextAcc;
        }
      }
    }

    const updatedMetrics = computeSessionMetrics(execSession.operations);
    if (
      botCfg.circuitBreaker.enabled &&
      rfSession.sessionLosses >= botCfg.circuitBreaker.maxSessionLosses
    ) {
      rfSession.circuitBreakerTripped = true;
      rfSession.autoRunning = false;
      rfSession.statusMessage = `Circuit Breaker acionado (${rfSession.sessionLosses}/${botCfg.circuitBreaker.maxSessionLosses} perdas na sessão). Sessão encerrada automaticamente.`;
      if (rfSession.autoTimer) {
        clearInterval(rfSession.autoTimer);
        rfSession.autoTimer = undefined;
      }
    } else if (
      execSession.config.goalAmount > 0 &&
      updatedMetrics.confirmedNetPnl >= execSession.config.goalAmount
    ) {
      execSession.goalAchieved = true;
      execSession.goalAchievedAt = new Date().toISOString();
      rfSession.autoRunning = false;
      rfSession.statusMessage = 'Meta atingida! Automação Rise/Fall interrompida automaticamente.';
      if (rfSession.autoTimer) {
        clearInterval(rfSession.autoTimer);
        rfSession.autoTimer = undefined;
      }
    } else if (
      execSession.config.autoPauseEnabled &&
      updatedMetrics.consecutiveLosses >= execSession.config.consecutiveLossLimit
    ) {
      rfSession.autoRunning = false;
      rfSession.statusMessage = `Limite de ${execSession.config.consecutiveLossLimit} derrotas seguidas atingido. Automação pausada.`;
      if (rfSession.autoTimer) {
        clearInterval(rfSession.autoTimer);
        rfSession.autoTimer = undefined;
      }
    } else if (updatedMetrics.dailyLoss >= execSession.config.maxDailyLoss) {
      rfSession.autoRunning = false;
      rfSession.statusMessage = 'Limite máximo de perda diária atingido. Automação pausada.';
      if (rfSession.autoTimer) {
        clearInterval(rfSession.autoTimer);
        rfSession.autoTimer = undefined;
      }
    }

    const settledPatternId = rfSession.pendingPatternByContract.get(contractId);
    if (settledPatternId) {
      rfSession.pendingPatternByContract.delete(contractId);
      const targetPattern = rfSession.operatorPatterns.find((p) => p.id === settledPatternId);
      if (targetPattern && (finalResult === 'win' || finalResult === 'loss')) {
        targetPattern.result = finalResult;
        targetPattern.pnl = settledOp.pnl;
        targetPattern.settledAt = settledOp.settledAt;

        const clUpdate = evaluateContinuousLearningUpdate({
          settledPattern: targetPattern,
          allPatterns: rfSession.operatorPatterns,
          historicalSamples: rfSession.historicalSamples,
          currentState: rfSession.perfectPattern,
        });
        rfSession.perfectPattern = clUpdate.nextState;

        broadcastToUser(userId, 'risefall:pattern_settled', {
          patternId: targetPattern.id,
          result: finalResult,
          pnl: settledOp.pnl,
          settledAt: settledOp.settledAt,
          perfectPattern: rfSession.perfectPattern,
        });
      }
    }

    const settledHunterMeta = rfSession.pendingHunterByContract.get(contractId);
    if (
      (settledHunterMeta || rfSession.strategyMode === 'strategy_hunter') &&
      (finalResult === 'win' || finalResult === 'loss')
    ) {
      if (settledHunterMeta) rfSession.pendingHunterByContract.delete(contractId);
      rfSession.strategyHunter = recordStrategyHunterSettlement({
        hunterState: rfSession.strategyHunter,
        symbol: settledHunterMeta?.symbol || settledOp.asset,
        predictedDirection: settledHunterMeta?.direction || settledOp.direction,
        actualResult: finalResult,
        pnl: settledOp.pnl,
        skipDiscovery: true,
      });
      broadcastToUser(userId, 'risefall:hunter_updated', {
        strategyHunter: rfSession.strategyHunter,
      });

      if (finalResult === 'loss' && rfSession.strategyHunterBarsByIndex.size > 0) {
        setTimeout(() => {
          const curSession = riseFallSessions.get(userId);
          if (!curSession || curSession.strategyHunterBarsByIndex.size === 0) return;
          curSession.strategyHunter = recordStrategyHunterSettlement({
            hunterState: curSession.strategyHunter,
            symbol: settledHunterMeta?.symbol || settledOp.asset,
            predictedDirection: settledHunterMeta?.direction || settledOp.direction,
            actualResult: finalResult,
            pnl: settledOp.pnl,
            barsByIndex: curSession.strategyHunterBarsByIndex,
          });
          broadcastToUser(userId, 'risefall:hunter_updated', {
            strategyHunter: curSession.strategyHunter,
          });
        }, 40);
      }
    }

    const updatedConn = getDerivIntegrationState(userId);
    broadcastToUser(userId, 'risefall:operation_settled', {
      operation: { ...settledOp },
      mirroredOperation: mirrored ? { ...mirrored } : undefined,
      contract: updatedContract,
      openContracts: Array.from(rfSession.openContracts.values()),
      connection: updatedConn,
      snapshot: buildSnapshotFromSession(execSession),
      markers: rfSession.markers,
      adaptiveStats: serializeAdaptiveStats(rfSession),
      perfectPattern: rfSession.perfectPattern,
      strategyHunter: rfSession.strategyHunter,
    });

    if (rfSession.autoRunning) {
      queueMicrotask(() => void evaluateRiseFallCycle(userId));
    }
  } else {
    broadcastToUser(userId, 'risefall:contract', {
      contract: updatedContract,
      openContracts: Array.from(rfSession.openContracts.values()),
    });
    if (rfSession.autoRunning) {
      queueMicrotask(() => void evaluateRiseFallCycle(userId));
    }
  }
}

function serializeAdaptiveStats(rfSession: UserRiseFallRuntime): RiseFallAdaptiveStat[] {
  return Array.from(rfSession.adaptiveStats.entries()).map(([key, v]) => ({
    key,
    trades: v.trades,
    wins: v.wins,
    winRatePct: v.trades > 0 ? Number(((v.wins / v.trades) * 100).toFixed(1)) : 0,
    netPnl: v.netPnl,
  }));
}

function createEmptyPerfectPatternState(
  strategyMode: RiseFallStrategyMode = 'standard',
  sniperScoreMin = 9,
  sniperIndices: string[] = [...SNIPER_EXTREME_INDICES]
): PerfectPatternState {
  return {
    strategyMode,
    sniperScoreMin,
    sniperIndices,
    totalRecordedPatterns: 0,
    humanPatternsCount: 0,
    winPatternsCount: 0,
    lossPatternsCount: 0,
    classification: 'AMOSTRA_INSUFICIENTE',
    trainAccuracyPct: 0,
    trainCount: 0,
    validationAccuracyPct: 0,
    validationCount: 0,
    testAccuracyPct: 0,
    testCount: 0,
    testLosses: 0,
    byIndex: [],
    byDirection: [],
    byHourUtc: [],
    modelsByIndex: [],
    lastMatchSummary: null,
    learningEvents: [],
    lastValidatedAt: null,
  };
}

function createEmptyStrategyHunterState(): StrategyHunterState {
  return {
    enabled: false,
    runningDiscovery: false,
    lastOptimizedAt: null,
    combinationsTested: 0,
    ticksAnalyzedTotal: 0,
    payoutAssumptionPct: 90,
    minSampleThreshold: 15,
    targetWinRatePct: 100,
    target100Achieved: false,
    selectedStrategy: null,
    bestIndex: null,
    ranking: [],
    evaluatingStrategies: [],
    discardedStrategies: [],
    activeByIndex: [],
    lastSniperCandidate: null,
    testHistory: [],
    learningEvents: [],
  };
}

export function getOrCreateRiseFallSession(userId: string): UserRiseFallRuntime {
  let rf = riseFallSessions.get(userId);
  if (!rf) {
    const execSession = getOrCreateSession(userId);
    const botCfg = loadRiseFallBotConfig();
    const initialSymbol = normalizeSymbolInput(execSession.config.selectedAsset || 'R_100');
    const defaultIndices = [...SNIPER_EXTREME_INDICES];
    rf = {
      userId,
      symbol: initialSymbol,
      mode: 'analysis',
      autoAuthorized: false,
      autoRunning: false,
      autoSelectAsset: true,
      duration: 5,
      durationUnit: 't',
      stake: Math.max(1, execSession.config.entryAmount || 10),
      allowEquals: false,
      minConfidence: botCfg.strategy.minConfluencePct,
      recoveryEnabled: botCfg.recovery.enabled,
      recoveryDepth: 0,
      recoveryLossesAccumulated: 0,
      sessionLosses: 0,
      circuitBreakerTripped: false,
      statusMessage: 'Monitorando mercado Rise/Fall da Deriv em tempo real.',
      quotes: { rise: null, fall: null, error: null, lastFetchedAt: 0 },
      analysis: null,
      openContracts: new Map(),
      operations: [],
      markers: [],
      adaptiveStats: new Map(),
      signalLogs: [],
      lastLoggedCandleEpoch: 0,
      executingLock: false,
      lastExecutionMs: 0,
      lastSettledMs: 0,
      lastAnalysisMs: 0,
      evaluatingCycle: false,
      pendingCycleEval: false,
      strategyMode: 'standard',
      sniperScoreMin: 7.5,
      sniperIndices: defaultIndices,
      operatorPatterns: [],
      historicalSamples: [],
      pendingPatternByContract: new Map(),
      perfectPattern: createEmptyPerfectPatternState('standard', 7.5, defaultIndices),
      strategyHunterBarsByIndex: new Map(),
      pendingHunterByContract: new Map(),
      strategyHunter: createEmptyStrategyHunterState(),
    };
    riseFallSessions.set(userId, rf);
  }
  return rf;
}

export function hydrateRiseFallOperations(
  userId: string,
  records: RiseFallOperationRecord[]
) {
  const rf = getOrCreateRiseFallSession(userId);
  const byKey = new Map<string, RiseFallOperationRecord>();
  for (const r of records) {
    if (r && r.userId === userId) byKey.set(r.idempotencyKey, r);
  }
  for (const existing of rf.operations) {
    const prev = byKey.get(existing.idempotencyKey);
    if (!prev || existing.orderStatus === 'settled' || prev.orderStatus === 'confirmed') {
      byKey.set(existing.idempotencyKey, existing);
    }
  }
  rf.operations = Array.from(byKey.values()).sort((a, b) =>
    b.executedAt.localeCompare(a.executedAt)
  );
  // Rebuild adaptive stats from settled operations
  rf.adaptiveStats.clear();
  for (const op of rf.operations) {
    if (op.orderStatus === 'settled' && (op.result === 'win' || op.result === 'loss')) {
      const k = `${op.asset}:${op.duration}${op.durationUnit}`;
      const st = rf.adaptiveStats.get(k) || { trades: 0, wins: 0, netPnl: 0 };
      st.trades += 1;
      if (op.result === 'win') st.wins += 1;
      st.netPnl = Number((st.netPnl + op.pnl).toFixed(2));
      rf.adaptiveStats.set(k, st);
    }
  }
}

export function hydrateOperatorPatterns(
  userId: string,
  records: OperatorPatternRecord[]
): PerfectPatternState {
  const rf = getOrCreateRiseFallSession(userId);
  const byId = new Map<string, OperatorPatternRecord>();
  for (const r of records) {
    if (r && r.userId === userId && r.id) byId.set(r.id, r);
  }
  for (const existing of rf.operatorPatterns) {
    const prev = byId.get(existing.id);
    if (!prev || existing.result !== 'pending') {
      byId.set(existing.id, existing);
    }
  }
  rf.operatorPatterns = Array.from(byId.values())
    .sort((a, b) => b.entryEpoch - a.entryEpoch)
    .slice(0, 250);

  if (rf.operatorPatterns.length > 0 || rf.historicalSamples.length > 0) {
    rf.perfectPattern = optimizeAndValidateModels({
      operatorPatterns: rf.operatorPatterns,
      historicalSamples: rf.historicalSamples,
      sniperIndices: rf.sniperIndices,
      sniperScoreMin: rf.sniperScoreMin,
      strategyMode: rf.strategyMode,
      learningEvents: rf.perfectPattern.learningEvents,
    });
  }
  return rf.perfectPattern;
}

export async function runPerfectPatternOptimization(params: {
  userId: string;
  sniperIndices?: string[];
  sniperScoreMin?: number;
}): Promise<PerfectPatternState> {
  const rf = getOrCreateRiseFallSession(params.userId);
  if (Array.isArray(params.sniperIndices) && params.sniperIndices.length > 0) {
    rf.sniperIndices = params.sniperIndices
      .map((s) => normalizeSymbolInput(s))
      .filter((s, idx, arr) => s.length > 0 && arr.indexOf(s) === idx)
      .slice(0, 12);
  }
  if (typeof params.sniperScoreMin === 'number' && Number.isFinite(params.sniperScoreMin)) {
    rf.sniperScoreMin = Math.max(6, Math.min(10, Number(params.sniperScoreMin.toFixed(1))));
  }

  const gatheredSamples: LabeledPatternSample[] = [];
  for (const sym of rf.sniperIndices) {
    try {
      const [tickHistRes, candleHistRes, spec] = await Promise.all([
        sendPublicRpc({
          ticks_history: sym,
          adjust_start_time: 1,
          count: 3500,
          end: 'latest',
          style: 'ticks',
        }),
        sendPublicRpc({
          ticks_history: sym,
          adjust_start_time: 1,
          count: 240,
          end: 'latest',
          style: 'candles',
          granularity: 60,
        }),
        fetchDerivContractSpec(sym),
      ]);
      const hist = tickHistRes.history as { prices?: number[]; times?: number[] } | undefined;
      const rawCandles = candleHistRes.candles as
        | Array<{ epoch: number; open: number; high: number; low: number; close: number }>
        | undefined;
      if (hist?.prices && hist?.times && Array.isArray(rawCandles)) {
        const ticks: DerivTickPoint[] = hist.times.map((t, i) => ({
          epoch: Number(t),
          quote: Number(hist.prices![i]),
          symbol: sym,
        }));
        const candles: Candle[] = rawCandles.map((c) => ({
          time: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
          volume: 0,
        }));
        const samples = buildCausalSamplesFromHistory({
          symbol: sym,
          ticks,
          candles,
          contractSpec: spec,
        });
        gatheredSamples.push(...samples);
      }
    } catch {
      // skip single symbol fetch failure and keep validating remaining indices
    }
  }

  if (gatheredSamples.length > 0) {
    rf.historicalSamples = gatheredSamples;
  }

  rf.perfectPattern = optimizeAndValidateModels({
    operatorPatterns: rf.operatorPatterns,
    historicalSamples: rf.historicalSamples,
    sniperIndices: rf.sniperIndices,
    sniperScoreMin: rf.sniperScoreMin,
    strategyMode: rf.strategyMode,
    learningEvents: rf.perfectPattern.learningEvents,
  });

  rf.statusMessage =
    rf.perfectPattern.classification === 'PERFECT'
      ? `LOXUS PERFECT PATTERN: 100% no teste independente (${rf.perfectPattern.testCount} operações · 0 perdas).`
      : `Validação Out-of-Sample concluída (${rf.perfectPattern.testAccuracyPct}% em ${rf.perfectPattern.testCount} ops · ${rf.perfectPattern.testLosses} perdas).`;

  broadcastRiseFallState(params.userId);
  return rf.perfectPattern;
}

export function hydrateStrategyHunterRuns(
  userId: string,
  runs: StrategyHunterRunSummary[]
): StrategyHunterState {
  const rf = getOrCreateRiseFallSession(userId);
  const byId = new Map<string, StrategyHunterRunSummary>();
  for (const r of runs) {
    if (r && r.userId === userId && r.id) byId.set(r.id, r);
  }
  for (const existing of rf.strategyHunter.testHistory) {
    if (existing?.id && !byId.has(existing.id)) {
      byId.set(existing.id, existing);
    }
  }
  rf.strategyHunter = {
    ...rf.strategyHunter,
    testHistory: Array.from(byId.values())
      .sort((a, b) => b.optimizedAt.localeCompare(a.optimizedAt))
      .slice(0, 30),
  };
  return rf.strategyHunter;
}

export async function runStrategyHunterCycle(params: {
  userId: string;
  payoutAssumptionPct?: number;
  minSampleThreshold?: number;
  targetWinRatePct?: number;
}): Promise<{
  strategyHunter: StrategyHunterState;
  latestRun: StrategyHunterRunSummary | null;
}> {
  const rf = getOrCreateRiseFallSession(params.userId);
  const targetWinRatePct = Math.max(70, Math.min(100, params.targetWinRatePct ?? 100));
  rf.strategyHunter = {
    ...rf.strategyHunter,
    runningDiscovery: true,
    enabled: true,
    targetWinRatePct,
  };
  rf.statusMessage =
    'LOXUS STRATEGY HUNTER (META 100%): Coletando 5.000 ticks dos 10 índices sintéticos e buscando combinações com 100% de acerto...';
  broadcastRiseFallState(params.userId);

  try {
    const barsByIndex = new Map<string, CausalHunterBar[]>();
    const settledFetches = await Promise.all(
      STRATEGY_HUNTER_INDICES.map(async (sym) => {
        try {
          const [tickHistRes, candleHistRes] = await Promise.all([
            sendPublicRpc({
              ticks_history: sym,
              adjust_start_time: 1,
              count: 5000,
              end: 'latest',
              style: 'ticks',
            }),
            sendPublicRpc({
              ticks_history: sym,
              adjust_start_time: 1,
              count: 360,
              end: 'latest',
              style: 'candles',
              granularity: 60,
            }),
          ]);
          const hist = tickHistRes.history as { prices?: number[]; times?: number[] } | undefined;
          const rawCandles = candleHistRes.candles as
            | Array<{ epoch: number; open: number; high: number; low: number; close: number }>
            | undefined;
          if (hist?.prices && hist?.times && Array.isArray(rawCandles)) {
            const ticks: DerivTickPoint[] = hist.times.map((t, i) => ({
              epoch: Number(t),
              quote: Number(hist.prices![i]),
              symbol: sym,
            }));
            const candles: Candle[] = rawCandles.map((c) => ({
              time: Number(c.epoch),
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: 0,
            }));
            const bars = buildCausalHunterBars({
              symbol: sym,
              ticks,
              candles,
              stride: 1,
            });
            return { sym, bars };
          }
        } catch {
          // continue remaining indices if one fails temporarily
        }
        return null;
      })
    );

    for (const item of settledFetches) {
      if (item && item.bars.length > 0) {
        barsByIndex.set(item.sym, item.bars);
      }
    }

    if (barsByIndex.size === 0) {
      throw new Error('Não foi possível obter histórico suficiente dos 10 índices sintéticos da Deriv.');
    }

    rf.strategyHunterBarsByIndex = barsByIndex;

    const estQuotePayout =
      rf.quotes.rise?.payoutPct ?? rf.quotes.fall?.payoutPct ?? rf.strategyHunter.payoutAssumptionPct ?? 90;
    const discovered = runStrategyHunterDiscovery({
      userId: params.userId,
      barsByIndex,
      payoutAssumptionPct: params.payoutAssumptionPct ?? estQuotePayout,
      minSampleThreshold: params.minSampleThreshold ?? rf.strategyHunter.minSampleThreshold ?? 15,
      targetWinRatePct,
      previousHistory: rf.strategyHunter.testHistory,
      previousLearningEvents: rf.strategyHunter.learningEvents,
    });

    rf.strategyHunter = discovered;
    const latestRun = discovered.testHistory[0] || null;

    if (discovered.selectedStrategy) {
      rf.statusMessage = discovered.target100Achieved
        ? `STRATEGY HUNTER · META 100% ATINGIDA: ${discovered.selectedStrategy.strategyName} (${discovered.selectedStrategy.testWins}V/0D em ${discovered.selectedStrategy.testTrades} ops · ${discovered.bestIndex}).`
        : `STRATEGY HUNTER: ${discovered.selectedStrategy.strategyName} (${discovered.selectedStrategy.testWinRatePct}% em ${discovered.selectedStrategy.testTrades} ops · Melhor índice ${discovered.bestIndex}).`;
    } else {
      rf.statusMessage = `STRATEGY HUNTER: ${discovered.combinationsTested} combinações testadas sem estratégia acima dos critérios mínimos.`;
    }

    broadcastToUser(params.userId, 'risefall:hunter_run', {
      strategyHunter: rf.strategyHunter,
      runSummary: latestRun,
    });
    broadcastRiseFallState(params.userId);
    return { strategyHunter: rf.strategyHunter, latestRun };
  } catch (err) {
    rf.strategyHunter = {
      ...rf.strategyHunter,
      runningDiscovery: false,
    };
    broadcastRiseFallState(params.userId);
    throw err;
  }
}

export async function fetchRiseFallQuotes(userId: string): Promise<{
  rise: DerivProposalQuote | null;
  fall: DerivProposalQuote | null;
  error: string | null;
}> {
  const rf = getOrCreateRiseFallSession(userId);
  const cred = getStoredDerivCredential(userId);
  const currency = cred?.currency || 'USD';

  const spec = await fetchDerivContractSpec(rf.symbol);
  if (!spec.available) {
    rf.quotes = {
      rise: null,
      fall: null,
      error: `Contratos Rise/Fall indisponíveis para ${rf.symbol} no momento.`,
      lastFetchedAt: Date.now(),
    };
    return { rise: null, fall: null, error: rf.quotes.error };
  }

  const useEquals = rf.allowEquals && spec.supportsAllowEquals;
  const riseCt: RiseFallContractType = useEquals ? 'CALLE' : 'CALL';
  const fallCt: RiseFallContractType = useEquals ? 'PUTE' : 'PUT';
  const unit = spec.allowedUnits.includes(rf.durationUnit) ? rf.durationUnit : spec.allowedUnits[0];
  const limits = spec.unitLimits[unit] || { min: 1, max: 1440 };
  const duration = Math.max(limits.min, Math.min(limits.max, Math.round(rf.duration)));
  const stake = Math.max(0.35, Number(rf.stake.toFixed(2)));

  const buildSymbolField = (useLegacySymbol: boolean) =>
    useLegacySymbol ? { symbol: rf.symbol } : { underlying_symbol: rf.symbol };

  try {
    const queryProposal = (ct: RiseFallContractType) => {
      if (cred) {
        return sendAuthRpc(userId, {
          proposal: 1,
          amount: stake,
          basis: 'stake',
          contract_type: ct,
          currency,
          duration,
          duration_unit: unit,
          ...buildSymbolField(cred.mode === 'legacy_v3'),
        });
      }
      return sendPublicRpc({
        proposal: 1,
        amount: stake,
        basis: 'stake',
        contract_type: ct,
        currency,
        duration,
        duration_unit: unit,
        underlying_symbol: rf.symbol,
      });
    };

    const [riseRes, fallRes] = await Promise.all([
      queryProposal(riseCt),
      queryProposal(fallCt),
    ]);

    const parseProposal = (
      raw: Record<string, unknown>,
      ct: RiseFallContractType,
      dir: 'RISE' | 'FALL'
    ): DerivProposalQuote | null => {
      const p = raw.proposal as
        | {
            id?: string;
            ask_price?: number;
            payout?: number;
            spot?: number;
            spot_time?: number;
            longcode?: string;
          }
        | undefined;
      if (!p?.id) return null;
      const askPrice = Number(p.ask_price ?? stake);
      const payout = Number(p.payout ?? 0);
      const payoutPct = askPrice > 0 ? Number((((payout - askPrice) / askPrice) * 100).toFixed(1)) : 0;
      return {
        id: p.id,
        symbol: rf.symbol,
        contractType: ct,
        direction: dir,
        allowEquals: useEquals,
        stake,
        askPrice,
        payout,
        payoutPct,
        spot: Number(p.spot ?? 0),
        spotTime: Number(p.spot_time ?? Math.floor(Date.now() / 1000)),
        duration,
        durationUnit: unit,
        currency,
        longcode: String(p.longcode || ''),
        fetchedAt: new Date().toISOString(),
      };
    };

    const riseQuote = parseProposal(riseRes, riseCt, 'RISE');
    const fallQuote = parseProposal(fallRes, fallCt, 'FALL');

    rf.quotes = {
      rise: riseQuote,
      fall: fallQuote,
      error: null,
      lastFetchedAt: Date.now(),
    };
    return { rise: riseQuote, fall: fallQuote, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao consultar proposta na Deriv.';
    rf.quotes = { rise: null, fall: null, error: msg, lastFetchedAt: Date.now() };
    return { rise: null, fall: null, error: msg };
  }
}

export async function buildRiseFallSessionState(userId: string): Promise<RiseFallSessionState> {
  const rf = getOrCreateRiseFallSession(userId);
  ensureMonitoredIndicesSubscribed(rf);
  if (getStoredDerivCredential(userId)) {
    void ensureUserAuthWs(userId).catch(() => undefined);
  }
  const [activeSymbols, contractSpec, stream] = await Promise.all([
    fetchDerivActiveSymbols(),
    fetchDerivContractSpec(rf.symbol),
    subscribePublicSymbol(rf.symbol),
  ]);

  if (contractSpec.available && Date.now() - rf.quotes.lastFetchedAt > 15000) {
    await fetchRiseFallQuotes(userId).catch(() => undefined);
  }

  const feedLive =
    publicWsConnected &&
    stream.ticks.length > 0 &&
    stream.lastTickAtMs > 0 &&
    Date.now() - stream.lastTickAtMs < 30000;

  const botCfg = loadRiseFallBotConfig();
  const estPayout =
    rf.quotes.rise?.payoutPct ?? rf.quotes.fall?.payoutPct ?? null;

  if (!rf.analysis) {
    rf.analysis = analyzeRiseFallMarket({
      symbol: rf.symbol,
      ticks: stream.ticks,
      candles: stream.candles,
      contractSpec,
      allowEquals: rf.allowEquals,
      minConfidence: rf.minConfidence,
      estimatedPayoutPct: estPayout,
      adaptiveStats: serializeAdaptiveStats(rf),
      wsConnected: publicWsConnected,
      feedLive,
    });
  }

  const nextStakeSuggested = rf.recoveryEnabled
    ? computeRecoveryStake({
        baseStake: rf.stake,
        accumulatedLosses: rf.recoveryLossesAccumulated,
        depth: rf.recoveryDepth,
        maxDepth: botCfg.recovery.maxDepth,
        payoutPct: estPayout ?? 90,
        multiplier: botCfg.recovery.multiplier,
      }).stake
    : rf.stake;

  return {
    symbol: rf.symbol,
    mode: rf.mode,
    strategyMode: rf.strategyMode,
    autoAuthorized: rf.autoAuthorized,
    autoRunning: rf.autoRunning,
    autoSelectAsset: rf.autoSelectAsset,
    duration: rf.duration,
    durationUnit: rf.durationUnit,
    stake: rf.stake,
    allowEquals: rf.allowEquals && contractSpec.supportsAllowEquals,
    minConfidence: rf.minConfidence,
    recoveryEnabled: rf.recoveryEnabled,
    recoveryDepth: rf.recoveryDepth,
    recoveryMaxDepth: botCfg.recovery.maxDepth,
    nextStakeSuggested,
    sessionLosses: rf.sessionLosses,
    maxSessionLosses: botCfg.circuitBreaker.maxSessionLosses,
    circuitBreakerTripped: rf.circuitBreakerTripped,
    wsConnected: publicWsConnected,
    feedLive,
    lastTickEpoch: stream.ticks[stream.ticks.length - 1]?.epoch ?? null,
    statusMessage: rf.statusMessage,
    activeSymbols,
    contractSpec,
    ticks: stream.ticks,
    candles: stream.candles,
    quotes: {
      rise: rf.quotes.rise,
      fall: rf.quotes.fall,
      error: rf.quotes.error,
    },
    analysis: rf.analysis,
    openContracts: Array.from(rf.openContracts.values()),
    markers: rf.markers,
    adaptiveStats: serializeAdaptiveStats(rf),
    signalLogs: rf.signalLogs,
    perfectPattern: rf.perfectPattern,
    strategyHunter: rf.strategyHunter,
  };
}

export function broadcastRiseFallState(userId: string) {
  const rf = riseFallSessions.get(userId);
  if (!rf) return;
  const botCfg = loadRiseFallBotConfig();
  const stream = getOrCreateSymbolStream(rf.symbol);
  const feedLive =
    publicWsConnected &&
    stream.ticks.length > 0 &&
    stream.lastTickAtMs > 0 &&
    Date.now() - stream.lastTickAtMs < 30000;
  const estPayout =
    rf.quotes.rise?.payoutPct ?? rf.quotes.fall?.payoutPct ?? null;
  const nextStakeSuggested = rf.recoveryEnabled
    ? computeRecoveryStake({
        baseStake: rf.stake,
        accumulatedLosses: rf.recoveryLossesAccumulated,
        depth: rf.recoveryDepth,
        maxDepth: botCfg.recovery.maxDepth,
        payoutPct: estPayout ?? 90,
        multiplier: botCfg.recovery.multiplier,
      }).stake
    : rf.stake;

  broadcastToUser(userId, 'risefall:status', {
    symbol: rf.symbol,
    mode: rf.mode,
    strategyMode: rf.strategyMode,
    autoAuthorized: rf.autoAuthorized,
    autoRunning: rf.autoRunning,
    autoSelectAsset: rf.autoSelectAsset,
    duration: rf.duration,
    durationUnit: rf.durationUnit,
    stake: rf.stake,
    allowEquals: rf.allowEquals,
    minConfidence: rf.minConfidence,
    recoveryEnabled: rf.recoveryEnabled,
    recoveryDepth: rf.recoveryDepth,
    recoveryMaxDepth: botCfg.recovery.maxDepth,
    nextStakeSuggested,
    sessionLosses: rf.sessionLosses,
    maxSessionLosses: botCfg.circuitBreaker.maxSessionLosses,
    circuitBreakerTripped: rf.circuitBreakerTripped,
    wsConnected: publicWsConnected,
    feedLive,
    statusMessage: rf.statusMessage,
    analysis: rf.analysis,
    quotes: {
      rise: rf.quotes.rise,
      fall: rf.quotes.fall,
      error: rf.quotes.error,
    },
    openContracts: Array.from(rf.openContracts.values()),
    markers: rf.markers,
    adaptiveStats: serializeAdaptiveStats(rf),
    signalLogs: rf.signalLogs,
    perfectPattern: rf.perfectPattern,
    strategyHunter: rf.strategyHunter,
  });
}

async function evaluateRiseFallCycle(userId: string) {
  const rf = getOrCreateRiseFallSession(userId);
  if (rf.evaluatingCycle) {
    rf.pendingCycleEval = true;
    return;
  }
  rf.evaluatingCycle = true;
  try {
    const botCfg = loadRiseFallBotConfig();
    ensureMonitoredIndicesSubscribed(rf);

    const stream = getOrCreateSymbolStream(rf.symbol);
    const spec = await fetchDerivContractSpec(rf.symbol);
  const feedLive =
    publicWsConnected &&
    stream.ticks.length > 0 &&
    stream.lastTickAtMs > 0 &&
    Date.now() - stream.lastTickAtMs < 30000;
  const estPayout =
    rf.quotes.rise?.payoutPct ?? rf.quotes.fall?.payoutPct ?? null;

  const evaluateSingleSymbol = (
    sym: string,
    symStream: SymbolStreamState,
    symSpec: DerivContractSpec,
    symLive: boolean
  ): {
    symbol: string;
    analysis: RiseFallAnalysisSnapshot;
    rankScore: number;
    hunterEval: StrategyHunterLiveEval | null;
    patternEval: ReturnType<typeof evaluateHumanOrSniperPattern> | null;
  } => {
    if (rf.strategyMode === 'strategy_hunter') {
      const h = evaluateStrategyHunterOnLiveSymbol({
        symbol: sym,
        ticks: symStream.ticks,
        candles: symStream.candles,
        contractSpec: symSpec,
        allowEquals: rf.allowEquals,
        estimatedPayoutPct: estPayout,
        adaptiveStats: serializeAdaptiveStats(rf),
        wsConnected: publicWsConnected,
        feedLive: symLive,
        hunterState: rf.strategyHunter,
      });
      const rankScore =
        h.direction !== 'NO_ENTRY'
          ? h.validatedWinRatePct * 2 + h.confidencePct
          : h.validatedWinRatePct * 0.1;
      return { symbol: sym, analysis: h.analysis, rankScore, hunterEval: h, patternEval: null };
    }
    if (rf.strategyMode === 'human_pattern' || rf.strategyMode === 'sniper_extreme') {
      const p = evaluateHumanOrSniperPattern({
        symbol: sym,
        ticks: symStream.ticks,
        candles: symStream.candles,
        contractSpec: symSpec,
        allowEquals: rf.allowEquals,
        estimatedPayoutPct: estPayout,
        adaptiveStats: serializeAdaptiveStats(rf),
        wsConnected: publicWsConnected,
        feedLive: symLive,
        strategyMode: rf.strategyMode,
        sniperScoreMin: rf.sniperScoreMin,
        modelsByIndex: rf.perfectPattern.modelsByIndex,
        operatorPatterns: rf.operatorPatterns,
      });
      return { symbol: sym, analysis: p.analysis, rankScore: p.compositeRank, hunterEval: null, patternEval: p };
    }
    const std = analyzeRiseFallMarket({
      symbol: sym,
      ticks: symStream.ticks,
      candles: symStream.candles,
      contractSpec: symSpec,
      allowEquals: rf.allowEquals,
      minConfidence: rf.minConfidence,
      estimatedPayoutPct: estPayout,
      adaptiveStats: serializeAdaptiveStats(rf),
      wsConnected: publicWsConnected,
      feedLive: symLive,
    });
    const rankScore = std.decision !== 'NO_ENTRY' ? std.confidence + std.score0to10 * 5 : std.score0to10;
    return { symbol: sym, analysis: std, rankScore, hunterEval: null, patternEval: null };
  };

  let chosen = evaluateSingleSymbol(rf.symbol, stream, spec, feedLive);

  // Multi-index scanning when autoSelectAsset or advanced strategy mode is active
  if ((rf.autoSelectAsset || rf.strategyMode !== 'standard') && !rf.executingLock && rf.openContracts.size === 0) {
    const scanList =
      rf.strategyMode === 'strategy_hunter' ? STRATEGY_HUNTER_INDICES : rf.sniperIndices;
    let bestActionable: typeof chosen | null =
      chosen.analysis.decision !== 'NO_ENTRY' ? chosen : null;

    for (const sym of scanList) {
      if (sym === rf.symbol) continue;
      const candStream = symbolStreams.get(sym);
      if (
        !candStream ||
        candStream.ticks.length < 20 ||
        candStream.candles.length < 52 ||
        Date.now() - candStream.lastTickAtMs >= 30000
      ) {
        continue;
      }
      const candSpec = cachedContractSpecs.get(sym)?.data;
      if (!candSpec || !candSpec.available) continue;
      const candEval = evaluateSingleSymbol(sym, candStream, candSpec, true);
      if (candEval.analysis.decision !== 'NO_ENTRY') {
        if (!bestActionable || candEval.rankScore > bestActionable.rankScore) {
          bestActionable = candEval;
        }
      }
    }

    if (bestActionable && bestActionable.symbol !== rf.symbol && rf.autoSelectAsset) {
      rf.symbol = bestActionable.symbol;
      rf.quotes = { rise: null, fall: null, error: null, lastFetchedAt: 0 };
      rf.markers = [];
      chosen = bestActionable;
    } else if (bestActionable && bestActionable.symbol !== rf.symbol) {
      // Keep user's selected chart, but surface best opportunity in mode summary
      if (bestActionable.hunterEval) {
        chosen.hunterEval = bestActionable.hunterEval;
      }
      if (bestActionable.patternEval) {
        chosen.patternEval = bestActionable.patternEval;
      }
    }
  }

  const analysis = chosen.analysis;
  const hunterEval = chosen.hunterEval;
  const patternEval = chosen.patternEval;

  if (rf.strategyMode === 'strategy_hunter' && hunterEval) {
    rf.strategyHunter = {
      ...rf.strategyHunter,
      enabled: true,
      lastSniperCandidate: {
        symbol: hunterEval.symbol,
        strategyId: hunterEval.strategyId,
        strategyName: hunterEval.strategyName,
        direction: hunterEval.direction,
        confidencePct: hunterEval.confidencePct,
        reason: hunterEval.reason,
      },
    };
  } else if ((rf.strategyMode === 'human_pattern' || rf.strategyMode === 'sniper_extreme') && patternEval) {
    rf.perfectPattern = {
      ...rf.perfectPattern,
      strategyMode: rf.strategyMode,
      sniperScoreMin: rf.sniperScoreMin,
      sniperIndices: rf.sniperIndices,
      lastMatchSummary: {
        symbol: patternEval.symbol,
        direction: patternEval.direction,
        winSimilarity: patternEval.winSimilarity,
        lossSimilarity: patternEval.lossSimilarity,
        patternConfirmed: patternEval.patternConfirmed,
        reason: patternEval.reason,
      },
    };
  }

  // Preserve visual stage if order is actively open or executing
  if (rf.executingLock) {
    analysis.aiStage = 'waiting_execution';
  } else if (rf.openContracts.size > 0) {
    analysis.aiStage = 'executed';
  }

  rf.analysis = analysis;

  // Record non-spammy signal marker when signal passes configured rigor
  if (analysis.decision !== 'NO_ENTRY' && analysis.confidence >= rf.minConfidence) {
    const lastMarker = rf.markers[rf.markers.length - 1];
    const epochNow = Math.floor(Date.now() / 1000);
    if (!lastMarker || epochNow - lastMarker.epoch >= 12 || lastMarker.direction !== analysis.decision) {
      rf.markers.push({
        id: `m_sig_${epochNow}_${analysis.decision}`,
        epoch: analysis.lastTickEpoch || epochNow,
        price: analysis.price,
        stage: 'signal',
        direction: analysis.decision,
        label: `Sinal ${analysis.decision} (${analysis.confidence}%)`,
      });
      if (rf.markers.length > 40) {
        rf.markers.splice(0, rf.markers.length - 40);
      }
    }
  }

  // Record structured signal audit log once per closed candle or on actionable entry
  const activeStream = getOrCreateSymbolStream(rf.symbol);
  const latestClosedEpoch = activeStream.candles[activeStream.candles.length - 2]?.time ?? 0;
  if (
    (latestClosedEpoch > rf.lastLoggedCandleEpoch || analysis.decision !== 'NO_ENTRY') &&
    rf.signalLogs[0]?.score0to10 !== analysis.score0to10
  ) {
    if (latestClosedEpoch > rf.lastLoggedCandleEpoch) {
      rf.lastLoggedCandleEpoch = latestClosedEpoch;
    }
    rf.signalLogs.unshift({
      id: analysis.id,
      timestamp: analysis.detectedAt,
      symbol: rf.symbol,
      decision: analysis.decision,
      score0to10: analysis.score0to10,
      minScore: analysis.minScore,
      approvedFilters: analysis.approvedFilters,
      vetoedFilters: analysis.vetoedFilters,
      discardReason: analysis.discardReason,
      adx14: analysis.indicatorsSummary.adx14,
      atrRatio: analysis.indicatorsSummary.atrRatio,
      payoutPctEst: estPayout,
    });
    if (rf.signalLogs.length > botCfg.logging.maxSignalLogs) {
      rf.signalLogs.length = botCfg.logging.maxSignalLogs;
    }
  }

  const activeFeedLive =
    publicWsConnected &&
    activeStream.ticks.length > 0 &&
    activeStream.lastTickAtMs > 0 &&
    Date.now() - activeStream.lastTickAtMs < 30000;

  broadcastToUser(userId, 'risefall:analysis', {
    symbol: rf.symbol,
    strategyMode: rf.strategyMode,
    analysis,
    markers: rf.markers,
    feedLive: activeFeedLive,
    wsConnected: publicWsConnected,
    signalLogs: rf.signalLogs,
    perfectPattern: rf.perfectPattern,
    strategyHunter: rf.strategyHunter,
  });

  // Refresh live proposal quote every ~7s for connected or public preview
  if (Date.now() - rf.quotes.lastFetchedAt > 7000) {
    rf.quotes.lastFetchedAt = Date.now();
    void fetchRiseFallQuotes(userId).then((q) => {
      broadcastToUser(userId, 'risefall:quotes', q);
    });
  }

  const cooldownMs = Math.max(1200, botCfg.strategy.cooldownSeconds * 1000);
  const sinceLastExecMs = Date.now() - rf.lastExecutionMs;
  const sinceLastSettleMs = rf.lastSettledMs > 0 ? Date.now() - rf.lastSettledMs : cooldownMs;

  // Autonomous entry check respecting RISE, FALL, and NO_ENTRY
  if (
    rf.mode === 'auto' &&
    rf.autoRunning &&
    rf.autoAuthorized &&
    !rf.circuitBreakerTripped &&
    activeFeedLive &&
    !rf.executingLock &&
    sinceLastExecMs >= cooldownMs &&
    sinceLastSettleMs >= Math.min(1500, cooldownMs) &&
    rf.openContracts.size === 0 &&
    analysis.decision !== 'NO_ENTRY' &&
    (rf.strategyMode !== 'standard' || analysis.confidence >= rf.minConfidence)
  ) {
    await executeRiseFallTrade({
      userId,
      direction: analysis.decision,
      sourceMode: 'auto',
      durationOverride: analysis.recommendedDuration,
      unitOverride: analysis.recommendedUnit,
      reasonOverride: analysis.explanation,
      indicatorsSummary: analysis.indicatorsUsed.join(', '),
      confidence: analysis.confidence,
    });
  }
  } finally {
    rf.evaluatingCycle = false;
    if (rf.pendingCycleEval) {
      rf.pendingCycleEval = false;
      queueMicrotask(() => void evaluateRiseFallCycle(userId));
    }
  }
}

export async function updateRiseFallSettings(
  userId: string,
  patch: {
    symbol?: string;
    mode?: RiseFallMode;
    autoAuthorized?: boolean;
    autoSelectAsset?: boolean;
    duration?: number;
    durationUnit?: RiseFallDurationUnit;
    stake?: number;
    allowEquals?: boolean;
    minConfidence?: number;
    recoveryEnabled?: boolean;
    resetCircuitBreaker?: boolean;
    strategyMode?: RiseFallStrategyMode;
    sniperScoreMin?: number;
    sniperIndices?: string[];
  }
): Promise<RiseFallSessionState> {
  const rf = getOrCreateRiseFallSession(userId);
  let symbolChanged = false;

  if (typeof patch.symbol === 'string' && patch.symbol.trim()) {
    const nextSym = normalizeSymbolInput(patch.symbol);
    if (nextSym !== rf.symbol) {
      symbolChanged = true;
      rf.symbol = nextSym;
      rf.analysis = null;
      rf.quotes = { rise: null, fall: null, error: null, lastFetchedAt: 0 };
      rf.markers = [];
    }
  }

  const spec = await fetchDerivContractSpec(rf.symbol);

  if (patch.mode === 'analysis' || patch.mode === 'manual' || patch.mode === 'auto') {
    rf.mode = patch.mode;
    if (patch.mode !== 'auto' && rf.autoRunning) {
      rf.autoRunning = false;
      if (rf.autoTimer) {
        clearInterval(rf.autoTimer);
        rf.autoTimer = undefined;
      }
    }
  }

  if (
    patch.strategyMode === 'standard' ||
    patch.strategyMode === 'human_pattern' ||
    patch.strategyMode === 'sniper_extreme' ||
    patch.strategyMode === 'strategy_hunter'
  ) {
    rf.strategyMode = patch.strategyMode;
    rf.perfectPattern = { ...rf.perfectPattern, strategyMode: patch.strategyMode };
    rf.strategyHunter = {
      ...rf.strategyHunter,
      enabled: patch.strategyMode === 'strategy_hunter',
    };
    if (patch.strategyMode !== 'standard' && spec.allowedUnits.includes('t')) {
      rf.durationUnit = 't';
      rf.duration = 5;
      rf.statusMessage =
        patch.strategyMode === 'strategy_hunter'
          ? 'MODO STRATEGY HUNTER ativado (5 ticks · 10 índices sintéticos Deriv · seleção automática da melhor estratégia validada).'
          : patch.strategyMode === 'sniper_extreme'
            ? `SNIPER EXTREME ativado (5 ticks · ${rf.sniperIndices.length} índices · Score mín. ${rf.sniperScoreMin}/10).`
            : 'Modo HUMAN PATTERN ativado (5 ticks · reprodução dos padrões vencedores do operador).';
    } else if (patch.strategyMode === 'standard') {
      rf.statusMessage = `Modo Padrão ativado (confluência mínima ${rf.minConfidence}%).`;
    }
  }

  if (typeof patch.sniperScoreMin === 'number' && Number.isFinite(patch.sniperScoreMin)) {
    const nextScore = Math.max(6, Math.min(10, Number(patch.sniperScoreMin.toFixed(1))));
    rf.sniperScoreMin = nextScore;
    rf.perfectPattern = { ...rf.perfectPattern, sniperScoreMin: nextScore };
  }

  if (Array.isArray(patch.sniperIndices) && patch.sniperIndices.length > 0) {
    const nextIndices = patch.sniperIndices
      .map((s) => normalizeSymbolInput(s))
      .filter((s, i, arr) => s.length > 0 && arr.indexOf(s) === i)
      .slice(0, 12);
    if (nextIndices.length > 0) {
      rf.sniperIndices = nextIndices;
      rf.perfectPattern = { ...rf.perfectPattern, sniperIndices: nextIndices };
    }
  }

  if (typeof patch.autoAuthorized === 'boolean') {
    rf.autoAuthorized = patch.autoAuthorized;
    if (!patch.autoAuthorized && rf.autoRunning) {
      rf.autoRunning = false;
      if (rf.autoTimer) {
        clearInterval(rf.autoTimer);
        rf.autoTimer = undefined;
      }
    }
  }

  if (typeof patch.autoSelectAsset === 'boolean') {
    rf.autoSelectAsset = patch.autoSelectAsset;
  }

  if (typeof patch.recoveryEnabled === 'boolean') {
    rf.recoveryEnabled = patch.recoveryEnabled;
    if (!patch.recoveryEnabled) {
      rf.recoveryDepth = 0;
      rf.recoveryLossesAccumulated = 0;
    }
  }

  if (patch.resetCircuitBreaker) {
    rf.circuitBreakerTripped = false;
    rf.sessionLosses = 0;
    rf.recoveryDepth = 0;
    rf.recoveryLossesAccumulated = 0;
    rf.statusMessage = 'Circuit Breaker da sessão reiniciado pelo usuário.';
  }

  if (patch.durationUnit && spec.allowedUnits.includes(patch.durationUnit)) {
    rf.durationUnit = patch.durationUnit;
  } else if (!spec.allowedUnits.includes(rf.durationUnit)) {
    rf.durationUnit = spec.allowedUnits[0] || 'm';
  }

  const limits = spec.unitLimits[rf.durationUnit] || { min: 1, max: 1440 };
  if (typeof patch.duration === 'number' && Number.isFinite(patch.duration)) {
    rf.duration = Math.max(limits.min, Math.min(limits.max, Math.round(patch.duration)));
  } else {
    rf.duration = Math.max(limits.min, Math.min(limits.max, rf.duration));
  }

  if (typeof patch.stake === 'number' && Number.isFinite(patch.stake)) {
    rf.stake = Math.max(0.35, Number(patch.stake.toFixed(2)));
  }

  if (typeof patch.allowEquals === 'boolean') {
    rf.allowEquals = patch.allowEquals && spec.supportsAllowEquals;
  } else {
    rf.allowEquals = rf.allowEquals && spec.supportsAllowEquals;
  }

  if (typeof patch.minConfidence === 'number' && Number.isFinite(patch.minConfidence)) {
    const nextMinConf = Math.max(60, Math.min(95, Math.round(patch.minConfidence)));
    if (nextMinConf !== rf.minConfidence) {
      rf.minConfidence = nextMinConf;
      const profileName =
        nextMinConf >= 90
          ? 'Sniper'
          : nextMinConf >= 80
            ? 'Seletivo'
            : nextMinConf >= 70
              ? 'Equilibrado'
              : 'Frequente';
      rf.statusMessage = `Estratégia alterada para ${profileName} (confluência mínima ${nextMinConf}%).`;
    }
  }

  ensureMonitoredIndicesSubscribed(rf);
  if (symbolChanged) {
    await subscribePublicSymbol(rf.symbol);
  } else {
    void subscribePublicSymbol(rf.symbol).catch(() => undefined);
  }

  await evaluateRiseFallCycle(userId);
  void fetchRiseFallQuotes(userId)
    .then((q) => {
      broadcastToUser(userId, 'risefall:quotes', q);
    })
    .catch(() => undefined);
  broadcastRiseFallState(userId);
  return buildRiseFallSessionState(userId);
}

export async function executeRiseFallTrade(params: {
  userId: string;
  direction: 'RISE' | 'FALL';
  sourceMode: RiseFallMode;
  durationOverride?: number;
  unitOverride?: RiseFallDurationUnit;
  reasonOverride?: string;
  indicatorsSummary?: string;
  confidence?: number;
}): Promise<{
  executed: boolean;
  operation?: RiseFallOperationRecord;
  mirroredOperation?: TradeOperation;
  error?: string;
}> {
  const { userId, direction, sourceMode } = params;
  const rf = getOrCreateRiseFallSession(userId);
  const cred = getStoredDerivCredential(userId);

  if (!cred || !cred.scopes.includes('trade')) {
    return {
      executed: false,
      error: 'Conecte sua conta Deriv com permissão Trade para executar operações Rise/Fall.',
    };
  }

  if (rf.executingLock) {
    return {
      executed: false,
      error: 'Já existe uma operação em validação. Aguarde a confirmação para evitar duplicidade.',
    };
  }

  const stream = getOrCreateSymbolStream(rf.symbol);
  const feedAgeMs = Date.now() - stream.lastTickAtMs;
  const effectiveUnit = params.unitOverride ?? rf.durationUnit;
  const maxFeedAgeMs = effectiveUnit === 'm' ? 15000 : 8000;
  if (!publicWsConnected || stream.ticks.length === 0 || stream.lastTickAtMs === 0 || feedAgeMs > maxFeedAgeMs) {
    return {
      executed: false,
      error: `Feed de preços da Deriv desconectado ou desatualizado (${Math.round(feedAgeMs / 1000)}s). Entrada bloqueada por segurança.`,
    };
  }

  const spec = await fetchDerivContractSpec(rf.symbol);
  if (!spec.available) {
    return { executed: false, error: `Mercado Rise/Fall fechado para ${rf.symbol}.` };
  }

  const execSession = getOrCreateSession(userId);
  syncSessionConnection(execSession);
  const botCfg = loadRiseFallBotConfig();

  if (rf.circuitBreakerTripped) {
    return {
      executed: false,
      error: `Circuit Breaker ativo (${rf.sessionLosses}/${botCfg.circuitBreaker.maxSessionLosses} perdas na sessão). Reinicie a sessão antes de operar.`,
    };
  }

  const estQuotePayoutPct =
    (direction === 'RISE' ? rf.quotes.rise?.payoutPct : rf.quotes.fall?.payoutPct) ?? 90;
  const recoveryCalc =
    sourceMode === 'auto' && rf.recoveryEnabled && rf.recoveryDepth > 0
      ? computeRecoveryStake({
          baseStake: rf.stake,
          accumulatedLosses: rf.recoveryLossesAccumulated,
          depth: rf.recoveryDepth,
          maxDepth: botCfg.recovery.maxDepth,
          payoutPct: estQuotePayoutPct,
          multiplier: botCfg.recovery.multiplier,
        })
      : { stake: Math.max(0.35, Number(rf.stake.toFixed(2))), effectiveDepth: 0, resetTriggered: false };

  const stake = recoveryCalc.stake;
  const unit =
    params.unitOverride && spec.allowedUnits.includes(params.unitOverride)
      ? params.unitOverride
      : spec.allowedUnits.includes(rf.durationUnit)
        ? rf.durationUnit
        : spec.allowedUnits[0];
  const limits = spec.unitLimits[unit] || { min: 1, max: 1440 };
  const duration = Math.max(
    limits.min,
    Math.min(limits.max, Math.round(params.durationOverride ?? rf.duration))
  );

  const epochWindow = Math.floor(Date.now() / 1500);
  const idempotencyKey = `rf_${rf.symbol.replace(/[^a-zA-Z0-9]/g, '')}_${direction}_${epochWindow}`;

  const riskConfig = {
    ...execSession.config,
    entryAmount: stake,
  };
  const risk = evaluateRiskLimits({
    config: riskConfig,
    operations: execSession.operations,
    authorizedBalance: cred.balance,
    idempotencyKey,
  });

  if (!risk.allowed) {
    if (risk.mustPause && rf.autoRunning) {
      rf.autoRunning = false;
      rf.statusMessage = risk.reason || 'Operação bloqueada pelos limites de risco.';
      if (rf.autoTimer) {
        clearInterval(rf.autoTimer);
        rf.autoTimer = undefined;
      }
      broadcastRiseFallState(userId);
    }
    return { executed: false, error: risk.reason || 'Bloqueado pelo gerenciamento de risco.' };
  }

  if (rf.openContracts.size >= Math.max(1, execSession.config.maxConcurrentExposure || 1)) {
    return {
      executed: false,
      error: `Limite de exposição simultânea (${execSession.config.maxConcurrentExposure}) atingido.`,
    };
  }

  const useEquals = rf.allowEquals && spec.supportsAllowEquals;
  const contractType: RiseFallContractType =
    direction === 'RISE' ? (useEquals ? 'CALLE' : 'CALL') : useEquals ? 'PUTE' : 'PUT';

  rf.executingLock = true;
  rf.statusMessage = `Solicitando cotação atualizada (${contractType} · ${duration}${unit}) na Deriv...`;
  if (rf.analysis) rf.analysis.aiStage = 'waiting_execution';

  try {
    const proposalRes = await sendAuthRpc(userId, {
      proposal: 1,
      amount: stake,
      basis: 'stake',
      contract_type: contractType,
      currency: cred.currency,
      duration,
      duration_unit: unit,
      ...(cred.mode === 'options_v1'
        ? { underlying_symbol: rf.symbol }
        : { symbol: rf.symbol }),
    });

    const p = proposalRes.proposal as
      | { id?: string; ask_price?: number; payout?: number; spot?: number; longcode?: string }
      | undefined;
    if (!p?.id) {
      return { executed: false, error: 'Deriv não retornou proposta válida para este contrato.' };
    }

    const askPrice = Number(p.ask_price ?? stake);
    const payout = Number(p.payout ?? 0);
    const proposalSpot = Number(p.spot ?? stream.ticks[stream.ticks.length - 1]?.quote ?? 0);
    const actualPayoutPct = askPrice > 0 ? ((payout - askPrice) / askPrice) * 100 : 0;

    if (askPrice > stake * 1.05 || payout <= 0) {
      return {
        executed: false,
        error: `Cotação fora dos parâmetros esperados (preço ${askPrice}, payout ${payout}).`,
      };
    }

    const minReqPayout = Math.max(0, botCfg.volatilityAndPayoutFilter.minPayoutPct ?? 0);
    if (actualPayoutPct <= 0 || (minReqPayout > 0 && actualPayoutPct < minReqPayout)) {
      return {
        executed: false,
        error:
          minReqPayout > 0
            ? `Payout real (+${actualPayoutPct.toFixed(1)}%) abaixo do mínimo configurado (+${minReqPayout}%).`
            : `Payout real inválido (+${actualPayoutPct.toFixed(1)}%).`,
      };
    }

    const buyRes = await sendAuthRpc(userId, {
      buy: p.id,
      price: askPrice,
    });

    const buy = buyRes.buy as
      | {
          contract_id?: number;
          buy_price?: number;
          payout?: number;
          balance_after?: number;
          longcode?: string;
        }
      | undefined;

    if (!buy?.contract_id) {
      return { executed: false, error: 'A Deriv não confirmou a compra do contrato.' };
    }

    const contractId = String(buy.contract_id);
    const buyPrice = Number(buy.buy_price ?? askPrice);
    const confirmedPayout = Number(buy.payout ?? payout);
    if (typeof buy.balance_after === 'number') {
      updateStoredDerivBalance(userId, buy.balance_after);
    }

    rf.lastExecutionMs = Date.now();
    const nowIso = new Date().toISOString();
    const opId = `rf_${Date.now()}_${contractId}`;

    const rfOp: RiseFallOperationRecord = {
      id: opId,
      userId,
      idempotencyKey,
      asset: rf.symbol,
      contractType,
      direction,
      allowEquals: useEquals,
      duration,
      durationUnit: unit,
      stake: buyPrice,
      payout: confirmedPayout,
      entrySpot: proposalSpot,
      exitSpot: 0,
      result: 'pending',
      pnl: 0,
      orderStatus: 'confirmed',
      brokerOrderId: contractId,
      mode: sourceMode,
      confidence: params.confidence ?? rf.analysis?.confidence ?? 0,
      indicatorsSummary:
        params.indicatorsSummary ||
        rf.analysis?.indicatorsUsed.join(', ') ||
        'Entrada manual validada na Deriv',
      decisionReason:
        params.reasonOverride ||
        rf.analysis?.explanation ||
        `Ordem manual ${direction} (${contractType}) executada via API oficial da Deriv.`,
      executedAt: nowIso,
      settledAt: '',
    };

    rf.operations = [rfOp, ...rf.operations];

    const openContract: DerivOpenContract = {
      contractId,
      symbol: rf.symbol,
      contractType,
      direction,
      allowEquals: useEquals,
      duration,
      durationUnit: unit,
      buyPrice,
      payout: confirmedPayout,
      entrySpot: proposalSpot,
      currentSpot: proposalSpot,
      profit: 0,
      profitPct: 0,
      tickCount: unit === 't' ? duration : 0,
      currentTick: 0,
      dateStart: Math.floor(Date.now() / 1000),
      dateExpiry: 0,
      isSold: false,
      isValidToSell: false,
      status: 'open',
      longcode: String(buy.longcode || p.longcode || ''),
    };
    rf.openContracts.set(contractId, openContract);

    // Chart executed marker
    rf.markers.push({
      id: `m_exec_${contractId}`,
      epoch: stream.ticks[stream.ticks.length - 1]?.epoch ?? Math.floor(Date.now() / 1000),
      price: proposalSpot,
      stage: 'executed',
      direction,
      label: `${direction} ${duration}${unit} @ ${proposalSpot}`,
    });
    if (rf.markers.length > 40) {
      rf.markers.splice(0, rf.markers.length - 40);
    }

    // Mirror into unified TradeOperation list for global Risk & History consistency
    const mirrored: TradeOperation = {
      id: opId,
      userId,
      idempotencyKey,
      asset: rf.symbol,
      direction: direction === 'RISE' ? 'CALL' : 'PUT',
      amount: buyPrice,
      expirationMinutes: unit === 'm' ? duration : 1,
      decisionReason: `[Rise/Fall ${duration}${unit} ${contractType}] ${rfOp.decisionReason}`.slice(0, 390),
      result: 'pending',
      pnl: 0,
      orderStatus: 'confirmed',
      brokerOrderId: contractId,
      aiModelUsed: sourceMode === 'auto' ? 'loxus-risefall-ai' : 'deriv-dtrader-manual',
      executedAt: nowIso,
    };
    execSession.operations = [mirrored, ...execSession.operations];
    syncSessionConnection(execSession);

    // Subscribe to real-time contract progression on the persistent auth socket
    const authClient = await ensureUserAuthWs(userId);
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

    rf.statusMessage = `Contrato ${contractId} aberto (${rf.symbol} · ${direction} · ${duration}${unit}).`;
    if (rf.analysis) rf.analysis.aiStage = 'executed';

    // Capture exact pre-entry 100-tick + candle + indicators snapshot for LOXUS PERFECT PATTERN learning
    const patternRecord = buildOperatorPatternSnapshot({
      id: `pat_${Date.now()}_${contractId}`,
      userId,
      symbol: rf.symbol,
      direction,
      source:
        sourceMode === 'manual'
          ? 'human'
          : rf.strategyMode === 'sniper_extreme'
            ? 'sniper'
            : 'auto',
      ticks: stream.ticks,
      candles: stream.candles,
      entrySpot: proposalSpot,
      marketContext: `${rfOp.indicatorsSummary} | ${rfOp.decisionReason}`.slice(0, 240),
    });
    rf.operatorPatterns = [patternRecord, ...rf.operatorPatterns].slice(0, 250);
    rf.pendingPatternByContract.set(contractId, patternRecord.id);
    if (rf.strategyMode === 'strategy_hunter') {
      rf.pendingHunterByContract.set(contractId, { symbol: rf.symbol, direction });
    }

    const updatedConn = getDerivIntegrationState(userId);
    broadcastToUser(userId, 'risefall:pattern_captured', {
      pattern: patternRecord,
    });
    broadcastToUser(userId, 'risefall:operation_confirmed', {
      operation: rfOp,
      mirroredOperation: mirrored,
      contract: openContract,
      openContracts: Array.from(rf.openContracts.values()),
      connection: updatedConn,
      markers: rf.markers,
    });

    return { executed: true, operation: rfOp, mirroredOperation: mirrored };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ordem rejeitada pela API da Deriv.';
    rf.statusMessage = msg;
    return { executed: false, error: msg };
  } finally {
    rf.executingLock = false;
  }
}

export async function sellOpenDerivContract(
  userId: string,
  contractId: string
): Promise<{ sold: boolean; price?: number; error?: string }> {
  const numId = Number(contractId);
  if (!Number.isFinite(numId)) {
    return { sold: false, error: 'ID de contrato inválido.' };
  }
  try {
    const res = await sendAuthRpc(userId, { sell: numId, price: 0 });
    const sell = res.sell as { sold_for?: number } | undefined;
    return { sold: true, price: Number(sell?.sold_for ?? 0) };
  } catch (err) {
    return {
      sold: false,
      error: err instanceof Error ? err.message : 'Este contrato não permite venda antecipada agora.',
    };
  }
}

export async function startRiseFallAutomation(userId: string): Promise<RiseFallSessionState> {
  const rf = getOrCreateRiseFallSession(userId);
  const cred = getStoredDerivCredential(userId);
  if (!cred || !cred.scopes.includes('trade')) {
    throw new Error('Conecte sua conta da Deriv com permissão Trade antes de iniciar a automação.');
  }
  if (!rf.autoAuthorized) {
    throw new Error('Marque a autorização expressa do modo automático antes de iniciar.');
  }
  if (rf.circuitBreakerTripped) {
    const botCfg = loadRiseFallBotConfig();
    throw new Error(
      `Circuit Breaker ativo (${rf.sessionLosses}/${botCfg.circuitBreaker.maxSessionLosses} perdas na sessão). Reinicie o Circuit Breaker explicitamente nas configurações antes de retomar a automação.`
    );
  }

  rf.mode = 'auto';
  rf.autoRunning = true;
  rf.statusMessage = 'Automação Rise/Fall ativa · Analisando mercado e fluxo de ticks em alta velocidade.';
  ensureMonitoredIndicesSubscribed(rf);
  await Promise.all([subscribePublicSymbol(rf.symbol), ensureUserAuthWs(userId)]);

  if (rf.autoTimer) clearInterval(rf.autoTimer);
  rf.autoTimer = setInterval(() => {
    void evaluateRiseFallCycle(userId);
  }, 350);

  await evaluateRiseFallCycle(userId);
  broadcastRiseFallState(userId);
  return buildRiseFallSessionState(userId);
}

export function stopRiseFallAutomation(userId: string, reason?: string): RiseFallSessionState | null {
  const rf = getOrCreateRiseFallSession(userId);
  rf.autoRunning = false;
  if (rf.autoTimer) {
    clearInterval(rf.autoTimer);
    rf.autoTimer = undefined;
  }
  rf.statusMessage = reason || 'Automação Rise/Fall interrompida pelo usuário.';
  broadcastRiseFallState(userId);
  return null;
}

export function cleanupRiseFallUserOnDisconnect(userId: string) {
  const rf = riseFallSessions.get(userId);
  if (rf?.autoTimer) {
    clearInterval(rf.autoTimer);
    rf.autoTimer = undefined;
  }
  const client = userAuthClients.get(userId);
  if (client?.pingTimer) clearInterval(client.pingTimer);
  if (client?.reconnectTimer) clearTimeout(client.reconnectTimer);
  if (client?.ws) {
    try {
      client.ws.close();
    } catch {
      // ignore
    }
  }
  userAuthClients.delete(userId);
}
