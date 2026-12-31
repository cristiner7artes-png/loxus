import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { WebSocket } from 'ws';
import type {
  Candle,
  ExnessAssetClass,
  ExnessMarketQuote,
  ExnessMarketSpec,
  ExnessOperation,
  ExnessProviderMode,
  ExnessRuntimeState,
} from '../../src/types/loxus.ts';
import { DERIV_OPTIONS_PUBLIC_WS } from './derivAdapter.ts';
import { getOrCreateSession } from './executionEngine.ts';
import { analyzeCandles } from './technicalAnalysis.ts';
import {
  isGeminiConfigured,
  isXkiroConfigured,
  pickBestFreeXkiroModel,
  runExnessAiChatWithXkiro,
} from './xkiroService.ts';

export const EXNESS_MARKETS: ExnessMarketSpec[] = [
  // Forex Majors & Crosses
  { symbol: 'EURUSD', name: 'Euro vs US Dollar', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'GBPUSD', name: 'British Pound vs US Dollar', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'USDJPY', name: 'US Dollar vs Japanese Yen', assetClass: 'forex', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'AUDUSD', name: 'Australian Dollar vs US Dollar', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'USDCAD', name: 'US Dollar vs Canadian Dollar', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'NZDUSD', name: 'New Zealand Dollar vs US Dollar', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'EURGBP', name: 'Euro vs British Pound', assetClass: 'forex', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'EURJPY', name: 'Euro vs Japanese Yen', assetClass: 'forex', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'GBPJPY', name: 'British Pound vs Japanese Yen', assetClass: 'forex', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },

  // Precious Metals
  { symbol: 'XAUUSD', name: 'Gold vs US Dollar', assetClass: 'metals', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },
  { symbol: 'XAGUSD', name: 'Silver vs US Dollar', assetClass: 'metals', pipSize: 0.001, minLot: 0.01, maxLot: 50, leverage: 2000, available: true },

  // Cryptocurrencies
  { symbol: 'BTCUSD', name: 'Bitcoin vs US Dollar', assetClass: 'crypto', pipSize: 0.1, minLot: 0.01, maxLot: 20, leverage: 400, available: true },
  { symbol: 'ETHUSD', name: 'Ethereum vs US Dollar', assetClass: 'crypto', pipSize: 0.1, minLot: 0.01, maxLot: 20, leverage: 400, available: true },
  { symbol: 'XRPUSD', name: 'Ripple vs US Dollar', assetClass: 'crypto', pipSize: 0.0001, minLot: 0.01, maxLot: 50, leverage: 100, available: true },

  // Global Indices
  { symbol: 'US30', name: 'Wall Street 30 Index', assetClass: 'indices', pipSize: 1.0, minLot: 0.01, maxLot: 50, leverage: 400, available: true },
  { symbol: 'NAS100', name: 'US Tech 100 Index', assetClass: 'indices', pipSize: 1.0, minLot: 0.01, maxLot: 50, leverage: 400, available: true },
  { symbol: 'SPX500', name: 'S&P 500 Index', assetClass: 'indices', pipSize: 0.1, minLot: 0.01, maxLot: 50, leverage: 400, available: true },
  { symbol: 'GER40', name: 'Germany 40 Index', assetClass: 'indices', pipSize: 1.0, minLot: 0.01, maxLot: 50, leverage: 200, available: true },

  // Energies / Commodities
  { symbol: 'XTIUSD', name: 'WTI Crude Oil', assetClass: 'energies', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 200, available: true },
  { symbol: 'XBRUSD', name: 'Brent Crude Oil', assetClass: 'energies', pipSize: 0.01, minLot: 0.01, maxLot: 50, leverage: 200, available: true },
];

const EXNESS_TO_DERIV_WS: Record<string, string> = {
  EURUSD: 'frxEURUSD',
  GBPUSD: 'frxGBPUSD',
  USDJPY: 'frxUSDJPY',
  AUDUSD: 'frxAUDUSD',
  USDCAD: 'frxUSDCAD',
  NZDUSD: 'frxNZDUSD',
  EURGBP: 'frxEURGBP',
  EURJPY: 'frxEURJPY',
  GBPJPY: 'frxGBPJPY',
  XAUUSD: 'frxXAUUSD',
  XAGUSD: 'frxXAGUSD',
  BTCUSD: 'cryBTCUSD',
  ETHUSD: 'cryETHUSD',
  US30: 'OTC_DJI',
  NAS100: 'OTC_NDX',
  SPX500: 'OTC_SPC',
  GER40: 'OTC_GDAXI',
};

const EXNESS_TO_YAHOO: Record<string, string> = {
  XTIUSD: 'CL=F',
  XBRUSD: 'BZ=F',
  XRPUSD: 'XRP-USD',
};

const DEFAULT_METAAPI_BASE = 'https://mt-client-api-v1.london.agiliumtrade.ai';
const DEFAULT_METAAPI_PROVISIONING_BASE =
  'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai';

interface StoredExnessCredentials {
  providerMode: ExnessProviderMode;
  // MetaApi Cloud
  metaApiToken?: string;
  metaApiAccountId?: string;
  metaApiBaseUrl?: string;
  metaApiRegions?: Record<string, string>;
  // Custom HTTPS MT5 Bridge
  bridgeUrl?: string;
  bridgeSecret?: string;
  accountLoginHint?: string;
  serverHint?: string;
  accountType: 'demo' | 'live';
}

const exnessSessions = new Map<string, ExnessRuntimeState>();
const exnessCredentials = new Map<string, StoredExnessCredentials>();
const exnessTimers = new Map<string, NodeJS.Timeout>();
const exnessCycleLocks = new Set<string>();
const quoteCache = new Map<string, { quote: ExnessMarketQuote; atr14: number | null; expiresAt: number }>();

function isValidExnessCandle(c: Candle): boolean {
  return (
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    c.open > 0 &&
    c.high > 0 &&
    c.low > 0 &&
    c.close > 0 &&
    c.high >= c.low &&
    c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close)
  );
}

function getExnessSymbolDigits(symbol: string, assetClass: ExnessAssetClass): number {
  if (symbol.endsWith('JPY')) return 3;
  if (assetClass === 'metals') return symbol === 'XAUUSD' ? 2 : 3;
  if (assetClass === 'crypto') return symbol === 'XRPUSD' ? 4 : 2;
  if (assetClass === 'indices') return symbol === 'SPX500' ? 1 : 2;
  if (assetClass === 'energies') return 2;
  return 5;
}

function getExnessMinSlDistance(market: ExnessMarketSpec, refPrice: number): number {
  if (market.symbol === 'XAUUSD') return Math.max(2.5, refPrice * 0.0015);
  if (market.symbol === 'XAGUSD') return Math.max(0.15, refPrice * 0.003);
  if (market.symbol === 'BTCUSD') return Math.max(150, refPrice * 0.004);
  if (market.symbol === 'ETHUSD') return Math.max(12, refPrice * 0.005);
  if (market.symbol === 'XRPUSD') return Math.max(0.004, refPrice * 0.005);
  if (market.assetClass === 'indices') return Math.max(market.pipSize * 60, refPrice * 0.0025);
  if (market.assetClass === 'energies') return Math.max(0.35, refPrice * 0.005);
  return market.pipSize * 20;
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLoopbackIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function validateOutboundHttpsUrl(
  rawUrl: string,
  allowedDomains?: string[]
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL inválida. Informe uma URL HTTPS completa.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Por segurança, apenas endpoints HTTPS são permitidos.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    net.isIP(host) !== 0
  ) {
    throw new Error('Endereço de host inválido ou privado não permitido.');
  }
  if (allowedDomains && allowedDomains.length > 0) {
    const ok = allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
    if (!ok) {
      throw new Error(`Domínio não permitido. Utilize um domínio oficial (${allowedDomains.join(', ')}).`);
    }
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateOrLoopbackIp(r.address))) {
      throw new Error('O domínio informado resolve para endereço de rede privado/local não permitido.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('não permitido')) throw err;
    throw new Error(`Não foi possível resolver o host "${host}".`);
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

async function fetchDerivPublicCandlesBatch(symbols: string[]): Promise<Map<string, Candle[]>> {
  const result = new Map<string, Candle[]>();
  const derivToExness = new Map<string, string>();
  const reqTargets: string[] = [];

  for (const sym of symbols) {
    const derivSym = EXNESS_TO_DERIV_WS[sym];
    if (derivSym) {
      derivToExness.set(derivSym, sym);
      reqTargets.push(derivSym);
    }
  }
  if (reqTargets.length === 0) return result;

  return new Promise<Map<string, Candle[]>>((resolve) => {
    const ws = new WebSocket(DERIV_OPTIONS_PUBLIC_WS);
    const reqMap = new Map<number, string>();
    let doneCount = 0;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      resolve(result);
    };

    const timer = setTimeout(finish, 7500);

    ws.on('open', () => {
      reqTargets.forEach((derivSym, i) => {
        const reqId = i + 1;
        reqMap.set(reqId, derivSym);
        ws.send(
          JSON.stringify({
            ticks_history: derivSym,
            adjust_start_time: 1,
            count: 60,
            end: 'latest',
            style: 'candles',
            granularity: 60,
            req_id: reqId,
          })
        );
      });
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          req_id?: number;
          candles?: Array<{ epoch: number; open: number; high: number; low: number; close: number }>;
        };
        const derivSym = msg.req_id ? reqMap.get(msg.req_id) : undefined;
        if (derivSym && Array.isArray(msg.candles) && msg.candles.length > 0) {
          const exSym = derivToExness.get(derivSym);
          if (exSym) {
            result.set(
              exSym,
              msg.candles
                .map((c) => ({
                  time: Number(c.epoch),
                  open: Number(c.open),
                  high: Number(c.high),
                  low: Number(c.low),
                  close: Number(c.close),
                  volume: 0,
                }))
                .filter(isValidExnessCandle)
            );
          }
        }
      } catch {
        // ignore malformed frame
      } finally {
        doneCount += 1;
        if (doneCount >= reqTargets.length) {
          finish();
        }
      }
    });

    ws.on('error', finish);
    ws.on('close', finish);
  });
}

async function fetchCoinbaseXrpCandles(): Promise<Candle[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      'https://api.exchange.coinbase.com/products/XRP-USD/candles?granularity=60',
      { headers: { 'User-Agent': 'LOXUS-AI/1.0' }, signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const rows = (await res.json()) as number[][];
    if (!Array.isArray(rows) || rows.length === 0) return [];
    return rows
      .slice(0, 60)
      .reverse()
      .map((r) => ({
        time: Number(r[0]),
        low: Number(r[1]),
        high: Number(r[2]),
        open: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5] ?? 0),
      }))
      .filter(isValidExnessCandle);
  } catch {
    return [];
  }
}

async function fetchYahooCandles(yahooSym: string): Promise<Candle[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1m&range=1d`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const ts = r?.timestamp || [];
    const q = r?.indicators?.quote?.[0];
    if (!q || !ts.length) return [];

    const candles: Candle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (o != null && h != null && l != null && c != null) {
        const cand: Candle = {
          time: Number(ts[i]),
          open: Number(o),
          high: Number(h),
          low: Number(l),
          close: Number(c),
          volume: Number(q.volume?.[i] ?? 0),
        };
        if (isValidExnessCandle(cand)) candles.push(cand);
      }
    }
    return candles.slice(-60);
  } catch {
    return [];
  }
}

function buildQuoteFromCandles(
  spec: ExnessMarketSpec,
  candles: Candle[],
  sourceName: string
): { quote: ExnessMarketQuote; atr14: number | null } {
  const nowIso = new Date().toISOString();
  const validCandles = candles.filter(isValidExnessCandle);
  if (validCandles.length < 25) {
    const last = validCandles[validCandles.length - 1];
    return {
      quote: {
        symbol: spec.symbol,
        assetClass: spec.assetClass,
        price: last ? last.close : null,
        changePct: null,
        signal: 'NEUTRAL',
        confidencePct: 0,
        trend: 'lateral',
        rsi14: null,
        reason: 'Aguardando mínimo de 25 candles reais válidos para leitura técnica.',
        sourceName,
        live: validCandles.length > 0,
        updatedAt: nowIso,
      },
      atr14: null,
    };
  }

  const last = validCandles[validCandles.length - 1];
  const prev = validCandles[validCandles.length - 2];
  const changePct = prev && prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(3)) : 0;
  const analysis = analyzeCandles(validCandles, { timeframe: '1m' });
  const signal: 'BUY' | 'SELL' | 'NEUTRAL' =
    analysis.quantDecision === 'CALL'
      ? 'BUY'
      : analysis.quantDecision === 'PUT'
        ? 'SELL'
        : 'NEUTRAL';

  return {
    quote: {
      symbol: spec.symbol,
      assetClass: spec.assetClass,
      price: last.close,
      changePct,
      signal,
      confidencePct: Math.round(analysis.quantConfidence),
      trend: analysis.indicators.trend,
      rsi14: analysis.indicators.rsi14 !== null ? Number(analysis.indicators.rsi14.toFixed(1)) : null,
      reason: analysis.quantReason,
      sourceName,
      live: true,
      updatedAt: nowIso,
    },
    atr14: analysis.indicators.atr14,
  };
}

export async function refreshExnessMarketQuotes(symbols?: string[]): Promise<ExnessMarketQuote[]> {
  const targetList = symbols && symbols.length > 0
    ? EXNESS_MARKETS.filter((m) => symbols.includes(m.symbol))
    : EXNESS_MARKETS;

  const now = Date.now();
  const staleSpecs = targetList.filter((spec) => {
    const cached = quoteCache.get(spec.symbol);
    return !cached || cached.expiresAt <= now;
  });

  if (staleSpecs.length > 0) {
    const staleSymbols = staleSpecs.map((s) => s.symbol);
    const [derivMap, coinbaseXrp, yahooOilWti, yahooOilBrent] = await Promise.all([
      fetchDerivPublicCandlesBatch(staleSymbols),
      staleSymbols.includes('XRPUSD') ? fetchCoinbaseXrpCandles() : Promise.resolve([]),
      staleSymbols.includes('XTIUSD') ? fetchYahooCandles(EXNESS_TO_YAHOO.XTIUSD) : Promise.resolve([]),
      staleSymbols.includes('XBRUSD') ? fetchYahooCandles(EXNESS_TO_YAHOO.XBRUSD) : Promise.resolve([]),
    ]);

    let xrpCandles = coinbaseXrp;
    if (staleSymbols.includes('XRPUSD') && xrpCandles.length < 25) {
      xrpCandles = await fetchYahooCandles(EXNESS_TO_YAHOO.XRPUSD);
    }

    for (const spec of staleSpecs) {
      let candles: Candle[] = [];
      let sourceName = 'Feed indisponível';
      if (derivMap.has(spec.symbol)) {
        candles = derivMap.get(spec.symbol) || [];
        sourceName = `Deriv Public Market WS (${EXNESS_TO_DERIV_WS[spec.symbol]})`;
      } else if (spec.symbol === 'XRPUSD') {
        candles = xrpCandles;
        sourceName = coinbaseXrp.length >= 25 ? 'Coinbase Spot Feed (XRP-USD)' : 'Yahoo Finance (XRP-USD)';
      } else if (spec.symbol === 'XTIUSD') {
        candles = yahooOilWti;
        sourceName = 'Yahoo Finance (CL=F WTI)';
      } else if (spec.symbol === 'XBRUSD') {
        candles = yahooOilBrent;
        sourceName = 'Yahoo Finance (BZ=F Brent)';
      }

      const built = buildQuoteFromCandles(spec, candles, sourceName);
      quoteCache.set(spec.symbol, { quote: built.quote, atr14: built.atr14, expiresAt: Date.now() + 9000 });
    }
  }

  return targetList.map((spec) => {
    const cached = quoteCache.get(spec.symbol);
    return (
      cached?.quote || {
        symbol: spec.symbol,
        assetClass: spec.assetClass,
        price: null,
        changePct: null,
        signal: 'NEUTRAL',
        confidencePct: 0,
        trend: 'lateral',
        rsi14: null,
        reason: 'Cotação ainda não carregada.',
        sourceName: 'Aguardando feed real',
        live: false,
        updatedAt: new Date().toISOString(),
      }
    );
  });
}

function maskAccountId(raw: string): string {
  const s = raw.trim();
  if (!s) return 'Não vinculada';
  if (s.length <= 5) return `${s.slice(0, 2)}•••`;
  return `${s.slice(0, 3)}•••${s.slice(-3)}`;
}

export function getOrCreateExnessSession(userId: string): ExnessRuntimeState {
  let session = exnessSessions.get(userId);
  const xkiroReady = isXkiroConfigured();
  const geminiReady = isGeminiConfigured();
  const aiConfigured = xkiroReady || geminiReady;
  if (!session) {
    session = {
      connected: false,
      providerMode: 'disconnected',
      hasCredentials: false,
      accountId: 'Não vinculada',
      server: 'Não conectado',
      accountType: 'demo',
      balance: 0,
      equity: 0,
      currency: 'USD',
      targetWinRatePct: 95,
      cooldownSeconds: 15,
      baseLotSize: 0.01,
      customGoal: null,
      recoveryEnabled: true,
      maxSimultaneousMarkets: 5,
      autoRunning: false,
      selectedAssetClasses: ['forex', 'metals', 'crypto', 'indices', 'energies'],
      activeSymbols: ['EURUSD', 'GBPUSD', 'XAUUSD', 'BTCUSD', 'US30'],
      marketQuotes: [],
      openPositions: [],
      history: [],
      chatMessages: [
        {
          id: 'msg_welcome',
          sender: 'loxus',
          text:
            'Olá! Sou a LOXUS AI no módulo Exness Multi-Market.\n\n' +
            'Você pode pedir metas de alavancagem (ex: "alavanque minha conta que ta com saldo de 10 usd para 100 usd"), filtrar ativos, mudar a taxa de acerto ou analisar os 20 mercados em tempo real. Para enviar ordens reais na corretora, conecte sua conta MT4/MT5 em "Configurar Conta Exness / API".',
          timestamp: new Date().toISOString(),
        },
      ],
      aiConfigured,
      aiModelId: xkiroReady ? null : geminiReady ? 'gemini-2.5-flash (fallback)' : null,
      aiModelError: aiConfigured
        ? null
        : 'Configure BAZAARLINK_API_KEY (ou GEMINI_API_KEY) nas variáveis de ambiente do servidor.',
      statusMessage:
        'Cotações reais ativas. Conecte sua conta Exness (MetaApi Cloud ou MT5 Bridge) para liberar execução real.',
      lastError: null,
      lastOptimizedAt: null,
    };
    exnessSessions.set(userId, session);
  }
  return session;
}

async function fetchMetaApiAccountData(cred: StoredExnessCredentials): Promise<{
  accountId: string;
  server: string;
  accountType: 'demo' | 'live';
  balance: number;
  equity: number;
  currency: string;
  openPositions: ExnessOperation[];
  history: ExnessOperation[];
}> {
  const activeBaseUrl = cred.metaApiBaseUrl || DEFAULT_METAAPI_BASE;
  const activeAcctId = cred.metaApiAccountId || '';
  const headers = {
    'auth-token': cred.metaApiToken || '',
    Accept: 'application/json',
  };

  let infoRes: Response | null = null;
  let lastErrText = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      infoRes = await fetch(
        `${activeBaseUrl}/users/current/accounts/${encodeURIComponent(activeAcctId)}/account-information`,
        { headers, signal: controller.signal }
      );
      if (infoRes.ok) {
        break;
      }
      lastErrText = await infoRes.text().catch(() => '');
      // Never retry auth errors, NotFoundError (404), or rate limits (429) to avoid triggering MetaApi cooldowns
      if (
        infoRes.status === 401 ||
        infoRes.status === 403 ||
        infoRes.status === 404 ||
        infoRes.status === 429
      ) {
        break;
      }
    } catch (err) {
      lastErrText = err instanceof Error ? err.message : 'Timeout ao consultar conta MetaApi';
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }

  if (!infoRes || !infoRes.ok) {
    const status = infoRes?.status ?? 504;
    if (status === 429) {
      throw new Error(
        'MetaApi ativou proteção temporária contra excesso de requisições (429). Aguarde 1 a 2 minutos sem clicar e tente conectar novamente.'
      );
    }
    throw new Error(
      `MetaApi recusou a consulta da conta (${status}): ${lastErrText.slice(0, 220) || 'Terminal ainda sincronizando ou credenciais inválidas.'}`
    );
  }
  const info = (await infoRes.json()) as {
    login?: string | number;
    server?: string;
    type?: string;
    balance?: number;
    equity?: number;
    currency?: string;
  };

  const baseUrl = activeBaseUrl;
  const acctId = encodeURIComponent(activeAcctId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {

    const [posRes, dealsRes] = await Promise.all([
      fetch(`${baseUrl}/users/current/accounts/${acctId}/positions`, { headers }),
      fetch(
        `${baseUrl}/users/current/accounts/${acctId}/history-deals/time/${encodeURIComponent(
          new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
        )}/${encodeURIComponent(new Date().toISOString())}`,
        { headers }
      ),
    ]);

    const rawPos = posRes.ok
      ? ((await posRes.json()) as Array<{
          id?: string;
          symbol?: string;
          type?: string;
          volume?: number;
          openPrice?: number;
          stopLoss?: number;
          takeProfit?: number;
          profit?: number;
          time?: string;
          comment?: string;
        }>)
      : [];

    const openPositions: ExnessOperation[] = Array.isArray(rawPos)
      ? rawPos.map((p) => {
          const sym = String(p.symbol || 'EURUSD').replace(/m$/i, '');
          const spec = EXNESS_MARKETS.find((m) => m.symbol === sym);
          return {
            id: `meta_pos_${p.id || crypto.randomUUID().slice(0, 6)}`,
            ticketId: String(p.id || ''),
            symbol: sym,
            assetClass: spec?.assetClass || 'forex',
            type: String(p.type || '').includes('SELL') ? 'SELL' : 'BUY',
            lotSize: Number(p.volume || 0.01),
            openPrice: Number(p.openPrice || 0),
            sl: Number(p.stopLoss || 0),
            tp: Number(p.takeProfit || 0),
            pnl: Number(p.profit || 0),
            result: 'open',
            confidencePct: 0,
            strategyName: p.comment || 'MetaApi MT5 Real',
            executedAt: p.time || new Date().toISOString(),
          };
        })
      : [];

    const rawDeals = dealsRes.ok
      ? ((await dealsRes.json()) as Array<{
          id?: string;
          positionId?: string;
          symbol?: string;
          type?: string;
          entryType?: string;
          volume?: number;
          price?: number;
          profit?: number;
          commission?: number;
          swap?: number;
          time?: string;
          comment?: string;
        }>)
      : [];

    const history: ExnessOperation[] = Array.isArray(rawDeals)
      ? rawDeals
          .filter((d) => d.entryType === 'DEAL_ENTRY_OUT' && d.symbol)
          .slice(-50)
          .reverse()
          .map((d) => {
            const sym = String(d.symbol || 'EURUSD').replace(/m$/i, '');
            const spec = EXNESS_MARKETS.find((m) => m.symbol === sym);
            const rawProfit = Number(d.profit || 0);
            const commission = Number(d.commission || 0);
            const swap = Number(d.swap || 0);
            const pnl = Number.isFinite(rawProfit + commission + swap)
              ? rawProfit + commission + swap
              : rawProfit;
            return {
              id: `meta_deal_${d.id || crypto.randomUUID().slice(0, 6)}`,
              ticketId: String(d.positionId || d.id || ''),
              symbol: sym,
              assetClass: spec?.assetClass || 'forex',
              type: String(d.type || '').includes('SELL') ? 'SELL' : 'BUY',
              lotSize: Number(d.volume || 0.01),
              openPrice: Number(d.price || 0),
              closePrice: Number(d.price || 0),
              sl: 0,
              tp: 0,
              pnl: Number(pnl.toFixed(2)),
              result: pnl > 0 ? 'win' : pnl < 0 ? 'loss' : 'cancelled',
              confidencePct: 0,
              strategyName: d.comment || 'MetaApi MT5',
              executedAt: d.time || new Date().toISOString(),
              settledAt: d.time || new Date().toISOString(),
            };
          })
      : [];

    return {
      accountId: maskAccountId(String(info.login || cred.metaApiAccountId || '')),
      server: String(info.server || cred.serverHint || 'Exness-MT5'),
      accountType: String(info.type || '').includes('REAL') ? 'live' : 'demo',
      balance: Number((info.balance ?? 0).toFixed(2)),
      equity: Number((info.equity ?? info.balance ?? 0).toFixed(2)),
      currency: String(info.currency || 'USD').toUpperCase(),
      openPositions,
      history,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBridgeAccountData(cred: StoredExnessCredentials): Promise<{
  accountId: string;
  server: string;
  accountType: 'demo' | 'live';
  balance: number;
  equity: number;
  currency: string;
  openPositions: ExnessOperation[];
  history: ExnessOperation[];
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cred.bridgeSecret) {
      headers.Authorization = `Bearer ${cred.bridgeSecret}`;
    }
    const res = await fetch(`${cred.bridgeUrl}/account`, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`MT5 Bridge retornou HTTP ${res.status} ao consultar conta.`);
    }
    const data = (await res.json()) as {
      login?: string | number;
      server?: string;
      accountType?: 'demo' | 'live';
      balance?: number;
      equity?: number;
      currency?: string;
      positions?: ExnessOperation[];
      history?: ExnessOperation[];
    };
    return {
      accountId: maskAccountId(String(data.login || cred.accountLoginHint || 'MT5')),
      server: String(data.server || cred.serverHint || 'Exness-MT5'),
      accountType: data.accountType === 'live' ? 'live' : cred.accountType,
      balance: Number((data.balance ?? 0).toFixed(2)),
      equity: Number((data.equity ?? data.balance ?? 0).toFixed(2)),
      currency: String(data.currency || 'USD').toUpperCase(),
      openPositions: Array.isArray(data.positions) ? data.positions : [],
      history: Array.isArray(data.history) ? data.history.slice(0, 50) : [],
    };
  } finally {
    clearTimeout(timer);
  }
}

interface MetaApiAccountRecord {
  _id?: string;
  id?: string;
  login?: string | number;
  server?: string;
  platform?: string;
  state?: string;
  connectionStatus?: string;
  region?: string;
  accountRegions?: Record<string, string>;
}

function inferExnessAccountType(server: string, explicit?: 'demo' | 'live'): 'demo' | 'live' {
  if (explicit === 'live' || explicit === 'demo') return explicit;
  const s = server.toLowerCase();
  if (s.includes('real') && !s.includes('trial') && !s.includes('demo')) {
    return 'live';
  }
  return 'demo';
}

async function resolveMetaApiClientTarget(params: {
  accountId: string;
  region?: string;
  accountRegions?: Record<string, string>;
  metaApiToken?: string;
}): Promise<{ baseUrl: string; accountId: string }> {
  const clean = (params.region || '').trim().toLowerCase();
  let discoveredHost = 'mt-client-api-v1';
  let discoveredDomain = 'agiliumtrade.ai';

  if (params.metaApiToken) {
    try {
      const serverRes = await fetch(
        `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/servers/mt-client-api`,
        { headers: { 'auth-token': params.metaApiToken, Accept: 'application/json' } }
      );
      if (serverRes.ok) {
        const cfg = (await serverRes.json()) as { hostname?: string; domain?: string };
        if (cfg.hostname) {
          discoveredHost = cfg.hostname.replace(/^https?:\/\//, '').replace(/\/+$/, '');
        }
        if (cfg.domain) {
          discoveredDomain = cfg.domain.replace(/^\.+/, '');
        }
      }
    } catch {
      // keep defaults
    }
  }

  // Build candidate URLs strictly from the account's own MetaApi region/accountRegions (no blind 404 HTTP probing)
  const candidates: Array<{ host: string; baseUrl: string; accountId: string }> = [];
  if (clean && /^[a-z0-9-]+$/.test(clean)) {
    const h1 = `${discoveredHost}.${clean}.${discoveredDomain}`;
    candidates.push({ host: h1, baseUrl: `https://${h1}`, accountId: params.accountId });
    const h2 = `mt-client-api-v1.${clean}.agiliumtrade.ai`;
    if (h2 !== h1) {
      candidates.push({ host: h2, baseUrl: `https://${h2}`, accountId: params.accountId });
    }
  }

  if (params.accountRegions) {
    for (const [reg, regAcctId] of Object.entries(params.accountRegions)) {
      const r = reg.trim().toLowerCase();
      if (r && /^[a-z0-9-]+$/.test(r) && regAcctId) {
        const h1 = `${discoveredHost}.${r}.${discoveredDomain}`;
        candidates.push({ host: h1, baseUrl: `https://${h1}`, accountId: regAcctId });
        const h2 = `mt-client-api-v1.${r}.agiliumtrade.ai`;
        if (h2 !== h1) {
          candidates.push({ host: h2, baseUrl: `https://${h2}`, accountId: regAcctId });
        }
      }
    }
  }

  for (const target of candidates) {
    try {
      await dns.lookup(target.host);
      return { baseUrl: target.baseUrl, accountId: target.accountId };
    } catch {
      // try next DNS-resolvable region owned by this account
    }
  }

  if (candidates[0]) {
    return { baseUrl: candidates[0].baseUrl, accountId: candidates[0].accountId };
  }

  return { baseUrl: DEFAULT_METAAPI_BASE, accountId: params.accountId };
}

async function resolveKnownExnessServer(
  metaApiToken: string,
  requestedServer: string,
  platform: 'mt4' | 'mt5'
): Promise<{ server: string; keywords: string[] }> {
  const mtVersion = platform === 'mt4' ? '4' : '5';
  const defaultKeywords = ['Exness Technologies Ltd', 'Exness'];
  try {
    const res = await fetch(
      `${DEFAULT_METAAPI_PROVISIONING_BASE}/known-mt-servers/${mtVersion}/search?query=exness`,
      { headers: { 'auth-token': metaApiToken, Accept: 'application/json' } }
    );
    if (!res.ok) return { server: requestedServer, keywords: defaultKeywords };
    const map = (await res.json()) as Record<string, string[]>;
    if (!map || typeof map !== 'object') return { server: requestedServer, keywords: defaultKeywords };

    const entries: Array<{ broker: string; server: string }> = [];
    for (const [broker, servers] of Object.entries(map)) {
      if (Array.isArray(servers)) {
        for (const s of servers) {
          entries.push({ broker, server: String(s) });
        }
      }
    }

    const reqLower = requestedServer.trim().toLowerCase();
    const exact = entries.find((e) => e.server.toLowerCase() === reqLower);
    if (exact) {
      return { server: exact.server, keywords: [exact.broker, 'Exness'] };
    }

    // Handle common visual typo like "Exness-MT5Triall1" -> "Exness-MT5Trial11"
    const normalizedReq = reqLower.replace(/triall+/g, 'trial').replace(/reall+/g, 'real');
    const typoMatch = entries.find((e) => e.server.toLowerCase() === normalizedReq);
    if (typoMatch) {
      return { server: typoMatch.server, keywords: [typoMatch.broker, 'Exness'] };
    }

    if (entries.length > 0) {
      return { server: requestedServer, keywords: [entries[0].broker, 'Exness'] };
    }
  } catch {
    // ignore lookup failure and use requested server directly
  }
  return { server: requestedServer, keywords: defaultKeywords };
}

async function provisionAndConnectMetaApiByLogin(params: {
  metaApiToken: string;
  login: string;
  password: string;
  server: string;
  platform: 'mt4' | 'mt5';
  accountType: 'demo' | 'live';
}): Promise<StoredExnessCredentials> {
  const headers = {
    'auth-token': params.metaApiToken,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const resolvedServer = await resolveKnownExnessServer(
    params.metaApiToken,
    params.server,
    params.platform
  );
  const targetServer = resolvedServer.server;

  const listRes = await fetch(`${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts`, {
    headers: { 'auth-token': params.metaApiToken, Accept: 'application/json' },
  });
  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    throw new Error(
      `MetaApi rejeitou a chave METAAPI_TOKEN (${listRes.status}): ${errText.slice(0, 180) || 'Verifique se o token gerado no painel MetaApi tem permissão de leitura/trading.'}`
    );
  }

  const accounts = (await listRes.json()) as MetaApiAccountRecord[];
  const existing = Array.isArray(accounts)
    ? accounts.find(
        (a) =>
          String(a.login || '').trim() === params.login &&
          (String(a.server || '').trim().toLowerCase() === targetServer.toLowerCase() ||
            String(a.server || '').trim().toLowerCase() === params.server.toLowerCase())
      )
    : undefined;

  let accountId = existing?._id || existing?.id || '';
  let accountState = existing?.state || '';
  let connectionStatus = existing?.connectionStatus || '';
  let region = existing?.region || '';

  if (!accountId) {
    const txId = crypto.randomUUID().replace(/-/g, '');
    const createPayload = {
      login: params.login,
      password: params.password,
      name: `Exness-${params.login}`,
      server: targetServer,
      platform: params.platform,
      type: 'cloud-g2',
      magic: 0,
      manualTrades: true,
      keywords: resolvedServer.keywords,
    };

    let createRes: Response | null = null;
    let created: (MetaApiAccountRecord & { message?: string; details?: string | Array<{ message?: string }>; error?: string }) = {};
    for (let regAttempt = 0; regAttempt < 3; regAttempt++) {
      try {
        createRes = await fetch(`${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts`, {
          method: 'POST',
          headers: {
            ...headers,
            'transaction-id': txId,
          },
          body: JSON.stringify(createPayload),
        });
        created = (await createRes.json().catch(() => ({}))) as typeof created;
        if (createRes.ok || (createRes.status !== 502 && createRes.status !== 504)) {
          break;
        }
      } catch (err) {
        if (regAttempt === 2) throw err;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }

    // If automatic broker server detection failed, check if user has a matching Exness provisioning profile
    if (!createRes || !createRes.ok) {
      const profilesRes = await fetch(
        `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/provisioning-profiles`,
        { headers: { 'auth-token': params.metaApiToken, Accept: 'application/json' } }
      ).catch(() => null);
      const profiles = profilesRes?.ok
        ? ((await profilesRes.json().catch(() => [])) as Array<{
            _id?: string;
            id?: string;
            name?: string;
            version?: number;
          }>)
        : [];
      const targetVersion = params.platform === 'mt4' ? 4 : 5;
      const exnessProfile = Array.isArray(profiles)
        ? profiles.find(
            (p) =>
              String(p.name || '').toLowerCase().includes('exness') &&
              (!p.version || p.version === targetVersion)
          )
        : undefined;
      const profileId = exnessProfile?._id || exnessProfile?.id;
      if (profileId) {
        createRes = await fetch(`${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts`, {
          method: 'POST',
          headers: {
            ...headers,
            'transaction-id': crypto.randomUUID().replace(/-/g, ''),
          },
          body: JSON.stringify({
            login: params.login,
            password: params.password,
            name: `Exness-${params.login}`,
            server: targetServer,
            platform: params.platform,
            provisioningProfileId: profileId,
            magic: 0,
            manualTrades: true,
          }),
        });
        created = (await createRes.json().catch(() => ({}))) as typeof created;
      }
    }

    if (!createRes || !createRes.ok) {
      const detailStr = Array.isArray(created.details)
        ? created.details.map((d) => d.message).filter(Boolean).join('; ')
        : created.details || '';
      throw new Error(
        `Falha ao registrar conta ${params.login} em "${targetServer}" na MetaApi: ${
          created.message || detailStr || created.error || `HTTP ${createRes ? createRes.status : 502}`
        }`
      );
    }
    accountId = created.id || created._id || '';
    accountState = created.state || 'DEPLOYED';
  } else {
    // Update stored password/server in MetaApi if the existing account isn't currently connected
    if (connectionStatus !== 'CONNECTED') {
      await fetch(
        `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(accountId)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            name: `Exness-${params.login}`,
            password: params.password,
            server: targetServer,
          }),
        }
      ).catch(() => undefined);
    }
    if (accountState !== 'DEPLOYED' && accountState !== 'DEPLOYING') {
      await fetch(
        `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(accountId)}/deploy`,
        {
          method: 'POST',
          headers: { 'auth-token': params.metaApiToken },
        }
      ).catch(() => undefined);
    }
  }

  if (!accountId) {
    throw new Error('MetaApi não retornou ID da conta MT4/MT5 após o provisionamento.');
  }

  let accountRegions = existing?.accountRegions;

  // Wait up to ~65s until account is CONNECTED on Exness server
  const deadline = Date.now() + 65000;
  while (
    Date.now() < deadline &&
    connectionStatus !== 'CONNECTED'
  ) {
    const checkRes = await fetch(
      `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(accountId)}`,
      { headers: { 'auth-token': params.metaApiToken, Accept: 'application/json' } }
    );
    if (checkRes.ok) {
      const info = (await checkRes.json()) as MetaApiAccountRecord;
      accountState = info.state || accountState;
      connectionStatus = info.connectionStatus || connectionStatus;
      region = info.region || region;
      accountRegions = info.accountRegions || accountRegions;
      if (connectionStatus === 'CONNECTED') break;
      if (accountState === 'DEPLOY_FAILED' || connectionStatus === 'ERROR') {
        throw new Error(
          `Falha ao conectar terminal ${params.platform.toUpperCase()} em "${targetServer}" (estado: ${accountState}, status: ${connectionStatus}). Confira Login, Senha de negociação e Servidor.`
        );
      }
    } else if (checkRes.status === 429) {
      throw new Error(
        'MetaApi ativou proteção temporária contra excesso de requisições (429). Aguarde 1 a 2 minutos sem clicar e tente novamente.'
      );
    }
    await new Promise((r) => setTimeout(r, 2500));
  }

  // Always fetch fresh account metadata (region, accountRegions, state, connectionStatus)
  const freshRes = await fetch(
    `${DEFAULT_METAAPI_PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(accountId)}`,
    { headers: { 'auth-token': params.metaApiToken, Accept: 'application/json' } }
  ).catch(() => null);
  if (freshRes?.ok) {
    const info = (await freshRes.json()) as MetaApiAccountRecord;
    region = info.region || region;
    accountRegions = info.accountRegions || accountRegions;
    connectionStatus = info.connectionStatus || connectionStatus;
    accountState = info.state || accountState;
  }

  if (connectionStatus !== 'CONNECTED') {
    throw new Error(
      `O terminal ${params.platform.toUpperCase()} ainda não autenticou em "${targetServer}" (estado: ${accountState || 'DEPLOYING'}, status: ${connectionStatus || 'DISCONNECTED'}). Verifique se o Login e a Senha de negociação estão corretos.`
    );
  }

  const resolvedTarget = await resolveMetaApiClientTarget({
    accountId,
    region,
    accountRegions,
    metaApiToken: params.metaApiToken,
  });

  return {
    providerMode: 'metaapi',
    metaApiToken: params.metaApiToken,
    metaApiAccountId: resolvedTarget.accountId,
    metaApiBaseUrl: resolvedTarget.baseUrl,
    metaApiRegions: accountRegions,
    accountLoginHint: params.login,
    serverHint: targetServer,
    accountType: params.accountType,
  };
}

function cleanSecretToken(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  if (/^bearer\s+/i.test(val)) {
    val = val.replace(/^bearer\s+/i, '').trim();
  }
  if (!val || /^my_|^your_|^sua_/i.test(val)) return '';
  return val;
}

export function resolveServerMetaApiToken(): string {
  const priorityKeys = [
    'METAAPI_TOKEN',
    'META_API_TOKEN',
    'METAAPI_API_KEY',
    'METAAPI_KEY',
    'META_API_KEY',
    'EXNESS_METAAPI_TOKEN',
    'EXNESS_API_KEY',
    'VITE_METAAPI_TOKEN',
  ];
  for (const key of priorityKeys) {
    const cleaned = cleanSecretToken(process.env[key]);
    if (cleaned) return cleaned;
  }
  for (const [key, rawVal] of Object.entries(process.env)) {
    if (/meta[_-]?api/i.test(key) && !/url|base|region|host/i.test(key)) {
      const cleaned = cleanSecretToken(rawVal);
      if (cleaned && !cleaned.startsWith('http')) return cleaned;
    }
  }
  return '';
}

export function isExnessBrokerGatewayConfigured(): boolean {
  return Boolean(process.env.EXNESS_MT5_BRIDGE_URL?.trim() || resolveServerMetaApiToken());
}

export async function connectExnessBroker(
  userId: string,
  params: {
    login?: string;
    password?: string;
    server?: string;
    platform?: 'mt4' | 'mt5';
    accountType?: 'demo' | 'live';
    providerMode?: 'metaapi' | 'mt5_bridge';
    metaApiToken?: string;
    metaApiAccountId?: string;
    metaApiBaseUrl?: string;
    bridgeUrl?: string;
    bridgeSecret?: string;
    accountLoginHint?: string;
    serverHint?: string;
  }
): Promise<ExnessRuntimeState> {
  const session = getOrCreateExnessSession(userId);
  const login = (params.login || params.accountLoginHint || '').trim();
  const password = params.password || '';
  const server = (params.server || params.serverHint || '').trim();
  const platform: 'mt4' | 'mt5' =
    params.platform === 'mt4' || /mt4/i.test(server) ? 'mt4' : 'mt5';
  const accountType = inferExnessAccountType(server, params.accountType);

  let cred: StoredExnessCredentials;

  try {
    // Primary direct flow: Login + Trading Password + Server (no API keys in UI)
    if (login || server || password) {
      if (!/^[A-Za-z0-9_-]{4,24}$/.test(login)) {
        throw new Error('Informe um Login válido (número da conta MT4/MT5 da Exness).');
      }
      if (!password || password.length < 3) {
        throw new Error('Informe a senha de negociação da sua conta Exness.');
      }
      if (!server || server.length < 4 || !/^[A-Za-z0-9._-]+$/.test(server)) {
        throw new Error('Informe o nome exato do Servidor Exness (ex.: Exness-MT5Real14).');
      }

      const envBridgeUrl = process.env.EXNESS_MT5_BRIDGE_URL?.trim();
      const envMetaApiToken = resolveServerMetaApiToken();

      if (envBridgeUrl) {
        const safeBridgeUrl = await validateOutboundHttpsUrl(envBridgeUrl);
        const bridgeSecret = process.env.EXNESS_MT5_BRIDGE_SECRET?.trim() || '';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (bridgeSecret) headers.Authorization = `Bearer ${bridgeSecret}`;

        const connectRes = await fetch(`${safeBridgeUrl}/connect`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ login, password, server, platform }),
        });
        if (!connectRes.ok) {
          const errBody = (await connectRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            errBody.error ||
              `Bridge MT5 recusou login ${login} no servidor ${server} (HTTP ${connectRes.status}).`
          );
        }

        cred = {
          providerMode: 'mt5_bridge',
          bridgeUrl: safeBridgeUrl,
          bridgeSecret,
          accountLoginHint: login,
          serverHint: server,
          accountType,
        };
      } else if (envMetaApiToken) {
        cred = await provisionAndConnectMetaApiByLogin({
          metaApiToken: envMetaApiToken,
          login,
          password,
          server,
          platform,
          accountType,
        });
      } else {
        throw new Error(
          `Para autenticar a conta ${login} no servidor "${server}" de forma real (sem simulação), adicione METAAPI_TOKEN ou EXNESS_MT5_BRIDGE_URL nos segredos do servidor (Settings → Environment).`
        );
      }
    } else if (params.providerMode === 'metaapi' && params.metaApiToken && params.metaApiAccountId) {
      const baseUrl = params.metaApiBaseUrl?.trim()
        ? await validateOutboundHttpsUrl(params.metaApiBaseUrl, ['agiliumtrade.ai'])
        : DEFAULT_METAAPI_BASE;
      cred = {
        providerMode: 'metaapi',
        metaApiToken: params.metaApiToken.trim(),
        metaApiAccountId: params.metaApiAccountId.trim(),
        metaApiBaseUrl: baseUrl,
        serverHint: server,
        accountType,
      };
    } else if (params.providerMode === 'mt5_bridge' && params.bridgeUrl) {
      const safeBridgeUrl = await validateOutboundHttpsUrl(params.bridgeUrl.trim());
      cred = {
        providerMode: 'mt5_bridge',
        bridgeUrl: safeBridgeUrl,
        bridgeSecret: params.bridgeSecret?.trim() || '',
        accountLoginHint: login,
        serverHint: server,
        accountType,
      };
    } else {
      throw new Error('Preencha Login (número da conta MT4/MT5), Senha de negociação e Servidor.');
    }

    const liveAcct =
      cred.providerMode === 'metaapi'
        ? await fetchMetaApiAccountData(cred)
        : await fetchBridgeAccountData(cred);

    exnessCredentials.set(userId, cred);
    session.connected = true;
    session.providerMode = cred.providerMode;
    session.hasCredentials = true;
    session.accountId = liveAcct.accountId;
    session.server = liveAcct.server;
    session.accountType = liveAcct.accountType;
    session.balance = liveAcct.balance;
    session.equity = liveAcct.equity;
    session.currency = liveAcct.currency;
    session.openPositions = liveAcct.openPositions;
    session.history = liveAcct.history;
    session.lastError = null;
    session.statusMessage = `Conectado à Exness real (${liveAcct.server} · Saldo ${liveAcct.balance.toFixed(2)} ${liveAcct.currency}).`;

    return session;
  } catch (err) {
    session.lastError = err instanceof Error ? err.message : 'Falha ao autenticar conta Exness.';
    throw err;
  }
}

export function disconnectExnessBroker(userId: string): ExnessRuntimeState {
  stopExnessAutomation(userId);
  exnessCredentials.delete(userId);
  const session = getOrCreateExnessSession(userId);
  session.connected = false;
  session.providerMode = 'disconnected';
  session.hasCredentials = false;
  session.accountId = 'Não vinculada';
  session.server = 'Não conectado';
  session.balance = 0;
  session.equity = 0;
  session.openPositions = [];
  session.autoRunning = false;
  session.lastError = null;
  session.statusMessage = 'Conta Exness desconectada. Execução real desativada.';
  return session;
}

export async function syncExnessBrokerAccount(userId: string): Promise<ExnessRuntimeState> {
  const session = getOrCreateExnessSession(userId);
  const cred = exnessCredentials.get(userId);
  if (!cred) {
    session.connected = false;
    session.providerMode = 'disconnected';
    session.hasCredentials = false;
    return session;
  }

  const liveAcct =
    cred.providerMode === 'metaapi'
      ? await fetchMetaApiAccountData(cred)
      : await fetchBridgeAccountData(cred);

  session.connected = true;
  session.accountId = liveAcct.accountId;
  session.server = liveAcct.server;
  session.accountType = liveAcct.accountType;
  session.balance = liveAcct.balance;
  session.equity = liveAcct.equity;
  session.currency = liveAcct.currency;
  session.openPositions = liveAcct.openPositions;
  if (liveAcct.history.length > 0) {
    session.history = liveAcct.history;
  }
  session.lastError = null;

  if (session.customGoal && session.customGoal.active) {
    session.customGoal.currentBalance = session.balance;
    const denom = Math.max(0.01, session.customGoal.targetBalance - session.customGoal.startBalance);
    const progress = ((session.balance - session.customGoal.startBalance) / denom) * 100;
    session.customGoal.progressPct = Number(Math.max(0, Math.min(100, progress)).toFixed(1));

    if (session.balance >= session.customGoal.targetBalance) {
      session.customGoal.active = false;
      stopExnessAutomation(userId);
      const finishMsg = `META REAL ATINGIDA! O saldo real da conta Exness atingiu $${session.balance.toFixed(2)} ${session.currency} (Meta: $${session.customGoal.targetBalance.toFixed(2)}). Automação pausada para proteção do capital.`;
      session.statusMessage = finishMsg;
      session.chatMessages.push({
        id: `msg_goal_done_${Date.now()}`,
        sender: 'loxus',
        text: finishMsg,
        timestamp: new Date().toISOString(),
      });
    }
  }

  return session;
}

function getPreferredFreeModelForUser(userId: string): string | undefined {
  const execSession = getOrCreateSession(userId);
  const selected = execSession.config.selectedAiModelId?.trim();
  if (!selected) return undefined;
  return selected.toLowerCase().includes('free') ? selected : undefined;
}

export async function getSyncedExnessState(userId: string): Promise<ExnessRuntimeState> {
  const session = getOrCreateExnessSession(userId);
  const quotes = await refreshExnessMarketQuotes();
  session.marketQuotes = quotes;
  session.lastOptimizedAt = new Date().toISOString();

  const xkiroReady = isXkiroConfigured();
  const geminiReady = isGeminiConfigured();
  session.aiConfigured = xkiroReady || geminiReady;

  if (xkiroReady) {
    const preferredFree = getPreferredFreeModelForUser(userId);
    if (
      !session.aiModelId ||
      session.aiModelId.includes('fallback') ||
      (preferredFree && session.aiModelId !== preferredFree)
    ) {
      const pick = await pickBestFreeXkiroModel(preferredFree);
      session.aiModelId = pick.modelId;
      session.aiModelError = pick.ok ? null : pick.error || 'Modelo gratuito BazaarLink indisponível.';
    }
  } else if (geminiReady) {
    session.aiModelId = 'gemini-2.5-flash (fallback)';
    session.aiModelError = null;
  } else {
    session.aiModelId = null;
    session.aiModelError =
      'Configure BAZAARLINK_API_KEY (ou GEMINI_API_KEY) nas variáveis de ambiente do servidor (Settings → Environment).';
  }

  if (exnessCredentials.has(userId)) {
    try {
      await syncExnessBrokerAccount(userId);
    } catch (err) {
      session.lastError = err instanceof Error ? err.message : 'Erro ao sincronizar conta Exness.';
    }
  }
  return session;
}

export function updateExnessSettings(
  userId: string,
  patch: Partial<ExnessRuntimeState>
): ExnessRuntimeState {
  const session = getOrCreateExnessSession(userId);
  if (typeof patch.targetWinRatePct === 'number' && Number.isFinite(patch.targetWinRatePct)) {
    session.targetWinRatePct = Math.max(75, Math.min(100, Math.round(patch.targetWinRatePct)));
  }
  if (typeof patch.cooldownSeconds === 'number' && Number.isFinite(patch.cooldownSeconds)) {
    session.cooldownSeconds = Math.max(10, Math.min(120, Math.round(patch.cooldownSeconds)));
  }
  if (typeof patch.baseLotSize === 'number' && Number.isFinite(patch.baseLotSize)) {
    session.baseLotSize = Math.max(0.01, Math.min(5, Number(patch.baseLotSize.toFixed(2))));
  }
  if (typeof patch.recoveryEnabled === 'boolean') {
    session.recoveryEnabled = patch.recoveryEnabled;
  }
  if (typeof patch.maxSimultaneousMarkets === 'number' && Number.isFinite(patch.maxSimultaneousMarkets)) {
    session.maxSimultaneousMarkets = Math.max(1, Math.min(10, Math.round(patch.maxSimultaneousMarkets)));
  }
  if (Array.isArray(patch.activeSymbols)) {
    const valid = new Set(EXNESS_MARKETS.map((m) => m.symbol));
    session.activeSymbols = patch.activeSymbols.filter((s) => valid.has(s));
  }
  if (patch.customGoal === null) {
    session.customGoal = null;
  }
  if (session.autoRunning) {
    restartExnessTimer(userId);
  }
  return session;
}

export function startExnessAutomation(userId: string): ExnessRuntimeState {
  const session = getOrCreateExnessSession(userId);
  const cred = exnessCredentials.get(userId);
  if (!cred || !session.connected) {
    throw new Error(
      'Execução bloqueada: conecte sua conta Exness real/demo via MetaApi Cloud ou MT5 Bridge antes de iniciar o robô.'
    );
  }
  if (session.activeSymbols.length === 0) {
    throw new Error('Selecione ao menos 1 ativo da Exness para monitorar antes de iniciar.');
  }

  session.autoRunning = true;
  session.lastError = null;
  session.statusMessage = `EXNESS MULTI-MARKET ATIVO (${session.server}): escaneando cotações reais em ${session.activeSymbols.length} mercados (mín. ${session.targetWinRatePct}% de confluência).`;
  restartExnessTimer(userId);
  void runExnessAutomationCycle(userId);
  return session;
}

export function stopExnessAutomation(userId: string): ExnessRuntimeState {
  const session = getOrCreateExnessSession(userId);
  const timer = exnessTimers.get(userId);
  if (timer) {
    clearInterval(timer);
    exnessTimers.delete(userId);
  }
  session.autoRunning = false;
  session.statusMessage = 'EXNESS MULTI-MARKET pausado pelo operador.';
  return session;
}

function restartExnessTimer(userId: string) {
  const prev = exnessTimers.get(userId);
  if (prev) clearInterval(prev);
  const session = getOrCreateExnessSession(userId);
  const intervalMs = Math.max(10, session.cooldownSeconds || 15) * 1000;
  const timer = setInterval(() => {
    void runExnessAutomationCycle(userId);
  }, intervalMs);
  exnessTimers.set(userId, timer);
}

export async function processExnessChatCommand(
  userId: string,
  rawPrompt: string
): Promise<{ reply: string; state: ExnessRuntimeState; actionTaken?: string }> {
  const session = getOrCreateExnessSession(userId);
  const prompt = rawPrompt.trim();
  if (!prompt) {
    throw new Error('Digite uma mensagem ou comando válido para a IA.');
  }

  session.aiConfigured = isXkiroConfigured() || isGeminiConfigured();
  if (!session.aiConfigured) {
    session.aiModelId = null;
    session.aiModelError =
      'Configure BAZAARLINK_API_KEY (ou GEMINI_API_KEY) nas variáveis de ambiente do servidor (Settings → Environment).';
    throw new Error(
      'Nenhum modelo de IA configurado no servidor: adicione BAZAARLINK_API_KEY em Settings → Environment.'
    );
  }

  // Ensure AI receives fresh live market quotes & real broker state before answering
  session.marketQuotes = await refreshExnessMarketQuotes();
  if (exnessCredentials.has(userId)) {
    await syncExnessBrokerAccount(userId).catch(() => undefined);
  }

  const preferredFreeModelId = getPreferredFreeModelForUser(userId);
  const aiResult = await runExnessAiChatWithXkiro({
    prompt,
    preferredModelId: preferredFreeModelId,
    connected: session.connected,
    providerMode: session.providerMode,
    server: session.server,
    balance: session.balance,
    equity: session.equity,
    currency: session.currency,
    autoRunning: session.autoRunning,
    targetWinRatePct: session.targetWinRatePct,
    cooldownSeconds: session.cooldownSeconds,
    baseLotSize: session.baseLotSize,
    maxSimultaneousMarkets: session.maxSimultaneousMarkets,
    activeSymbols: session.activeSymbols,
    customGoal: session.customGoal
      ? {
          startBalance: session.customGoal.startBalance,
          targetBalance: session.customGoal.targetBalance,
          progressPct: session.customGoal.progressPct,
        }
      : null,
    markets: EXNESS_MARKETS,
    quotes: session.marketQuotes,
    openPositions: session.openPositions,
    recentHistory: session.history,
    chatHistory: session.chatMessages,
  });

  if (!aiResult.ok || !aiResult.modelId) {
    const errMsg = aiResult.error || 'Não foi possível obter resposta do modelo gratuito no BazaarLink.';
    session.aiModelError = errMsg;
    throw new Error(errMsg);
  }

  session.aiModelId = aiResult.modelId;
  session.aiModelError = null;

  session.chatMessages.push({
    id: `msg_u_${Date.now()}`,
    sender: 'user',
    text: prompt,
    timestamp: new Date().toISOString(),
  });

  const actions = aiResult.actions || {};
  const actionLogs: string[] = [];
  const serverNotes: string[] = [];

  if (Array.isArray(actions.activeSymbols) && actions.activeSymbols.length > 0) {
    const validSet = new Set(EXNESS_MARKETS.map((m) => m.symbol));
    const filtered = actions.activeSymbols.filter(
      (s: unknown): s is string => typeof s === 'string' && validSet.has(s)
    );
    if (filtered.length > 0) {
      updateExnessSettings(userId, { activeSymbols: filtered });
      actionLogs.push(`ATIVOS(${filtered.join(',')})`);
    }
  }

  const settingsPatch: Partial<ExnessRuntimeState> = {};
  if (typeof actions.targetWinRatePct === 'number' && Number.isFinite(actions.targetWinRatePct)) {
    settingsPatch.targetWinRatePct = actions.targetWinRatePct;
    actionLogs.push(`CONFLUENCIA(${Math.max(75, Math.min(100, Math.round(actions.targetWinRatePct)))}%)`);
  }
  if (typeof actions.cooldownSeconds === 'number' && Number.isFinite(actions.cooldownSeconds)) {
    settingsPatch.cooldownSeconds = actions.cooldownSeconds;
    actionLogs.push(`COOLDOWN(${Math.max(10, Math.min(120, Math.round(actions.cooldownSeconds)))}s)`);
  }
  if (typeof actions.baseLotSize === 'number' && Number.isFinite(actions.baseLotSize)) {
    settingsPatch.baseLotSize = actions.baseLotSize;
    actionLogs.push(`LOTE(${Math.max(0.01, Math.min(5, Number(actions.baseLotSize.toFixed(2))))})`);
  }
  if (typeof actions.maxSimultaneousMarkets === 'number' && Number.isFinite(actions.maxSimultaneousMarkets)) {
    settingsPatch.maxSimultaneousMarkets = actions.maxSimultaneousMarkets;
    actionLogs.push(`MAX_POS(${Math.max(1, Math.min(10, Math.round(actions.maxSimultaneousMarkets)))})`);
  }
  if (Object.keys(settingsPatch).length > 0) {
    updateExnessSettings(userId, settingsPatch);
  }

  let goalConfiguredNow = false;
  if (actions.cancelGoal === true) {
    updateExnessSettings(userId, { customGoal: null });
    actionLogs.push('META_CANCELADA');
  } else if (
    actions.setGoal &&
    typeof actions.setGoal.targetBalance === 'number' &&
    Number.isFinite(actions.setGoal.targetBalance)
  ) {
    const targetNum = Number(actions.setGoal.targetBalance);
    const requestedStart =
      typeof actions.setGoal.startBalance === 'number' && Number.isFinite(actions.setGoal.startBalance)
        ? Number(actions.setGoal.startBalance)
        : 10;
    const baseRef =
      session.connected && session.balance > 0 ? session.balance : Math.max(0.01, requestedStart);
    if (targetNum > baseRef) {
      goalConfiguredNow = true;
      session.customGoal = {
        id: `goal_${Date.now()}`,
        startBalance: baseRef,
        targetBalance: targetNum,
        currentBalance: session.connected ? session.balance : 0,
        progressPct: 0,
        riskMode: 'aggressive',
        active: true,
        tradesExecuted: 0,
        description: `Meta real de $${baseRef.toFixed(2)} para $${targetNum.toFixed(2)}`,
      };
      // Keep operator-configured baseLotSize intact instead of auto-escalating with balance*0.002
      actionLogs.push(`META(${baseRef.toFixed(2)}->${targetNum.toFixed(2)})`);
    }
  }

  if (actions.automation === 'stop') {
    stopExnessAutomation(userId);
    actionLogs.push('AUTOMACAO_PAUSADA');
  } else if (actions.automation === 'start' || (goalConfiguredNow && session.connected)) {
    if (session.connected) {
      startExnessAutomation(userId);
      actionLogs.push('AUTOMACAO_INICIADA');
    } else {
      actionLogs.push('AUTOMACAO_BLOQUEADA_SEM_CONTA');
      serverNotes.push(
        goalConfiguredNow
          ? 'Meta salva no painel! Para o robô começar a abrir ordens reais na sua conta até atingir o alvo, conecte sua conta Exness MT4/MT5 em "Configurar Conta Exness / API".'
          : 'Bloqueio real de segurança: a automação não foi iniciada porque nenhuma conta Exness real/demo está conectada via MetaApi Cloud ou MT5 Bridge.'
      );
    }
  }

  if (
    actions.manualTrade &&
    typeof actions.manualTrade.symbol === 'string' &&
    (actions.manualTrade.type === 'BUY' || actions.manualTrade.type === 'SELL')
  ) {
    const sym = actions.manualTrade.symbol.toUpperCase();
    const validMarket = EXNESS_MARKETS.find((m) => m.symbol === sym);
    if (validMarket) {
      actionLogs.push('ORDEM_REQUER_CONFIRMACAO_MANUAL');
      serverNotes.push(
        `Por segurança, ordens manuais via chat (${actions.manualTrade.type} ${sym}) não disparam automaticamente. Confirme e execute diretamente pelo painel de ordens da Exness.`
      );
    }
  }

  const finalReply =
    serverNotes.length > 0 ? `${aiResult.reply}\n\n${serverNotes.join('\n')}` : aiResult.reply;
  const actionTaken = actionLogs.length > 0 ? actionLogs.join(' | ') : undefined;

  session.chatMessages.push({
    id: `msg_l_${Date.now()}`,
    sender: 'loxus',
    text: finalReply,
    timestamp: new Date().toISOString(),
    actionTaken,
    modelId: aiResult.modelId,
  });

  if (session.chatMessages.length > 40) {
    session.chatMessages = session.chatMessages.slice(-40);
  }

  return { reply: finalReply, state: session, actionTaken };
}

export async function executeExnessTrade(params: {
  userId: string;
  symbol: string;
  type: 'BUY' | 'SELL';
  lotSize?: number;
  confidencePct?: number;
  strategyName?: string;
}): Promise<ExnessOperation> {
  const session = getOrCreateExnessSession(params.userId);
  const cred = exnessCredentials.get(params.userId);
  if (!cred || !session.connected) {
    throw new Error(
      'Execução real bloqueada: conecte sua conta Exness via MetaApi Cloud ou MT5 Bridge antes de enviar ordens.'
    );
  }

  const market = EXNESS_MARKETS.find((m) => m.symbol === params.symbol);
  if (!market) {
    throw new Error(`Ativo "${params.symbol}" não encontrado no catálogo Exness.`);
  }

  const quotes = await refreshExnessMarketQuotes([market.symbol]);
  const liveQuote = quotes[0];
  if (!liveQuote || !liveQuote.live || liveQuote.price === null) {
    throw new Error(`Cotação ao vivo indisponível para ${market.symbol} no momento. Ordem bloqueada.`);
  }

  const lotSize = Math.max(
    market.minLot,
    Math.min(market.maxLot, Number((params.lotSize ?? session.baseLotSize).toFixed(2)))
  );
  const refPrice = liveQuote.price;
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    throw new Error(`Preço de referência inválido para ${market.symbol}. Ordem bloqueada.`);
  }
  const digits = getExnessSymbolDigits(market.symbol, market.assetClass);
  const minSlDist = getExnessMinSlDistance(market, refPrice);
  const cachedAtr = quoteCache.get(market.symbol)?.atr14 ?? null;
  const atrSlDist = cachedAtr !== null && Number.isFinite(cachedAtr) && cachedAtr > 0 ? cachedAtr * 1.6 : 0;
  const slDist = Math.max(minSlDist, atrSlDist);
  const tpDist = slDist * 1.8;
  const rawSl = params.type === 'BUY' ? refPrice - slDist : refPrice + slDist;
  const rawTp = params.type === 'BUY' ? refPrice + tpDist : refPrice - tpDist;
  const sl = Number(rawSl.toFixed(digits));
  const tp = Number(rawTp.toFixed(digits));
  if (!Number.isFinite(sl) || !Number.isFinite(tp) || sl <= 0 || tp <= 0) {
    throw new Error(`Stop Loss / Take Profit inválido calculado para ${market.symbol}. Ordem bloqueada.`);
  }

  let ticketId = '';
  if (cred.providerMode === 'metaapi') {
    const baseUrl = cred.metaApiBaseUrl || DEFAULT_METAAPI_BASE;
    const acctId = encodeURIComponent(cred.metaApiAccountId || '');
    const res = await fetch(`${baseUrl}/users/current/accounts/${acctId}/trade`, {
      method: 'POST',
      headers: {
        'auth-token': cred.metaApiToken || '',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        actionType: params.type === 'BUY' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
        symbol: market.symbol,
        volume: lotSize,
        stopLoss: sl,
        takeProfit: tp,
        comment: 'LOXUS_AI',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      orderId?: string;
      positionId?: string;
      message?: string;
      stringCode?: string;
    };
    if (!res.ok) {
      throw new Error(
        `MetaApi rejeitou a ordem em ${market.symbol}: ${body.message || body.stringCode || `HTTP ${res.status}`}`
      );
    }
    ticketId = String(body.positionId || body.orderId || '');
  } else {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cred.bridgeSecret) headers.Authorization = `Bearer ${cred.bridgeSecret}`;
    const res = await fetch(`${cred.bridgeUrl}/trade`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        symbol: market.symbol,
        type: params.type,
        volume: lotSize,
        stopLoss: sl,
        takeProfit: tp,
        comment: 'LOXUS_AI',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { ticket?: string | number; error?: string };
    if (!res.ok) {
      throw new Error(body.error || `MT5 Bridge rejeitou a ordem (${res.status}).`);
    }
    ticketId = String(body.ticket || '');
  }

  if (!ticketId) {
    throw new Error(
      `A corretora não retornou número de ticket para ${market.symbol}. Verifique as posições abertas na Exness antes de reenviar.`
    );
  }

  const operation: ExnessOperation = {
    id: `exn_real_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
    ticketId,
    symbol: market.symbol,
    assetClass: market.assetClass,
    type: params.type,
    lotSize,
    openPrice: refPrice,
    sl,
    tp,
    pnl: 0,
    result: 'open',
    confidencePct: params.confidencePct ?? liveQuote.confidencePct,
    strategyName: params.strategyName || `LOXUS Real Quant (${liveQuote.sourceName})`,
    executedAt: new Date().toISOString(),
  };

  session.openPositions.unshift(operation);
  session.statusMessage = `Ordem REAL enviada na Exness: ${operation.type} ${operation.symbol} (${lotSize} lotes · Ticket ${operation.ticketId}).`;

  if (session.customGoal && session.customGoal.active) {
    session.customGoal.tradesExecuted += 1;
  }

  await syncExnessBrokerAccount(params.userId).catch(() => undefined);
  return operation;
}

export async function runExnessAutomationCycle(userId: string): Promise<ExnessOperation | null> {
  if (exnessCycleLocks.has(userId)) {
    return null;
  }
  const session = getOrCreateExnessSession(userId);
  const cred = exnessCredentials.get(userId);
  if (!session.autoRunning || !cred || !session.connected) {
    return null;
  }

  exnessCycleLocks.add(userId);
  try {
    try {
      await syncExnessBrokerAccount(userId);
    } catch (err) {
      session.lastError = err instanceof Error ? err.message : 'Falha ao sincronizar conta Exness.';
      return null;
    }

    // Safety circuit breaker: stop automation after 4 consecutive losses or >=10% daily drawdown
    const todayPrefix = new Date().toISOString().slice(0, 10);
    let consecLosses = 0;
    for (const h of session.history) {
      if (h.result === 'loss') consecLosses += 1;
      else if (h.result === 'win') break;
    }
    const dailyLoss = session.history
      .filter((h) => (h.settledAt || h.executedAt || '').startsWith(todayPrefix) && h.pnl < 0)
      .reduce((acc, h) => acc + Math.abs(h.pnl), 0);
    if (consecLosses >= 2) {
      stopExnessAutomation(userId);
      session.statusMessage = `Proteção automática Exness: pausado após ${consecLosses} perdas consecutivas.`;
      return null;
    }
    if (session.balance > 0 && dailyLoss >= session.balance * 0.1) {
      stopExnessAutomation(userId);
      session.statusMessage = `Proteção automática Exness: perda diária ($${dailyLoss.toFixed(2)}) atingiu 10% do saldo.`;
      return null;
    }

    if (!session.autoRunning || session.openPositions.length >= session.maxSimultaneousMarkets) {
      return null;
    }

    const allQuotes = await refreshExnessMarketQuotes();
    session.marketQuotes = allQuotes;
    const activeSet = new Set(session.activeSymbols);
    const activeQuotes = allQuotes.filter((q) => activeSet.has(q.symbol));

    // Pick the strongest REAL technical signal that clears user's confidence threshold and isn't already open
    const openSymbolSet = new Set(session.openPositions.map((p) => p.symbol));
    const candidates = activeQuotes
      .filter(
        (q) =>
          q.live &&
          (q.signal === 'BUY' || q.signal === 'SELL') &&
          q.confidencePct >= session.targetWinRatePct &&
          !openSymbolSet.has(q.symbol)
      )
      .sort((a, b) => b.confidencePct - a.confidencePct);

    const best = candidates[0];
    if (!best || (best.signal !== 'BUY' && best.signal !== 'SELL')) {
      session.statusMessage = `Scanner Exness real ativo (${session.activeSymbols.length} ativos): nenhum setup atingiu >= ${session.targetWinRatePct}% de confluência neste ciclo.`;
      return null;
    }

    // Use operator's configured baseLotSize safely (no automatic balance * 0.002 standard-lot jump)
    const effectiveLotSize = Math.max(0.01, Number(session.baseLotSize || 0.01));

    try {
      return await executeExnessTrade({
        userId,
        symbol: best.symbol,
        type: best.signal,
        lotSize: effectiveLotSize,
        confidencePct: best.confidencePct,
        strategyName: `LOXUS Real Quant (${best.confidencePct}% · ${best.symbol})`,
      });
    } catch (err) {
      session.lastError = err instanceof Error ? err.message : 'Erro ao enviar ordem real na Exness.';
      session.statusMessage = `Falha na execução real em ${best.symbol}: ${session.lastError}`;
      return null;
    }
  } finally {
    exnessCycleLocks.delete(userId);
  }
}
