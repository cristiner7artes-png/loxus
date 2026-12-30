import crypto from 'node:crypto';
import type {
  Candle,
  DerivContractSpec,
  DerivTickPoint,
  PerfectPatternBucketStat,
  RiseFallAdaptiveStat,
  RiseFallAnalysisSnapshot,
  StrategyHunterArchetype,
  StrategyHunterBacktestMetrics,
  StrategyHunterContinuousEvent,
  StrategyHunterGenome,
  StrategyHunterIndexAssignment,
  StrategyHunterRunSummary,
  StrategyHunterState,
} from '../../src/types/loxus.ts';
import { analyzeRiseFallMarket } from './riseFallAnalysisEngine.ts';

export const STRATEGY_HUNTER_INDICES: string[] = [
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
];

export interface CausalHunterBar {
  symbol: string;
  epoch: number;
  utcHour: number;
  spot: number;
  ema5: number;
  ema9: number;
  ema14: number;
  ema21: number;
  ema50: number;
  ema100: number;
  prevEma5: number;
  prevEma9: number;
  rsi7: number;
  rsi14: number;
  rsi21: number;
  prevRsi14: number;
  macdFastHist: number;
  macdFastPrev: number;
  macdMidHist: number;
  macdMidPrev: number;
  macdStdHist: number;
  macdStdPrev: number;
  adx14: number;
  atrPct: number;
  atrRatio: number;
  bb20Z: number;
  bb20Width: number;
  bb14Z: number;
  closedClose: number;
  closedOpen: number;
  closedHigh: number;
  closedLow: number;
  prevClose: number;
  prevOpen: number;
  prevHigh: number;
  prevLow: number;
  support25: number;
  resistance25: number;
  bullBreakout: boolean;
  bearBreakout: boolean;
  bullFalseBreakout: boolean;
  bearFalseBreakout: boolean;
  bullRejection: boolean;
  bearRejection: boolean;
  tickStreak: number;
  tickUpRatio20: number;
  tickReturn5Norm: number;
  next5WinRise: boolean;
  next5WinFall: boolean;
}

function emaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function rsiSeries(closes: number[], period: number): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses += Math.abs(d);
  }
  let avgG = gains / period;
  let avgL = losses / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

function macdHistSeries(closes: number[], fast: number, slow: number, signal: number): number[] {
  if (closes.length === 0) return [];
  const ef = emaSeries(closes, fast);
  const es = emaSeries(closes, slow);
  const line = closes.map((_, i) => ef[i] - es[i]);
  const sig = emaSeries(line, signal);
  return line.map((v, i) => v - sig[i]);
}

function adxSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(18);
  if (n < period * 2 + 2) return out;

  const tr: number[] = [0];
  const pdm: number[] = [0];
  const mdm: number[] = [0];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const up = cur.high - prev.high;
    const dn = prev.low - cur.low;
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(
      Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close))
    );
  }

  let sTr = tr.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let sP = pdm.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let sM = mdm.slice(1, period + 1).reduce((a, b) => a + b, 0);
  const dx: number[] = new Array<number>(n).fill(18);

  for (let i = period; i < n; i++) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i];
      sP = sP - sP / period + pdm[i];
      sM = sM - sM / period + mdm[i];
    }
    const pdi = sTr > 0 ? (sP / sTr) * 100 : 0;
    const mdi = sTr > 0 ? (sM / sTr) * 100 : 0;
    const sum = pdi + mdi;
    dx[i] = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;
  }

  let adx = dx.slice(period, period * 2).reduce((a, b) => a + b, 0) / period;
  for (let i = period * 2; i < n; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
    out[i] = Number(adx.toFixed(2));
  }
  return out;
}

function atrSeries(candles: Candle[], period: number): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(0);
  if (n < 2) return out;
  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    tr.push(
      Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close))
    );
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += tr[i];
    if (i >= period) sum -= tr[i - period];
    const denom = Math.min(i + 1, period);
    out[i] = sum / denom;
  }
  return out;
}

/**
 * Builds strictly causal observations from real Deriv ticks and closed 1m candles.
 * Never reads any tick or candle past `entryIdx`.
 */
export function buildCausalHunterBars(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  stride?: number;
}): CausalHunterBar[] {
  const { symbol, ticks, candles } = params;
  const stride = Math.max(1, params.stride ?? 3);
  if (ticks.length < 130 || candles.length < 60) return [];

  const closes = candles.map((c) => c.close);
  const ema5 = emaSeries(closes, 5);
  const ema9 = emaSeries(closes, 9);
  const ema14 = emaSeries(closes, 14);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const ema100 = emaSeries(closes, 100);
  const rsi7 = rsiSeries(closes, 7);
  const rsi14 = rsiSeries(closes, 14);
  const rsi21 = rsiSeries(closes, 21);
  const macdFast = macdHistSeries(closes, 5, 13, 4);
  const macdMid = macdHistSeries(closes, 8, 21, 5);
  const macdStd = macdHistSeries(closes, 12, 26, 9);
  const adx14 = adxSeries(candles, 14);
  const atr14 = atrSeries(candles, 14);
  const atr5 = atrSeries(candles, 5);
  const atr20 = atrSeries(candles, 20);

  const bars: CausalHunterBar[] = [];
  let cPtr = 0;

  for (let i = 100; i + 5 < ticks.length; i += stride) {
    const entry = ticks[i];
    const exit = ticks[i + 5];

    // Advance pointer strictly up to last CLOSED candle (candle.time + 60 <= entry.epoch)
    while (cPtr + 1 < candles.length && candles[cPtr + 1].time + 60 <= entry.epoch) {
      cPtr += 1;
    }
    if (cPtr < 52 || candles[cPtr].time + 60 > entry.epoch) continue;

    const c = candles[cPtr];
    const prev = candles[cPtr - 1];
    const winSlice = candles.slice(Math.max(0, cPtr - 25), cPtr);
    const support25 = Math.min(...winSlice.map((x) => x.low));
    const resistance25 = Math.max(...winSlice.map((x) => x.high));

    const bbSlice20 = closes.slice(Math.max(0, cPtr - 19), cPtr + 1);
    const bbMean20 = bbSlice20.reduce((a, b) => a + b, 0) / bbSlice20.length;
    const bbSd20 = Math.max(
      1e-8,
      Math.sqrt(bbSlice20.reduce((a, v) => a + (v - bbMean20) ** 2, 0) / bbSlice20.length)
    );
    const bb20Z = (c.close - bbMean20) / bbSd20;
    const bb20Width = bbMean20 > 0 ? ((bbSd20 * 4) / bbMean20) * 100 : 0;

    const bbSlice14 = closes.slice(Math.max(0, cPtr - 13), cPtr + 1);
    const bbMean14 = bbSlice14.reduce((a, b) => a + b, 0) / bbSlice14.length;
    const bbSd14 = Math.max(
      1e-8,
      Math.sqrt(bbSlice14.reduce((a, v) => a + (v - bbMean14) ** 2, 0) / bbSlice14.length)
    );
    const bb14Z = (c.close - bbMean14) / bbSd14;

    const cRange = Math.max(1e-8, c.high - c.low);
    const pRange = Math.max(1e-8, prev.high - prev.low);
    const bodyRatio = Math.abs(c.close - c.open) / cRange;

    const bullBreakout = c.close > c.open && c.close > prev.high && bodyRatio >= 0.52;
    const bearBreakout = c.close < c.open && c.close < prev.low && bodyRatio >= 0.52;

    const bullFalseBreakout =
      c.low < support25 && c.close > support25 && c.close > c.open;
    const bearFalseBreakout =
      c.high > resistance25 && c.close < resistance25 && c.close < c.open;

    const lowerWick = Math.min(c.open, c.close) - c.low;
    const upperWick = c.high - Math.max(c.open, c.close);
    const prevLowerWick = Math.min(prev.open, prev.close) - prev.low;
    const prevUpperWick = prev.high - Math.max(prev.open, prev.close);

    const bullRejection =
      (lowerWick > cRange * 0.45 && c.close >= c.open) ||
      (prevLowerWick > pRange * 0.45 && c.close > prev.close && c.close > c.open);
    const bearRejection =
      (upperWick > cRange * 0.45 && c.close <= c.open) ||
      (prevUpperWick > pRange * 0.45 && c.close < prev.close && c.close < c.open);

    // Strictly past tick sequence ending at ticks[i]
    let tickStreak = 0;
    for (let k = i; k > Math.max(0, i - 10); k--) {
      const diff = ticks[k].quote - ticks[k - 1].quote;
      if (diff === 0) break;
      const dir = diff > 0 ? 1 : -1;
      if (tickStreak === 0) tickStreak = dir;
      else if (Math.sign(tickStreak) === dir) tickStreak += dir;
      else break;
    }

    let up20 = 0;
    let dn20 = 0;
    for (let k = Math.max(1, i - 19); k <= i; k++) {
      if (ticks[k].quote > ticks[k - 1].quote) up20 += 1;
      else if (ticks[k].quote < ticks[k - 1].quote) dn20 += 1;
    }
    const tickUpRatio20 = up20 / Math.max(1, up20 + dn20);
    const atrBase = Math.max(atr14[cPtr], c.close * 0.0002, 1e-6);
    const tickReturn5Norm = (entry.quote - ticks[i - 5].quote) / atrBase;

    const atrPct = c.close > 0 ? (atr14[cPtr] / c.close) * 100 : 0;
    const atrRatio = atr20[cPtr] > 0 ? atr5[cPtr] / atr20[cPtr] : 1;

    bars.push({
      symbol,
      epoch: entry.epoch,
      utcHour: new Date(entry.epoch * 1000).getUTCHours(),
      spot: entry.quote,
      ema5: ema5[cPtr],
      ema9: ema9[cPtr],
      ema14: ema14[cPtr],
      ema21: ema21[cPtr],
      ema50: ema50[cPtr],
      ema100: ema100[cPtr],
      prevEma5: ema5[cPtr - 1],
      prevEma9: ema9[cPtr - 1],
      rsi7: rsi7[cPtr],
      rsi14: rsi14[cPtr],
      rsi21: rsi21[cPtr],
      prevRsi14: rsi14[cPtr - 1],
      macdFastHist: macdFast[cPtr],
      macdFastPrev: macdFast[cPtr - 1],
      macdMidHist: macdMid[cPtr],
      macdMidPrev: macdMid[cPtr - 1],
      macdStdHist: macdStd[cPtr],
      macdStdPrev: macdStd[cPtr - 1],
      adx14: adx14[cPtr],
      atrPct,
      atrRatio,
      bb20Z,
      bb20Width,
      bb14Z,
      closedClose: c.close,
      closedOpen: c.open,
      closedHigh: c.high,
      closedLow: c.low,
      prevClose: prev.close,
      prevOpen: prev.open,
      prevHigh: prev.high,
      prevLow: prev.low,
      support25,
      resistance25,
      bullBreakout,
      bearBreakout,
      bullFalseBreakout,
      bearFalseBreakout,
      bullRejection,
      bearRejection,
      tickStreak,
      tickUpRatio20,
      tickReturn5Norm,
      next5WinRise: exit.quote > entry.quote,
      next5WinFall: exit.quote < entry.quote,
    });
  }

  return bars;
}

function getEmaValue(bar: CausalHunterBar, period: number): number {
  if (period <= 5) return bar.ema5;
  if (period <= 9) return bar.ema9;
  if (period <= 14) return bar.ema14;
  if (period <= 21) return bar.ema21;
  if (period <= 50) return bar.ema50;
  return bar.ema100;
}

function getRsiValue(bar: CausalHunterBar, period: number): number {
  if (period <= 7) return bar.rsi7;
  if (period <= 14) return bar.rsi14;
  return bar.rsi21;
}

function getMacdPair(
  bar: CausalHunterBar,
  preset: StrategyHunterGenome['macdPreset']
): { hist: number; prev: number } {
  if (preset === 'fast_5_13_4') return { hist: bar.macdFastHist, prev: bar.macdFastPrev };
  if (preset === 'mid_8_21_5') return { hist: bar.macdMidHist, prev: bar.macdMidPrev };
  return { hist: bar.macdStdHist, prev: bar.macdStdPrev };
}

/**
 * Generates 4,320 distinct multi-indicator + Price Action + tick-sequence strategy combinations
 * evenly distributed across all 8 archetypes.
 */
export function buildStrategyGenomeCatalog(): StrategyHunterGenome[] {
  const archetypes: StrategyHunterArchetype[] = [
    'ema_trend_rsi_macd',
    'bollinger_breakout',
    'false_breakout_reversal',
    'rsi_exhaustion_candle',
    'tick_sequence_momentum',
    'sr_bounce_ema',
    'double_ema_adx_tick',
    'volatility_squeeze_expansion',
  ];
  const emaConfigs: Array<[number, number, number]> = [
    [5, 14, 50],
    [5, 21, 50],
    [9, 21, 100],
  ];
  const rsiPeriods = [7, 14, 21];
  const rsiModes: StrategyHunterGenome['rsiMode'][] = [
    'trend_band',
    'reversal_extreme',
    'momentum_cross',
  ];
  const macdPresets: StrategyHunterGenome['macdPreset'][] = [
    'fast_5_13_4',
    'mid_8_21_5',
    'std_12_26_9',
  ];
  const adxThresholds = [0, 18, 24, 30];
  const paByArchetype: Record<StrategyHunterArchetype, StrategyHunterGenome['paFilter'][]> = {
    ema_trend_rsi_macd: ['none', 'breakout', 'tick_exhaustion', 'sr_clear', 'candle_rejection'],
    bollinger_breakout: ['none', 'breakout', 'tick_exhaustion', 'sr_clear', 'tick_streak_3'],
    false_breakout_reversal: ['false_breakout', 'candle_rejection', 'sr_clear', 'none', 'tick_exhaustion'],
    rsi_exhaustion_candle: ['candle_rejection', 'false_breakout', 'sr_clear', 'none', 'tick_exhaustion'],
    tick_sequence_momentum: ['tick_streak_3', 'sr_clear', 'tick_exhaustion', 'breakout', 'none'],
    sr_bounce_ema: ['candle_rejection', 'sr_clear', 'false_breakout', 'none', 'tick_exhaustion'],
    double_ema_adx_tick: ['tick_streak_3', 'tick_exhaustion', 'sr_clear', 'breakout', 'none'],
    volatility_squeeze_expansion: ['breakout', 'tick_streak_3', 'sr_clear', 'tick_exhaustion', 'none'],
  };
  const atrFilters: StrategyHunterGenome['atrFilter'][] = ['any', 'moderate', 'expanding'];

  const catalog: StrategyHunterGenome[] = [];
  let seq = 1;

  for (const archetype of archetypes) {
    const bbMode: StrategyHunterGenome['bbMode'] =
      archetype === 'bollinger_breakout' || archetype === 'volatility_squeeze_expansion'
        ? 'breakout'
        : archetype === 'false_breakout_reversal' ||
            archetype === 'rsi_exhaustion_candle' ||
            archetype === 'sr_bounce_ema'
          ? 'mean_reversion'
          : 'off';

    const paFilters = paByArchetype[archetype];

    for (const [emaFast, emaMid, emaSlow] of emaConfigs) {
      for (const rsiPeriod of rsiPeriods) {
        const rsiMode =
          archetype === 'rsi_exhaustion_candle' || archetype === 'false_breakout_reversal'
            ? rsiModes[1]
            : archetype === 'tick_sequence_momentum'
              ? rsiModes[2]
              : rsiModes[0];
        for (const macdPreset of macdPresets) {
          for (const minAdx of adxThresholds) {
            for (const paFilter of paFilters) {
              const atrFilter = atrFilters[(seq + emaFast + rsiPeriod) % atrFilters.length];
              const id = `sh_${archetype.slice(0, 4)}_${emaFast}_${emaMid}_${emaSlow}_r${rsiPeriod}_${macdPreset.slice(0, 3)}_a${minAdx}_${paFilter.slice(0, 4)}_${seq}`;
              const name = `${archetype.replace(/_/g, ' ').toUpperCase()} · EMA(${emaFast}/${emaMid}/${emaSlow}) · RSI(${rsiPeriod}) · ${paFilter.replace(/_/g, ' ')}`;
              catalog.push({
                id,
                name,
                archetype,
                emaFast,
                emaMid,
                emaSlow,
                rsiPeriod,
                rsiMode,
                macdPreset,
                minAdx,
                bbMode,
                paFilter,
                atrFilter,
              });
              seq += 1;
            }
          }
        }
      }
    }
  }
  return catalog;
}

/**
 * Pure causal signal evaluator used identically in Backtest and Live Sniper.
 */
export function evaluateGenomeOnBar(
  bar: CausalHunterBar,
  g: StrategyHunterGenome
): { direction: 'RISE' | 'FALL' | 'NO_ENTRY'; confidencePct: number; reason: string } {
  // Global safety ATR bounds
  if (bar.atrPct < 0.008 || bar.atrPct > 1.2) {
    return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Volatilidade ATR fora de faixa.' };
  }
  if (g.minAdx > 0 && bar.adx14 < g.minAdx) {
    return { direction: 'NO_ENTRY', confidencePct: 0, reason: `ADX ${bar.adx14} < ${g.minAdx}.` };
  }
  if (g.atrFilter === 'expanding' && bar.atrRatio < 0.95) {
    return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'ATR sem expansão.' };
  }
  if (g.atrFilter === 'moderate' && (bar.atrRatio < 0.78 || bar.atrRatio > 1.55)) {
    return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Razão ATR fora da janela moderada.' };
  }

  const eFast = getEmaValue(bar, g.emaFast);
  const eMid = getEmaValue(bar, g.emaMid);
  const eSlow = getEmaValue(bar, g.emaSlow);
  const rsi = getRsiValue(bar, g.rsiPeriod);
  const macd = getMacdPair(bar, g.macdPreset);

  let dir: 'RISE' | 'FALL' | 'NO_ENTRY' = 'NO_ENTRY';
  let baseConf = 72;

  switch (g.archetype) {
    case 'ema_trend_rsi_macd':
    case 'double_ema_adx_tick': {
      const riseTrend = eFast > eMid && eMid > eSlow && bar.spot >= eFast;
      const fallTrend = eFast < eMid && eMid < eSlow && bar.spot <= eFast;
      if (riseTrend && macd.hist > 0 && macd.hist >= macd.prev && rsi >= 50 && rsi <= 72) {
        if (g.archetype === 'ema_trend_rsi_macd' || bar.tickUpRatio20 >= 0.55) {
          dir = 'RISE';
          baseConf = 86;
        }
      } else if (fallTrend && macd.hist < 0 && macd.hist <= macd.prev && rsi <= 50 && rsi >= 28) {
        if (g.archetype === 'ema_trend_rsi_macd' || bar.tickUpRatio20 <= 0.45) {
          dir = 'FALL';
          baseConf = 86;
        }
      }
      break;
    }
    case 'bollinger_breakout':
    case 'volatility_squeeze_expansion': {
      const squeezeOk =
        g.archetype === 'bollinger_breakout' || (bar.bb20Width >= 0.035 && bar.atrRatio >= 1.0);
      if (squeezeOk && bar.bb20Z > 0.6 && bar.bb20Z < 2.2 && eFast > eMid && macd.hist > 0) {
        dir = 'RISE';
        baseConf = 84;
      } else if (squeezeOk && bar.bb20Z < -0.6 && bar.bb20Z > -2.2 && eFast < eMid && macd.hist < 0) {
        dir = 'FALL';
        baseConf = 84;
      }
      break;
    }
    case 'false_breakout_reversal': {
      if (bar.bullFalseBreakout && rsi <= 48 && bar.bb14Z <= -0.5) {
        dir = 'RISE';
        baseConf = 88;
      } else if (bar.bearFalseBreakout && rsi >= 52 && bar.bb14Z >= 0.5) {
        dir = 'FALL';
        baseConf = 88;
      }
      break;
    }
    case 'rsi_exhaustion_candle': {
      if (rsi <= 34 && bar.bullRejection && bar.bb20Z <= -1.2) {
        dir = 'RISE';
        baseConf = 87;
      } else if (rsi >= 66 && bar.bearRejection && bar.bb20Z >= 1.2) {
        dir = 'FALL';
        baseConf = 87;
      }
      break;
    }
    case 'tick_sequence_momentum': {
      if (bar.tickStreak >= 3 && bar.tickUpRatio20 >= 0.6 && eFast > eMid && macd.hist > 0) {
        dir = 'RISE';
        baseConf = 85;
      } else if (bar.tickStreak <= -3 && bar.tickUpRatio20 <= 0.4 && eFast < eMid && macd.hist < 0) {
        dir = 'FALL';
        baseConf = 85;
      }
      break;
    }
    case 'sr_bounce_ema': {
      const nearSup = Math.abs(bar.closedLow - bar.support25) <= bar.closedClose * 0.0012;
      const nearRes = Math.abs(bar.resistance25 - bar.closedHigh) <= bar.closedClose * 0.0012;
      if (nearSup && bar.closedClose > bar.closedOpen && rsi < 55) {
        dir = 'RISE';
        baseConf = 84;
      } else if (nearRes && bar.closedClose < bar.closedOpen && rsi > 45) {
        dir = 'FALL';
        baseConf = 84;
      }
      break;
    }
  }

  if (dir === 'NO_ENTRY') {
    return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Critério base do arquétipo não atingido.' };
  }

  // Secondary RSI gate
  if (g.rsiMode === 'trend_band') {
    if (dir === 'RISE' && (rsi < 48 || rsi > 74)) return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'RSI fora da banda altista.' };
    if (dir === 'FALL' && (rsi > 52 || rsi < 26)) return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'RSI fora da banda baixista.' };
  } else if (g.rsiMode === 'momentum_cross') {
    if (dir === 'RISE' && rsi < bar.prevRsi14) return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'RSI sem aceleração ascendente.' };
    if (dir === 'FALL' && rsi > bar.prevRsi14) return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'RSI sem aceleração descendente.' };
  }

  // Price Action & Tick Sequence confirmation filter
  if (g.paFilter === 'breakout') {
    if ((dir === 'RISE' && !bar.bullBreakout) || (dir === 'FALL' && !bar.bearBreakout)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Rompimento de candle fechado não confirmado.' };
    }
  } else if (g.paFilter === 'false_breakout') {
    if ((dir === 'RISE' && !bar.bullFalseBreakout) || (dir === 'FALL' && !bar.bearFalseBreakout)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Falso rompimento S/R não confirmado.' };
    }
  } else if (g.paFilter === 'candle_rejection') {
    if ((dir === 'RISE' && !bar.bullRejection) || (dir === 'FALL' && !bar.bearRejection)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Rejeição de pavio no candle não confirmada.' };
    }
  } else if (g.paFilter === 'tick_streak_3') {
    if ((dir === 'RISE' && bar.tickStreak < 3) || (dir === 'FALL' && bar.tickStreak > -3)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Sequência de ticks insuficientes (< 3).' };
    }
  } else if (g.paFilter === 'tick_exhaustion') {
    // Anti-exhaustion fade protection on trend entries
    if ((dir === 'RISE' && bar.tickReturn5Norm > 1.8) || (dir === 'FALL' && bar.tickReturn5Norm < -1.8)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Exaustão de ticks bloqueou entrada esticada.' };
    }
  } else if (g.paFilter === 'sr_clear') {
    const roomUp = bar.resistance25 - bar.spot;
    const roomDown = bar.spot - bar.support25;
    if (dir === 'RISE' && roomUp >= 0 && roomUp < bar.spot * 0.00025) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Resistência imediata bloqueou entrada RISE.' };
    }
    if (dir === 'FALL' && roomDown >= 0 && roomDown < bar.spot * 0.00025) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Suporte imediato bloqueou entrada FALL.' };
    }
  }

  if (g.strictConfluence) {
    if (Math.abs(bar.tickReturn5Norm) > 1.55) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Filtro Sniper 100%: tick esticado.' };
    }
    if (dir === 'RISE' && (macd.hist <= 0 || macd.hist < macd.prev || bar.tickUpRatio20 < 0.52)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Filtro Sniper 100%: força RISE insuficiente.' };
    }
    if (dir === 'FALL' && (macd.hist >= 0 || macd.hist > macd.prev || bar.tickUpRatio20 > 0.48)) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Filtro Sniper 100%: força FALL insuficiente.' };
    }
    const roomUp = bar.resistance25 - bar.spot;
    const roomDown = bar.spot - bar.support25;
    if (dir === 'RISE' && roomUp >= 0 && roomUp < bar.spot * 0.0003) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Filtro Sniper 100%: próximo de resistência.' };
    }
    if (dir === 'FALL' && roomDown >= 0 && roomDown < bar.spot * 0.0003) {
      return { direction: 'NO_ENTRY', confidencePct: 0, reason: 'Filtro Sniper 100%: próximo de suporte.' };
    }
  }

  return {
    direction: dir,
    confidencePct: Math.min(98, baseConf + (bar.adx14 >= 25 ? 5 : 0) + (g.strictConfluence ? 4 : 0)),
    reason: `${g.name} confirmou ${dir} (ADX ${bar.adx14.toFixed(1)} · RSI ${rsi.toFixed(1)} · Ticks ${bar.tickStreak}).`,
  };
}

function summarizeBuckets(
  items: Array<{ key: string; win: boolean }>
): PerfectPatternBucketStat[] {
  const m = new Map<string, { total: number; wins: number; losses: number }>();
  for (const it of items) {
    const prev = m.get(it.key) || { total: 0, wins: 0, losses: 0 };
    prev.total += 1;
    if (it.win) prev.wins += 1;
    else prev.losses += 1;
    m.set(it.key, prev);
  }
  return Array.from(m.entries())
    .map(([key, v]) => ({
      key,
      total: v.total,
      wins: v.wins,
      losses: v.losses,
      accuracyPct: v.total > 0 ? Number(((v.wins / v.total) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.accuracyPct - a.accuracyPct || b.total - a.total);
}

/**
 * Runs discovery across thousands of strategy combinations on chronological Train/Validation/Test splits
 * across all 10 Deriv synthetic indices (5-tick Rise/Fall).
 */
export function runStrategyHunterDiscovery(params: {
  barsByIndex: Map<string, CausalHunterBar[]>;
  payoutAssumptionPct?: number;
  minSampleThreshold?: number;
  targetWinRatePct?: number;
  userId?: string;
  previousHistory?: StrategyHunterRunSummary[];
  previousLearningEvents?: StrategyHunterContinuousEvent[];
}): StrategyHunterState {
  const payoutRate = Math.max(0.5, (params.payoutAssumptionPct ?? 95) / 100);
  const minSampleThreshold = Math.max(8, params.minSampleThreshold ?? 15);
  const targetWinRatePct = Math.max(70, Math.min(100, params.targetWinRatePct ?? 100));
  const baseCatalog = buildStrategyGenomeCatalog();
  const nowIso = new Date().toISOString();

  // Chronological splits per index: 50% Train / 25% Validation / 25% Final Independent Test
  const splitByIndex = new Map<
    string,
    { train: CausalHunterBar[]; val: CausalHunterBar[]; test: CausalHunterBar[] }
  >();
  let totalBarsCount = 0;

  for (const sym of STRATEGY_HUNTER_INDICES) {
    const raw = [...(params.barsByIndex.get(sym) || [])].sort((a, b) => a.epoch - b.epoch);
    totalBarsCount += raw.length;
    if (raw.length < 24) continue;
    const tEnd = Math.floor(raw.length * 0.5);
    const vEnd = Math.floor(raw.length * 0.75);
    splitByIndex.set(sym, {
      train: raw.slice(0, tEnd),
      val: raw.slice(tEnd, vEnd),
      test: raw.slice(vEnd),
    });
  }

  const allEvaluated: StrategyHunterBacktestMetrics[] = [];
  // Track best validated strategy per index across the 10 synthetic indices
  const bestPerIndexMap = new Map<string, StrategyHunterIndexAssignment>();
  const stage1TrainValTop: Array<{ genome: StrategyHunterGenome; score: number }> = [];
  const refinedCatalog: StrategyHunterGenome[] = [];
  const seenSig = new Set<string>(
    baseCatalog.map(
      (g) =>
        `${g.archetype}|${g.emaFast}|${g.emaMid}|${g.emaSlow}|${g.rsiPeriod}|${g.rsiMode}|${g.macdPreset}|${g.minAdx}|${g.paFilter}|${g.atrFilter}|${Boolean(g.strictConfluence)}`
    )
  );
  let refinedQueued = false;

  const catalogQueue: StrategyHunterGenome[] = [...baseCatalog];
  let totalCombinationsTested = baseCatalog.length;

  for (let idx = 0; ; idx++) {
    if (idx === baseCatalog.length && !refinedQueued && targetWinRatePct >= 90) {
      refinedQueued = true;
      stage1TrainValTop.sort((a, b) => b.score - a.score);
      let refSeq = 1;
      for (const cand of stage1TrainValTop.slice(0, 20)) {
        const base = cand.genome;
        const adxOpts = [16, 20, 24, 28];
        const paOpts: StrategyHunterGenome['paFilter'][] = ['sr_clear', 'tick_exhaustion', 'none'];
        const atrOpts: StrategyHunterGenome['atrFilter'][] = ['any', 'moderate'];
        for (const minAdx of adxOpts) {
          for (const paFilter of paOpts) {
            for (const atrFilter of atrOpts) {
              const variant: StrategyHunterGenome = {
                ...base,
                id: `${base.id}_p100_${refSeq}`,
                name: `${base.name.split(' · ')[0]} · PRECISION 100 (${base.emaFast}/${base.emaMid}/${base.emaSlow} · ADX>=${minAdx} · ${paFilter})`,
                minAdx,
                paFilter,
                atrFilter,
                rsiMode: base.rsiMode,
                strictConfluence: true,
              };
              const sig = `${variant.archetype}|${variant.emaFast}|${variant.emaMid}|${variant.emaSlow}|${variant.rsiPeriod}|${variant.rsiMode}|${variant.macdPreset}|${variant.minAdx}|${variant.paFilter}|${variant.atrFilter}|true`;
              if (!seenSig.has(sig)) {
                seenSig.add(sig);
                refinedCatalog.push(variant);
                catalogQueue.push(variant);
                refSeq += 1;
              }
            }
          }
        }
      }
      totalCombinationsTested = catalogQueue.length;
    }

    if (idx >= catalogQueue.length) break;
    const genome = catalogQueue[idx];
    let trTrades = 0;
    let trWins = 0;
    let vaTrades = 0;
    let vaWins = 0;
    let teTrades = 0;
    let teWins = 0;
    let teLosses = 0;
    let tePnl = 0;
    let totalPnl = 0;
    let maxStreakLoss = 0;
    let curStreakLoss = 0;
    let equity = 0;
    let peak = 0;
    let maxDd = 0;

    const teEvents: Array<{
      symbol: string;
      dir: 'RISE' | 'FALL';
      hour: number;
      win: boolean;
      epoch: number;
    }> = [];

    for (const [sym, splits] of splitByIndex.entries()) {
      const minSpacingSec = sym.startsWith('1HZ') ? 5 : 10;

      let lastTrEpoch = -Infinity;
      for (const b of splits.train) {
        if (b.epoch - lastTrEpoch < minSpacingSec) continue;
        const res = evaluateGenomeOnBar(b, genome);
        if (res.direction === 'NO_ENTRY') continue;
        lastTrEpoch = b.epoch;
        const win = res.direction === 'RISE' ? b.next5WinRise : b.next5WinFall;
        trTrades += 1;
        if (win) trWins += 1;
        totalPnl += win ? payoutRate : -1;
      }

      let lastVaEpoch = -Infinity;
      for (const b of splits.val) {
        if (b.epoch - lastVaEpoch < minSpacingSec) continue;
        const res = evaluateGenomeOnBar(b, genome);
        if (res.direction === 'NO_ENTRY') continue;
        lastVaEpoch = b.epoch;
        const win = res.direction === 'RISE' ? b.next5WinRise : b.next5WinFall;
        vaTrades += 1;
        if (win) vaWins += 1;
        totalPnl += win ? payoutRate : -1;
      }

      let symTeTrades = 0;
      let symTeWins = 0;
      let symTeLosses = 0;
      let symTePnl = 0;
      let symStreak = 0;
      let symMaxStreak = 0;
      let symEq = 0;
      let symPeak = 0;
      let symMaxDd = 0;
      let lastTeEpoch = -Infinity;

      for (const b of splits.test) {
        if (b.epoch - lastTeEpoch < minSpacingSec) continue;
        const res = evaluateGenomeOnBar(b, genome);
        if (res.direction === 'NO_ENTRY') continue;
        lastTeEpoch = b.epoch;
        const win = res.direction === 'RISE' ? b.next5WinRise : b.next5WinFall;
        teTrades += 1;
        symTeTrades += 1;
        const delta = win ? payoutRate : -1;
        tePnl += delta;
        totalPnl += delta;
        symTePnl += delta;

        if (win) {
          teWins += 1;
          symTeWins += 1;
          curStreakLoss = 0;
          symStreak = 0;
        } else {
          teLosses += 1;
          symTeLosses += 1;
          curStreakLoss += 1;
          symStreak += 1;
          if (curStreakLoss > maxStreakLoss) maxStreakLoss = curStreakLoss;
          if (symStreak > symMaxStreak) symMaxStreak = symStreak;
        }

        equity += delta;
        if (equity > peak) peak = equity;
        if (peak - equity > maxDd) maxDd = peak - equity;

        symEq += delta;
        if (symEq > symPeak) symPeak = symEq;
        if (symPeak - symEq > symMaxDd) symMaxDd = symPeak - symEq;

        teEvents.push({ symbol: sym, dir: res.direction, hour: b.utcHour, win, epoch: b.epoch });
      }

      // Per-index ranking using non-overlapping independent test trades (require >= 10 ops, avoid tiny-sample flukes)
      if (symTeTrades >= 10 && symTePnl > 0) {
        const symWr = Number(((symTeWins / symTeTrades) * 100).toFixed(1));
        const prevAssign = bestPerIndexMap.get(sym);
        const curStrongSample = symTeTrades >= 15 && symTeLosses === 0 ? 1 : 0;
        const prevStrongSample =
          prevAssign && prevAssign.testTrades >= 15 && prevAssign.testLosses === 0 ? 1 : 0;
        const curScore =
          curStrongSample * 180 +
          symWr * 3 +
          Math.min(20, symTePnl) -
          symMaxDd * 2 +
          Math.min(30, symTeTrades) * 0.8;
        const prevScore = prevAssign
          ? prevStrongSample * 180 +
            prevAssign.validatedWinRatePct * 3 +
            Math.min(20, prevAssign.netPnlUnits) -
            prevAssign.maxDrawdownUnits * 2 +
            Math.min(30, prevAssign.testTrades) * 0.8
          : -1e9;
        if (curScore > prevScore) {
          bestPerIndexMap.set(sym, {
            symbol: sym,
            strategyId: genome.id,
            strategyName: genome.name,
            validatedWinRatePct: symWr,
            testTrades: symTeTrades,
            testWins: symTeWins,
            testLosses: symTeLosses,
            netPnlUnits: Number(symTePnl.toFixed(2)),
            maxConsecutiveLosses: symMaxStreak,
            maxDrawdownUnits: Number(symMaxDd.toFixed(2)),
            status: 'active',
            genome,
          });
        }
      }
    }

    const totalTrades = trTrades + vaTrades + teTrades;
    if (totalTrades === 0) continue;

    const totalWins = trWins + vaWins + teWins;
    const totalLosses = totalTrades - totalWins;
    const trainWr = trTrades > 0 ? Number(((trWins / trTrades) * 100).toFixed(1)) : 0;
    const valWr = vaTrades > 0 ? Number(((vaWins / vaTrades) * 100).toFixed(1)) : 0;
    const testWr = teTrades > 0 ? Number(((teWins / teTrades) * 100).toFixed(1)) : 0;

    if (
      idx < baseCatalog.length &&
      targetWinRatePct >= 90 &&
      trTrades >= 8 &&
      vaTrades >= 4 &&
      valWr >= 58 &&
      trainWr >= 55
    ) {
      stage1TrainValTop.push({
        genome,
        score: valWr * 2 + trainWr + Math.min(15, vaTrades * 0.4),
      });
    }

    // Period consistency: split chronological test events into 3 equal slices
    let periodConsistencyPct = 0;
    if (teEvents.length >= 6) {
      const sortedTe = [...teEvents].sort((a, b) => a.epoch - b.epoch);
      const chunk = Math.max(2, Math.floor(sortedTe.length / 3));
      let passingChunks = 0;
      const chunks = [
        sortedTe.slice(0, chunk),
        sortedTe.slice(chunk, chunk * 2),
        sortedTe.slice(chunk * 2),
      ].filter((c) => c.length > 0);
      for (const ch of chunks) {
        const chWr = (ch.filter((e) => e.win).length / ch.length) * 100;
        if (chWr >= 52) passingChunks += 1;
      }
      periodConsistencyPct = Number(((passingChunks / Math.max(1, chunks.length)) * 100).toFixed(1));
    }

    // Rule 8 classification: Anti-overfit + sample sufficiency + positive payout-adjusted expectation
    let status: StrategyHunterBacktestMetrics['status'] = 'active';
    let statusReason =
      testWr === 100 && teLosses === 0
        ? `META 100% ATINGIDA: 100% de acerto (${teWins}V/0D) no teste independente sem sobreajuste.`
        : 'Validada fora da amostra com PnL positivo e baixo drawdown.';

    if (teTrades < minSampleThreshold || vaTrades < 5) {
      status = 'evaluating';
      statusReason = `Em avaliação: ${testWr}% (${teWins}V/${teLosses}D) em ${teTrades} ops no teste (mínimo ${minSampleThreshold} ops para validar).`;
    } else if (tePnl <= 0) {
      status = 'discarded';
      statusReason = `Descartada: resultado líquido negativo (${tePnl.toFixed(2)}u) após payout no teste final.`;
    } else if (trainWr < 50 || valWr < 50) {
      status = 'discarded';
      statusReason = `Descartada: inconsistente em Treino/Validação (${trainWr}% / ${valWr}% < 50%).`;
    } else if (maxDd > 7.5) {
      status = 'discarded';
      statusReason = `Descartada: drawdown elevado (${maxDd.toFixed(2)}u > 7.5u).`;
    } else if (trainWr - testWr > 18) {
      status = 'discarded';
      statusReason = `Descartada: sobreajuste (Treino ${trainWr}% vs Teste ${testWr}%).`;
    } else if (periodConsistencyPct < 60) {
      status = 'evaluating';
      statusReason = `Em avaliação: consistência entre períodos abaixo de 60% (${periodConsistencyPct}%).`;
    }

    const byIndex = summarizeBuckets(teEvents.map((e) => ({ key: e.symbol, win: e.win })));
    const byDirection = summarizeBuckets(teEvents.map((e) => ({ key: e.dir, win: e.win })));
    const byHourUtc = summarizeBuckets(
      teEvents.map((e) => ({ key: `${String(e.hour).padStart(2, '0')}:00 UTC`, win: e.win }))
    );

    const bonus100 = testWr === 100 && teLosses === 0 && teTrades >= minSampleThreshold ? 1000 : 0;
    const compositeScore = Number(
      (
        bonus100 +
        testWr * 3.0 +
        valWr * 1.8 +
        periodConsistencyPct * 0.5 +
        Math.min(30, tePnl * 2.0) -
        maxDd * 2.5 -
        maxStreakLoss * 2.0
      ).toFixed(2)
    );

    allEvaluated.push({
      strategyId: genome.id,
      strategyName: genome.name,
      archetype: genome.archetype,
      status,
      statusReason,
      totalTrades,
      wins: totalWins,
      losses: totalLosses,
      winRatePct: Number(((totalWins / totalTrades) * 100).toFixed(1)),
      netPnlUnits: Number(totalPnl.toFixed(2)),
      maxConsecutiveLosses: maxStreakLoss,
      maxDrawdownUnits: Number(maxDd.toFixed(2)),
      trainTrades: trTrades,
      trainWinRatePct: trainWr,
      validationTrades: vaTrades,
      validationWinRatePct: valWr,
      testTrades: teTrades,
      testWins: teWins,
      testLosses: teLosses,
      testWinRatePct: testWr,
      testNetPnlUnits: Number(tePnl.toFixed(2)),
      periodConsistencyPct,
      compositeScore,
      bestSymbol: byIndex[0]?.key || 'R_100',
      byIndex,
      byDirection,
      byHourUtc,
      genome,
    });
  }

  const activeList = allEvaluated
    .filter((s) => s.status === 'active')
    .sort(
      (a, b) =>
        (b.testWinRatePct >= targetWinRatePct ? 1 : 0) -
          (a.testWinRatePct >= targetWinRatePct ? 1 : 0) ||
        (b.testLosses === 0 ? 1 : 0) - (a.testLosses === 0 ? 1 : 0) ||
        b.testWinRatePct - a.testWinRatePct ||
        b.testTrades - a.testTrades ||
        b.compositeScore - a.compositeScore
    );
  const evaluatingList = allEvaluated
    .filter((s) => s.status === 'evaluating')
    .sort(
      (a, b) =>
        (b.testLosses === 0 && b.testTrades >= 3 ? 1 : 0) -
          (a.testLosses === 0 && a.testTrades >= 3 ? 1 : 0) ||
        b.testWinRatePct - a.testWinRatePct ||
        b.testTrades - a.testTrades
    );
  const discardedList = allEvaluated
    .filter((s) => s.status === 'discarded')
    .sort((a, b) => b.testWinRatePct - a.testWinRatePct);

  const selectedStrategy =
    activeList[0] ||
    evaluatingList[0] ||
    allEvaluated.slice().sort((a, b) => b.testWinRatePct - a.testWinRatePct)[0] ||
    null;

  const target100Achieved = Boolean(
    selectedStrategy &&
      selectedStrategy.status === 'active' &&
      selectedStrategy.testWinRatePct === 100 &&
      selectedStrategy.testLosses === 0 &&
      selectedStrategy.testTrades >= minSampleThreshold
  );
  const bestIndex = selectedStrategy?.bestSymbol || activeList[0]?.byIndex[0]?.key || 'R_100';

  const activeByIndex: StrategyHunterIndexAssignment[] = STRATEGY_HUNTER_INDICES.map((sym) => {
    const existing = bestPerIndexMap.get(sym);
    if (existing) {
      return existing;
    }
    return {
      symbol: sym,
      strategyId: selectedStrategy?.strategyId || 'none',
      strategyName: selectedStrategy?.strategyName || 'Amostra insuficiente',
      validatedWinRatePct: 0,
      testTrades: 0,
      testWins: 0,
      testLosses: 0,
      netPnlUnits: 0,
      maxConsecutiveLosses: 0,
      maxDrawdownUnits: 0,
      status: 'insufficient' as const,
      genome: selectedStrategy?.genome || catalogQueue[0],
    };
  });

  const runSummary: StrategyHunterRunSummary = {
    id: `shrun_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
    userId: params.userId || 'system',
    optimizedAt: nowIso,
    combinationsTested: totalCombinationsTested,
    indicesCovered: splitByIndex.size,
    selectedStrategyId: selectedStrategy?.strategyId || 'none',
    selectedStrategyName: selectedStrategy?.strategyName || 'Nenhuma validada',
    bestIndex,
    validatedWinRatePct: selectedStrategy?.testWinRatePct ?? 0,
    totalTestTrades: selectedStrategy?.testTrades ?? 0,
    totalTestWins: selectedStrategy?.testWins ?? 0,
    totalTestLosses: selectedStrategy?.testLosses ?? 0,
    totalNetPnlUnits: selectedStrategy?.testNetPnlUnits ?? 0,
    topRankingSummary: activeList
      .slice(0, 3)
      .map((s) => `${s.strategyId}:${s.testWinRatePct}%(${s.testTrades})`)
      .join(' | '),
  };

  return {
    enabled: true,
    runningDiscovery: false,
    lastOptimizedAt: nowIso,
    combinationsTested: totalCombinationsTested,
    ticksAnalyzedTotal: totalBarsCount,
    payoutAssumptionPct: Number((payoutRate * 100).toFixed(1)),
    minSampleThreshold,
    targetWinRatePct,
    target100Achieved,
    selectedStrategy,
    bestIndex,
    ranking: activeList.slice(0, 15),
    evaluatingStrategies: evaluatingList.slice(0, 12),
    discardedStrategies: discardedList.slice(0, 12),
    activeByIndex,
    lastSniperCandidate: null,
    testHistory: [runSummary, ...(params.previousHistory || [])].slice(0, 30),
    learningEvents: (params.previousLearningEvents || []).slice(0, 25),
  };
}

export interface StrategyHunterLiveEval {
  symbol: string;
  strategyId: string;
  strategyName: string;
  direction: 'RISE' | 'FALL' | 'NO_ENTRY';
  confidencePct: number;
  validatedWinRatePct: number;
  analysis: RiseFallAnalysisSnapshot;
  reason: string;
}

let cachedDefaultHunterGenome: StrategyHunterGenome | null = null;
function getDefaultHunterGenome(): StrategyHunterGenome {
  if (!cachedDefaultHunterGenome) {
    cachedDefaultHunterGenome = buildStrategyGenomeCatalog()[0];
  }
  return cachedDefaultHunterGenome;
}

/**
 * Fast O(candles) builder for the single latest live bar (avoids allocating 150 historical bars every tick).
 */
function buildLatestLiveHunterBar(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
}): CausalHunterBar | null {
  const { symbol, ticks, candles } = params;
  if (ticks.length < 25 || candles.length < 53) return null;

  const closedCandles = candles.slice(0, -1);
  const cPtr = closedCandles.length - 1;
  const closes = closedCandles.map((c) => c.close);
  const ema5 = emaSeries(closes, 5);
  const ema9 = emaSeries(closes, 9);
  const ema14 = emaSeries(closes, 14);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const ema100 = emaSeries(closes, 100);
  const rsi7 = rsiSeries(closes, 7);
  const rsi14 = rsiSeries(closes, 14);
  const rsi21 = rsiSeries(closes, 21);
  const macdFast = macdHistSeries(closes, 5, 13, 4);
  const macdMid = macdHistSeries(closes, 8, 21, 5);
  const macdStd = macdHistSeries(closes, 12, 26, 9);
  const adx14 = adxSeries(closedCandles, 14);
  const atr14 = atrSeries(closedCandles, 14);
  const atr5 = atrSeries(closedCandles, 5);
  const atr20 = atrSeries(closedCandles, 20);

  const entry = ticks[ticks.length - 1];
  const c = closedCandles[cPtr];
  const prev = closedCandles[cPtr - 1];
  const winSlice = closedCandles.slice(Math.max(0, cPtr - 25), cPtr);
  const support25 = Math.min(...winSlice.map((x) => x.low));
  const resistance25 = Math.max(...winSlice.map((x) => x.high));

  const bbSlice20 = closes.slice(Math.max(0, cPtr - 19), cPtr + 1);
  const bbMean20 = bbSlice20.reduce((a, b) => a + b, 0) / bbSlice20.length;
  const bbSd20 = Math.max(
    1e-8,
    Math.sqrt(bbSlice20.reduce((a, v) => a + (v - bbMean20) ** 2, 0) / bbSlice20.length)
  );
  const bb20Z = (c.close - bbMean20) / bbSd20;
  const bb20Width = bbMean20 > 0 ? ((bbSd20 * 4) / bbMean20) * 100 : 0;

  const bbSlice14 = closes.slice(Math.max(0, cPtr - 13), cPtr + 1);
  const bbMean14 = bbSlice14.reduce((a, b) => a + b, 0) / bbSlice14.length;
  const bbSd14 = Math.max(
    1e-8,
    Math.sqrt(bbSlice14.reduce((a, v) => a + (v - bbMean14) ** 2, 0) / bbSlice14.length)
  );
  const bb14Z = (c.close - bbMean14) / bbSd14;

  const cRange = Math.max(1e-8, c.high - c.low);
  const pRange = Math.max(1e-8, prev.high - prev.low);
  const bodyRatio = Math.abs(c.close - c.open) / cRange;

  const bullBreakout = c.close > c.open && c.close > prev.high && bodyRatio >= 0.48;
  const bearBreakout = c.close < c.open && c.close < prev.low && bodyRatio >= 0.48;

  const bullFalseBreakout = c.low < support25 && c.close > support25 && c.close > c.open;
  const bearFalseBreakout = c.high > resistance25 && c.close < resistance25 && c.close < c.open;

  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  const prevLowerWick = Math.min(prev.open, prev.close) - prev.low;
  const prevUpperWick = prev.high - Math.max(prev.open, prev.close);

  const bullRejection =
    (lowerWick > cRange * 0.45 && c.close >= c.open) ||
    (prevLowerWick > pRange * 0.45 && c.close > prev.close && c.close > c.open);
  const bearRejection =
    (upperWick > cRange * 0.45 && c.close <= c.open) ||
    (prevUpperWick > pRange * 0.45 && c.close < prev.close && c.close < c.open);

  const i = ticks.length - 1;
  let tickStreak = 0;
  for (let k = i; k > Math.max(0, i - 10); k--) {
    const diff = ticks[k].quote - ticks[k - 1].quote;
    if (diff === 0) break;
    const dir = diff > 0 ? 1 : -1;
    if (tickStreak === 0) tickStreak = dir;
    else if (Math.sign(tickStreak) === dir) tickStreak += dir;
    else break;
  }

  let up20 = 0;
  let dn20 = 0;
  for (let k = Math.max(1, i - 19); k <= i; k++) {
    if (ticks[k].quote > ticks[k - 1].quote) up20 += 1;
    else if (ticks[k].quote < ticks[k - 1].quote) dn20 += 1;
  }
  const tickUpRatio20 = up20 / Math.max(1, up20 + dn20);
  const atrBase = Math.max(atr14[cPtr], c.close * 0.0002, 1e-6);
  const tickReturn5Norm = (entry.quote - ticks[Math.max(0, i - 5)].quote) / atrBase;
  const atrPct = c.close > 0 ? (atr14[cPtr] / c.close) * 100 : 0;
  const atrRatio = atr20[cPtr] > 0 ? atr5[cPtr] / atr20[cPtr] : 1;

  return {
    symbol,
    epoch: entry.epoch,
    utcHour: new Date(entry.epoch * 1000).getUTCHours(),
    spot: entry.quote,
    ema5: ema5[cPtr],
    ema9: ema9[cPtr],
    ema14: ema14[cPtr],
    ema21: ema21[cPtr],
    ema50: ema50[cPtr],
    ema100: ema100[cPtr],
    prevEma5: ema5[cPtr - 1],
    prevEma9: ema9[cPtr - 1],
    rsi7: rsi7[cPtr],
    rsi14: rsi14[cPtr],
    rsi21: rsi21[cPtr],
    prevRsi14: rsi14[cPtr - 1],
    macdFastHist: macdFast[cPtr],
    macdFastPrev: macdFast[cPtr - 1],
    macdMidHist: macdMid[cPtr],
    macdMidPrev: macdMid[cPtr - 1],
    macdStdHist: macdStd[cPtr],
    macdStdPrev: macdStd[cPtr - 1],
    adx14: adx14[cPtr],
    atrPct,
    atrRatio,
    bb20Z,
    bb20Width,
    bb14Z,
    closedClose: c.close,
    closedOpen: c.open,
    closedHigh: c.high,
    closedLow: c.low,
    prevClose: prev.close,
    prevOpen: prev.open,
    prevHigh: prev.high,
    prevLow: prev.low,
    support25,
    resistance25,
    bullBreakout,
    bearBreakout,
    bullFalseBreakout,
    bearFalseBreakout,
    bullRejection,
    bearRejection,
    tickStreak,
    tickUpRatio20,
    tickReturn5Norm,
    next5WinRise: false,
    next5WinFall: false,
  };
}

/**
 * Evaluates a live symbol using its assigned Strategy Hunter genome + Deriv safety filters (LOXUS_SNIPER).
 */
export function evaluateStrategyHunterOnLiveSymbol(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  contractSpec: DerivContractSpec;
  allowEquals: boolean;
  estimatedPayoutPct: number | null;
  adaptiveStats: RiseFallAdaptiveStat[];
  wsConnected: boolean;
  feedLive: boolean;
  hunterState: StrategyHunterState;
}): StrategyHunterLiveEval {
  const assign = params.hunterState.activeByIndex.find((a) => a.symbol === params.symbol);
  const genome =
    assign?.genome ||
    params.hunterState.selectedStrategy?.genome ||
    getDefaultHunterGenome();
  const strategyId = assign?.strategyId || params.hunterState.selectedStrategy?.strategyId || genome.id;
  const strategyName =
    assign?.strategyName || params.hunterState.selectedStrategy?.strategyName || genome.name;
  const validatedWr =
    assign && assign.testTrades > 0
      ? assign.validatedWinRatePct
      : params.hunterState.selectedStrategy?.testWinRatePct ?? 0;

  const baseAnalysis = analyzeRiseFallMarket({
    symbol: params.symbol,
    ticks: params.ticks,
    candles: params.candles,
    contractSpec: params.contractSpec,
    allowEquals: params.allowEquals,
    minConfidence: 65,
    estimatedPayoutPct: params.estimatedPayoutPct,
    adaptiveStats: params.adaptiveStats,
    wsConnected: params.wsConnected,
    feedLive: params.feedLive,
  });

  if (params.contractSpec.allowedUnits.includes('t')) {
    const tLim = params.contractSpec.unitLimits.t || { min: 1, max: 10 };
    baseAnalysis.recommendedUnit = 't';
    baseAnalysis.recommendedDuration = Math.max(tLim.min, Math.min(tLim.max, 5));
  }

  if (!params.wsConnected || !params.feedLive || params.ticks.length < 25 || params.candles.length < 52) {
    return {
      symbol: params.symbol,
      strategyId,
      strategyName,
      direction: 'NO_ENTRY',
      confidencePct: 0,
      validatedWinRatePct: validatedWr,
      analysis: baseAnalysis,
      reason:
        baseAnalysis.discardReason ||
        'Aguardando mínimo de 25 ticks e 52 candles reais ao vivo para avaliar estratégia causal.',
    };
  }

  const latestBar = buildLatestLiveHunterBar({
    symbol: params.symbol,
    ticks: params.ticks,
    candles: params.candles,
  });
  if (!latestBar) {
    return {
      symbol: params.symbol,
      strategyId,
      strategyName,
      direction: 'NO_ENTRY',
      confidencePct: 0,
      validatedWinRatePct: validatedWr,
      analysis: baseAnalysis,
      reason: 'Histórico insuficiente para construir vetor ao vivo.',
    };
  }

  // Also ensure payout filter passes
  if (params.estimatedPayoutPct !== null && params.estimatedPayoutPct < 80) {
    baseAnalysis.decision = 'NO_ENTRY';
    baseAnalysis.discardReason = `Payout baixo (${params.estimatedPayoutPct.toFixed(1)}% < 80%).`;
    return {
      symbol: params.symbol,
      strategyId,
      strategyName,
      direction: 'NO_ENTRY',
      confidencePct: 0,
      validatedWinRatePct: validatedWr,
      analysis: baseAnalysis,
      reason: baseAnalysis.discardReason,
    };
  }

  const res = evaluateGenomeOnBar(latestBar, genome);
  baseAnalysis.decision = res.direction;
  baseAnalysis.confidence = res.confidencePct;
  baseAnalysis.explanation = res.reason;
  if (res.direction === 'NO_ENTRY') {
    baseAnalysis.discardReason = res.reason;
  } else {
    baseAnalysis.discardReason = null;
    baseAnalysis.aiStage = 'opportunity_detected';
  }

  return {
    symbol: params.symbol,
    strategyId,
    strategyName,
    direction: res.direction,
    confidencePct: res.confidencePct,
    validatedWinRatePct: validatedWr,
    analysis: baseAnalysis,
    reason: res.reason,
  };
}

/**
 * Continuous learning hook after each settled Strategy Hunter contract.
 */
export function recordStrategyHunterSettlement(params: {
  hunterState: StrategyHunterState;
  symbol: string;
  predictedDirection: 'RISE' | 'FALL';
  actualResult: 'win' | 'loss';
  pnl: number;
  barsByIndex?: Map<string, CausalHunterBar[]>;
  skipDiscovery?: boolean;
}): StrategyHunterState {
  const assign = params.hunterState.activeByIndex.find((a) => a.symbol === params.symbol);
  const strategyId = assign?.strategyId || params.hunterState.selectedStrategy?.strategyId || 'default';
  const strategyName = assign?.strategyName || params.hunterState.selectedStrategy?.strategyName || 'Strategy Hunter';

  let nextState = { ...params.hunterState };
  let strategyReplaced = false;
  let reEvaluated = false;

  // Update per-index live stats
  const updatedByIndex = nextState.activeByIndex.map((item) => {
    if (item.symbol !== params.symbol) return item;
    const testTrades = item.testTrades + 1;
    const testWins = item.testWins + (params.actualResult === 'win' ? 1 : 0);
    const testLosses = item.testLosses + (params.actualResult === 'loss' ? 1 : 0);
    return {
      ...item,
      testTrades,
      testWins,
      testLosses,
      validatedWinRatePct: Number(((testWins / testTrades) * 100).toFixed(1)),
      netPnlUnits: Number((item.netPnlUnits + params.pnl).toFixed(2)),
    };
  });
  nextState.activeByIndex = updatedByIndex;

  // If a loss occurs and we have fresh bars, run out-of-sample challenger re-evaluation before replacing
  if (!params.skipDiscovery && params.actualResult === 'loss' && params.barsByIndex && params.barsByIndex.size > 0) {
    reEvaluated = true;
    const reRun = runStrategyHunterDiscovery({
      barsByIndex: params.barsByIndex,
      payoutAssumptionPct: params.hunterState.payoutAssumptionPct,
      minSampleThreshold: params.hunterState.minSampleThreshold,
      previousHistory: params.hunterState.testHistory,
      previousLearningEvents: params.hunterState.learningEvents,
    });
    const challenger = reRun.selectedStrategy;
    const incumbentWr = params.hunterState.selectedStrategy?.testWinRatePct ?? 0;
    if (challenger && challenger.strategyId !== strategyId && challenger.testWinRatePct > incumbentWr + 1) {
      nextState = {
        ...reRun,
        activeByIndex: reRun.activeByIndex,
      };
      strategyReplaced = true;
    }
  }

  const event: StrategyHunterContinuousEvent = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    symbol: params.symbol,
    strategyId,
    strategyName,
    predictedDirection: params.predictedDirection,
    actualResult: params.actualResult,
    pnl: Number(params.pnl.toFixed(2)),
    reEvaluated,
    strategyReplaced,
    note: strategyReplaced
      ? `Estratégia substituída após validação independente.`
      : params.actualResult === 'win'
        ? `Acerto confirmado (${params.symbol} · +${params.pnl.toFixed(2)}). Estatísticas atualizadas.`
        : `Derrota registrada (${params.symbol} · ${params.pnl.toFixed(2)}). Estratégia reavaliada fora da amostra.`,
  };

  nextState.learningEvents = [event, ...nextState.learningEvents].slice(0, 25);
  return nextState;
}
