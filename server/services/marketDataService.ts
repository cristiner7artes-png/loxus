import type { Candle, Timeframe } from '../../src/types/loxus.ts';
import { fetchDerivCandles, mapAssetToDerivSymbol } from './derivAdapter.ts';

export interface MarketFeedResult {
  asset: string;
  timeframe: Timeframe;
  candles: Candle[];
  sourceName: string;
  live: boolean;
  lastUpdate: string;
  error?: string;
}

const KRAKEN_PAIRS: Record<string, string> = {
  'EUR/USD': 'ZEURZUSD',
  'GBP/USD': 'GBPUSD',
  'USD/JPY': 'USDJPY',
  'AUD/USD': 'AUDUSD',
  'USD/CAD': 'USDCAD',
  'BTC/USD': 'XXBTZUSD',
  'ETH/USD': 'XETHZUSD',
  'SOL/USD': 'SOLUSD',
  'XRP/USD': 'XXRPZUSD',
  'ADA/USD': 'ADAUSD',
};

const COINBASE_PAIRS: Record<string, string> = {
  'BTC/USD': 'BTC-USD',
  'ETH/USD': 'ETH-USD',
  'SOL/USD': 'SOL-USD',
  'XRP/USD': 'XRP-USD',
  'ADA/USD': 'ADA-USD',
};

const YAHOO_TICKER_MAP: Record<string, string> = {
  'EUR/USD': 'EURUSD=X',
  'GBP/USD': 'GBPUSD=X',
  'USD/JPY': 'USDJPY=X',
  'AUD/USD': 'AUDUSD=X',
  'USD/CAD': 'USDCAD=X',
  'USD/CHF': 'USDCHF=X',
  'NZD/USD': 'NZDUSD=X',
  'EUR/GBP': 'EURGBP=X',
  'EUR/JPY': 'EURJPY=X',
  'GBP/JPY': 'GBPJPY=X',
  'EUR/CHF': 'EURCHF=X',
  'EUR/AUD': 'EURAUD=X',
  'EUR/CAD': 'EURCAD=X',
  'EUR/NZD': 'EURNZD=X',
  'GBP/CHF': 'GBPCHF=X',
  'GBP/AUD': 'GBPAUD=X',
  'GBP/CAD': 'GBPCAD=X',
  'AUD/JPY': 'AUDJPY=X',
  'AUD/CAD': 'AUDCAD=X',
  'AUD/CHF': 'AUDCHF=X',
  'AUD/NZD': 'AUDNZD=X',
  'CAD/JPY': 'CADJPY=X',
  'CHF/JPY': 'CHFJPY=X',
  'NZD/JPY': 'NZDJPY=X',
  'USD/BRL': 'USDBRL=X',
  'EUR/BRL': 'EURBRL=X',
  'USD/MXN': 'USDMXN=X',
  'USD/TRY': 'USDTRY=X',
  'USD/ZAR': 'USDZAR=X',
  'XAU/USD': 'GC=F',
  GOLD: 'GC=F',
  OURO: 'GC=F',
  'XAG/USD': 'SI=F',
  SILVER: 'SI=F',
  PRATA: 'SI=F',
  'XTI/USD': 'CL=F',
  WTI: 'CL=F',
  USOIL: 'CL=F',
  'XBR/USD': 'BZ=F',
  BRENT: 'BZ=F',
  UKOIL: 'BZ=F',
  NATGAS: 'NG=F',
  'XNG/USD': 'NG=F',
  COPPER: 'HG=F',
  'BTC/USD': 'BTC-USD',
  'BTC/USDT': 'BTC-USD',
  'ETH/USD': 'ETH-USD',
  'ETH/USDT': 'ETH-USD',
  'SOL/USD': 'SOL-USD',
  'SOL/USDT': 'SOL-USD',
  'XRP/USD': 'XRP-USD',
  'XRP/USDT': 'XRP-USD',
  'BNB/USD': 'BNB-USD',
  'BNB/USDT': 'BNB-USD',
  'ADA/USD': 'ADA-USD',
  'ADA/USDT': 'ADA-USD',
  'DOGE/USD': 'DOGE-USD',
  'DOGE/USDT': 'DOGE-USD',
  'AVAX/USD': 'AVAX-USD',
  'LINK/USD': 'LINK-USD',
  'LTC/USD': 'LTC-USD',
  'DOT/USD': 'DOT-USD',
  'MATIC/USD': 'MATIC-USD',
  US30: '^DJI',
  DOW: '^DJI',
  DJI: '^DJI',
  NAS100: '^NDX',
  US100: '^NDX',
  NDX: '^NDX',
  NASDAQ: '^NDX',
  SPX500: '^GSPC',
  SP500: '^GSPC',
  US500: '^GSPC',
  GER40: '^GDAXI',
  GER30: '^GDAXI',
  DE40: '^GDAXI',
  DAX: '^GDAXI',
  UK100: '^FTSE',
  FTSE: '^FTSE',
  FRA40: '^FCHI',
  CAC40: '^FCHI',
  JP225: '^N225',
  NIKKEI: '^N225',
  HK50: '^HSI',
  HSI: '^HSI',
  IBOV: '^BVSP',
  BVSP: '^BVSP',
};

const KNOWN_CRYPTO_BASES = new Set([
  'BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'ADA', 'DOGE', 'AVAX', 'LINK', 'LTC',
  'DOT', 'MATIC', 'POL', 'ATOM', 'TRX', 'TON', 'SHIB', 'PEPE', 'SUI', 'NEAR',
  'UNI', 'ARB', 'OP', 'APT', 'BCH', 'ETC', 'FIL', 'XLM', 'HBAR', 'AAVE',
]);

const KNOWN_FIAT_CODES = new Set([
  'EUR', 'USD', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'BRL', 'MXN',
  'TRY', 'ZAR', 'SGD', 'HKD', 'NOK', 'SEK', 'PLN', 'INR', 'KRW', 'CNH',
  'XAU', 'XAG', 'XPT', 'XPD',
]);

const DERIV_SYNTHETIC_ASSETS = new Set([
  'R_10',
  'R_25',
  'R_50',
  'R_75',
  'R_100',
  '1HZ10V',
  '1HZ25V',
  '1HZ50V',
  '1HZ75V',
  '1HZ100V',
  'BOOM1000',
  'BOOM500',
  'CRASH1000',
  'CRASH500',
  'STPIND',
  'JD75',
]);

const TIMEFRAME_MINUTES: Record<Timeframe, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
};

const cache = new Map<string, { data: MarketFeedResult; expiresAt: number }>();

export function isOtcOrBrokerCompositeAsset(asset: string): boolean {
  const upper = String(asset || '').trim().toUpperCase();
  if (!upper) return false;
  return /\bOTC\b|\(OTC\)|-OTC|_OTC|COMPOSITE|CRYPTO\s*IDX|ASIA\s*COMPOSITE|EURO\s*COMPOSITE|COMMODITY\s*COMPOSITE|LATAM\s*INDEX|MOON\b/.test(
    upper
  );
}

export function normalizeUniversalAssetSymbol(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'EUR/USD';

  // Keep OTC / broker composite labels intact so callers NEVER mix them with real spot quotes
  if (isOtcOrBrokerCompositeAsset(cleaned)) {
    return cleaned.slice(0, 32);
  }

  // Deriv synthetic human-readable aliases
  const vol1s = cleaned.match(/VOLATILITY\s*(10|25|50|75|100)\s*\(\s*1S\s*\)/);
  if (vol1s) return `1HZ${vol1s[1]}V`;
  const vol = cleaned.match(/VOLATILITY\s*(10|25|50|75|100)\b/);
  if (vol) return `R_${vol[1]}`;
  if (/STEP\s*INDEX/.test(cleaned)) return 'STPIND';
  if (/BOOM\s*1000/.test(cleaned)) return 'BOOM1000';
  if (/BOOM\s*500/.test(cleaned)) return 'BOOM500';
  if (/CRASH\s*1000/.test(cleaned)) return 'CRASH1000';
  if (/CRASH\s*500/.test(cleaned)) return 'CRASH500';

  // Normalize compact or hyphenated pairs (EURUSD, EUR-USD, BTCUSDT, ETH_USD, DOGEUSDT)
  const pairMatch = cleaned.match(/^([A-Z]{3,5})[\s/_-]?(USDT|USDC|USD|EUR|GBP|JPY|AUD|CAD|CHF|NZD|BRL|MXN|TRY|ZAR|SGD|HKD|NOK|SEK|PLN|INR|KRW|CNH|BTC)$/);
  if (pairMatch) {
    const [, base, quote] = pairMatch;
    if (
      base !== quote &&
      ((KNOWN_FIAT_CODES.has(base) && KNOWN_FIAT_CODES.has(quote)) ||
        (KNOWN_CRYPTO_BASES.has(base) && (quote === 'USD' || quote === 'USDT' || quote === 'USDC' || quote === 'EUR' || quote === 'BRL' || quote === 'BTC')))
    ) {
      return `${base}/${quote}`;
    }
  }

  return cleaned.slice(0, 32);
}

export function getSupportedAssets(): string[] {
  return [
    'EUR/USD',
    'GBP/USD',
    'USD/JPY',
    'AUD/USD',
    'USD/CAD',
    'USD/CHF',
    'NZD/USD',
    'EUR/GBP',
    'EUR/JPY',
    'GBP/JPY',
    'USD/BRL',
    'XAU/USD',
    'XAG/USD',
    'XTI/USD',
    'XBR/USD',
    'BTC/USD',
    'ETH/USD',
    'SOL/USD',
    'XRP/USD',
    'BNB/USD',
    'DOGE/USD',
    'US30',
    'NAS100',
    'SPX500',
    'GER40',
    'UK100',
    'JP225',
    'IBOV',
    'R_100',
    'R_75',
    'R_50',
    'R_25',
    'R_10',
    '1HZ100V',
    '1HZ75V',
    '1HZ50V',
    '1HZ25V',
    '1HZ10V',
  ];
}

function resolveYahooTicker(asset: string): string {
  const upper = normalizeUniversalAssetSymbol(asset);
  if (YAHOO_TICKER_MAP[upper]) return YAHOO_TICKER_MAP[upper];
  // Auto-convert generic Forex / Crypto pairs into Yahoo Finance format
  const slashMatch = upper.match(/^([A-Z]{3,5})\/([A-Z]{3,4})$/);
  if (slashMatch) {
    const [, base, quote] = slashMatch;
    if (KNOWN_CRYPTO_BASES.has(base)) {
      const q = quote === 'USDT' || quote === 'USDC' ? 'USD' : quote;
      return `${base}-${q}`;
    }
    if (base === 'XAU') return 'GC=F';
    if (base === 'XAG') return 'SI=F';
    if (base === 'XTI') return 'CL=F';
    if (base === 'XBR') return 'BZ=F';
    return `${base}${quote}=X`;
  }
  // Brazilian B3 stock tickers (e.g. PETR4, VALE3, BOVA11)
  if (/^[A-Z]{4}(3|4|5|6|11)$/.test(upper)) {
    return `${upper}.SA`;
  }
  return upper;
}

export function isValidOhlcCandle(c: Candle): boolean {
  return (
    Number.isFinite(c.time) &&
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

export async function fetchRealMarketCandles(
  asset: string,
  timeframe: Timeframe,
  preferDeriv = false
): Promise<MarketFeedResult> {
  const normalizedAsset = normalizeUniversalAssetSymbol(asset || 'EUR/USD');
  if (isOtcOrBrokerCompositeAsset(normalizedAsset)) {
    return {
      asset: normalizedAsset,
      timeframe,
      candles: [],
      sourceName: 'Mercado OTC/Composto da corretora (somente leitura visual)',
      live: false,
      lastUpdate: new Date().toISOString(),
      error: `${normalizedAsset} é um ativo OTC/composto interno da corretora sem cotação spot externa — leitura feita 100% pelo gráfico visual.`,
    };
  }
  const isDerivSynthetic = DERIV_SYNTHETIC_ASSETS.has(normalizedAsset);
  const cacheKey = `${normalizedAsset}:${timeframe}:${preferDeriv ? 'deriv' : 'spot'}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // Deriv WebSocket for synthetic indices or when Deriv broker is explicitly active and maps the symbol
  if (isDerivSynthetic || (preferDeriv && mapAssetToDerivSymbol(normalizedAsset))) {
    const derivFeed = await fetchDerivCandles(normalizedAsset, timeframe);
    if (derivFeed && derivFeed.candles.length > 0) {
      const result: MarketFeedResult = {
        asset: normalizedAsset,
        timeframe,
        candles: derivFeed.candles,
        sourceName: derivFeed.sourceName,
        live: true,
        lastUpdate: new Date().toISOString(),
      };
      cache.set(cacheKey, { data: result, expiresAt: Date.now() + 1500 });
      return result;
    }

    if (isDerivSynthetic) {
      return {
        asset: normalizedAsset,
        timeframe,
        candles: [],
        sourceName: 'Feed oficial da Deriv indisponível no momento',
        live: false,
        lastUpdate: new Date().toISOString(),
        error: `Não foi possível obter candles em tempo real para ${normalizedAsset}.`,
      };
    }
  }

  const intervalMinutes = TIMEFRAME_MINUTES[timeframe] || 1;
  const krakenPair = KRAKEN_PAIRS[normalizedAsset];

  if (krakenPair) {
    try {
      const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(krakenPair)}&interval=${intervalMinutes}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      let res: Response;
      try {
        res = await fetch(url, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }

      if (res.ok) {
        const json = (await res.json()) as {
          error?: string[];
          result?: Record<string, unknown>;
        };
        if (!json.error?.length && json.result) {
          const pairKey = Object.keys(json.result).find((k) => k !== 'last');
          const rawRows = pairKey ? (json.result[pairKey] as unknown[][]) : [];
          if (Array.isArray(rawRows) && rawRows.length > 0) {
            const candles: Candle[] = rawRows
              .slice(-80)
              .map((row) => ({
                time: Number(row[0]),
                open: Number(row[1]),
                high: Number(row[2]),
                low: Number(row[3]),
                close: Number(row[4]),
                volume: Number(row[6] ?? 0),
              }))
              .filter(isValidOhlcCandle);

            if (candles.length > 0) {
              const result: MarketFeedResult = {
                asset: normalizedAsset,
                timeframe,
                candles,
                sourceName: 'Kraken Multi-Market Feed (Tempo Real)',
                live: true,
                lastUpdate: new Date().toISOString(),
              };
              cache.set(cacheKey, { data: result, expiresAt: Date.now() + 2000 });
              return result;
            }
          }
        }
      }
    } catch {
      // Fallback to Coinbase or Yahoo
    }
  }

  const coinbasePair = COINBASE_PAIRS[normalizedAsset];
  if (coinbasePair) {
    try {
      const granularity = intervalMinutes * 60;
      const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(coinbasePair)}/candles?granularity=${granularity}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { 'User-Agent': 'LOXUS-AI-Market-Reader/1.0' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.ok) {
        const rawRows = (await res.json()) as number[][];
        if (Array.isArray(rawRows) && rawRows.length > 0) {
          const candles: Candle[] = rawRows
            .slice(0, 80)
            .reverse()
            .map((row) => ({
              time: Number(row[0]),
              low: Number(row[1]),
              high: Number(row[2]),
              open: Number(row[3]),
              close: Number(row[4]),
              volume: Number(row[5] ?? 0),
            }))
            .filter(isValidOhlcCandle);

          if (candles.length > 0) {
            const result: MarketFeedResult = {
              asset: normalizedAsset,
              timeframe,
              candles,
              sourceName: 'Coinbase Public Market Feed (Tempo Real)',
              live: true,
              lastUpdate: new Date().toISOString(),
            };
            cache.set(cacheKey, { data: result, expiresAt: Date.now() + 2000 });
            return result;
          }
        }
      }
    } catch {
      // Fallback to Yahoo Finance
    }
  }

  // Universal Multi-Market Yahoo Finance fallback (Forex, Metals, Indices, Energies, Stocks, ETFs, Crypto)
  try {
    const yahooSymbol = resolveYahooTicker(normalizedAsset);
    const range = timeframe === '1m' ? '1d' : '5d';
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${timeframe}&range=${range}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'User-Agent': 'LOXUS-AI-MultiMarket/1.0' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) {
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
      const first = json.chart?.result?.[0];
      const ts = first?.timestamp || [];
      const q = first?.indicators?.quote?.[0];
      if (ts.length > 0 && q) {
        const candles: Candle[] = [];
        for (let i = 0; i < ts.length; i++) {
          const o = q.open?.[i];
          const h = q.high?.[i];
          const l = q.low?.[i];
          const c = q.close?.[i];
          const candidate: Candle = {
            time: Number(ts[i]),
            open: Number(o),
            high: Number(h),
            low: Number(l),
            close: Number(c),
            volume: Number(q.volume?.[i] ?? 0),
          };
          if (typeof o === 'number' && typeof h === 'number' && typeof l === 'number' && typeof c === 'number' && isValidOhlcCandle(candidate)) {
            candles.push(candidate);
          }
        }

        if (candles.length > 0) {
          const result: MarketFeedResult = {
            asset: normalizedAsset,
            timeframe,
            candles: candles.slice(-80),
            sourceName: `Feed Global Multi-Mercado (${yahooSymbol})`,
            live: true,
            lastUpdate: new Date().toISOString(),
          };
          cache.set(cacheKey, { data: result, expiresAt: Date.now() + 2000 });
          return result;
        }
      }
    }
  } catch {
    // Unavailable
  }

  return {
    asset: normalizedAsset,
    timeframe,
    candles: [],
    sourceName: 'Fonte de mercado indisponível',
    live: false,
    lastUpdate: new Date().toISOString(),
    error: `Não foi possível obter candles reais para ${normalizedAsset} nas fontes autorizadas no momento.`,
  };
}
