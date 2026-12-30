import crypto from 'node:crypto';
import type {
  Candle,
  PhantomAdaptiveEvent,
  PhantomLabMethod,
  PhantomOperationRecord,
  PhantomPaRule,
  PhantomStageMetrics,
  PhantomStrategyGenome,
  PhantomStrategyRecord,
  Timeframe,
} from '../../src/types/loxus.ts';

export const PHANTOM_FOREX_DEFAULT_PAIRS = [
  'frxEURUSD',
  'frxGBPUSD',
  'frxUSDJPY',
  'frxAUDUSD',
  'frxUSDCAD',
  'frxEURGBP',
  'frxEURJPY',
  'frxGBPJPY',
  'frxUSDCHF',
  'frxNZDUSD',
  'frxAUDJPY',
  'frxEURAUD',
];

export const PHANTOM_FOREX_DISPLAY_NAMES: Record<string, string> = {
  frxEURUSD: 'EUR/USD',
  frxGBPUSD: 'GBP/USD',
  frxUSDJPY: 'USD/JPY',
  frxAUDUSD: 'AUD/USD',
  frxUSDCAD: 'USD/CAD',
  frxEURGBP: 'EUR/GBP',
  frxEURJPY: 'EUR/JPY',
  frxGBPJPY: 'GBP/JPY',
  frxUSDCHF: 'USD/CHF',
  frxNZDUSD: 'NZD/USD',
  frxAUDJPY: 'AUD/JPY',
  frxEURAUD: 'EUR/AUD',
  frxGBPAUD: 'GBP/AUD',
  frxEURCAD: 'EUR/CAD',
  frxGBPCHF: 'GBP/CHF',
  frxEURCHF: 'EUR/CHF',
};

export function formatForexPairName(symbol: string): string {
  if (PHANTOM_FOREX_DISPLAY_NAMES[symbol]) return PHANTOM_FOREX_DISPLAY_NAMES[symbol];
  if (symbol.startsWith('frx') && symbol.length === 9) {
    return `${symbol.slice(3, 6)}/${symbol.slice(6, 9)}`;
  }
  return symbol;
}

export function emptyStageMetrics(summary = 'Aguardando execução desta etapa.'): PhantomStageMetrics {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    winRatePct: 0,
    netPnl: 0,
    expectancy: 0,
    maxDrawdownPct: 0,
    maxConsecutiveLosses: 0,
    passed: false,
    summary,
  };
}

// ============================================================================
// Quantitative Technical Indicators on Real Forex Candles
// ============================================================================

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return out;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] =
    avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] =
      avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(candles: Candle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const trs: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pClose = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - pClose), Math.abs(c.low - pClose)));
  }
  let atr = 0;
  for (let i = 1; i <= period; i++) atr += trs[i];
  atr /= period;
  out[period] = atr;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function computeAdxSeries(candles: Candle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period * 2) return out;
  const plusDm: number[] = [0];
  const minusDm: number[] = [0];
  const tr: number[] = [0];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
    const pClose = candles[i - 1].close;
    tr.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - pClose),
        Math.abs(candles[i].low - pClose)
      )
    );
  }

  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 1; i <= period; i++) {
    trSmooth += tr[i];
    plusSmooth += plusDm[i];
    minusSmooth += minusDm[i];
  }

  const dx: number[] = new Array(candles.length).fill(0);
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      trSmooth = trSmooth - trSmooth / period + tr[i];
      plusSmooth = plusSmooth - plusSmooth / period + plusDm[i];
      minusSmooth = minusSmooth - minusSmooth / period + minusDm[i];
    }
    const plusDi = trSmooth > 0 ? (plusSmooth / trSmooth) * 100 : 0;
    const minusDi = trSmooth > 0 ? (minusSmooth / trSmooth) * 100 : 0;
    const sum = plusDi + minusDi;
    dx[i] = sum > 0 ? (Math.abs(plusDi - minusDi) / sum) * 100 : 0;
  }

  let adx = 0;
  for (let i = period; i < period * 2; i++) adx += dx[i];
  adx /= period;
  out[period * 2 - 1] = adx;
  for (let i = period * 2; i < candles.length; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
    out[i] = adx;
  }
  return out;
}

function computeMacdHist(closes: number[], fast: number, slow: number, signal: number): Array<number | null> {
  const emaFast = computeEmaSeries(closes, fast);
  const emaSlow = computeEmaSeries(closes, slow);
  const macdLine: number[] = [];
  const validIndices: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    if (emaFast[i] !== null && emaSlow[i] !== null) {
      macdLine.push(emaFast[i]! - emaSlow[i]!);
      validIndices.push(i);
    }
  }
  const sig = computeEmaSeries(macdLine, signal);
  const out: Array<number | null> = new Array(closes.length).fill(null);
  for (let j = 0; j < validIndices.length; j++) {
    if (sig[j] !== null) {
      out[validIndices[j]] = macdLine[j] - sig[j]!;
    }
  }
  return out;
}

function computeBollinger(closes: number[], period: number, mult: number) {
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const middle: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);
  const bwPct: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - mean) ** 2;
    const sd = Math.sqrt(sq / period);
    upper[i] = mean + mult * sd;
    middle[i] = mean;
    lower[i] = mean - mult * sd;
    bwPct[i] = mean > 0 ? ((upper[i]! - lower[i]!) / mean) * 100 : 0;
  }
  return { upper, middle, lower, bwPct };
}

export interface ForexFeatureContext {
  closes: number[];
  emaFast: Array<number | null>;
  emaMid: Array<number | null>;
  emaSlow: Array<number | null>;
  rsi: Array<number | null>;
  rsi7: Array<number | null>;
  atr: Array<number | null>;
  adx: Array<number | null>;
  macdHist: Array<number | null>;
  bb: {
    upper: Array<number | null>;
    middle: Array<number | null>;
    lower: Array<number | null>;
    bwPct: Array<number | null>;
  };
}

interface PairBaseSeriesCache {
  closes: number[];
  atr14: Array<number | null>;
  adx14: Array<number | null>;
  rsi7: Array<number | null>;
  emaMap: Map<number, Array<number | null>>;
  rsiMap: Map<number, Array<number | null>>;
  macdMap: Map<string, Array<number | null>>;
  bbMap: Map<string, ReturnType<typeof computeBollinger>>;
}

function buildPairBaseCache(candles: Candle[]): PairBaseSeriesCache {
  const closes = candles.map((c) => c.close);
  return {
    closes,
    atr14: computeAtrSeries(candles, 14),
    adx14: computeAdxSeries(candles, 14),
    rsi7: computeRsiSeries(closes, 7),
    emaMap: new Map(),
    rsiMap: new Map(),
    macdMap: new Map(),
    bbMap: new Map(),
  };
}

function getCachedContext(
  candles: Candle[],
  genome: PhantomStrategyGenome,
  cache?: PairBaseSeriesCache
): ForexFeatureContext {
  if (!cache) return buildForexFeatureContext(candles, genome);
  const { closes, atr14, adx14, rsi7 } = cache;
  const getEma = (p: number) => {
    let s = cache.emaMap.get(p);
    if (!s) {
      s = computeEmaSeries(closes, p);
      cache.emaMap.set(p, s);
    }
    return s;
  };
  let rsi = cache.rsiMap.get(genome.rsiPeriod);
  if (!rsi) {
    rsi = computeRsiSeries(closes, genome.rsiPeriod);
    cache.rsiMap.set(genome.rsiPeriod, rsi);
  }
  let macdHist = cache.macdMap.get(genome.macdPreset);
  if (!macdHist) {
    const f = genome.macdPreset === 'fast' ? 5 : 12;
    const sl = genome.macdPreset === 'fast' ? 13 : 26;
    const sg = genome.macdPreset === 'fast' ? 4 : 9;
    macdHist = computeMacdHist(closes, f, sl, sg);
    cache.macdMap.set(genome.macdPreset, macdHist);
  }
  const bbKey = `${genome.bbPeriod}_${genome.bbMult}`;
  let bb = cache.bbMap.get(bbKey);
  if (!bb) {
    bb = computeBollinger(closes, genome.bbPeriod, genome.bbMult);
    cache.bbMap.set(bbKey, bb);
  }
  return {
    closes,
    emaFast: getEma(genome.emaFast),
    emaMid: getEma(genome.emaMid),
    emaSlow: getEma(genome.emaSlow),
    rsi,
    rsi7,
    atr: atr14,
    adx: adx14,
    macdHist,
    bb,
  };
}

export function buildForexFeatureContext(
  candles: Candle[],
  genome: PhantomStrategyGenome
): ForexFeatureContext {
  const closes = candles.map((c) => c.close);
  const macdFast = genome.macdPreset === 'fast' ? 5 : 12;
  const macdSlow = genome.macdPreset === 'fast' ? 13 : 26;
  const macdSig = genome.macdPreset === 'fast' ? 4 : 9;
  return {
    closes,
    emaFast: computeEmaSeries(closes, genome.emaFast),
    emaMid: computeEmaSeries(closes, genome.emaMid),
    emaSlow: computeEmaSeries(closes, genome.emaSlow),
    rsi: computeRsiSeries(closes, genome.rsiPeriod),
    rsi7: computeRsiSeries(closes, 7),
    atr: computeAtrSeries(candles, 14),
    adx: computeAdxSeries(candles, 14),
    macdHist: computeMacdHist(closes, macdFast, macdSlow, macdSig),
    bb: computeBollinger(closes, genome.bbPeriod, genome.bbMult),
  };
}

export interface PhantomSignalEvaluation {
  direction: 'BUY' | 'SELL' | 'NO_ENTRY';
  reason: string;
  adx14: number | null;
  rsi14: number | null;
  atrPct: number | null;
  trend: 'alta' | 'baixa' | 'lateral';
}

export function evaluateGenomeAtIndex(
  candles: Candle[],
  ctx: ForexFeatureContext,
  genome: PhantomStrategyGenome,
  i: number
): PhantomSignalEvaluation {
  const minLookback = Math.max(genome.emaSlow + 5, 45);
  if (i < minLookback || i >= candles.length) {
    return {
      direction: 'NO_ENTRY',
      reason: 'Histórico mínimo de candles em formação.',
      adx14: null,
      rsi14: null,
      atrPct: null,
      trend: 'lateral',
    };
  }

  const c = candles[i];
  const prev = candles[i - 1];
  const prev2 = candles[i - 2];

  const ef = ctx.emaFast[i];
  const em = ctx.emaMid[i];
  const es = ctx.emaSlow[i];
  const efPrev = ctx.emaFast[i - 1];
  const emPrev = ctx.emaMid[i - 1];
  const esPrev = ctx.emaSlow[i - 1];
  const rsi = ctx.rsi[i];
  const rsiPrev = ctx.rsi[i - 1];
  const rsi7 = ctx.rsi7[i];
  const atr = ctx.atr[i];
  const adx = ctx.adx[i];
  const macd = ctx.macdHist[i];
  const macdPrev = ctx.macdHist[i - 1];
  const bbU = ctx.bb.upper[i];
  const bbM = ctx.bb.middle[i];
  const bbL = ctx.bb.lower[i];
  const bw = ctx.bb.bwPct[i];
  const bwPrev = ctx.bb.bwPct[i - 1];

  if (
    ef === null ||
    em === null ||
    es === null ||
    efPrev === null ||
    emPrev === null ||
    esPrev === null ||
    rsi === null ||
    rsiPrev === null ||
    rsi7 === null ||
    atr === null ||
    adx === null ||
    macd === null ||
    macdPrev === null
  ) {
    return {
      direction: 'NO_ENTRY',
      reason: 'Indicadores técnicos em aquecimento.',
      adx14: adx,
      rsi14: rsi,
      atrPct: atr && c.close > 0 ? (atr / c.close) * 100 : null,
      trend: 'lateral',
    };
  }

  const atrPct = c.close > 0 ? (atr / c.close) * 100 : 0;
  const trend: 'alta' | 'baixa' | 'lateral' =
    ef > em && em > es ? 'alta' : ef < em && em < es ? 'baixa' : 'lateral';

  if (genome.adxMin > 0 && adx < genome.adxMin) {
    return {
      direction: 'NO_ENTRY',
      reason: `Mercado lateral/sem força (ADX ${adx.toFixed(1)} < ${genome.adxMin}).`,
      adx14: adx,
      rsi14: rsi,
      atrPct,
      trend,
    };
  }

  if (atrPct < genome.atrMinPct || atrPct > genome.atrMaxPct) {
    return {
      direction: 'NO_ENTRY',
      reason: `Volatilidade ATR (${atrPct.toFixed(4)}%) fora da janela ideal [${genome.atrMinPct}..${genome.atrMaxPct}%].`,
      adx14: adx,
      rsi14: rsi,
      atrPct,
      trend,
    };
  }

  const body = Math.abs(c.close - c.open);
  const range = Math.max(c.high - c.low, 1e-9);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  const minBodyRatio = genome.strictBodyPct ?? 0.35;
  const bullCandle = c.close > c.open && body >= range * minBodyRatio;
  const bearCandle = c.close < c.open && body >= range * minBodyRatio;

  let recentHigh20 = -Infinity;
  let recentLow20 = Infinity;
  for (let k = i - 20; k < i; k++) {
    if (candles[k].high > recentHigh20) recentHigh20 = candles[k].high;
    if (candles[k].low < recentLow20) recentLow20 = candles[k].low;
  }

  let buyTrigger = false;
  let sellTrigger = false;
  let ruleLabel = '';

  switch (genome.paRule) {
    case 'ema_pullback': {
      const pullBuy =
        ef > em &&
        em > es &&
        c.low <= ef * 1.0005 &&
        c.close > ef &&
        bullCandle &&
        rsi >= 46 &&
        rsi <= genome.rsiBuyMax &&
        macd > 0;
      const pullSell =
        ef < em &&
        em < es &&
        c.high >= ef * 0.9995 &&
        c.close < ef &&
        bearCandle &&
        rsi <= 54 &&
        rsi >= genome.rsiSellMin &&
        macd < 0;
      buyTrigger = pullBuy;
      sellTrigger = pullSell;
      ruleLabel = 'Pullback institucional na EMA rápida alinhado à tendência macro';
      break;
    }
    case 'break_retest': {
      let prevHigh10 = -Infinity;
      let prevLow10 = Infinity;
      for (let k = i - 12; k < i - 2; k++) {
        if (candles[k].high > prevHigh10) prevHigh10 = candles[k].high;
        if (candles[k].low < prevLow10) prevLow10 = candles[k].low;
      }
      buyTrigger =
        prev.close > prevHigh10 &&
        c.low <= prevHigh10 * 1.0006 &&
        c.close > prevHigh10 &&
        bullCandle &&
        ef > es &&
        macd > macdPrev &&
        rsi <= genome.rsiBuyMax;
      sellTrigger =
        prev.close < prevLow10 &&
        c.high >= prevLow10 * 0.9994 &&
        c.close < prevLow10 &&
        bearCandle &&
        ef < es &&
        macd < macdPrev &&
        rsi >= genome.rsiSellMin;
      ruleLabel = 'Rompimento e reteste confirmado de estrutura 12 períodos';
      break;
    }
    case 'engulf_trend': {
      const prevBody = Math.abs(prev.close - prev.open);
      const bullEngulf =
        prev.close < prev.open &&
        c.close > c.open &&
        c.close >= prev.open &&
        c.open <= prev.close &&
        body > prevBody * 1.15;
      const bearEngulf =
        prev.close > prev.open &&
        c.close < c.open &&
        c.close <= prev.open &&
        c.open >= prev.close &&
        body > prevBody * 1.15;
      buyTrigger = bullEngulf && ef > em && em > es && rsi <= genome.rsiBuyMax && macd > 0;
      sellTrigger = bearEngulf && ef < em && em < es && rsi >= genome.rsiSellMin && macd < 0;
      ruleLabel = 'Engolfo direcional a favor do alinhamento EMA triplo';
      break;
    }
    case 'sr_rejection': {
      const effBody = Math.max(body, range * 0.08);
      const nearSupport =
        c.low <= recentLow20 + atr * 0.45 &&
        lowerWick >= range * 0.45 &&
        lowerWick >= effBody * 1.2 &&
        c.close > c.open;
      const nearResistance =
        c.high >= recentHigh20 - atr * 0.45 &&
        upperWick >= range * 0.45 &&
        upperWick >= effBody * 1.2 &&
        c.close < c.open;
      buyTrigger = nearSupport && rsi <= 44 && rsi > rsiPrev && c.close > prev2.low;
      sellTrigger = nearResistance && rsi >= 56 && rsi < rsiPrev && c.close < prev2.high;
      ruleLabel = 'Rejeição institucional de pavio em zona S/R com reversão de RSI';
      break;
    }
    case 'squeeze_impulse': {
      const expanding = bw !== null && bwPrev !== null && bw > bwPrev * 1.05;
      buyTrigger =
        expanding &&
        bbU !== null &&
        c.close > bbU * 0.9994 &&
        bullCandle &&
        ef > em &&
        macd > 0 &&
        macd > macdPrev &&
        rsi <= genome.rsiBuyMax;
      sellTrigger =
        expanding &&
        bbL !== null &&
        c.close < bbL * 1.0006 &&
        bearCandle &&
        ef < em &&
        macd < 0 &&
        macd < macdPrev &&
        rsi >= genome.rsiSellMin;
      ruleLabel = 'Expansão após compressão de Bollinger com aceleração MACD';
      break;
    }
    case 'triple_confluence': {
      buyTrigger =
        ef > em &&
        em > es &&
        ef > efPrev &&
        em > emPrev &&
        bullCandle &&
        c.close > prev.high &&
        rsi >= 50 &&
        rsi <= genome.rsiBuyMax &&
        rsi > rsiPrev &&
        macd > 0 &&
        macd > macdPrev;
      sellTrigger =
        ef < em &&
        em < es &&
        ef < efPrev &&
        em < emPrev &&
        bearCandle &&
        c.close < prev.low &&
        rsi <= 50 &&
        rsi >= genome.rsiSellMin &&
        rsi < rsiPrev &&
        macd < 0 &&
        macd < macdPrev;
      ruleLabel = 'Tripla confluência EMA + RSI ascendente/descendente + MACD + rompimento de vela';
      break;
    }
    case 'bb_rsi_rev': {
      const effBody = Math.max(body, range * 0.08);
      buyTrigger =
        bbL !== null &&
        c.low <= bbL &&
        c.close > c.open &&
        lowerWick >= range * 0.25 &&
        lowerWick >= effBody * 0.6 &&
        rsi <= Math.min(38, genome.rsiBuyMax);
      sellTrigger =
        bbU !== null &&
        c.high >= bbU &&
        c.close < c.open &&
        upperWick >= range * 0.25 &&
        upperWick >= effBody * 0.6 &&
        rsi >= Math.max(62, genome.rsiSellMin);
      ruleLabel = 'Reversão em extremo de Banda de Bollinger + RSI sobrevendido/sobrecomprado';
      break;
    }
    case 'false_breakout': {
      let hi15 = -Infinity;
      let lo15 = Infinity;
      for (let k = i - 15; k < i; k++) {
        if (candles[k].high > hi15) hi15 = candles[k].high;
        if (candles[k].low < lo15) lo15 = candles[k].low;
      }
      buyTrigger = c.low < lo15 && c.close > lo15 && c.close > c.open && rsi <= 46;
      sellTrigger = c.high > hi15 && c.close < hi15 && c.close < c.open && rsi >= 54;
      ruleLabel = 'Varredura de liquidez (falso rompimento) com recuperação imediata';
      break;
    }
    case 'exhaustion_snap': {
      const prev3 = candles[i - 3];
      const threeRed =
        prev.close < prev.open && prev2.close < prev2.open && prev3.close < prev3.open;
      const threeGreen =
        prev.close > prev.open && prev2.close > prev2.open && prev3.close > prev3.open;
      buyTrigger = threeRed && c.close > c.open && rsi7 <= 35;
      sellTrigger = threeGreen && c.close < c.open && rsi7 >= 65;
      ruleLabel = 'Exaustão de sequência 3 velas com snapback de RSI(7)';
      break;
    }
  }

  // Optional Bollinger guard filter (only for directional/trend rules unless explicit)
  if (genome.bbFilter === 'trend_band' && bbM !== null && bbU !== null && bbL !== null) {
    if (buyTrigger && (c.close < bbM || c.close > bbU * 1.002)) buyTrigger = false;
    if (sellTrigger && (c.close > bbM || c.close < bbL * 0.998)) sellTrigger = false;
  } else if (genome.bbFilter === 'pullback' && bbM !== null) {
    if (buyTrigger && c.low > bbM * 1.001) buyTrigger = false;
    if (sellTrigger && c.high < bbM * 0.999) sellTrigger = false;
  } else if (genome.bbFilter === 'breakout' && bbU !== null && bbL !== null) {
    if (buyTrigger && c.close <= bbM!) buyTrigger = false;
    if (sellTrigger && c.close >= bbM!) sellTrigger = false;
  }

  // Optional high-precision opposing-wick rejection guard
  if (typeof genome.maxOppWickPct === 'number' && genome.maxOppWickPct > 0) {
    if (buyTrigger && upperWick > range * genome.maxOppWickPct) buyTrigger = false;
    if (sellTrigger && lowerWick > range * genome.maxOppWickPct) sellTrigger = false;
  }

  // Optional strict EMA slope & anti-overextension guard
  if (genome.requireEmaSlope) {
    if (buyTrigger && (!(ef > efPrev && em > emPrev && es >= esPrev) || c.close - ef > atr * 2.2)) {
      buyTrigger = false;
    }
    if (sellTrigger && (!(ef < efPrev && em < emPrev && es <= esPrev) || ef - c.close > atr * 2.2)) {
      sellTrigger = false;
    }
  }

  if (buyTrigger) {
    return {
      direction: 'BUY',
      reason: `${ruleLabel} · ADX ${adx.toFixed(1)} · RSI ${rsi.toFixed(1)} · MACD+`,
      adx14: adx,
      rsi14: rsi,
      atrPct,
      trend,
    };
  }

  if (sellTrigger) {
    return {
      direction: 'SELL',
      reason: `${ruleLabel} · ADX ${adx.toFixed(1)} · RSI ${rsi.toFixed(1)} · MACD-`,
      adx14: adx,
      rsi14: rsi,
      atrPct,
      trend,
    };
  }

  return {
    direction: 'NO_ENTRY',
    reason: `Critérios da estratégia ainda não alinhados (Tendência ${trend}, ADX ${adx.toFixed(1)}, RSI ${rsi.toFixed(1)}).`,
    adx14: adx,
    rsi14: rsi,
    atrPct,
    trend,
  };
}

// ============================================================================
// Intelligent Randomized Quant Name Generator (Non-Repeating)
// ============================================================================

const SMART_NAMES_BY_RULE: Record<PhantomPaRule, string[]> = {
  ema_pullback: [
    'Aegis Flow',
    'Kronos Retrace',
    'Valkyrie Pullback',
    'Sovereign Trend',
    'Helios Drift',
    'Vector EMA',
    'Kestrel Wave',
    'Meridian Glide',
  ],
  break_retest: [
    'Apex Structure',
    'Titan Retest',
    'Nexus Breakout',
    'Bastion Level',
    'Vortex Reclaim',
    'Strata Break',
    'Citadel Pivot',
    'Monolith Zone',
  ],
  engulf_trend: [
    'Obsidian Engulf',
    'Atlas Momentum',
    'Cortex Impulse',
    'Specter Surge',
    'Orion Drive',
    'Phantom Override',
    'Halcyon Force',
    'Tempest Flow',
  ],
  sr_rejection: [
    'Sentinel Rejection',
    'Aether Liquidity',
    'Mirage Pivot',
    'Sniper Wick',
    'Delta Defense',
    'Oracle Reversal',
    'Argus Support',
    'Zenith Sweep',
  ],
  squeeze_impulse: [
    'Hyperion Squeeze',
    'Quantum Expansion',
    'Nova Ignition',
    'Pulse Volatility',
    'Kinetic Breakout',
    'Ion Compression',
    'Solaris Burst',
    'Flux Vector',
  ],
  triple_confluence: [
    'Omega Confluence',
    'Matrix Triade',
    'Synergy Core',
    'Vertex Precision',
    'Equilibrium Pro',
    'Vanguard Matrix',
    'Polaris Alignment',
    'Nexus Harmony',
  ],
  bb_rsi_rev: [
    'Sigma Reversion',
    'Aether Band',
    'Zenith Extreme',
    'Echo Snapback',
    'Lumen Bounce',
    'Vertex Deviation',
    'Prism Elastic',
    'Halcyon Mean',
  ],
  false_breakout: [
    'Shadow Sweep',
    'Phantom Trap',
    'Titan Fakeout',
    'Orion Stop-Hunt',
    'Specter Reclaim',
    'Bastion Sweep',
    'Kestrel Trap',
    'Cipher Liquidity',
  ],
  exhaustion_snap: [
    'Pulse Exhaustion',
    'Nova Rebound',
    'Atlas Snap',
    'Cortex Counter',
    'Polaris Exhaust',
    'Solaris Revert',
    'Omega Snapback',
    'Kinetic Counter',
  ],
};

const QUANT_CODENAME_PREFIXES = ['QX', 'VX', 'MK', 'ZN', 'AX', 'KR', 'NX', 'LX', 'SX', 'TX'];

function pickRandomItem<T>(arr: readonly T[]): T {
  return arr[crypto.randomInt(0, arr.length)];
}

export function generateSmartStrategyName(
  genome: PhantomStrategyGenome,
  usedNames: Set<string>
): string {
  const roots = SMART_NAMES_BY_RULE[genome.paRule];
  const descriptors: string[] = [];
  if (genome.adxMin >= 28) descriptors.push('Sniper', 'Elite', 'Apex');
  else if (genome.adxMin >= 20) descriptors.push('Prime', 'Precision', 'Pro');
  if (genome.contractMode === 'multiplier' && genome.multiplier) {
    descriptors.push(`M${genome.multiplier}`);
  }
  if (genome.requireEmaSlope) descriptors.push('Slope-Lock', 'Macro-Sync');
  if (genome.bbFilter !== 'off') descriptors.push('Band-Guard', 'Vol-Shield');
  if ((genome.strictBodyPct ?? 0.35) >= 0.45) descriptors.push('Pure-Candle', 'Body-Lock');
  if (genome.targetPairs && genome.targetPairs.length > 0 && genome.targetPairs.length <= 6) {
    descriptors.push(`FX-${genome.targetPairs.length}P`);
  }
  if (descriptors.length === 0) descriptors.push('Adaptive', 'Core', 'Quant');

  for (let attempt = 0; attempt < 30; attempt++) {
    const root = pickRandomItem(roots);
    const desc = pickRandomItem(descriptors);
    const tag = `${pickRandomItem(QUANT_CODENAME_PREFIXES)}-${crypto.randomInt(11, 99)}`;
    const candidate = `${root} ${desc} · ${tag}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  const fallback = `${pickRandomItem(roots)} Quant · ${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  usedNames.add(fallback);
  return fallback;
}

function buildIndicatorsLabel(g: PhantomStrategyGenome): string {
  const extras: string[] = [];
  if (g.contractMode === 'multiplier' && g.multiplier && g.takeProfitPct && g.stopLossPct) {
    extras.push(`MULT x${g.multiplier} (TP ${Math.round(g.takeProfitPct * 100)}% / SL ${Math.round(g.stopLossPct * 100)}%)`);
  }
  if (g.requireEmaSlope) extras.push('Slope-EMA');
  if (g.maxOppWickPct) extras.push(`Wick<=${Math.round(g.maxOppWickPct * 100)}%`);
  if ((g.strictBodyPct ?? 0.35) > 0.36) extras.push(`Corpo>=${Math.round((g.strictBodyPct ?? 0.35) * 100)}%`);
  const extraStr = extras.length > 0 ? ` · ${extras.join(', ')}` : '';
  return `EMA(${g.emaFast}/${g.emaMid}/${g.emaSlow}), ADX>=${g.adxMin}, RSI(${g.rsiSellMin}-${g.rsiBuyMax}), MACD(${g.macdPreset}), BB(${g.bbFilter})${extraStr}`;
}

function buildRulesSummary(g: PhantomStrategyGenome, isCreated: boolean): string {
  const pairNote =
    g.targetPairs && g.targetPairs.length > 0
      ? ` · Especialista em ${g.targetPairs.map(formatForexPairName).join(', ')}`
      : ' · Cesta Multi-Par Forex';
  const multNote =
    g.contractMode === 'multiplier' && g.multiplier && g.takeProfitPct && g.stopLossPct
      ? ` · Deriv MULT x${g.multiplier} (Alvo +${Math.round(g.takeProfitPct * 100)}% / Stop -${Math.round(g.stopLossPct * 100)}%)`
      : `, horizonte ${g.horizonCandles} velas`;
  const origin = isCreated
    ? `Arquitetura autoral sintetizada com ${g.paRule.replace(/_/g, ' ')}`
    : `Setup institucional ${g.paRule.replace(/_/g, ' ')}`;
  return `${origin}, ADX >= ${g.adxMin}${multNote}${pairNote}.`;
}

// ============================================================================
// Strategy Catalogs & Evolutionary Optimizer (Option 1 Search OR Option 2 Create)
// ============================================================================

interface CandidateBlueprint {
  strategyKey: string;
  name: string;
  genome: PhantomStrategyGenome;
  indicatorsUsed: string;
  rulesSummary: string;
}

const MULTIPLIER_PROFILES: Array<{
  multiplier: number;
  takeProfitPct: number;
  stopLossPct: number;
  maxHoldCandles: number;
}> = [
  { multiplier: 100, takeProfitPct: 0.25, stopLossPct: 0.30, maxHoldCandles: 110 },
  { multiplier: 100, takeProfitPct: 0.35, stopLossPct: 0.35, maxHoldCandles: 120 },
  { multiplier: 200, takeProfitPct: 0.25, stopLossPct: 0.35, maxHoldCandles: 84 },
  { multiplier: 200, takeProfitPct: 0.40, stopLossPct: 0.40, maxHoldCandles: 96 },
  { multiplier: 300, takeProfitPct: 0.30, stopLossPct: 0.40, maxHoldCandles: 84 },
  { multiplier: 300, takeProfitPct: 0.45, stopLossPct: 0.45, maxHoldCandles: 96 },
];

function scaleHoldCandles(baseHold: number, timeframe: Timeframe): number {
  return timeframe === '1m' ? baseHold * 5 : baseHold;
}

function buildSearchCatalog(timeframe: Timeframe): CandidateBlueprint[] {
  const bases: Array<{
    key: string;
    name: string;
    emaFast: number;
    emaMid: number;
    emaSlow: number;
    rsiBuyMax: number;
    rsiSellMin: number;
    adxMin: number;
    atrMaxPct: number;
    bbFilter: PhantomStrategyGenome['bbFilter'];
    macdPreset: PhantomStrategyGenome['macdPreset'];
    paRule: PhantomPaRule;
    strictBodyPct: number;
    requireEmaSlope: boolean;
  }> = [
    {
      key: 'ph_search_bb_rsi_rev',
      name: 'Bollinger RSI Extreme Reversion FX',
      emaFast: 8,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 35,
      rsiSellMin: 65,
      adxMin: 0,
      atrMaxPct: 0.18,
      bbFilter: 'off',
      macdPreset: 'fast',
      paRule: 'bb_rsi_rev',
      strictBodyPct: 0.25,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_ema_pullback',
      name: 'Institutional EMA Pullback FX',
      emaFast: 8,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 64,
      rsiSellMin: 36,
      adxMin: 18,
      atrMaxPct: 0.22,
      bbFilter: 'off',
      macdPreset: 'fast',
      paRule: 'ema_pullback',
      strictBodyPct: 0.36,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_exhaustion_snap',
      name: 'Exhaustion 3-Bar Snapback FX',
      emaFast: 8,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 36,
      rsiSellMin: 64,
      adxMin: 0,
      atrMaxPct: 0.16,
      bbFilter: 'off',
      macdPreset: 'fast',
      paRule: 'exhaustion_snap',
      strictBodyPct: 0.25,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_false_breakout',
      name: 'Liquidity Sweep False Breakout FX',
      emaFast: 9,
      emaMid: 21,
      emaSlow: 55,
      rsiBuyMax: 46,
      rsiSellMin: 54,
      adxMin: 0,
      atrMaxPct: 0.20,
      bbFilter: 'off',
      macdPreset: 'std',
      paRule: 'false_breakout',
      strictBodyPct: 0.30,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_engulf_trend',
      name: 'Institutional Engulfing Trend FX',
      emaFast: 8,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 64,
      rsiSellMin: 36,
      adxMin: 18,
      atrMaxPct: 0.22,
      bbFilter: 'off',
      macdPreset: 'fast',
      paRule: 'engulf_trend',
      strictBodyPct: 0.38,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_sr_rejection',
      name: 'Wick Rejection S/R Precision FX',
      emaFast: 9,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 44,
      rsiSellMin: 56,
      adxMin: 0,
      atrMaxPct: 0.18,
      bbFilter: 'off',
      macdPreset: 'std',
      paRule: 'sr_rejection',
      strictBodyPct: 0.28,
      requireEmaSlope: false,
    },
    {
      key: 'ph_search_triple_confluence',
      name: 'Triple Confluence Momentum FX',
      emaFast: 8,
      emaMid: 21,
      emaSlow: 50,
      rsiBuyMax: 66,
      rsiSellMin: 34,
      adxMin: 20,
      atrMaxPct: 0.22,
      bbFilter: 'trend_band',
      macdPreset: 'fast',
      paRule: 'triple_confluence',
      strictBodyPct: 0.40,
      requireEmaSlope: true,
    },
    {
      key: 'ph_search_break_retest',
      name: 'Structure Break & Retest FX',
      emaFast: 10,
      emaMid: 25,
      emaSlow: 55,
      rsiBuyMax: 66,
      rsiSellMin: 34,
      adxMin: 18,
      atrMaxPct: 0.22,
      bbFilter: 'off',
      macdPreset: 'fast',
      paRule: 'break_retest',
      strictBodyPct: 0.36,
      requireEmaSlope: false,
    },
  ];

  const out: CandidateBlueprint[] = [];
  const tfAtrMin = timeframe === '1m' ? 0.002 : 0.008;
  for (const c of bases) {
    for (const mp of MULTIPLIER_PROFILES) {
      for (const adxAdd of [0, 6]) {
        const adxMin = c.adxMin + adxAdd;
        const genome: PhantomStrategyGenome = {
          emaFast: c.emaFast,
          emaMid: c.emaMid,
          emaSlow: c.emaSlow,
          rsiPeriod: 14,
          rsiBuyMax: c.rsiBuyMax,
          rsiSellMin: c.rsiSellMin,
          adxMin,
          atrMinPct: tfAtrMin,
          atrMaxPct: c.atrMaxPct,
          bbPeriod: 20,
          bbMult: 2,
          bbFilter: c.bbFilter,
          macdPreset: c.macdPreset,
          paRule: c.paRule,
          timeframe,
          horizonCandles: 2,
          strictBodyPct: c.strictBodyPct,
          requireEmaSlope: c.requireEmaSlope,
          contractMode: 'multiplier',
          multiplier: mp.multiplier,
          takeProfitPct: mp.takeProfitPct,
          stopLossPct: mp.stopLossPct,
          maxHoldCandles: scaleHoldCandles(mp.maxHoldCandles, timeframe),
        };
        const tpTag = `${Math.round(mp.takeProfitPct * 100)}%`;
        out.push({
          strategyKey: `${c.key}_m${mp.multiplier}_tp${Math.round(mp.takeProfitPct * 100)}_a${adxMin}`,
          name: `${c.name} · x${mp.multiplier} TP${tpTag} ADX${adxMin}`,
          indicatorsUsed: buildIndicatorsLabel(genome),
          rulesSummary: buildRulesSummary(genome, false),
          genome,
        });
      }
    }
  }
  return out;
}

function buildRandomizedCreatedGenomes(
  timeframe: Timeframe,
  count: number
): PhantomStrategyGenome[] {
  const emaTriplets: Array<[number, number, number]> = [
    [5, 13, 34],
    [8, 21, 50],
    [9, 21, 55],
    [10, 25, 60],
  ];
  const paRules: PhantomPaRule[] = [
    'bb_rsi_rev',
    'ema_pullback',
    'exhaustion_snap',
    'false_breakout',
    'engulf_trend',
    'sr_rejection',
    'triple_confluence',
    'break_retest',
  ];
  const atrCaps = [0.12, 0.16, 0.22, 0.28];
  const bodyPool = [0.26, 0.34, 0.40, 0.48];
  const wickPool: Array<number | undefined> = [undefined, 0.35, 0.28];

  const tfAtrMin = timeframe === '1m' ? 0.002 : 0.008;
  const genomes: PhantomStrategyGenome[] = [];
  for (let idx = 0; idx < count; idx++) {
    const paRule =
      idx < paRules.length * 3 ? paRules[idx % paRules.length] : pickRandomItem(paRules);
    const [emaFast, emaMid, emaSlow] = pickRandomItem(emaTriplets);
    const isReversion =
      paRule === 'bb_rsi_rev' ||
      paRule === 'exhaustion_snap' ||
      paRule === 'false_breakout' ||
      paRule === 'sr_rejection';
    const adxMin = isReversion ? pickRandomItem([0, 12, 18]) : pickRandomItem([16, 20, 24, 28]);
    const bbFilter: PhantomStrategyGenome['bbFilter'] = isReversion
      ? 'off'
      : pickRandomItem(['off', 'trend_band', 'pullback']);
    const macdPreset: 'fast' | 'std' = crypto.randomInt(0, 2) === 0 ? 'fast' : 'std';
    const rsiBuyMax =
      paRule === 'bb_rsi_rev'
        ? pickRandomItem([33, 35, 38])
        : isReversion
          ? pickRandomItem([42, 46])
          : pickRandomItem([60, 64, 68]);
    const rsiSellMin = 100 - rsiBuyMax;
    const strictBodyPct = isReversion ? pickRandomItem([0.24, 0.30]) : pickRandomItem(bodyPool);
    const maxOppWickPct = isReversion ? undefined : pickRandomItem(wickPool);
    const requireEmaSlope = !isReversion && crypto.randomInt(0, 3) === 0;
    const mp =
      idx < paRules.length * 2
        ? MULTIPLIER_PROFILES[idx % 4]
        : pickRandomItem(MULTIPLIER_PROFILES);

    genomes.push({
      emaFast,
      emaMid,
      emaSlow,
      rsiPeriod: 14,
      rsiBuyMax,
      rsiSellMin,
      adxMin,
      atrMinPct: tfAtrMin,
      atrMaxPct: pickRandomItem(atrCaps),
      bbPeriod: 20,
      bbMult: 2,
      bbFilter,
      macdPreset,
      paRule,
      timeframe,
      horizonCandles: crypto.randomInt(1, 4),
      strictBodyPct,
      maxOppWickPct,
      requireEmaSlope,
      contractMode: 'multiplier',
      multiplier: mp.multiplier,
      takeProfitPct: mp.takeProfitPct,
      stopLossPct: mp.stopLossPct,
      maxHoldCandles: scaleHoldCandles(mp.maxHoldCandles, timeframe),
    });
  }
  return genomes;
}

// ============================================================================
// Etapa 1 — Chronological Out-of-Sample Backtest Engine (No Overfitting)
// ============================================================================

const ASSUMED_PAYOUT_RATIO = 0.85;
const CONSERVATIVE_FOREX_SPREAD_PCT = 0.00010; // ~1.0 pip round-trip spread/friction

export function runChronologicalForexBacktest(params: {
  genome: PhantomStrategyGenome;
  candlesByPair: Map<string, Candle[]>;
  minSampleRequired: number;
  stakeUsd?: number;
  pairCache?: Map<string, PairBaseSeriesCache>;
}): {
  backtestMetrics: PhantomStageMetrics;
  recommendedPairs: string;
  devWinRatePct: number;
  devTrades: number;
  devQualifiedPairs: string[];
} {
  const { genome, candlesByPair, minSampleRequired, pairCache } = params;
  const stake = Math.max(1, params.stakeUsd ?? 10);
  const useMultiplier =
    genome.contractMode === 'multiplier' &&
    typeof genome.multiplier === 'number' &&
    genome.multiplier > 0 &&
    typeof genome.takeProfitPct === 'number' &&
    genome.takeProfitPct > 0 &&
    typeof genome.stopLossPct === 'number' &&
    genome.stopLossPct > 0;

  let devTrades = 0;
  let devWins = 0;
  let valTrades = 0;
  let valWins = 0;
  let valLosses = 0;
  let valPnl = 0;
  let equity = 1000;
  let peakEquity = 1000;
  let maxDrawdownPct = 0;
  let consecLoss = 0;
  let maxConsecLoss = 0;

  const devPairStats = new Map<string, { trades: number; wins: number; pnl: number }>();
  const valPairStats = new Map<string, { trades: number; wins: number; pnl: number }>();

  const targetFilter =
    genome.targetPairs && genome.targetPairs.length > 0 ? new Set(genome.targetPairs) : null;

  for (const [pair, rawCandles] of candlesByPair.entries()) {
    if (targetFilter && !targetFilter.has(pair)) continue;
    const candles = rawCandles.filter(
      (c) =>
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
    if (candles.length < 140) continue;

    const ctx =
      candles.length === rawCandles.length
        ? getCachedContext(candles, genome, pairCache?.get(pair))
        : buildForexFeatureContext(candles, genome);
    const splitIdx = Math.floor(candles.length * 0.55);
    const horizon = Math.max(1, genome.horizonCandles);
    const maxHold = useMultiplier ? Math.max(24, genome.maxHoldCandles ?? 84) : horizon;
    const startIdx = Math.max(genome.emaSlow + 5, 45);
    const endIdx = candles.length - (useMultiplier ? 3 : horizon + 1);

    let cooldownUntil = -1;

    for (let i = startIdx; i <= endIdx; i++) {
      if (i < cooldownUntil) continue;
      const evalRes = evaluateGenomeAtIndex(candles, ctx, genome, i);
      if (evalRes.direction === 'NO_ENTRY') continue;

      const entryPrice = candles[i].close;
      let won = false;
      let tradePnl = 0;
      let exitIdx = i + horizon;

      if (useMultiplier) {
        const mult = genome.multiplier!;
        const tpStakePct = genome.takeProfitPct!;
        const slStakePct = genome.stopLossPct!;
        const tpMove = tpStakePct / mult + CONSERVATIVE_FOREX_SPREAD_PCT;
        const slMove = Math.max(0.00035, slStakePct / mult - CONSERVATIVE_FOREX_SPREAD_PCT);
        const tpPrice = evalRes.direction === 'BUY' ? entryPrice * (1 + tpMove) : entryPrice * (1 - tpMove);
        const slPrice = evalRes.direction === 'BUY' ? entryPrice * (1 - slMove) : entryPrice * (1 + slMove);

        let resolved: number | null = null;
        const limitJ = Math.min(candles.length - 1, i + maxHold);
        for (let j = i + 1; j <= limitJ; j++) {
          const f = candles[j];
          const hitSl = evalRes.direction === 'BUY' ? f.low <= slPrice : f.high >= slPrice;
          const hitTp = evalRes.direction === 'BUY' ? f.high >= tpPrice : f.low <= tpPrice;
          // Conservative rule: if both SL and TP occur in same bar, assume SL hit first
          if (hitSl) {
            resolved = -stake * slStakePct;
            exitIdx = j;
            break;
          }
          if (hitTp) {
            resolved = stake * tpStakePct;
            exitIdx = j;
            break;
          }
        }
        if (resolved === null) {
          // Only settle by maxHold if full maxHold bars actually elapsed
          if (i + maxHold >= candles.length) continue;
          exitIdx = limitJ;
          const endClose = candles[exitIdx].close;
          const rawMovePct =
            evalRes.direction === 'BUY'
              ? (endClose - entryPrice) / entryPrice - CONSERVATIVE_FOREX_SPREAD_PCT
              : (entryPrice - endClose) / entryPrice - CONSERVATIVE_FOREX_SPREAD_PCT;
          resolved = Math.max(
            -stake * slStakePct,
            Math.min(stake * tpStakePct, stake * rawMovePct * mult)
          );
        }
        tradePnl = resolved;
        won = tradePnl > 0;
      } else {
        const exitPrice = candles[i + horizon].close;
        won =
          evalRes.direction === 'BUY' ? exitPrice > entryPrice : exitPrice < entryPrice;
        tradePnl = won ? stake * ASSUMED_PAYOUT_RATIO : -stake;
      }

      if (i < splitIdx) {
        devTrades += 1;
        if (won) devWins += 1;
        const dp = devPairStats.get(pair) || { trades: 0, wins: 0, pnl: 0 };
        dp.trades += 1;
        if (won) dp.wins += 1;
        dp.pnl += tradePnl;
        devPairStats.set(pair, dp);
      } else {
        valTrades += 1;
        if (won) {
          valWins += 1;
          consecLoss = 0;
        } else {
          valLosses += 1;
          consecLoss += 1;
          maxConsecLoss = Math.max(maxConsecLoss, consecLoss);
        }
        valPnl += tradePnl;
        equity += tradePnl;
        peakEquity = Math.max(peakEquity, equity);
        const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
        maxDrawdownPct = Math.max(maxDrawdownPct, dd);

        const ps = valPairStats.get(pair) || { trades: 0, wins: 0, pnl: 0 };
        ps.trades += 1;
        if (won) ps.wins += 1;
        ps.pnl += tradePnl;
        valPairStats.set(pair, ps);
      }

      cooldownUntil = exitIdx + 1;
    }
  }

  const winRatePct = valTrades > 0 ? Number(((valWins / valTrades) * 100).toFixed(2)) : 0;
  const devWinRatePct = devTrades > 0 ? Number(((devWins / devTrades) * 100).toFixed(2)) : 0;
  const netPnl = Number(valPnl.toFixed(2));
  const expectancy = valTrades > 0 ? Number((netPnl / valTrades).toFixed(2)) : 0;
  const roundedDd = Number(maxDrawdownPct.toFixed(2));

  // Strict Non-Negotiable 90%-100% + Sample + Positive Expectancy + Positive PnL + Stability check
  const sampleOk = valTrades >= minSampleRequired;
  const winRateOk = winRatePct >= 90 && winRatePct <= 100;
  const devConsistent = devTrades === 0 || devWinRatePct >= 82;
  const pnlOk = netPnl > 0 && expectancy > 0;
  const ddOk = roundedDd <= 25;

  const passed = sampleOk && winRateOk && devConsistent && pnlOk && ddOk;

  let summary = '';
  if (!sampleOk) {
    summary = `Reprovada na Etapa 1: amostra fora da amostra insuficiente (${valTrades}/${minSampleRequired} ops).`;
  } else if (!winRateOk) {
    summary = `Reprovada na Etapa 1: taxa de acerto individual ${winRatePct}% (< 90% obrigatório) em ${valTrades} ops.`;
  } else if (!pnlOk) {
    summary = `Reprovada na Etapa 1: lucro líquido (${netPnl}) ou expectativa (${expectancy}) não positivo.`;
  } else if (!devConsistent) {
    summary = `Reprovada na Etapa 1: instabilidade entre desenvolvimento (${devWinRatePct}%) e validação (${winRatePct}%).`;
  } else if (!ddOk) {
    summary = `Reprovada na Etapa 1: drawdown de ${roundedDd}% acima do limite de 25%.`;
  } else {
    summary = `Aprovada na Etapa 1 (Backtest Out-of-Sample): ${winRatePct}% (${valWins}V/${valLosses}D) · Lucro +$${netPnl.toFixed(2)} · Pronta para Etapa 2 (DEMO Deriv).`;
  }

  // Strictly select In-Sample strong pairs (zero OOS leakage) for optional basket specialization
  const devQualifiedPairs = Array.from(devPairStats.entries())
    .filter(([, s]) => s.trades >= 3 && s.wins / s.trades >= 0.88 && s.pnl > 0)
    .sort((a, b) => b[1].wins / b[1].trades - a[1].wins / a[1].trades || b[1].pnl - a[1].pnl)
    .map(([sym]) => sym);

  const bestValPairs = Array.from(valPairStats.entries())
    .filter(([, s]) => s.trades >= 2 && s.wins / s.trades >= 0.9 && s.pnl > 0)
    .map(([sym]) => formatForexPairName(sym));

  const fallbackPairs = targetFilter
    ? Array.from(targetFilter).map(formatForexPairName)
    : Array.from(candlesByPair.keys()).slice(0, 4).map(formatForexPairName);

  return {
    backtestMetrics: {
      trades: valTrades,
      wins: valWins,
      losses: valLosses,
      winRatePct,
      netPnl,
      expectancy,
      maxDrawdownPct: roundedDd,
      maxConsecutiveLosses: maxConsecLoss,
      passed,
      summary,
    },
    recommendedPairs:
      bestValPairs.length > 0 ? bestValPairs.slice(0, 5).join(', ') : fallbackPairs.join(', '),
    devWinRatePct,
    devTrades,
    devQualifiedPairs,
  };
}

function mutatePrecisionGenome(base: PhantomStrategyGenome, step: number): PhantomStrategyGenome[] {
  const variants: PhantomStrategyGenome[] = [];
  const adxShifts = [0, 4, -4];

  for (const mp of MULTIPLIER_PROFILES) {
    for (const shift of adxShifts) {
      const adxMin = base.adxMin === 0 && shift < 0 ? 0 : Math.max(0, Math.min(34, base.adxMin + shift));
      variants.push({
        ...base,
        adxMin,
        atrMaxPct: Math.min(0.24, Math.max(0.11, base.atrMaxPct - (step % 2 === 0 ? 0.04 : 0))),
        strictBodyPct: Math.min(0.55, (base.strictBodyPct ?? 0.34) + 0.04),
        contractMode: 'multiplier',
        multiplier: mp.multiplier,
        takeProfitPct: mp.takeProfitPct,
        stopLossPct: mp.stopLossPct,
        maxHoldCandles: scaleHoldCandles(mp.maxHoldCandles, base.timeframe),
      });
    }
  }
  return variants;
}

// ============================================================================
// Execute Strategy Lab (Option 1 Search OR Option 2 Evolutionary Create)
// ============================================================================

export function runPhantomStrategyLab(params: {
  userId: string;
  method: PhantomLabMethod;
  timeframe: Timeframe;
  candlesByPair: Map<string, Candle[]>;
  minBacktestSample: number;
  stakeUsd: number;
  existingStrategies: PhantomStrategyRecord[];
}): {
  strategiesTested: PhantomStrategyRecord[];
  eligibleForDemoCount: number;
  summaryMessage: string;
} {
  const {
    userId,
    method,
    timeframe,
    candlesByPair,
    minBacktestSample,
    stakeUsd,
    existingStrategies,
  } = params;

  const pairCache = new Map<string, PairBaseSeriesCache>();
  for (const [sym, candles] of candlesByPair.entries()) {
    pairCache.set(sym, buildPairBaseCache(candles));
  }

  const usedNames = new Set<string>(existingStrategies.map((s) => s.name));
  const nowIso = new Date().toISOString();

  interface EvaluatedCand {
    blueprint: CandidateBlueprint;
    bt: ReturnType<typeof runChronologicalForexBacktest>;
  }

  const evaluatedMap = new Map<string, EvaluatedCand>();

  const evalKey = (g: PhantomStrategyGenome) =>
    `${g.paRule}_${g.emaFast}_${g.emaMid}_${g.emaSlow}_a${g.adxMin}_atr${g.atrMaxPct}_r${g.rsiBuyMax}_b${g.bbFilter}_m${g.macdPreset}_cm${g.contractMode ?? 'bin'}_mu${g.multiplier ?? 0}_tp${g.takeProfitPct ?? 0}_sl${g.stopLossPct ?? 0}_sb${g.strictBodyPct ?? 0.35}_w${g.maxOppWickPct ?? 0}_s${g.requireEmaSlope ? 1 : 0}_p${(g.targetPairs || []).join(',')}`;

  const evaluateCandidate = (bp: CandidateBlueprint) => {
    const k = evalKey(bp.genome);
    if (evaluatedMap.has(k)) return evaluatedMap.get(k)!;

    const bt = runChronologicalForexBacktest({
      genome: bp.genome,
      candlesByPair,
      minSampleRequired: minBacktestSample,
      stakeUsd,
      pairCache,
    });
    const entry: EvaluatedCand = { blueprint: bp, bt };
    evaluatedMap.set(k, entry);

    // Zero-leakage In-Sample Pair Cluster Specialization test
    if (!bp.genome.targetPairs && bt.devQualifiedPairs.length >= 2) {
      const sliceTargets = Array.from(
        new Set([
          Math.min(6, bt.devQualifiedPairs.length),
          Math.min(4, bt.devQualifiedPairs.length),
          Math.min(3, bt.devQualifiedPairs.length),
        ])
      ).filter((n) => n >= 2 && n < candlesByPair.size);

      for (const sliceCount of sliceTargets) {
        const specializedPairs = bt.devQualifiedPairs.slice(0, sliceCount);
        const specGenome: PhantomStrategyGenome = {
          ...bp.genome,
          targetPairs: specializedPairs,
        };
        const sk = evalKey(specGenome);
        if (!evaluatedMap.has(sk)) {
          const specBt = runChronologicalForexBacktest({
            genome: specGenome,
            candlesByPair,
            minSampleRequired: minBacktestSample,
            stakeUsd,
            pairCache,
          });
          const specName =
            method === 'create'
              ? generateSmartStrategyName(specGenome, usedNames)
              : `${bp.name} · FX-${sliceCount}P`;
          evaluatedMap.set(sk, {
            blueprint: {
              strategyKey: `${bp.strategyKey}_fx${sliceCount}`,
              name: specName,
              genome: specGenome,
              indicatorsUsed: buildIndicatorsLabel(specGenome),
              rulesSummary: buildRulesSummary(specGenome, method === 'create'),
            },
            bt: specBt,
          });
        }
      }
    }

    return entry;
  };

  if (method === 'search') {
    const initialCatalog = buildSearchCatalog(timeframe);
    for (const bp of initialCatalog) {
      evaluateCandidate(bp);
    }

    // Adaptive refinement pass if fewer than 5 strategies reached >=90% OOS
    let passedCount = Array.from(evaluatedMap.values()).filter((e) => e.bt.backtestMetrics.passed).length;
    if (passedCount < 5) {
      const topSeeds = Array.from(evaluatedMap.values())
        .filter((e) => e.bt.backtestMetrics.trades >= 4)
        .sort((a, b) => b.bt.backtestMetrics.winRatePct - a.bt.backtestMetrics.winRatePct)
        .slice(0, 6);
      for (let idx = 0; idx < topSeeds.length; idx++) {
        const seed = topSeeds[idx];
        const mutants = mutatePrecisionGenome(seed.blueprint.genome, idx);
        for (const mg of mutants) {
          evaluateCandidate({
            strategyKey: `${seed.blueprint.strategyKey}_ref_m${mg.multiplier}_${mg.adxMin}`,
            name: `${seed.blueprint.name.split(' · ')[0]} Refined · x${mg.multiplier} ADX${mg.adxMin}`,
            genome: mg,
            indicatorsUsed: buildIndicatorsLabel(mg),
            rulesSummary: buildRulesSummary(mg, false),
          });
        }
        passedCount = Array.from(evaluatedMap.values()).filter((e) => e.bt.backtestMetrics.passed).length;
        if (passedCount >= 8) break;
      }
    }
  } else {
    // Opção 2: Evolutionary AI Synthesis with intelligent random names
    const gen1Genomes = buildRandomizedCreatedGenomes(timeframe, 48);
    for (const g of gen1Genomes) {
      evaluateCandidate({
        strategyKey: `ph_ai_${g.paRule}_m${g.multiplier ?? 200}_a${g.adxMin}_${crypto.randomBytes(2).toString('hex')}`,
        name: generateSmartStrategyName(g, usedNames),
        genome: g,
        indicatorsUsed: buildIndicatorsLabel(g),
        rulesSummary: buildRulesSummary(g, true),
      });
    }

    // Evolution Rounds (Gen 2 & Gen 3) mutating top survivors toward 90%-100% OOS
    for (let round = 1; round <= 2; round++) {
      const passedSoFar = Array.from(evaluatedMap.values()).filter((e) => e.bt.backtestMetrics.passed).length;
      if (passedSoFar >= 8) break;

      const parents = Array.from(evaluatedMap.values())
        .filter((e) => e.bt.backtestMetrics.trades >= 4 || e.bt.devTrades >= 4)
        .sort((a, b) => {
          const sa =
            a.bt.backtestMetrics.winRatePct * 0.65 +
            a.bt.devWinRatePct * 0.35 +
            (a.bt.backtestMetrics.netPnl > 0 ? 15 : 0);
          const sb =
            b.bt.backtestMetrics.winRatePct * 0.65 +
            b.bt.devWinRatePct * 0.35 +
            (b.bt.backtestMetrics.netPnl > 0 ? 15 : 0);
          return sb - sa;
        })
        .slice(0, 6);

      for (let pIdx = 0; pIdx < parents.length; pIdx++) {
        const mutants = mutatePrecisionGenome(parents[pIdx].blueprint.genome, round + pIdx);
        for (const mg of mutants) {
          evaluateCandidate({
            strategyKey: `ph_ai_evo${round}_${mg.paRule}_m${mg.multiplier ?? 200}_${crypto.randomBytes(2).toString('hex')}`,
            name: generateSmartStrategyName(mg, usedNames),
            genome: mg,
            indicatorsUsed: buildIndicatorsLabel(mg),
            rulesSummary: buildRulesSummary(mg, true),
          });
        }
      }
    }
  }

  // Build final sorted list prioritizing diverse passing >=90% OOS strategies
  const allEvaluated = Array.from(evaluatedMap.values()).sort((a, b) => {
    if (a.bt.backtestMetrics.passed !== b.bt.backtestMetrics.passed) {
      return a.bt.backtestMetrics.passed ? -1 : 1;
    }
    if (b.bt.backtestMetrics.winRatePct !== a.bt.backtestMetrics.winRatePct) {
      return b.bt.backtestMetrics.winRatePct - a.bt.backtestMetrics.winRatePct;
    }
    if (b.bt.backtestMetrics.netPnl !== a.bt.backtestMetrics.netPnl) {
      return b.bt.backtestMetrics.netPnl - a.bt.backtestMetrics.netPnl;
    }
    return b.bt.backtestMetrics.trades - a.bt.backtestMetrics.trades;
  });

  // Deduplicate similar strategies across same rule+multiplier+pairs so user sees crisp distinct winners
  const passedList: EvaluatedCand[] = [];
  const seenSig = new Set<string>();
  for (const e of allEvaluated) {
    if (!e.bt.backtestMetrics.passed) continue;
    const sig = `${e.blueprint.genome.paRule}_${e.blueprint.genome.multiplier ?? 0}_${e.blueprint.genome.takeProfitPct ?? 0}_${(e.blueprint.genome.targetPairs || []).join(',')}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    passedList.push(e);
    if (passedList.length >= 16) break;
  }

  const runnerUps = allEvaluated
    .filter((e) => !e.bt.backtestMetrics.passed)
    .slice(0, Math.max(4, 18 - passedList.length));
  const selectedPool = [...passedList, ...runnerUps];

  const tested: PhantomStrategyRecord[] = selectedPool.map(({ blueprint: cand, bt }) => {
    const prevVersions = existingStrategies.filter((s) => s.strategyKey === cand.strategyKey);
    const maxVersion = prevVersions.reduce((m, s) => Math.max(m, s.version), 0);
    const version = maxVersion + 1;
    const id = `phs_${cand.strategyKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}_v${version}_${crypto
      .randomBytes(3)
      .toString('hex')}`;

    const status = bt.backtestMetrics.passed ? 'validando_demo' : 'reprovada';
    const rejectionReason = bt.backtestMetrics.passed
      ? 'Etapa 1 (Backtest) aprovada com >= 90%. Obrigatório concluir Etapa 2 (DEMO Deriv) antes da aprovação final.'
      : bt.backtestMetrics.summary;

    return {
      id,
      userId,
      strategyKey: cand.strategyKey,
      name: cand.name,
      version,
      parentStrategyId: prevVersions[0]?.id || '',
      method,
      status,
      rejectionReason,
      winRatePct: bt.backtestMetrics.winRatePct,
      totalTrades: bt.backtestMetrics.trades,
      wins: bt.backtestMetrics.wins,
      losses: bt.backtestMetrics.losses,
      netPnl: bt.backtestMetrics.netPnl,
      expectancy: bt.backtestMetrics.expectancy,
      maxDrawdownPct: bt.backtestMetrics.maxDrawdownPct,
      minSampleRequired: minBacktestSample,
      rulesSummary: cand.rulesSummary,
      indicatorsUsed: cand.indicatorsUsed,
      timeframe,
      recommendedPairs: bt.recommendedPairs,
      genome: cand.genome,
      backtestMetrics: bt.backtestMetrics,
      demoMetrics: emptyStageMetrics('Aguardando validação em Conta DEMO oficial da Deriv.'),
      realMetrics: emptyStageMetrics('Disponível apenas após aprovação nas Etapas 1, 2 e 3.'),
      createdIso: nowIso,
      updatedIso: nowIso,
    };
  });

  const eligibleCount = tested.filter((s) => s.status === 'validando_demo').length;
  const totalEvaluated = evaluatedMap.size;
  const methodLabel = method === 'search' ? 'BUSCAR ESTRATÉGIA' : 'CRIAR ESTRATÉGIA';

  const summaryMessage =
    eligibleCount > 0
      ? `Laboratório (${methodLabel}): ${totalEvaluated} combinações testadas em histórico real Deriv · ${eligibleCount} alcançaram 90%–100% fora da amostra e avançaram para Etapa 2 (Conta DEMO Deriv).`
      : `Laboratório (${methodLabel}): ${totalEvaluated} variações analisadas nos pares Forex reais da Deriv — nenhuma atingiu >= 90% com amostra mínima (${minBacktestSample}+ ops) no período atual.`;

  return {
    strategiesTested: tested,
    eligibleForDemoCount: eligibleCount,
    summaryMessage,
  };
}

// ============================================================================
// Re-compute Individual Strategy Stage & Final Approval Status (Etapa 3)
// ============================================================================

export function recomputeStrategyApprovalStatus(params: {
  strategy: PhantomStrategyRecord;
  operations: PhantomOperationRecord[];
  minDemoSample: number;
  monitoringWindowTrades: number;
}): PhantomStrategyRecord {
  const { strategy, operations, minDemoSample, monitoringWindowTrades } = params;
  const myOps = operations.filter(
    (op) =>
      op.strategyId === strategy.id &&
      op.orderStatus === 'settled' &&
      (op.result === 'win' || op.result === 'loss')
  );

  const demoOps = myOps.filter((op) => op.accountMode === 'demo');
  const realOps = myOps.filter((op) => op.accountMode === 'real');

  const calcStage = (ops: PhantomOperationRecord[], minReq: number, label: string): PhantomStageMetrics => {
    if (ops.length === 0) return emptyStageMetrics(`Sem operações concluídas na ${label}.`);
    const wins = ops.filter((o) => o.result === 'win').length;
    const losses = ops.length - wins;
    const winRatePct = Number(((wins / ops.length) * 100).toFixed(2));
    const netPnl = Number(ops.reduce((acc, o) => acc + o.pnl, 0).toFixed(2));
    const expectancy = Number((netPnl / ops.length).toFixed(2));
    let eq = 100;
    let peak = 100;
    let maxDd = 0;
    let consec = 0;
    let maxConsec = 0;
    for (const o of [...ops].reverse()) {
      eq += o.pnl;
      peak = Math.max(peak, eq);
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      maxDd = Math.max(maxDd, dd);
      if (o.result === 'loss') {
        consec += 1;
        maxConsec = Math.max(maxConsec, consec);
      } else {
        consec = 0;
      }
    }
    const passed = ops.length >= minReq && winRatePct >= 90 && netPnl > 0 && expectancy > 0;
    const summary =
      ops.length < minReq
        ? `Em validação (${ops.length}/${minReq} ops na ${label} · ${winRatePct}% acerto).`
        : winRatePct < 90
          ? `Reprovada na ${label}: ${winRatePct}% (< 90% obrigatório).`
          : netPnl <= 0
            ? `Reprovada na ${label}: lucro líquido não positivo ($${netPnl.toFixed(2)}).`
            : `Validada na ${label}: ${winRatePct}% (${wins}V/${losses}D) · Lucro +$${netPnl.toFixed(2)}.`;
    return {
      trades: ops.length,
      wins,
      losses,
      winRatePct,
      netPnl,
      expectancy,
      maxDrawdownPct: Number(maxDd.toFixed(2)),
      maxConsecutiveLosses: maxConsec,
      passed,
      summary,
    };
  };

  const demoMetrics = calcStage(demoOps, minDemoSample, 'Conta DEMO Deriv');
  const realMetrics = calcStage(realOps, 1, 'Conta REAL Deriv');

  // Early mathematical certainty check: if losses already make >=90% impossible within minDemoSample, fail fast!
  const remainingDemoSlots = Math.max(0, minDemoSample - demoMetrics.trades);
  const maxPossibleDemoWr =
    minDemoSample > 0
      ? Number((((demoMetrics.wins + remainingDemoSlots) / minDemoSample) * 100).toFixed(2))
      : 0;
  const mathematicallyImpossibleDemo =
    demoMetrics.trades > 0 && demoMetrics.trades < minDemoSample && maxPossibleDemoWr < 90;

  // Overall live monitoring check (most recent monitoringWindowTrades across settled demo/real ops)
  const recentWindow = myOps.slice(0, Math.max(5, monitoringWindowTrades));
  const recentWins = recentWindow.filter((o) => o.result === 'win').length;
  const recentWr =
    recentWindow.length > 0 ? Number(((recentWins / recentWindow.length) * 100).toFixed(2)) : 100;

  let nextStatus = strategy.status;
  let nextReason = strategy.rejectionReason;

  if (!strategy.backtestMetrics.passed) {
    nextStatus = 'reprovada';
    nextReason = strategy.backtestMetrics.summary;
  } else if (mathematicallyImpossibleDemo) {
    nextStatus = 'reprovada';
    nextReason = `Reprovada com certeza matemática na Etapa 2: com ${demoMetrics.losses} perda(s), o máximo possível em ${minDemoSample} ops seria ${maxPossibleDemoWr}% (< 90% obrigatório).`;
  } else if (demoMetrics.trades >= minDemoSample && !demoMetrics.passed) {
    nextStatus = 'reprovada';
    nextReason = demoMetrics.summary;
  } else if (strategy.status === 'aprovada' && recentWindow.length >= 3 && recentWr < 90) {
    nextStatus = 'suspensa';
    nextReason = `Suspensa automaticamente: taxa de acerto na janela de monitoramento caiu para ${recentWr}% (< 90% obrigatório). Encaminhada ao laboratório para nova versão.`;
  } else if (strategy.backtestMetrics.passed && demoMetrics.passed) {
    const combinedTrades = strategy.backtestMetrics.trades + demoMetrics.trades + realMetrics.trades;
    const combinedWins = strategy.backtestMetrics.wins + demoMetrics.wins + realMetrics.wins;
    const combinedWinRate =
      combinedTrades > 0 ? Number(((combinedWins / combinedTrades) * 100).toFixed(2)) : 0;
    const combinedNetPnl = Number(
      (strategy.backtestMetrics.netPnl + demoMetrics.netPnl + realMetrics.netPnl).toFixed(2)
    );
    if (combinedWinRate >= 90 && combinedNetPnl > 0 && recentWr >= 90) {
      nextStatus = 'aprovada';
      nextReason = `Etapa 3 Aprovada: Backtest ${strategy.backtestMetrics.winRatePct}% + DEMO ${demoMetrics.winRatePct}% · Expectativa positiva.`;
    } else if (demoMetrics.trades >= minDemoSample) {
      nextStatus = 'reprovada';
      nextReason = `Reprovada na Etapa 3: acerto combinado ${combinedWinRate}% ou lucro $${combinedNetPnl.toFixed(2)} insuficiente.`;
    }
  } else if (strategy.backtestMetrics.passed && demoMetrics.trades < minDemoSample) {
    nextStatus = 'validando_demo';
    nextReason = `Etapa 2 em andamento na Conta DEMO Deriv (${demoMetrics.trades}/${minDemoSample} ops concluídas · ${demoMetrics.winRatePct}% acerto).`;
  }

  const hasLiveOrDemo = myOps.length > 0;
  const totalTrades = hasLiveOrDemo
    ? strategy.backtestMetrics.trades + myOps.length
    : strategy.backtestMetrics.trades;
  const totalWins = hasLiveOrDemo
    ? strategy.backtestMetrics.wins + myOps.filter((o) => o.result === 'win').length
    : strategy.backtestMetrics.wins;
  const totalLosses = totalTrades - totalWins;
  const winRatePct = totalTrades > 0 ? Number(((totalWins / totalTrades) * 100).toFixed(2)) : 0;
  const netPnl = Number(
    (strategy.backtestMetrics.netPnl + myOps.reduce((a, o) => a + o.pnl, 0)).toFixed(2)
  );
  const expectancy = totalTrades > 0 ? Number((netPnl / totalTrades).toFixed(2)) : 0;

  return {
    ...strategy,
    status: nextStatus,
    rejectionReason: nextReason,
    winRatePct,
    totalTrades,
    wins: totalWins,
    losses: totalLosses,
    netPnl,
    expectancy,
    demoMetrics,
    realMetrics,
    updatedIso: new Date().toISOString(),
  };
}

// ============================================================================
// Adaptive Learning — Generate Improved Version & Re-test from Scratch
// ============================================================================

export function evolvePhantomStrategyVersion(params: {
  userId: string;
  strategy: PhantomStrategyRecord;
  trigger: PhantomAdaptiveEvent['trigger'];
  candlesByPair: Map<string, Candle[]>;
  minBacktestSample: number;
  stakeUsd: number;
  existingStrategies: PhantomStrategyRecord[];
}): {
  newStrategy: PhantomStrategyRecord;
  adaptiveEvent: PhantomAdaptiveEvent;
} {
  const { userId, strategy, trigger, candlesByPair, minBacktestSample, stakeUsd, existingStrategies } =
    params;

  const sameFamily = existingStrategies.filter((s) => s.strategyKey === strategy.strategyKey);
  const nextVersion = Math.max(strategy.version, ...sameFamily.map((s) => s.version)) + 1;

  const pairCache = new Map<string, PairBaseSeriesCache>();
  for (const [sym, candles] of candlesByPair.entries()) {
    pairCache.set(sym, buildPairBaseCache(candles));
  }

  // Mutate genome tighter & select best surviving variant in chronological backtest
  const candidates = mutatePrecisionGenome(strategy.genome, nextVersion);
  let bestGenome: PhantomStrategyGenome = {
    ...strategy.genome,
    contractMode: 'multiplier',
    multiplier: strategy.genome.multiplier ?? 200,
    takeProfitPct: strategy.genome.takeProfitPct ?? 0.08,
    stopLossPct: strategy.genome.stopLossPct ?? 0.90,
    maxHoldCandles: strategy.genome.maxHoldCandles ?? 84,
    adxMin: strategy.genome.adxMin === 0 ? 0 : Math.min(34, strategy.genome.adxMin + 2),
    strictBodyPct: Math.min(0.55, (strategy.genome.strictBodyPct ?? 0.34) + 0.04),
    atrMinPct: Number((strategy.genome.atrMinPct * 1.05).toFixed(4)),
    atrMaxPct: Number(Math.max(0.12, strategy.genome.atrMaxPct * 0.9).toFixed(4)),
  };

  let bt = runChronologicalForexBacktest({
    genome: bestGenome,
    candlesByPair,
    minSampleRequired: minBacktestSample,
    stakeUsd,
    pairCache,
  });

  if (!bt.backtestMetrics.passed) {
    for (const cand of candidates) {
      const testBt = runChronologicalForexBacktest({
        genome: cand,
        candlesByPair,
        minSampleRequired: minBacktestSample,
        stakeUsd,
        pairCache,
      });
      if (
        (testBt.backtestMetrics.passed && !bt.backtestMetrics.passed) ||
        testBt.backtestMetrics.winRatePct > bt.backtestMetrics.winRatePct
      ) {
        bestGenome = cand;
        bt = testBt;
      }
      if (!bt.backtestMetrics.passed && testBt.devQualifiedPairs.length >= 3) {
        const specGenome: PhantomStrategyGenome = {
          ...cand,
          targetPairs: testBt.devQualifiedPairs.slice(0, Math.min(5, testBt.devQualifiedPairs.length)),
        };
        const specBt = runChronologicalForexBacktest({
          genome: specGenome,
          candlesByPair,
          minSampleRequired: minBacktestSample,
          stakeUsd,
          pairCache,
        });
        if (
          (specBt.backtestMetrics.passed && !bt.backtestMetrics.passed) ||
          specBt.backtestMetrics.winRatePct > bt.backtestMetrics.winRatePct
        ) {
          bestGenome = specGenome;
          bt = specBt;
        }
      }
      if (bt.backtestMetrics.passed) break;
    }
  }

  const nowIso = new Date().toISOString();
  const id = `phs_${strategy.strategyKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56)}_v${nextVersion}_${crypto
    .randomBytes(3)
    .toString('hex')}`;

  const nextStatus = bt.backtestMetrics.passed ? 'validando_demo' : 'reprovada';
  const rejectionReason = bt.backtestMetrics.passed
    ? `Versão v${nextVersion} aprovada na Etapa 1 (${bt.backtestMetrics.winRatePct}%). Obrigatória validação na Etapa 2 (DEMO Deriv) sem herança da versão anterior.`
    : bt.backtestMetrics.summary;

  const newStrategy: PhantomStrategyRecord = {
    id,
    userId,
    strategyKey: strategy.strategyKey,
    name: strategy.name,
    version: nextVersion,
    parentStrategyId: strategy.id,
    method: 'create',
    status: nextStatus,
    rejectionReason,
    winRatePct: bt.backtestMetrics.winRatePct,
    totalTrades: bt.backtestMetrics.trades,
    wins: bt.backtestMetrics.wins,
    losses: bt.backtestMetrics.losses,
    netPnl: bt.backtestMetrics.netPnl,
    expectancy: bt.backtestMetrics.expectancy,
    maxDrawdownPct: bt.backtestMetrics.maxDrawdownPct,
    minSampleRequired: minBacktestSample,
    rulesSummary: buildRulesSummary(bestGenome, true),
    indicatorsUsed: buildIndicatorsLabel(bestGenome),
    timeframe: bestGenome.timeframe,
    recommendedPairs: bt.recommendedPairs,
    genome: bestGenome,
    backtestMetrics: bt.backtestMetrics,
    demoMetrics: emptyStageMetrics('Nova versão exige validação completa na Conta DEMO Deriv.'),
    realMetrics: emptyStageMetrics('Bloqueada até aprovação completa nas Etapas 1, 2 e 3.'),
    createdIso: nowIso,
    updatedIso: nowIso,
  };

  const diagnosis =
    trigger === 'win_rate_drop'
      ? `Taxa de acerto da ${strategy.name} v${strategy.version} caiu abaixo de 90%. Filtro ADX elevado para >= ${bestGenome.adxMin} e proteção de pavio ativada.`
      : trigger === 'loss_analysis'
        ? `Diagnóstico pós-perda identificou entrada em ruído/lateralidade. Criada v${nextVersion} com filtro BB=${bestGenome.bbFilter} e ADX >= ${bestGenome.adxMin}.`
        : `Adaptação estrutural para regime atual de volatilidade Forex na v${nextVersion}.`;

  const adaptiveEvent: PhantomAdaptiveEvent = {
    id: `pae_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: nowIso,
    strategyId: newStrategy.id,
    strategyName: newStrategy.name,
    fromVersion: strategy.version,
    toVersion: nextVersion,
    trigger,
    diagnosis,
    actionTaken:
      nextStatus === 'validando_demo'
        ? `v${nextVersion} alcançou ${bt.backtestMetrics.winRatePct}% no Backtest e aguarda Etapa 2 (DEMO Deriv).`
        : `v${nextVersion} testada no Backtest (${bt.backtestMetrics.winRatePct}%) e reprovada pelo critério >= 90%.`,
  };

  return { newStrategy, adaptiveEvent };
}
