import crypto from 'node:crypto';
import type {
  Candle,
  Timeframe,
  VisionAdaptiveParams,
  VisionAnalysisSnapshot,
  VisionClusterId,
  VisionConfirmationLevel,
  VisionEntryTiming,
  VisionEvidenceCluster,
  VisionFactorEvaluation,
  VisionInstitutionalFootprint,
  VisionPlatformSource,
  VisionSignalType,
  VisionStrategyId,
} from '../../src/types/loxus.ts';
import { buildForensicVisionReport } from './visionForensicEngine.ts';
import { evaluateExpertForensicProof } from './visionExpertProofEngine.ts';
import {
  evaluateVisionStatisticalConsistency,
  type VisionStatisticalValidationResult,
} from './visionStatisticalValidator.ts';

export const VISION_STRATEGY_LABELS: Record<VisionStrategyId, string> = {
  liquidity_sweep: 'Captura de Liquidez (Sweep)',
  sanpatsu_continuation: 'Continuação Sanpatsu / 3 Candles',
  breakout_retest: 'Rompimento Confirmado S/R',
  sr_rejection: 'Rejeição em Suporte/Resistência',
  engulf_confluence: 'Engolfo em Confluência',
  trend_pullback: 'Pullback a Favor da Tendência',
  none: 'Sem Setup Definido',
};

export function createDefaultVisionAdaptiveParams(): VisionAdaptiveParams {
  return {
    minClustersAgreed: 3,
    minAdx: 18,
    maxOpposingWickPct: 35,
    maxBbZ: 1.75,
    requireCleanClose: true,
    requireInstitutionalOrSr: false,
    sniperMode: false,
    disabledStrategies: [],
    disabledPatterns: [],
    disabledAssets: [],
    minConfidencePct: 75,
  };
}

function detectInstitutionalFootprint(params: {
  candles: Candle[];
  priorAtr: number | null;
  lastRange: number;
  lastBody: number;
  upperWick: number;
  lowerWick: number;
  isBull: boolean;
  isBear: boolean;
  closePos: number;
  platformSource: VisionPlatformSource;
}): VisionInstitutionalFootprint {
  const { candles, priorAtr, lastRange, lastBody, upperWick, lowerWick, isBull, isBear, closePos, platformSource } = params;
  const last = candles[candles.length - 1];
  const lastBodyRatio = lastBody / Math.max(lastRange, 1e-9);
  const displacementAtrRatio =
    priorAtr !== null && priorAtr > 0 ? Number((lastBody / priorAtr).toFixed(2)) : 0;

  const swingSlice = candles.slice(-Math.min(20, candles.length), -1);
  const swingLow = swingSlice.length > 0 ? Math.min(...swingSlice.map((c) => c.low)) : last.low;
  const swingHigh = swingSlice.length > 0 ? Math.max(...swingSlice.map((c) => c.high)) : last.high;

  const bullSweep =
    swingSlice.length >= 6 &&
    last.low < swingLow &&
    last.close > swingLow &&
    lowerWick / Math.max(lastRange, 1e-9) >= 0.38;
  const bearSweep =
    swingSlice.length >= 6 &&
    last.high > swingHigh &&
    last.close < swingHigh &&
    upperWick / Math.max(lastRange, 1e-9) >= 0.38;
  const liquiditySweep = bullSweep || bearSweep;

  const bullDisplacement =
    isBull && displacementAtrRatio >= 1.35 && lastBodyRatio >= 0.6 && upperWick / Math.max(lastRange, 1e-9) <= 0.2 && closePos >= 0.68;
  const bearDisplacement =
    isBear && displacementAtrRatio >= 1.35 && lastBodyRatio >= 0.6 && lowerWick / Math.max(lastRange, 1e-9) <= 0.2 && closePos <= 0.32;

  // Absorption cluster: at least 2 of last 4 candles showing strong rejection wicks on the same side
  const tail4 = candles.slice(-4);
  let lowAbsorb = 0;
  let highAbsorb = 0;
  for (const c of tail4) {
    const r = Math.max(c.high - c.low, 1e-9);
    const lw = Math.max(0, Math.min(c.open, c.close) - c.low) / r;
    const uw = Math.max(0, c.high - Math.max(c.open, c.close)) / r;
    if (lw >= 0.42) lowAbsorb++;
    if (uw >= 0.42) highAbsorb++;
  }
  const bullAbsorption = lowAbsorb >= 2 && last.close >= last.open;
  const bearAbsorption = highAbsorb >= 2 && last.close <= last.open;
  const rejectionAbsorption = bullAbsorption || bearAbsorption;

  const bullScore = (bullSweep ? 2 : 0) + (bullDisplacement ? 2 : 0) + (bullAbsorption ? 1 : 0);
  const bearScore = (bearSweep ? 2 : 0) + (bearDisplacement ? 2 : 0) + (bearAbsorption ? 1 : 0);

  const detected = bullScore > 0 || bearScore > 0;
  const bias: 'CALL' | 'PUT' | 'NEUTRAL' =
    bullScore > bearScore ? 'CALL' : bearScore > bullScore ? 'PUT' : 'NEUTRAL';

  const clues: string[] = [];
  if (bullSweep) clues.push('varredura de liquidez abaixo do fundo');
  if (bearSweep) clues.push('varredura de liquidez acima do topo');
  if (bullDisplacement) clues.push(`deslocamento comprador (${displacementAtrRatio}x ATR)`);
  if (bearDisplacement) clues.push(`deslocamento vendedor (${displacementAtrRatio}x ATR)`);
  if (bullAbsorption) clues.push('absorção repetida em pavios inferiores');
  if (bearAbsorption) clues.push('absorção repetida em pavios superiores');

  const dataAvailabilityNote =
    platformSource === 'deriv_feed'
      ? 'Baseado exclusivamente em preço OHLC real (book de ofertas e fita institucional real NÃO estão disponíveis neste feed).'
      : 'Baseado exclusivamente em price action visual OHLC (volume real, book de ofertas e fita institucional NÃO estão disponíveis na captura de tela).';

  return {
    detected,
    bias,
    displacementAtrRatio,
    liquiditySweep,
    rejectionAbsorption,
    summary: detected
      ? `Pegada aparente (${bias}): ${clues.join(' + ')}.`
      : 'Sem pegada institucional aparente no candle atual.',
    dataAvailabilityNote,
  };
}

function classifyVisionStrategy(params: {
  bias: 'CALL' | 'PUT' | 'NEUTRAL';
  primaryTrend: 'alta' | 'baixa' | 'lateral';
  falseBreakSupport: boolean;
  falseBreakResistance: boolean;
  liquiditySweep: boolean;
  trueBreakResistance: boolean;
  trueBreakSupport: boolean;
  nearSupport: boolean;
  nearResistance: boolean;
  bullishPinBar: boolean;
  bearishPinBar: boolean;
  bullishEngulfing: boolean;
  bearishEngulfing: boolean;
  threeWhiteSoldiers: boolean;
  threeBlackCrows: boolean;
  sanpatsuBull: boolean;
  sanpatsuBear: boolean;
  ema9: number | null;
  ema21: number | null;
  lastClose: number;
  closePos: number;
}): VisionStrategyId {
  const { bias } = params;
  if (bias === 'NEUTRAL') return 'none';

  if (
    (bias === 'CALL' && (params.falseBreakSupport || params.liquiditySweep)) ||
    (bias === 'PUT' && (params.falseBreakResistance || params.liquiditySweep))
  ) {
    return 'liquidity_sweep';
  }
  if (
    (bias === 'CALL' && (params.sanpatsuBull || params.threeWhiteSoldiers)) ||
    (bias === 'PUT' && (params.sanpatsuBear || params.threeBlackCrows))
  ) {
    return 'sanpatsu_continuation';
  }
  if (
    (bias === 'CALL' && params.trueBreakResistance) ||
    (bias === 'PUT' && params.trueBreakSupport)
  ) {
    return 'breakout_retest';
  }
  if (
    (bias === 'CALL' &&
      params.nearSupport &&
      (params.bullishPinBar || params.bullishEngulfing || params.closePos >= 0.62)) ||
    (bias === 'PUT' &&
      params.nearResistance &&
      (params.bearishPinBar || params.bearishEngulfing || params.closePos <= 0.38))
  ) {
    return 'sr_rejection';
  }
  if (
    (bias === 'CALL' && params.bullishEngulfing) ||
    (bias === 'PUT' && params.bearishEngulfing)
  ) {
    return 'engulf_confluence';
  }
  if (
    params.ema9 !== null &&
    params.ema21 !== null &&
    ((bias === 'CALL' &&
      ((params.primaryTrend === 'alta' && params.lastClose >= params.ema21) ||
        (params.ema9 >= params.ema21 && params.lastClose >= params.ema9))) ||
      (bias === 'PUT' &&
        ((params.primaryTrend === 'baixa' && params.lastClose <= params.ema21) ||
          (params.ema9 <= params.ema21 && params.lastClose <= params.ema9))))
  ) {
    return 'trend_pullback';
  }
  return 'none';
}

function calcEMA(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcEMASeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [];
  let ema = values[0];
  for (let i = 0; i < values.length; i++) {
    if (i === 0) ema = values[0];
    else ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

function calcRSI(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function calcMACD(
  closes: number[]
): { macd: number; signal: number; hist: number; prevHist: number } | null {
  if (closes.length < 28) return null;
  const ema12 = calcEMASeries(closes, 12);
  const ema26 = calcEMASeries(closes, 26);
  const macdLine = ema12.map((v, idx) => v - ema26[idx]);
  const signalLine = calcEMASeries(macdLine.slice(25), 9);
  const macd = macdLine[macdLine.length - 1];
  const prevMacd = macdLine[macdLine.length - 2];
  const signal = signalLine[signalLine.length - 1];
  const prevSignal = signalLine.length >= 2 ? signalLine[signalLine.length - 2] : signal;
  const hist = macd - signal;
  const prevHist = prevMacd - prevSignal;
  if (!Number.isFinite(hist) || !Number.isFinite(prevHist)) return null;
  return { macd, signal, hist, prevHist };
}

function calcBollinger(
  closes: number[],
  period = 20,
  mult = 2
): { upper: number; middle: number; lower: number; std: number; bandwidthPct: number } | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((acc, v) => acc + (v - middle) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = middle + mult * std;
  const lower = middle - mult * std;
  const bandwidthPct = middle > 0 ? ((upper - lower) / middle) * 100 : 0;
  return { upper, middle, lower, std, bandwidthPct };
}

function calcADX(candles: Candle[], period = 14): number | null {
  if (candles.length < period * 2 + 2) return null;
  const trList: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trList.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
  }
  let smoothTr = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  const dxList: number[] = [];
  for (let i = period; i < trList.length; i++) {
    if (i > period) {
      smoothTr = smoothTr - smoothTr / period + trList[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    }
    const plusDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const sum = plusDi + minusDi;
    dxList.push(sum > 0 ? (Math.abs(plusDi - minusDi) / sum) * 100 : 0);
  }
  if (dxList.length < period) return null;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return Number.isFinite(adx) ? Number(adx.toFixed(2)) : null;
}

function detectRsiDivergence(
  candles: Candle[],
  closes: number[],
  period = 14
): 'bullish' | 'bearish' | null {
  if (candles.length < period + 14) return null;
  const recentEnd = candles.length - 1;
  const recentStart = Math.max(period + 4, recentEnd - 5);
  const prevEnd = recentStart - 1;
  const prevStart = Math.max(period + 1, prevEnd - 9);
  if (prevEnd <= prevStart) return null;

  let prevLowIdx = prevStart;
  let prevHighIdx = prevStart;
  for (let i = prevStart + 1; i <= prevEnd; i++) {
    if (candles[i].low < candles[prevLowIdx].low) prevLowIdx = i;
    if (candles[i].high > candles[prevHighIdx].high) prevHighIdx = i;
  }
  let recLowIdx = recentStart;
  let recHighIdx = recentStart;
  for (let i = recentStart + 1; i <= recentEnd; i++) {
    if (candles[i].low < candles[recLowIdx].low) recLowIdx = i;
    if (candles[i].high > candles[recHighIdx].high) recHighIdx = i;
  }

  const prevLowRsi = calcRSI(closes.slice(0, prevLowIdx + 1), period);
  const recLowRsi = calcRSI(closes.slice(0, recLowIdx + 1), period);
  if (
    prevLowRsi !== null &&
    recLowRsi !== null &&
    candles[recLowIdx].low < candles[prevLowIdx].low &&
    recLowRsi > prevLowRsi + 3.5 &&
    recLowRsi <= 46
  ) {
    return 'bullish';
  }

  const prevHighRsi = calcRSI(closes.slice(0, prevHighIdx + 1), period);
  const recHighRsi = calcRSI(closes.slice(0, recHighIdx + 1), period);
  if (
    prevHighRsi !== null &&
    recHighRsi !== null &&
    candles[recHighIdx].high > candles[prevHighIdx].high &&
    recHighRsi < prevHighRsi - 3.5 &&
    recHighRsi >= 54
  ) {
    return 'bearish';
  }
  return null;
}

function calcATR(candles: Candle[], period = 14): number | null {
  if (candles.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trs.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
  }
  const tail = trs.slice(-period);
  return tail.reduce((a, b) => a + b, 0) / tail.length;
}

function calcEfficiencyRatio(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;
  const end = closes.length - 1;
  const start = end - period;
  const netMove = Math.abs(closes[end] - closes[start]);
  let path = 0;
  for (let i = start + 1; i <= end; i++) {
    path += Math.abs(closes[i] - closes[i - 1]);
  }
  if (path <= 1e-12) return 0;
  return Number(Math.max(0, Math.min(1, netMove / path)).toFixed(3));
}

function calcChoppinessIndex(candles: Candle[], period = 14): number | null {
  if (candles.length <= period) return null;
  const end = candles.length - 1;
  const start = end - period + 1;
  let trSum = 0;
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (let i = start; i <= end; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trSum += Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    if (cur.high > maxHigh) maxHigh = cur.high;
    if (cur.low < minLow) minLow = cur.low;
  }
  const span = maxHigh - minLow;
  if (span <= 1e-12 || trSum <= 0) return 100;
  const chop = (100 * Math.log10(trSum / span)) / Math.log10(period);
  return Number.isFinite(chop) ? Number(Math.max(0, Math.min(100, chop)).toFixed(1)) : null;
}

function calcReturnAutocorr1(closes: number[], window = 24): number | null {
  if (closes.length < Math.min(14, window) + 2) return null;
  const slice = closes.slice(-Math.min(closes.length, window + 1));
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    rets.push(slice[i] - slice[i - 1]);
  }
  if (rets.length < 10) return null;
  const n = rets.length - 1;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += rets[i];
    sumY += rets[i + 1];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rets[i] - meanX;
    const dy = rets[i + 1] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom <= 1e-18) return 0;
  return Number(Math.max(-1, Math.min(1, cov / denom)).toFixed(3));
}

function calcVarianceRatio(closes: number[], q = 4, window = 32): number | null {
  if (closes.length < Math.max(16, q * 3)) return null;
  const slice = closes.slice(-Math.min(closes.length, window));
  const r1: number[] = [];
  for (let i = 1; i < slice.length; i++) r1.push(slice[i] - slice[i - 1]);
  const rq: number[] = [];
  for (let i = q; i < slice.length; i++) rq.push(slice[i] - slice[i - q]);
  if (r1.length < 8 || rq.length < 4) return null;
  const variance = (arr: number[]) => {
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    return arr.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, arr.length - 1);
  };
  const v1 = variance(r1);
  if (v1 <= 1e-18) return 1;
  const vr = variance(rq) / (q * v1);
  return Number.isFinite(vr) ? Number(Math.max(0, Math.min(4, vr)).toFixed(3)) : null;
}

function calcStochastic(
  candles: Candle[],
  kPeriod = 14,
  dPeriod = 3
): { k: number; d: number } | null {
  if (candles.length < kPeriod + dPeriod) return null;
  const kVals: number[] = [];
  for (let end = candles.length - dPeriod; end < candles.length; end++) {
    const start = end - kPeriod + 1;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = start; i <= end; i++) {
      if (candles[i].high > hi) hi = candles[i].high;
      if (candles[i].low < lo) lo = candles[i].low;
    }
    const span = hi - lo;
    const rawK = span > 1e-12 ? ((candles[end].close - lo) / span) * 100 : 50;
    kVals.push(rawK);
  }
  const k = kVals[kVals.length - 1];
  const d = kVals.reduce((a, b) => a + b, 0) / kVals.length;
  if (!Number.isFinite(k) || !Number.isFinite(d)) return null;
  return { k: Number(k.toFixed(1)), d: Number(d.toFixed(1)) };
}

function calcSyntheticHtfBias(candles: Candle[]): 'CALL' | 'PUT' | 'NEUTRAL' {
  const aggBias = (groupSize: number): 'CALL' | 'PUT' | 'NEUTRAL' => {
    if (candles.length < groupSize * 2) return 'NEUTRAL';
    const recent = candles.slice(-groupSize);
    const prev = candles.slice(-groupSize * 2, -groupSize);
    const rOpen = recent[0].open;
    const rClose = recent[recent.length - 1].close;
    const rHigh = Math.max(...recent.map((c) => c.high));
    const rLow = Math.min(...recent.map((c) => c.low));
    const rRange = Math.max(rHigh - rLow, 1e-12);
    const rClosePos = (rClose - rLow) / rRange;
    const pClose = prev[prev.length - 1].close;
    if (rClose > rOpen && rClose > pClose && rClosePos >= 0.54) return 'CALL';
    if (rClose < rOpen && rClose < pClose && rClosePos <= 0.46) return 'PUT';
    return 'NEUTRAL';
  };
  const b3 = aggBias(3);
  const b5 = aggBias(5);
  if (b3 === 'CALL' && b5 !== 'PUT') return 'CALL';
  if (b3 === 'PUT' && b5 !== 'CALL') return 'PUT';
  if (b5 === 'CALL' && b3 !== 'PUT') return 'CALL';
  if (b5 === 'PUT' && b3 !== 'CALL') return 'PUT';
  return 'NEUTRAL';
}

function computeTimingInfo(timeframe: Timeframe, hasStrongSignal: boolean): {
  entryTiming: VisionEntryTiming;
  entryTimingMessage: string;
  suggestedExpirationMinutes: number;
} {
  const tfSec = timeframe === '15m' ? 900 : timeframe === '5m' ? 300 : 60;
  const exactExpMinutes = timeframe === '15m' ? 15 : timeframe === '5m' ? 5 : 1;
  const elapsed = (Date.now() / 1000) % tfSec;
  const remaining = tfSec - elapsed;

  if (!hasStrongSignal) {
    return {
      entryTiming: 'sem_oportunidade',
      entryTimingMessage: 'Sem confirmação forte. Aguardar nova formação de candle.',
      suggestedExpirationMinutes: exactExpMinutes,
    };
  }

  if (remaining <= 3.5 || elapsed <= 4.5) {
    return {
      entryTiming: 'entrada_potencial',
      entryTimingMessage: `HORA EXATA da virada do candle — disparo imediato com expiração de ${exactExpMinutes}m.`,
      suggestedExpirationMinutes: exactExpMinutes,
    };
  }

  return {
    entryTiming: 'entrada_potencial',
    entryTimingMessage: `Sinal validado (${Math.ceil(remaining)}s no candle) — disparando imediatamente sem espera, expiração de ${exactExpMinutes}m.`,
    suggestedExpirationMinutes: exactExpMinutes,
  };
}

export function buildUnavailableVisionSnapshot(params: {
  asset: string;
  timeframe: Timeframe;
  platformSource: VisionPlatformSource;
  reason: string;
}): VisionAnalysisSnapshot {
  return {
    id: crypto.randomUUID(),
    asset: params.asset,
    timeframe: params.timeframe,
    platformSource: params.platformSource,
    readingAvailable: false,
    readingMessage: params.reason,
    signal: 'NO_ENTRY',
    confirmationLevel: 'fraca',
    entryTiming: 'indisponivel',
    entryTimingMessage: 'Leitura indisponível até calibração válida dos candles.',
    suggestedExpirationMinutes: params.timeframe === '15m' ? 15 : params.timeframe === '5m' ? 5 : 1,
    trend: 'lateral',
    secondaryTrend: 'lateral',
    confidenceScore: 0,
    independentClustersAgreed: 0,
    totalClustersEvaluated: 5,
    patternsIdentified: [],
    indicatorsSummary: {
      ema9: null,
      ema21: null,
      ema50: null,
      rsi14: null,
      macdHist: null,
      bbUpper: null,
      bbMiddle: null,
      bbLower: null,
      atr14: null,
      buyingStrength: 0,
      sellingStrength: 0,
      volatilityLabel: 'baixa',
    },
    factors18: [],
    evidenceClusters: [],
    explanation: params.reason,
    detectedAt: new Date().toISOString(),
    candlesAnalyzed: 0,
  };
}

export function analyzeVisionCandles(params: {
  candles: Candle[];
  asset: string;
  timeframe: Timeframe;
  platformSource: VisionPlatformSource;
  strictMode?: boolean;
  sniperMode?: boolean;
  adaptiveParams?: Partial<VisionAdaptiveParams>;
  skipTimingClock?: boolean;
  priceScaleCalibrated?: boolean;
  visibleOverlaysDetected?: string[];
  liveStats?: {
    wins: number;
    losses: number;
    consecutiveLosses: number;
  };
}): VisionAnalysisSnapshot {
  const { candles, asset, timeframe, platformSource } = params;
  const strictMode = params.strictMode !== false;
  const adaptive: VisionAdaptiveParams = {
    ...createDefaultVisionAdaptiveParams(),
    ...(params.adaptiveParams || {}),
  };
  const sniperMode =
    typeof params.sniperMode === 'boolean'
      ? params.sniperMode
      : Boolean(params.adaptiveParams?.sniperMode);
  const priceScaleCalibrated =
    typeof params.priceScaleCalibrated === 'boolean'
      ? params.priceScaleCalibrated
      : platformSource === 'deriv_feed';

  const cleanCandles = candles.filter(
    (c) =>
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.open > 0 &&
      c.high > 0 &&
      c.low > 0 &&
      c.close > 0 &&
      c.high >= c.low
  );

  if (cleanCandles.length < 8) {
    return buildUnavailableVisionSnapshot({
      asset,
      timeframe,
      platformSource,
      reason: `Leitura indisponível: apenas ${cleanCandles.length} candles válidos confirmados. Mínimo de 8 candles necessários para análise técnica multi-fator sem alucinação.`,
    });
  }

  const closes = cleanCandles.map((c) => c.close);
  const last = cleanCandles[cleanCandles.length - 1];
  const prev = cleanCandles[cleanCandles.length - 2];
  const prev2 = cleanCandles[cleanCandles.length - 3];

  const ema9Period = Math.min(9, Math.max(3, closes.length - 2));
  const ema21Period = Math.min(21, Math.max(5, closes.length - 2));
  const ema9Series = calcEMASeries(closes, ema9Period);
  const ema21Series = calcEMASeries(closes, ema21Period);
  const ema9 = calcEMA(closes, ema9Period);
  const ema21 = calcEMA(closes, ema21Period);
  const ema50 = closes.length >= 50 ? calcEMA(closes, 50) : null;
  const ema9SlopeUp =
    ema9Series.length >= 2 && ema9Series[ema9Series.length - 1] > ema9Series[ema9Series.length - 2];
  const ema9SlopeDown =
    ema9Series.length >= 2 && ema9Series[ema9Series.length - 1] < ema9Series[ema9Series.length - 2];
  const ema21SlopeUp =
    ema21Series.length >= 2 && ema21Series[ema21Series.length - 1] >= ema21Series[ema21Series.length - 2];
  const ema21SlopeDown =
    ema21Series.length >= 2 && ema21Series[ema21Series.length - 1] <= ema21Series[ema21Series.length - 2];

  const rsiPeriod = Math.min(14, Math.max(5, closes.length - 2));
  const rsi14 = calcRSI(closes, rsiPeriod);
  const macd = calcMACD(closes);
  const bb = calcBollinger(closes, Math.min(20, closes.length));
  const atr14 = calcATR(cleanCandles, Math.min(14, Math.max(5, cleanCandles.length - 2)));
  const adx14 = calcADX(cleanCandles, 14);
  const rsiDivergence = detectRsiDivergence(cleanCandles, closes, rsiPeriod);
  const efficiencyRatio = calcEfficiencyRatio(closes, Math.min(14, closes.length - 1));
  const choppinessIndex = calcChoppinessIndex(cleanCandles, Math.min(14, cleanCandles.length - 1));
  const autocorr1 = calcReturnAutocorr1(closes, 24);
  const varianceRatio = calcVarianceRatio(closes, 4, 32);
  const stoch = calcStochastic(cleanCandles, Math.min(14, Math.max(5, cleanCandles.length - 4)), 3);
  const htfBias = calcSyntheticHtfBias(cleanCandles);
  const regimeLabel: 'tendencial' | 'transicao' | 'lateral' | 'reversao_media' =
    (autocorr1 !== null && autocorr1 <= -0.15) ||
    (varianceRatio !== null && varianceRatio < 0.85)
      ? 'reversao_media'
      : choppinessIndex !== null && choppinessIndex >= 61.8 && (efficiencyRatio === null || efficiencyRatio < 0.24)
        ? 'lateral'
        : efficiencyRatio !== null &&
            efficiencyRatio >= 0.26 &&
            (autocorr1 === null || autocorr1 > -0.1) &&
            (varianceRatio === null || varianceRatio >= 0.95)
          ? 'tendencial'
          : 'transicao';

  const lookback = cleanCandles.slice(-Math.min(30, cleanCandles.length), -1);
  const support = Math.min(...lookback.map((c) => c.low));
  const resistance = Math.max(...lookback.map((c) => c.high));

  const lastRange = Math.max(last.high - last.low, 1e-6);
  const lastBody = Math.abs(last.close - last.open);
  const upperWick = Math.max(0, last.high - Math.max(last.open, last.close));
  const lowerWick = Math.max(0, Math.min(last.open, last.close) - last.low);
  const closePos = (last.close - last.low) / lastRange;
  const isBull = last.close > last.open;
  const isBear = last.close < last.open;
  const bbZ =
    bb && bb.std > 1e-9 ? (last.close - bb.middle) / bb.std : 0;

  // Compute buying vs selling strength over last 6 candles (weighted by body ratio & close conviction)
  const recent6 = cleanCandles.slice(-6);
  let bullVolPower = 0;
  let bearVolPower = 0;
  for (const c of recent6) {
    const body = Math.abs(c.close - c.open);
    const rng = Math.max(c.high - c.low, 1e-6);
    const ratio = body / rng;
    const pos = (c.close - c.low) / rng;
    if (c.close > c.open) bullVolPower += ratio * 0.7 + pos * 0.3;
    else if (c.close < c.open) bearVolPower += ratio * 0.7 + (1 - pos) * 0.3;
  }
  const rawPower = bullVolPower + bearVolPower;
  const buyingStrength = rawPower > 0 ? Math.round((bullVolPower / rawPower) * 100) : 50;
  const sellingStrength = rawPower > 0 ? 100 - buyingStrength : 50;

  // Primary & secondary trend (ATR-normalized + EMA slope)
  const effectiveAtr = atr14 && atr14 > 0 ? atr14 : lastRange;
  let primaryTrend: 'alta' | 'baixa' | 'lateral' = 'lateral';
  if (ema9 !== null && ema21 !== null && effectiveAtr > 0) {
    const baseRef = ema50 ?? ema21;
    const spreadAtr = (ema9 - ema21) / effectiveAtr;
    if (spreadAtr > 0.2 && last.close > baseRef && ema21SlopeUp) primaryTrend = 'alta';
    else if (spreadAtr < -0.2 && last.close < baseRef && ema21SlopeDown) primaryTrend = 'baixa';
  }

  let secondaryTrend: 'alta' | 'baixa' | 'lateral' = 'lateral';
  const slope3 = closes[closes.length - 1] - closes[Math.max(0, closes.length - 4)];
  if (effectiveAtr > 0) {
    const slopeAtr = slope3 / effectiveAtr;
    if (slopeAtr > 0.45 && ema9SlopeUp) secondaryTrend = 'alta';
    else if (slopeAtr < -0.45 && ema9SlopeDown) secondaryTrend = 'baixa';
  }

  // Volatility label (relative to recent median range so low-pip Forex M1 isn't wrongly labeled dead)
  let volatilityLabel: 'baixa' | 'moderada' | 'alta' = 'moderada';
  if (atr14 !== null && last.close > 0) {
    const lookRanges = cleanCandles
      .slice(-Math.min(30, cleanCandles.length))
      .map((c) => Math.max(c.high - c.low, 0))
      .sort((a, b) => a - b);
    const medianRange = lookRanges[Math.floor(lookRanges.length / 2)] || atr14;
    const relVol = medianRange > 0 ? atr14 / medianRange : 1;
    const rangePct = (atr14 / last.close) * 100;
    if (rangePct < 0.0015 || relVol < 0.55) volatilityLabel = 'baixa';
    else if (relVol > 1.75 || rangePct > 0.75) volatilityLabel = 'alta';
  }

  // Patterns detection (supports Dragonfly/Gravestone Dojis & real-body 3 Soldiers/Crows)
  const patternsIdentified: string[] = [];
  const prevRange = Math.max(prev.high - prev.low, 1e-6);
  const prev2Range = Math.max(prev2.high - prev2.low, 1e-6);
  const lastBodyRatio = lastBody / lastRange;
  const prevBodyRatio = Math.abs(prev.close - prev.open) / prevRange;
  const prev2BodyRatio = Math.abs(prev2.close - prev2.open) / prev2Range;
  const effLastBody = Math.max(lastBody, lastRange * 0.08);

  const bullishEngulfing =
    isBull &&
    prev.close < prev.open &&
    last.close >= prev.open &&
    last.open <= prev.close &&
    lastBodyRatio >= 0.42;
  const bearishEngulfing =
    isBear &&
    prev.close > prev.open &&
    last.close <= prev.open &&
    last.open >= prev.close &&
    lastBodyRatio >= 0.42;
  const bullishPinBar =
    (lowerWick >= lastRange * 0.58 && upperWick <= lastRange * 0.16) ||
    (lowerWick > effLastBody * 1.9 && upperWick < effLastBody * 0.8 && lowerWick >= lastRange * 0.48);
  const bearishPinBar =
    (upperWick >= lastRange * 0.58 && lowerWick <= lastRange * 0.16) ||
    (upperWick > effLastBody * 1.9 && lowerWick < effLastBody * 0.8 && upperWick >= lastRange * 0.48);
  const isDoji = lastBodyRatio < 0.18 && !bullishPinBar && !bearishPinBar;
  const threeWhiteSoldiers =
    isBull &&
    prev.close > prev.open &&
    prev2.close > prev2.open &&
    last.close > prev.close &&
    prev.close > prev2.close &&
    lastBodyRatio >= 0.4 &&
    prevBodyRatio >= 0.38 &&
    prev2BodyRatio >= 0.38;
  const threeBlackCrows =
    isBear &&
    prev.close < prev.open &&
    prev2.close < prev2.open &&
    last.close < prev.close &&
    prev.close < prev2.close &&
    lastBodyRatio >= 0.4 &&
    prevBodyRatio >= 0.38 &&
    prev2BodyRatio >= 0.38;

  if (bullishEngulfing) patternsIdentified.push('Engolfo de Alta');
  if (bearishEngulfing) patternsIdentified.push('Engolfo de Baixa');
  if (bullishPinBar) patternsIdentified.push('Martelo / Pin Bar de Alta');
  if (bearishPinBar) patternsIdentified.push('Estrela Cadente / Pin Bar de Baixa');
  if (threeWhiteSoldiers) patternsIdentified.push('Continuação de Alta (3 Candles)');
  if (threeBlackCrows) patternsIdentified.push('Continuação de Baixa (3 Candles)');
  if (isDoji) patternsIdentified.push('Doji / Indecisão');
  if (rsiDivergence === 'bullish') patternsIdentified.push('Divergência de Alta (RSI)');
  if (rsiDivergence === 'bearish') patternsIdentified.push('Divergência de Baixa (RSI)');

  const nearSupport = Math.abs(last.low - support) <= lastRange * 0.7;
  const nearResistance = Math.abs(last.high - resistance) <= lastRange * 0.7;
  const falseBreakSupport = last.low < support && last.close > support;
  const falseBreakResistance = last.high > resistance && last.close < resistance;
  const trueBreakResistance =
    isBull && prev.close <= resistance && last.close > resistance && lastBodyRatio >= 0.45 && closePos >= 0.62;
  const trueBreakSupport =
    isBear && prev.close >= support && last.close < support && lastBodyRatio >= 0.45 && closePos <= 0.38;

  if (falseBreakSupport) patternsIdentified.push('Falso Rompimento de Suporte');
  if (falseBreakResistance) patternsIdentified.push('Falso Rompimento de Resistência');
  if (trueBreakResistance) patternsIdentified.push('Rompimento de Resistência');
  if (trueBreakSupport) patternsIdentified.push('Rompimento de Suporte');

  // Evaluate all 18 technical factors
  const factors18: VisionFactorEvaluation[] = [
    {
      id: 1,
      name: 'Price Action',
      cluster: 'price_action',
      bias:
        bullishEngulfing ||
        trueBreakResistance ||
        (isBull && last.close > prev.high && closePos >= 0.6)
          ? 'CALL'
          : bearishEngulfing ||
              trueBreakSupport ||
              (isBear && last.close < prev.low && closePos <= 0.4)
            ? 'PUT'
            : 'NEUTRAL',
      strength:
        bullishEngulfing || bearishEngulfing || trueBreakResistance || trueBreakSupport ? 0.9 : 0.45,
      detail: trueBreakResistance
        ? 'Rompimento de alta confirmado com corpo sólido acima da resistência.'
        : trueBreakSupport
          ? 'Rompimento de baixa confirmado com corpo sólido abaixo do suporte.'
          : bullishEngulfing
            ? 'Engolfo comprador com convicção de fechamento.'
            : bearishEngulfing
              ? 'Engolfo vendedor com convicção de fechamento.'
              : 'Movimento de preço sem rompimento direcional claro.',
    },
    {
      id: 2,
      name: 'Médias Móveis (EMA 9/21/50)',
      cluster: 'trend',
      bias:
        ema9 !== null && ema21 !== null
          ? ema9 > ema21 && last.close > ema9 && ema9SlopeUp
            ? 'CALL'
            : ema9 < ema21 && last.close < ema9 && ema9SlopeDown
              ? 'PUT'
              : 'NEUTRAL'
          : 'NEUTRAL',
      strength: ema9 !== null && ema21 !== null && Math.abs(ema9 - ema21) > 0 ? 0.85 : 0.2,
      detail:
        ema9 !== null && ema21 !== null
          ? `EMA9 (${ema9.toFixed(ema9 < 10 ? 5 : 2)}) vs EMA21 (${ema21.toFixed(ema21 < 10 ? 5 : 2)})${ema50 !== null ? ` · EMA50 (${ema50.toFixed(ema50 < 10 ? 5 : 2)})` : ''}.`
          : 'Histórico curto para EMAs.',
    },
    {
      id: 3,
      name: 'RSI (14)',
      cluster: 'momentum',
      bias:
        rsi14 !== null
          ? rsiDivergence === 'bullish' && nearSupport
            ? 'CALL'
            : rsiDivergence === 'bearish' && nearResistance
              ? 'PUT'
              : primaryTrend === 'alta' && rsi14 >= 48 && rsi14 <= 68 && isBull
                ? 'CALL'
                : primaryTrend === 'baixa' && rsi14 >= 32 && rsi14 <= 52 && isBear
                  ? 'PUT'
                  : rsi14 < 28 && bullishPinBar && nearSupport
                    ? 'CALL'
                    : rsi14 > 72 && bearishPinBar && nearResistance
                      ? 'PUT'
                      : 'NEUTRAL'
          : 'NEUTRAL',
      strength: rsi14 !== null ? 0.78 : 0.1,
      detail:
        rsi14 !== null
          ? `RSI(14) em ${rsi14.toFixed(1)}${rsiDivergence ? ` · divergência ${rsiDivergence === 'bullish' ? 'de alta' : 'de baixa'}` : ''}.`
          : 'RSI indisponível.',
    },
    {
      id: 4,
      name: 'MACD (12/26/9)',
      cluster: 'momentum',
      bias: macd
        ? macd.hist > 0 && macd.hist >= macd.prevHist
          ? 'CALL'
          : macd.hist < 0 && macd.hist <= macd.prevHist
            ? 'PUT'
            : 'NEUTRAL'
        : 'NEUTRAL',
      strength: macd ? (Math.abs(macd.hist) >= Math.abs(macd.prevHist) ? 0.85 : 0.4) : 0.1,
      detail: macd
        ? `Histograma MACD ${macd.hist >= 0 ? 'positivo' : 'negativo'} (${macd.hist.toFixed(4)}) · ${
            Math.abs(macd.hist) >= Math.abs(macd.prevHist) ? 'acelerando' : 'perdendo força'
          }.`
        : 'Aguardando 28 candles para MACD com inclinação.',
    },
    {
      id: 5,
      name: 'Bandas de Bollinger (20/2)',
      cluster: 'volatility_bands',
      bias: bb
        ? last.low <= bb.lower && isBull && bbZ >= -2.1
          ? 'CALL'
          : last.high >= bb.upper && isBear && bbZ <= 2.1
            ? 'PUT'
            : primaryTrend === 'alta' && bbZ > 0.1 && bbZ <= 1.65
              ? 'CALL'
              : primaryTrend === 'baixa' && bbZ < -0.1 && bbZ >= -1.65
                ? 'PUT'
                : 'NEUTRAL'
        : 'NEUTRAL',
      strength: bb ? 0.75 : 0.2,
      detail: bb
        ? `Amplitude ${bb.bandwidthPct.toFixed(2)}% · Z-score ${bbZ.toFixed(2)}σ.`
        : 'Bandas aguardando janela de 20 candles.',
    },
    {
      id: 6,
      name: 'Suportes e Resistências',
      cluster: 'structure_sr',
      bias:
        trueBreakResistance || (nearSupport && isBull && closePos >= 0.58)
          ? 'CALL'
          : trueBreakSupport || (nearResistance && isBear && closePos <= 0.42)
            ? 'PUT'
            : 'NEUTRAL',
      strength:
        trueBreakResistance || trueBreakSupport || nearSupport || nearResistance ? 0.85 : 0.25,
      detail: trueBreakResistance
        ? 'Rompimento de resistência confirmado por fechamento sólido acima do topo.'
        : trueBreakSupport
          ? 'Rompimento de suporte confirmado por fechamento sólido abaixo do fundo.'
          : nearSupport
            ? 'Preço atuando em zona de suporte mapeada.'
            : nearResistance
              ? 'Preço atuando em zona de resistência mapeada.'
              : 'Preço em zona intermediária entre S/R.',
    },
    {
      id: 7,
      name: 'Tendência Principal',
      cluster: 'trend',
      bias: primaryTrend === 'alta' ? 'CALL' : primaryTrend === 'baixa' ? 'PUT' : 'NEUTRAL',
      strength: primaryTrend === 'lateral' ? 0.2 : 0.85,
      detail: `Tendência principal classificada como ${primaryTrend}.`,
    },
    {
      id: 8,
      name: 'Tendência Secundária',
      cluster: 'trend',
      bias: secondaryTrend === 'alta' ? 'CALL' : secondaryTrend === 'baixa' ? 'PUT' : 'NEUTRAL',
      strength: secondaryTrend === 'lateral' ? 0.2 : 0.7,
      detail: `Microtendência recente: ${secondaryTrend}.`,
    },
    {
      id: 9,
      name: 'Força Compradora',
      cluster: 'price_action',
      bias: buyingStrength >= 62 ? 'CALL' : 'NEUTRAL',
      strength: buyingStrength / 100,
      detail: `Pressão compradora medida em ${buyingStrength}%.`,
    },
    {
      id: 10,
      name: 'Força Vendedora',
      cluster: 'price_action',
      bias: sellingStrength >= 62 ? 'PUT' : 'NEUTRAL',
      strength: sellingStrength / 100,
      detail: `Pressão vendedora medida em ${sellingStrength}%.`,
    },
    {
      id: 11,
      name: 'Volatilidade (ATR 14)',
      cluster: 'volatility_bands',
      bias:
        volatilityLabel === 'moderada'
          ? primaryTrend === 'alta'
            ? 'CALL'
            : primaryTrend === 'baixa'
              ? 'PUT'
              : 'NEUTRAL'
          : 'NEUTRAL',
      strength: volatilityLabel === 'moderada' ? 0.75 : 0.2,
      detail: `Volatilidade ${volatilityLabel}.`,
    },
    {
      id: 12,
      name: 'Padrões de Reversão',
      cluster: 'price_action',
      bias:
        bullishEngulfing || bullishPinBar
          ? 'CALL'
          : bearishEngulfing || bearishPinBar
            ? 'PUT'
            : 'NEUTRAL',
      strength: bullishEngulfing || bearishEngulfing || bullishPinBar || bearishPinBar ? 0.85 : 0.2,
      detail:
        patternsIdentified.length > 0
          ? patternsIdentified.join(', ')
          : 'Nenhum padrão de reversão clássico.',
    },
    {
      id: 13,
      name: 'Padrões de Continuação',
      cluster: 'trend',
      bias: threeWhiteSoldiers ? 'CALL' : threeBlackCrows ? 'PUT' : 'NEUTRAL',
      strength: threeWhiteSoldiers || threeBlackCrows ? 0.8 : 0.2,
      detail: threeWhiteSoldiers
        ? 'Sequência contínua de impulsão compradora.'
        : threeBlackCrows
          ? 'Sequência contínua de impulsão vendedora.'
          : 'Sem sequência de continuação definida.',
    },
    {
      id: 14,
      name: 'Falsos Rompimentos',
      cluster: 'structure_sr',
      bias: falseBreakSupport ? 'CALL' : falseBreakResistance ? 'PUT' : 'NEUTRAL',
      strength: falseBreakSupport || falseBreakResistance ? 0.9 : 0.2,
      detail: falseBreakSupport
        ? 'Captura de liquidez abaixo do suporte com retorno comprador.'
        : falseBreakResistance
          ? 'Captura de liquidez acima da resistência com retorno vendedor.'
          : 'Sem falso rompimento detectado.',
    },
    {
      id: 15,
      name: 'Rejeições de Preço',
      cluster: 'structure_sr',
      bias:
        lowerWick >= lastRange * 0.48 && lowerWick > effLastBody * 1.5 && nearSupport
          ? 'CALL'
          : upperWick >= lastRange * 0.48 && upperWick > effLastBody * 1.5 && nearResistance
            ? 'PUT'
            : 'NEUTRAL',
      strength:
        (lowerWick >= lastRange * 0.48 && lowerWick > effLastBody * 1.5) ||
        (upperWick >= lastRange * 0.48 && upperWick > effLastBody * 1.5)
          ? 0.85
          : 0.2,
      detail:
        lowerWick >= lastRange * 0.48 && lowerWick > effLastBody * 1.5
          ? 'Rejeição inferior forte (defesa compradora).'
          : upperWick >= lastRange * 0.48 && upperWick > effLastBody * 1.5
            ? 'Rejeição superior forte (defesa vendedora).'
            : 'Pavios equilibrados.',
    },
    {
      id: 16,
      name: 'Estrutura dos Candles',
      cluster: 'price_action',
      bias:
        !isDoji && lastBodyRatio >= 0.52
          ? isBull
            ? 'CALL'
            : 'PUT'
          : 'NEUTRAL',
      strength: !isDoji && lastBodyRatio >= 0.52 ? 0.75 : 0.2,
      detail: isDoji
        ? 'Corpo estreito (Doji) indicando indecisão — filtro de cautela.'
        : `Corpo representa ${Math.round(lastBodyRatio * 100)}% do candle atual.`,
    },
    {
      id: 17,
      name: 'Momento de Fechamento',
      cluster: 'price_action',
      bias:
        !isDoji && isBull && closePos >= 0.68
          ? 'CALL'
          : !isDoji && isBear && closePos <= 0.32
            ? 'PUT'
            : 'NEUTRAL',
      strength: !isDoji && (closePos >= 0.68 || closePos <= 0.32) ? 0.78 : 0.15,
      detail: !isDoji
        ? `Fechamento em ${Math.round(closePos * 100)}% da amplitude do candle.`
        : 'Fechamento neutro sem convicção.',
    },
    {
      id: 18,
      name: 'Contexto Geral do Mercado',
      cluster: 'volatility_bands',
      bias:
        volatilityLabel !== 'baixa' && primaryTrend !== 'lateral'
          ? primaryTrend === 'alta'
            ? 'CALL'
            : 'PUT'
          : 'NEUTRAL',
      strength: volatilityLabel === 'moderada' && primaryTrend !== 'lateral' ? 0.8 : 0.25,
      detail:
        volatilityLabel === 'baixa' && primaryTrend === 'lateral'
          ? 'Mercado lateral e sem liquidez — operação desaconselhada.'
          : `Contexto ${primaryTrend} com volatilidade ${volatilityLabel}.`,
    },
  ];

  // Aggregate into 5 INDEPENDENT evidence clusters (prevents counting correlated indicators twice!)
  const clusterMeta: Array<{ id: VisionClusterId; label: string }> = [
    { id: 'trend', label: 'Cluster de Tendência (EMAs + Primária/Secundária + Continuação)' },
    { id: 'momentum', label: 'Cluster de Momentum (RSI + MACD descorrelacionados)' },
    { id: 'volatility_bands', label: 'Cluster de Volatilidade & Bandas (Bollinger + ATR + Contexto)' },
    { id: 'structure_sr', label: 'Cluster de Estrutura S/R (Suporte/Resistência + Falsos Rompimentos + Rejeição)' },
    { id: 'price_action', label: 'Cluster de Price Action (Candles + Força + Reversão + Fechamento)' },
  ];

  const evidenceClusters: VisionEvidenceCluster[] = clusterMeta.map((cm) => {
    const members = factors18.filter((f) => f.cluster === cm.id);
    const callVotes = members.filter((m) => m.bias === 'CALL').reduce((s, m) => s + m.strength, 0);
    const putVotes = members.filter((m) => m.bias === 'PUT').reduce((s, m) => s + m.strength, 0);

    let bias: 'CALL' | 'PUT' | 'NEUTRAL' = 'NEUTRAL';
    if (callVotes > putVotes + 0.35 && callVotes >= 0.7) bias = 'CALL';
    else if (putVotes > callVotes + 0.35 && putVotes >= 0.7) bias = 'PUT';

    return {
      cluster: cm.id,
      label: cm.label,
      bias,
      independentWeight: bias === 'NEUTRAL' ? 0 : 1,
      note:
        bias === 'NEUTRAL'
          ? 'Sem consenso líquido dentro deste grupo.'
          : `${cm.label.split(' (')[0]} aponta ${bias}.`,
    };
  });

  const callClusters = evidenceClusters.filter((c) => c.bias === 'CALL').length;
  const putClusters = evidenceClusters.filter((c) => c.bias === 'PUT').length;

  const dominantBias: 'CALL' | 'PUT' | 'NEUTRAL' =
    callClusters > putClusters ? 'CALL' : putClusters > callClusters ? 'PUT' : 'NEUTRAL';
  const agreed = Math.max(callClusters, putClusters);
  const opposed = dominantBias === 'CALL' ? putClusters : dominantBias === 'PUT' ? callClusters : 0;

  let confirmationLevel: VisionConfirmationLevel = 'fraca';
  if (agreed >= 4 && opposed === 0 && !isDoji && volatilityLabel !== 'baixa') {
    confirmationLevel = 'forte';
  } else if (agreed >= 3 && opposed <= 1 && !isDoji) {
    confirmationLevel = 'moderada';
  }

  const hasBullReversalPattern =
    bullishEngulfing || bullishPinBar || falseBreakSupport;
  const hasBearReversalPattern =
    bearishEngulfing || bearishPinBar || falseBreakResistance;

  const counterTrendBlocked =
    strictMode &&
    ((dominantBias === 'CALL' && primaryTrend === 'baixa' && !hasBullReversalPattern) ||
      (dominantBias === 'PUT' && primaryTrend === 'alta' && !hasBearReversalPattern));

  // Anti-exhaustion & opposing rejection-wick quality gates
  // When Sniper is OFF: only veto true extremes (Doji, >42% rejection wick, >2.4x ATR spike, whipsaw >=5, |bbZ|>2.35, RSI >76/<24)
  // When Sniper is ON: enforce full institutional precision gates (RSI 33-67, ADX>=16, S/R, BB<=1.92, MACD, run<=4)
  const rsiOverboughtExhausted =
    dominantBias === 'CALL' &&
    rsi14 !== null &&
    rsi14 > (sniperMode ? 67 : 76) &&
    !bullishEngulfing &&
    !falseBreakSupport;
  const rsiOversoldExhausted =
    dominantBias === 'PUT' &&
    rsi14 !== null &&
    rsi14 < (sniperMode ? 33 : 24) &&
    !bearishEngulfing &&
    !falseBreakResistance;
  const priorCandles = cleanCandles.slice(0, -1);
  const priorAtr14 =
    priorCandles.length >= 6
      ? calcATR(priorCandles, Math.min(14, Math.max(5, priorCandles.length - 1)))
      : atr14;
  const isOverextendedSpike =
    priorAtr14 !== null && priorAtr14 > 0 && lastBody > priorAtr14 * (sniperMode ? 2.2 : 2.5);
  const strongOpposingWick =
    (dominantBias === 'CALL' && upperWick / lastRange >= (sniperMode ? 0.30 : 0.42)) ||
    (dominantBias === 'PUT' && lowerWick / lastRange >= (sniperMode ? 0.30 : 0.42));
  const buyingIntoResistance =
    sniperMode &&
    dominantBias === 'CALL' &&
    nearResistance &&
    !trueBreakResistance &&
    !bullishEngulfing &&
    (upperWick / lastRange >= 0.28 || primaryTrend !== 'alta');
  const sellingIntoSupport =
    sniperMode &&
    dominantBias === 'PUT' &&
    nearSupport &&
    !trueBreakSupport &&
    !bearishEngulfing &&
    (lowerWick / lastRange >= 0.28 || primaryTrend !== 'baixa');
  const bbOverextended =
    sniperMode
      ? (dominantBias === 'CALL' && (bbZ > 1.92 || (bbZ > 1.75 && !trueBreakResistance))) ||
        (dominantBias === 'PUT' && (bbZ < -1.92 || (bbZ < -1.75 && !trueBreakSupport)))
      : Math.abs(bbZ) > 2.35 && !trueBreakResistance && !trueBreakSupport;
  const macdExhausting =
    macd !== null &&
    ((dominantBias === 'CALL' && macd.hist > 0 && macd.hist < macd.prevHist * 0.85) ||
      (dominantBias === 'PUT' && macd.hist < 0 && macd.hist > macd.prevHist * 0.85));
  const weakAdxFlatMarket = sniperMode && adx14 !== null && adx14 < 16;
  const againstDivergence =
    (dominantBias === 'CALL' && rsiDivergence === 'bearish') ||
    (dominantBias === 'PUT' && rsiDivergence === 'bullish');

  // Consecutive-run exhaustion & choppy-market checks
  let sameDirRun = 0;
  if (dominantBias === 'CALL' || dominantBias === 'PUT') {
    for (let i = cleanCandles.length - 1; i >= 0; i--) {
      const c = cleanCandles[i];
      const match =
        dominantBias === 'CALL' ? c.close > c.open : c.close < c.open;
      if (match) sameDirRun++;
      else break;
    }
  }
  let dirSwitches = 0;
  for (let i = Math.max(1, cleanCandles.length - 6); i < cleanCandles.length; i++) {
    const curDir = cleanCandles[i].close > cleanCandles[i].open ? 1 : cleanCandles[i].close < cleanCandles[i].open ? -1 : 0;
    const prevDir = cleanCandles[i - 1].close > cleanCandles[i - 1].open ? 1 : cleanCandles[i - 1].close < cleanCandles[i - 1].open ? -1 : 0;
    if (curDir !== 0 && prevDir !== 0 && curDir !== prevDir) dirSwitches++;
  }
  const isExhaustedRun = sniperMode && sameDirRun >= 5;
  const isChoppyMarket = dirSwitches >= (sniperMode ? 4 : 5);
  const isInsideBarWeak =
    last.high <= prev.high && last.low >= prev.low && lastBodyRatio < 0.48;
  const hasLiquiditySweepReversal =
    (dominantBias === 'CALL' && falseBreakSupport) ||
    (dominantBias === 'PUT' && falseBreakResistance);
  const hasReversalSetup =
    (dominantBias === 'CALL' && hasBullReversalPattern) ||
    (dominantBias === 'PUT' && hasBearReversalPattern);
  const meanRevertingTrap =
    (sniperMode
      ? regimeLabel === 'reversao_media'
      : varianceRatio !== null && varianceRatio < 0.78 && autocorr1 !== null && autocorr1 <= -0.22) &&
    !hasLiquiditySweepReversal;
  const minErReq = sniperMode ? 0.22 : 0.14;
  const minVrReq = sniperMode ? 0.90 : 0.76;
  const weakEfficiencyOrVr =
    sniperMode &&
    !hasLiquiditySweepReversal &&
    ((efficiencyRatio !== null && efficiencyRatio < minErReq) ||
      (varianceRatio !== null && varianceRatio < minVrReq));
  const highChopTrap =
    (sniperMode
      ? regimeLabel === 'lateral'
      : choppinessIndex !== null && choppinessIndex >= 68 && efficiencyRatio !== null && efficiencyRatio < 0.16) &&
    !trueBreakResistance &&
    !trueBreakSupport &&
    !falseBreakSupport &&
    !falseBreakResistance;
  const htfConflict =
    sniperMode &&
    ((dominantBias === 'CALL' && htfBias === 'PUT') ||
      (dominantBias === 'PUT' && htfBias === 'CALL')) &&
    !hasReversalSetup;
  const stochExhausted =
    sniperMode &&
    stoch !== null &&
    ((dominantBias === 'CALL' && stoch.k >= 86 && stoch.k < stoch.d) ||
      (dominantBias === 'PUT' && stoch.k <= 14 && stoch.k > stoch.d));

  const exhaustionBlockReason =
    strictMode && meanRevertingTrap
      ? `Regime de reversão à média (VR ${varianceRatio?.toFixed(2) ?? 'n/d'}, ACF1 ${autocorr1?.toFixed(2) ?? 'n/d'}) — evitando continuação contra repique.`
      : strictMode && weakEfficiencyOrVr
        ? `Fluxo sem persistência direcional (ER ${efficiencyRatio?.toFixed(2) ?? 'n/d'} / VR ${varianceRatio?.toFixed(2) ?? 'n/d'}) — evitando ruído lateral.`
        : strictMode && highChopTrap
          ? `Mercado lateral/consolidado (CHOP ${choppinessIndex?.toFixed(1)}, ER ${efficiencyRatio?.toFixed(2)}) — aguardando rompimento.`
          : strictMode && isChoppyMarket
            ? 'Mercado lateral/serrilhado (muitas trocas de cor seguidas) — alto risco de ruído.'
            : strictMode && htfConflict
              ? `Conflito multi-timeframe (fluxo sintético M3/M5 aponta ${htfBias}) — entrada segurada.`
              : strictMode && stochExhausted
                ? `Exaustão Estocástica (%K ${stoch?.k} / %D ${stoch?.d}) — risco de reversão imediata.`
                : strictMode && sniperMode && isInsideBarWeak && !falseBreakSupport && !falseBreakResistance
                  ? 'Inside bar fraca (compressão sem rompimento) — risco de falso disparo.'
                  : strictMode && weakAdxFlatMarket
                    ? `Tendência sem força (ADX ${adx14?.toFixed(1)} < 16) — evitando mercado sem direção.`
                    : strictMode && sniperMode && againstDivergence
                      ? `Divergência ${rsiDivergence === 'bearish' ? 'de baixa' : 'de alta'} no RSI contra o sinal — risco de reversão.`
                      : strictMode && buyingIntoResistance
                        ? 'Preço encostado na resistência sem rompimento confirmado — risco de rejeição.'
                        : strictMode && sellingIntoSupport
                          ? 'Preço encostado no suporte sem rompimento confirmado — risco de repique.'
                          : strictMode && bbOverextended
                            ? `Preço esticado fora das Bandas de Bollinger (Z ${bbZ.toFixed(2)}σ) — risco de retração.`
                            : strictMode && isExhaustedRun
                              ? `Sequência esticada (${sameDirRun} candles seguidos) — aguardando pullback antes de entrar.`
                              : strictMode && sniperMode && macdExhausting
                                ? 'Histograma MACD desacelerando — sinal de perda de impulso.'
                                : strictMode && rsiOverboughtExhausted
                                  ? `RSI sobrecomprado (${rsi14?.toFixed(1)}) — risco de topo esticado.`
                                  : strictMode && rsiOversoldExhausted
                                    ? `RSI sobrevendido (${rsi14?.toFixed(1)}) — risco de fundo esticado.`
                                    : strictMode && isOverextendedSpike
                                      ? 'Candle muito esticado — risco de exaustão/retração.'
                                      : strictMode && strongOpposingWick
                                        ? `Pavio contrário forte (${Math.round(((dominantBias === 'CALL' ? upperWick : lowerWick) / lastRange) * 100)}%) indicando rejeição.`
                                        : null;

  const effClimaxAtr = atr14 !== null && atr14 > 0 ? atr14 : priorAtr14 !== null && priorAtr14 > 0 ? priorAtr14 : lastRange;
  const climaxSpikeAtr = effClimaxAtr > 0 ? lastBody / effClimaxAtr : 1;
  const climaxGapRatio = effClimaxAtr > 0 ? Math.abs(last.open - prev.close) / effClimaxAtr : 0;
  let climaxZeroBars = 0;
  for (let i = Math.max(0, cleanCandles.length - 15); i < cleanCandles.length - 1; i++) {
    if (cleanCandles[i].high === cleanCandles[i].low) climaxZeroBars++;
  }
  const continuousClimaxFeed = climaxZeroBars === 0 && climaxGapRatio <= 0.25;

  let smaRsi14: number | null = null;
  if (closes.length >= 15) {
    let gains14 = 0;
    let losses14 = 0;
    for (let k = closes.length - 14; k < closes.length; k++) {
      const diff = closes[k] - closes[k - 1];
      if (diff > 0) gains14 += diff;
      else losses14 -= diff;
    }
    smaRsi14 = losses14 === 0 ? 100 : 100 - 100 / (1 + gains14 / losses14);
  }

  let prevBbZ = 99;
  if (closes.length >= 21) {
    const prev20 = closes.slice(-21, -1);
    const prevMean = prev20.reduce((a, b) => a + b, 0) / 20;
    const prevStd = Math.sqrt(prev20.reduce((a, b) => a + (b - prevMean) ** 2, 0) / 20) || 1e-9;
    prevBbZ = Math.abs((prev.close - prevMean) / prevStd);
  }

  const isFxAsset =
    /^[A-Z]{3,6}=X$/i.test(asset.trim()) ||
    /^(EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF|SEK|NOK|SGD|MXN|BRL|ZAR|PLN|HUF|TRY|HKD|KRW|INR)[\/-]?(EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF|SEK|NOK|SGD|MXN|BRL|ZAR|PLN|HUF|TRY|HKD|KRW|INR)$/i.test(
      asset.replace(/\s*\(OTC\)\s*/gi, '').trim()
    );
  const isOtcOrSynthetic = /OTC|R_|HZ|CRASH|BOOM|STEP|JD/i.test(asset);
  const lastBarMs = Number.isFinite(last.time) && last.time > 0 ? (last.time > 1e12 ? last.time : last.time * 1000) : null;
  const lastBarUtcHour = lastBarMs !== null ? new Date(lastBarMs).getUTCHours() : null;
  const isFxRolloverBar = isFxAsset && !isOtcOrSynthetic && (lastBarUtcHour === 21 || lastBarUtcHour === 22);

  const upperWickRatio = upperWick / lastRange;
  const lowerWickRatio = lowerWick / lastRange;
  const launchWickRatio = isBull ? lowerWickRatio : isBear ? upperWickRatio : 1;
  const shockVrLimit = sniperMode ? 0.42 : 0.45;
  const shockMaxAtr = sniperMode ? 5.5 : 6.0;
  const isIsolatedShockRegime =
    timeframe !== '15m' &&
    !isFxRolloverBar &&
    continuousClimaxFeed &&
    varianceRatio !== null &&
    varianceRatio <= shockVrLimit &&
    prevBbZ < 1.5 &&
    launchWickRatio <= 0.05 &&
    climaxSpikeAtr >= 1.35 &&
    climaxSpikeAtr <= shockMaxAtr;

  let climaxFadeDir: 'CALL' | 'PUT' | null = null;
  if (!isDoji && isIsolatedShockRegime && smaRsi14 !== null) {
    if (isBull && bbZ >= 3.2 && smaRsi14 >= 85) {
      climaxFadeDir = 'PUT';
    } else if (isBear && bbZ <= -3.2 && smaRsi14 <= 15) {
      climaxFadeDir = 'CALL';
    }
  }
  const isClimaxFadeReversal = climaxFadeDir !== null;

  // 7-gate causal statistical consistency validator (enforced in BOTH Sniper and Fast modes).
  // Automatically tightens Fast Mode to Sniper bounds (<=5.5x ATR, VR4<=0.42) on live session drift (<90% WR).
  let statValidation: VisionStatisticalValidationResult | null = null;
  let signal: VisionSignalType = 'NO_ENTRY';
  if (climaxFadeDir) {
    statValidation = evaluateVisionStatisticalConsistency({
      direction: climaxFadeDir,
      timeframe,
      sniperMode,
      closes,
      bbZ,
      prevBbZ,
      smaRsi14,
      varianceRatio4: varianceRatio,
      climaxSpikeAtr,
      climaxZeroBars,
      climaxGapRatio,
      launchWickRatio,
      isFxRolloverBar,
      isDoji,
      liveStats: params.liveStats,
    });
    if (statValidation.approved) {
      signal = climaxFadeDir;
    }
  } else if (
    !sniperMode &&
    (dominantBias === 'CALL' || dominantBias === 'PUT') &&
    !isDoji &&
    !isFxRolloverBar &&
    agreed >= Math.max(4, adaptive.minClustersAgreed) &&
    opposed === 0
  ) {
    signal = dominantBias;
  }

  // Run forensic analysis BEFORE finalizing Sniper/conflict gate so high-severity traps veto cleanly
  const forensicReport = buildForensicVisionReport({
    candles: cleanCandles,
    asset,
    timeframe,
    platformSource,
    priceScaleCalibrated,
    visibleOverlaysDetected: params.visibleOverlaysDetected,
    primaryTrend,
    signal: dominantBias === 'NEUTRAL' ? 'NO_ENTRY' : dominantBias,
    factors18,
    evidenceClusters,
    support,
    resistance,
    nearSupport,
    nearResistance,
    falseBreakSupport,
    falseBreakResistance,
    bullishPinBar,
    bearishPinBar,
    isDoji,
    volatilityLabel,
    rsi14,
    macdAvailable: Boolean(macd),
    bbAvailable: Boolean(bb),
    emaAvailable: ema9 !== null && ema21 !== null,
  });

  // Append verified classic 3-candle & Sanpatsu/Sanban patterns (only complete + valid!)
  for (const p of forensicReport.threeCandlePatterns) {
    if (p.status === 'completo' && p.contextValid && !patternsIdentified.includes(p.name)) {
      patternsIdentified.push(p.name);
    }
  }
  if (
    forensicReport.threeMethods.bullish.detected &&
    !patternsIdentified.includes(forensicReport.threeMethods.bullish.name)
  ) {
    patternsIdentified.push(forensicReport.threeMethods.bullish.name);
  }
  if (
    forensicReport.threeMethods.bearish.detected &&
    !patternsIdentified.includes(forensicReport.threeMethods.bearish.name)
  ) {
    patternsIdentified.push(forensicReport.threeMethods.bearish.name);
  }

  // Apparent institutional footprint (strictly price-action OHLC, zero assumed order-book data)
  const institutionalFootprint = detectInstitutionalFootprint({
    candles: cleanCandles,
    priorAtr: priorAtr14,
    lastRange,
    lastBody,
    upperWick,
    lowerWick,
    isBull,
    isBear,
    closePos,
    platformSource,
  });

  // Classify internal Vision strategy
  let strategyId: VisionStrategyId = isClimaxFadeReversal
    ? 'liquidity_sweep'
    : classifyVisionStrategy({
        bias: dominantBias,
        primaryTrend,
        falseBreakSupport,
        falseBreakResistance,
        liquiditySweep: institutionalFootprint.liquiditySweep && institutionalFootprint.bias === dominantBias,
        trueBreakResistance,
        trueBreakSupport,
        nearSupport,
        nearResistance,
        bullishPinBar,
        bearishPinBar,
        bullishEngulfing,
        bearishEngulfing,
        threeWhiteSoldiers,
        threeBlackCrows,
        sanpatsuBull: forensicReport.threeMethods.bullish.detected,
        sanpatsuBear: forensicReport.threeMethods.bearish.detected,
        ema9,
        ema21,
        lastClose: last.close,
        closePos,
      });

  const meanRevFlipApplied = false;

  const isValidatedShock = Boolean(isClimaxFadeReversal && statValidation?.approved);
  if (isValidatedShock) {
    confirmationLevel = 'forte';
    if (!patternsIdentified.includes('Choque de Liquidez Isolado (90%+)')) {
      patternsIdentified.push('Choque de Liquidez Isolado (90%+)');
    }
  }

  const strategyLabel = VISION_STRATEGY_LABELS[strategyId];

  // Explicit Confirmation Intelligence & Conflict Detection
  const confirmationsPassed: string[] = [];
  const conflictsDetected: string[] = [];
  const adaptiveAdjustmentsApplied: string[] = [];

  const opposingWickRatio =
    dominantBias === 'CALL'
      ? upperWick / lastRange
      : dominantBias === 'PUT'
        ? lowerWick / lastRange
        : 0;
  const opposingWickPct = Math.round(opposingWickRatio * 100);

  if (dominantBias !== 'NEUTRAL') {
    if (agreed >= adaptive.minClustersAgreed) {
      confirmationsPassed.push(`${agreed}/5 clusters independentes alinhados em ${dominantBias}`);
    } else {
      conflictsDetected.push(`Confluência insuficiente (${agreed}/${adaptive.minClustersAgreed} clusters exigidos)`);
    }
    if (opposed > 0) {
      conflictsDetected.push(`${opposed} cluster(s) apontando direção contrária`);
    } else {
      confirmationsPassed.push('Zero clusters contraditórios');
    }
    if (
      (dominantBias === 'CALL' && primaryTrend === 'alta') ||
      (dominantBias === 'PUT' && primaryTrend === 'baixa')
    ) {
      confirmationsPassed.push(`Tendência principal (${primaryTrend}) a favor`);
    } else if (primaryTrend !== 'lateral' && !counterTrendBlocked) {
      conflictsDetected.push(`Operação contra tendência principal (${primaryTrend}) via reversão`);
    }
    if (
      (dominantBias === 'CALL' && secondaryTrend === 'alta') ||
      (dominantBias === 'PUT' && secondaryTrend === 'baixa')
    ) {
      confirmationsPassed.push(`Microtendência (${secondaryTrend}) confirmando impulso`);
    } else if (secondaryTrend !== 'lateral') {
      conflictsDetected.push(`Conflito entre microtendência (${secondaryTrend}) e sinal (${dominantBias})`);
    }
    if (
      macd &&
      ((dominantBias === 'CALL' && macd.hist > 0 && macd.hist >= macd.prevHist) ||
        (dominantBias === 'PUT' && macd.hist < 0 && macd.hist <= macd.prevHist))
    ) {
      confirmationsPassed.push('Histograma MACD acelerando na direção');
    } else if (macdExhausting) {
      conflictsDetected.push('MACD desacelerando (perda de momentum)');
    }
    if (adx14 !== null) {
      if (adx14 >= adaptive.minAdx) {
        confirmationsPassed.push(`Força de tendência ADX ${adx14.toFixed(1)} ≥ ${adaptive.minAdx}`);
      } else {
        conflictsDetected.push(`ADX fraco (${adx14.toFixed(1)} < ${adaptive.minAdx})`);
      }
    }
    if (againstDivergence) {
      conflictsDetected.push(`Divergência RSI ${rsiDivergence === 'bearish' ? 'de baixa' : 'de alta'} contra o sinal`);
    }
    if (buyingIntoResistance) {
      conflictsDetected.push('Resistência imediata à frente sem rompimento limpo');
    }
    if (sellingIntoSupport) {
      conflictsDetected.push('Suporte imediato abaixo sem rompimento limpo');
    }
    if (opposingWickPct > adaptive.maxOpposingWickPct) {
      conflictsDetected.push(`Pavio contrário (${opposingWickPct}%) acima do limite adaptativo (${adaptive.maxOpposingWickPct}%)`);
    } else {
      confirmationsPassed.push(`Pavio contrário controlado (${opposingWickPct}%)`);
    }
    if (Math.abs(bbZ) > adaptive.maxBbZ && !trueBreakResistance && !trueBreakSupport) {
      conflictsDetected.push(`Preço esticado nas Bandas de Bollinger (Z ${bbZ.toFixed(2)}σ > ${adaptive.maxBbZ}σ)`);
    }
    if (institutionalFootprint.detected && institutionalFootprint.bias === dominantBias) {
      confirmationsPassed.push(`Pegada institucional aparente alinhada (${dominantBias})`);
    } else if (institutionalFootprint.detected && institutionalFootprint.bias !== 'NEUTRAL' && institutionalFootprint.bias !== dominantBias) {
      conflictsDetected.push(`Conflito com pegada institucional aparente (${institutionalFootprint.bias})`);
    }
    const cleanCloseOk =
      (dominantBias === 'CALL' && closePos >= 0.62) ||
      (dominantBias === 'PUT' && closePos <= 0.38) ||
      (dominantBias === 'CALL' && bullishPinBar) ||
      (dominantBias === 'PUT' && bearishPinBar) ||
      institutionalFootprint.liquiditySweep;
    if (cleanCloseOk) {
      confirmationsPassed.push(`Convicção de fechamento (${Math.round(closePos * 100)}%)`);
    } else if (adaptive.requireCleanClose && sniperMode) {
      conflictsDetected.push(`Fechamento sem convicção (${Math.round(closePos * 100)}%)`);
    }
    if (strategyId !== 'none') {
      confirmationsPassed.push(`Setup identificado: ${strategyLabel}`);
    } else if (sniperMode) {
      conflictsDetected.push('Sem setup estruturado (estratégia indefinida)');
    }
    const highSeverityTraps = forensicReport.traps.filter((t) => t.severity === 'alta');
    if (highSeverityTraps.length > 0) {
      conflictsDetected.push(`Armadilha forense: ${highSeverityTraps[0].title}`);
    } else {
      confirmationsPassed.push('Sem armadilhas forenses críticas');
    }

    // Check adaptive disabled strategies/patterns/assets (from Self-Improvement system!)
    if (adaptive.disabledStrategies.includes(strategyId)) {
      conflictsDetected.push(`Estratégia "${strategyLabel}" desativada pelo autoaperfeiçoamento (baixo desempenho)`);
      adaptiveAdjustmentsApplied.push(`Bloqueio automático da estratégia ${strategyLabel}`);
    }
    const normalizedAsset = asset.trim().toUpperCase();
    if (adaptive.disabledAssets.map((a) => a.toUpperCase()).includes(normalizedAsset)) {
      conflictsDetected.push(`Mercado ${asset} temporariamente bloqueado pelo autoaperfeiçoamento`);
      adaptiveAdjustmentsApplied.push(`Bloqueio automático do ativo ${asset}`);
    }
    const matchedBadPattern = patternsIdentified.find((p) => adaptive.disabledPatterns.includes(p));
    if (matchedBadPattern) {
      conflictsDetected.push(`Padrão "${matchedBadPattern}" associado a LOSS recente (bloqueado)`);
      adaptiveAdjustmentsApplied.push(`Bloqueio de padrão com histórico ruim: ${matchedBadPattern}`);
    }
    if (
      sniperMode &&
      adaptive.requireInstitutionalOrSr &&
      !(institutionalFootprint.detected && institutionalFootprint.bias === dominantBias) &&
      !nearSupport &&
      !nearResistance &&
      !trueBreakResistance &&
      !trueBreakSupport
    ) {
      conflictsDetected.push('Sniper adaptativo exige S/R próximo ou pegada institucional aparente');
      adaptiveAdjustmentsApplied.push('Filtro adaptativo S/R ou pegada institucional');
    }
    if (sniperMode && volatilityLabel !== 'moderada') {
      conflictsDetected.push(`Volatilidade ${volatilityLabel} fora da faixa ideal Sniper (moderada)`);
    }
    if (sniperMode && isDoji) {
      conflictsDetected.push('Candle atual é Doji / indecisão');
    }
  }

  // Core Safety Gate (streamlined when Sniper is OFF so opportunities trigger immediately!)
  const criticalProBlocks: string[] = [];
  if (dominantBias !== 'NEUTRAL' && !isClimaxFadeReversal && !meanRevFlipApplied) {
    const highSeverityTraps = forensicReport.traps.filter((t) => t.severity === 'alta');
    if (sniperMode && highSeverityTraps.length > 0) {
      criticalProBlocks.push(`Armadilha forense: ${highSeverityTraps[0].title}`);
    }
    if (adaptive.disabledStrategies.includes(strategyId)) {
      criticalProBlocks.push(`Estratégia "${strategyLabel}" bloqueada pelo autoaperfeiçoamento`);
    }
    if (adaptive.disabledAssets.map((a) => a.toUpperCase()).includes(asset.trim().toUpperCase())) {
      criticalProBlocks.push(`Mercado ${asset} temporariamente bloqueado pelo autoaperfeiçoamento`);
    }
    const matchedBadPat = patternsIdentified.find((p) => adaptive.disabledPatterns.includes(p));
    if (matchedBadPat) {
      criticalProBlocks.push(`Padrão "${matchedBadPat}" bloqueado por histórico de LOSS`);
    }
    const maxOpposedAllowed = 0;
    if (opposed > maxOpposedAllowed) {
      criticalProBlocks.push(`${opposed} cluster(s) apontando direção contrária`);
    }
    if (agreed < 4) criticalProBlocks.push(`Confluência insuficiente (${agreed}/4 clusters mínimos)`);
    if (sniperMode && againstDivergence) criticalProBlocks.push(`Divergência RSI ${rsiDivergence === 'bearish' ? 'de baixa' : 'de alta'} contra o sinal`);
    if (isDoji) criticalProBlocks.push('Candle atual é Doji / indecisão');
    if (
      sniperMode &&
      institutionalFootprint.detected &&
      institutionalFootprint.bias !== 'NEUTRAL' &&
      institutionalFootprint.bias !== dominantBias
    ) {
      criticalProBlocks.push(`Conflito com pegada institucional aparente (${institutionalFootprint.bias})`);
    }
    const proMinAdx = Math.max(18, adaptive.minAdx - 2);
    if (sniperMode && adx14 !== null && adx14 < proMinAdx) {
      criticalProBlocks.push(`ADX fraco (${adx14.toFixed(1)} < ${proMinAdx}) — mercado sem força`);
    }
    const proMaxWick = sniperMode ? Math.min(30, adaptive.maxOpposingWickPct) : 35;
    if (opposingWickPct > proMaxWick) {
      criticalProBlocks.push(`Pavio contrário elevado (${opposingWickPct}% > ${proMaxWick}%)`);
    }
    if (
      sniperMode
        ? Math.abs(bbZ) > 1.92 || (Math.abs(bbZ) > adaptive.maxBbZ + 0.15 && !trueBreakResistance && !trueBreakSupport)
        : Math.abs(bbZ) > 2.0 && !trueBreakResistance && !trueBreakSupport
    ) {
      criticalProBlocks.push(`Preço esticado nas Bandas de Bollinger (Z ${bbZ.toFixed(2)}σ)`);
    }
    if (sniperMode && strategyId === 'none') {
      criticalProBlocks.push('Sem setup estruturado (estratégia indefinida)');
    }
    if (
      strategyId === 'trend_pullback' &&
      !sniperMode &&
      ((dominantBias === 'CALL' && closePos < 0.42) ||
        (dominantBias === 'PUT' && closePos > 0.58))
    ) {
      criticalProBlocks.push('Pullback fraco (fechamento contrário à direção da tendência)');
    }
    if (sniperMode && volatilityLabel === 'alta') {
      criticalProBlocks.push('Volatilidade excessiva (spike) — alto risco de ruído');
    }
  } else if (isClimaxFadeReversal || meanRevFlipApplied) {
    if (!isClimaxFadeReversal && adaptive.disabledStrategies.includes(strategyId)) {
      criticalProBlocks.push(`Estratégia "${strategyLabel}" bloqueada pelo autoaperfeiçoamento`);
    }
    if (adaptive.disabledAssets.map((a) => a.toUpperCase()).includes(asset.trim().toUpperCase())) {
      criticalProBlocks.push(`Mercado ${asset} temporariamente bloqueado pelo autoaperfeiçoamento`);
    }
    const matchedBadPat = patternsIdentified.find((p) => adaptive.disabledPatterns.includes(p));
    if (matchedBadPat) {
      criticalProBlocks.push(`Padrão "${matchedBadPat}" bloqueado por histórico de LOSS`);
    }
  }

  // Multi-School Forensic Proof Engine (24/24 binary proof: Wyckoff, Elliott, Price Action/Homma, ICT/SMC, Al Brooks, Linda Raschke, Execution Gate)
  const expertProof = evaluateExpertForensicProof({
    candles: cleanCandles,
    asset,
    signalBias: signal !== 'NO_ENTRY' ? signal : dominantBias === 'NEUTRAL' ? 'NO_ENTRY' : dominantBias,
    primaryTrend,
    secondaryTrend,
    ema9,
    ema21,
    ema50,
    rsi14,
    macdHist: macd ? macd.hist : null,
    macdPrevHist: macd ? macd.prevHist : null,
    adx14,
    atr14,
    priorAtr14,
    bbZ,
    support,
    resistance,
    nearSupport,
    nearResistance,
    trueBreakSupport,
    trueBreakResistance,
    falseBreakSupport,
    falseBreakResistance,
    bullishPinBar,
    bearishPinBar,
    bullishEngulfing,
    bearishEngulfing,
    isDoji,
    volatilityLabel,
    sameDirRun,
    dirSwitches,
    agreedClusters: agreed,
    opposedClusters: opposed,
    conflictsCount: conflictsDetected.length + criticalProBlocks.length,
    strategyId,
    patternsIdentified,
    forensicReport,
    institutionalFootprint,
    adaptive,
    skipTimingClock: params.skipTimingClock,
    againstDivergence,
    buyingIntoResistance,
    sellingIntoSupport,
    isExhaustedRun,
    isOverextendedSpike,
    efficiencyRatio,
    choppinessIndex,
    autocorr1,
    varianceRatio,
    stochK: stoch?.k ?? null,
    stochD: stoch?.d ?? null,
    htfBias,
    regimeLabel,
    isInsideBarWeak,
    isClimaxFadeReversal: isValidatedShock,
    climaxSpikeAtr,
  });

  // Final Sniper (Zero-Hole Proof Gate 24/24) / Professional Precision Gate
  let sniperApproved = false;
  let sniperBlockReason: string | null = null;
  if (sniperMode) {
    if (signal !== 'NO_ENTRY' && expertProof.allPassed) {
      sniperApproved = true;
    } else if (signal !== 'NO_ENTRY') {
      sniperBlockReason = expertProof.summary;
      signal = 'NO_ENTRY';
    }
  } else if (signal !== 'NO_ENTRY' && criticalProBlocks.length > 0) {
    // Even without Sniper, enforce disciplined pro-trader vetoes to protect win rate
    sniperBlockReason = criticalProBlocks[0];
    signal = 'NO_ENTRY';
  }

  // Keep confirmationLevel honest: never display FORTE when a veto forced NO_ENTRY
  if (signal === 'NO_ENTRY' && confirmationLevel === 'forte') {
    confirmationLevel = 'moderada';
  }

  // Adjust confidence score honestly based on confirmations, conflicts, and institutional alignment
  const bodyRatio = lastBodyRatio;
  let scoreAdjust = 0;
  if (
    (dominantBias === 'CALL' && secondaryTrend === 'alta') ||
    (dominantBias === 'PUT' && secondaryTrend === 'baixa')
  ) {
    scoreAdjust += 3;
  }
  if (adx14 !== null && adx14 >= 25) scoreAdjust += 3;
  else if (adx14 !== null && adx14 < 18) scoreAdjust -= 5;
  if (
    macd &&
    ((dominantBias === 'CALL' && macd.hist > 0 && macd.hist >= macd.prevHist) ||
      (dominantBias === 'PUT' && macd.hist < 0 && macd.hist <= macd.prevHist))
  ) {
    scoreAdjust += 2;
  }
  if (
    (dominantBias === 'CALL' && closePos >= 0.72) ||
    (dominantBias === 'PUT' && closePos <= 0.28)
  ) {
    scoreAdjust += 2;
  }
  if (
    (dominantBias === 'CALL' && rsiDivergence === 'bullish') ||
    (dominantBias === 'PUT' && rsiDivergence === 'bearish')
  ) {
    scoreAdjust += 2;
  }
  if (institutionalFootprint.detected && institutionalFootprint.bias === dominantBias) {
    scoreAdjust += 2;
  }
  if (bodyRatio >= 0.38 && bodyRatio <= 0.78) scoreAdjust += 2;
  if (volatilityLabel === 'alta') scoreAdjust -= 6;
  if (opposingWickRatio >= 0.32) scoreAdjust -= 5;
  if (cleanCandles.length < 14) scoreAdjust -= 5;
  if (Math.abs(bbZ) > 1.75) scoreAdjust -= 4;
  if (conflictsDetected.length > 0) {
    scoreAdjust -= sniperMode ? conflictsDetected.length * 4 : Math.min(6, conflictsDetected.length * 1.5);
  }
  if (regimeLabel === 'tendencial') scoreAdjust += 4;
  else if (regimeLabel === 'reversao_media' || regimeLabel === 'lateral') scoreAdjust -= 8;
  if (htfBias === dominantBias && dominantBias !== 'NEUTRAL') scoreAdjust += 3;
  else if (htfConflict) scoreAdjust -= 7;
  if (stochExhausted) scoreAdjust -= 6;
  if (
    rsi14 !== null &&
    ((dominantBias === 'CALL' && rsi14 > (sniperMode ? 65 : 70)) ||
      (dominantBias === 'PUT' && rsi14 < (sniperMode ? 35 : 30)))
  ) {
    scoreAdjust -= 4;
  }

  const confidenceScore =
    signal === 'NO_ENTRY'
      ? Math.max(10, Math.min(67, Math.round((agreed / 5) * 65 + Math.min(0, scoreAdjust))))
      : isClimaxFadeReversal
        ? Math.max(84, Math.min(99, Math.round(86 + Math.min(6, (Math.abs(bbZ) - 2.3) * 6))))
        : meanRevFlipApplied
          ? Math.max(76, Math.min(94, Math.round(74 + agreed * 3)))
          : Math.max(68, Math.min(99, Math.round(68 + agreed * 5 - opposed * 8 + scoreAdjust)));

  const contextAssessment = `Mercado ${primaryTrend} (micro: ${secondaryTrend}, M3/M5: ${htfBias}, regime: ${regimeLabel}), volatilidade ${volatilityLabel}${efficiencyRatio !== null ? `, ER ${efficiencyRatio.toFixed(2)}` : ''}${choppinessIndex !== null ? `, CHOP ${choppinessIndex.toFixed(1)}` : ''}${autocorr1 !== null ? `, ACF1 ${autocorr1.toFixed(2)}` : ''}${adx14 !== null ? `, ADX ${adx14.toFixed(1)}` : ''}, BB Z ${bbZ.toFixed(2)}σ, ${nearSupport ? 'próximo ao suporte' : nearResistance ? 'próximo à resistência' : 'zona intermediária S/R'}, ${cleanCandles.length} candles válidos.`;

  const effectiveBlockReason =
    (statValidation && !statValidation.approved ? statValidation.reason : null) ||
    sniperBlockReason ||
    exhaustionBlockReason;

  const timing = params.skipTimingClock
    ? {
        entryTiming: (signal === 'NO_ENTRY' ? 'sem_oportunidade' : 'entrada_potencial') as VisionEntryTiming,
        entryTimingMessage:
          signal === 'NO_ENTRY'
            ? effectiveBlockReason || 'Sem confluência forte suficiente.'
            : 'Fechamento de candle validado na janela histórica.',
        suggestedExpirationMinutes: timeframe === '15m' ? 15 : timeframe === '5m' ? 5 : 1,
      }
    : computeTimingInfo(timeframe, signal !== 'NO_ENTRY');

  const agreedLabels = evidenceClusters
    .filter((c) => c.bias === (signal === 'NO_ENTRY' ? dominantBias : signal))
    .map((c) => c.label.split(' (')[0]);

  const explanation =
    signal !== 'NO_ENTRY'
      ? isClimaxFadeReversal && statValidation?.approved
        ? `Sinal ${signal} [CHOQUE ISOLADO ${sniperMode ? '24/24' : statValidation.driftTightened ? 'AUTO-APERTO SNIPER' : 'RÁPIDO'} · CONSISTÊNCIA ${statValidation.checksPassed}/${statValidation.totalChecks}] em ${regimeLabel} (BB Z ${bbZ.toFixed(2)}σ, salto ${statValidation.jumpSigma.toFixed(2)}σ, SMA-RSI ${smaRsi14?.toFixed(1) ?? 'n/d'}, VR2 ${statValidation.vr2?.toFixed(2) ?? 'n/d'}, VR4 ${varianceRatio?.toFixed(2) ?? 'n/d'}, choque ${climaxSpikeAtr.toFixed(2)}x ATR).`
        : meanRevFlipApplied
          ? `Sinal ${signal} [REVERSÃO ESTATÍSTICA] em regime anti-persistente (ACF1 ${autocorr1?.toFixed(2) ?? 'n/d'}, VR ${varianceRatio?.toFixed(2) ?? 'n/d'}).`
          : `Sinal ${signal} ${sniperMode ? '[PROVA FORENSE 24/24 APROVADA] ' : '[MODO RÁPIDO — DIREÇÃO ALINHADA] '}via ${strategyLabel} (${agreed}/5 clusters, 0 contrário: ${agreedLabels.join(', ')}). ${confirmationsPassed.length} confirmações. Tendência ${primaryTrend}, RSI ${rsi14 ? rsi14.toFixed(1) : 'n/d'}${adx14 !== null ? `, ADX ${adx14.toFixed(1)}` : ''}.`
      : statValidation && !statValidation.approved && statValidation.reason
        ? statValidation.reason
        : sniperBlockReason
          ? `${sniperMode ? 'PROVA FORENSE 24/24' : 'TRAVA PROFISSIONAL'} AGUARDA: ${sniperBlockReason}.`
          : exhaustionBlockReason
            ? `SINAL SEGURADO (Anti-Exaustão): ${exhaustionBlockReason} Evitando entrada atrasada em candle esticado ou com rejeição.`
            : confirmationLevel === 'moderada'
            ? agreed >= adaptive.minClustersAgreed && opposed === 0
              ? `Direção ${dominantBias} alinhada (${agreed}/5 clusters, 0 contrário), mas SEM gatilho de choque isolado (BB Z atual ${bbZ.toFixed(2)}σ · exigido ≥ 3.20σ com SMA-RSI extremo). Aguardando exaustão estatística.`
              : `Confirmação MODERADA (${agreed}/5 clusters para ${dominantBias}, ${opposed} contrário). Continuar observando — modo seletivo aguarda >=${adaptive.minClustersAgreed} clusters independentes sem oposição.`
            : `SEM ENTRADA: confirmação fraca (${agreed}/5 clusters). Mercado ${primaryTrend} com volatilidade ${volatilityLabel}${isDoji ? ' e candle de indecisão (Doji)' : ''}.`;

  // Sync forensic conclusion and score with final vetoed decision
  if (signal === 'NO_ENTRY') {
    forensicReport.scenarios.conclusion = 'NAO_OPERAR';
    forensicReport.scenarios.conclusionLabel = effectiveBlockReason
      ? `NÃO OPERAR — ${effectiveBlockReason}`
      : 'NÃO OPERAR — Aguardar confluência limpa';
    if (forensicReport.confidence.score0to10 > 5.9) {
      forensicReport.confidence.score0to10 = 5.9;
      forensicReport.confidence.justification = effectiveBlockReason
        ? `Limitado a 5.9/10: ${effectiveBlockReason}.`
        : 'Limitado a 5.9/10 por ausência de confluência aprovada.';
    }
  }

  return {
    id: crypto.randomUUID(),
    asset,
    timeframe,
    platformSource,
    readingAvailable: true,
    readingMessage: `Leitura ativa · ${cleanCandles.length} candles analisados em 5 clusters independentes${sniperMode ? ' + Filtro Sniper' : ''} + Leitura Forense Homma.`,
    signal,
    confirmationLevel,
    entryTiming: timing.entryTiming,
    entryTimingMessage:
      signal === 'NO_ENTRY' && effectiveBlockReason
        ? `Entrada segurada: ${effectiveBlockReason}`
        : timing.entryTimingMessage,
    suggestedExpirationMinutes: timing.suggestedExpirationMinutes,
    trend: primaryTrend,
    secondaryTrend,
    confidenceScore,
    independentClustersAgreed: agreed,
    totalClustersEvaluated: 5,
    patternsIdentified,
    indicatorsSummary: {
      ema9,
      ema21,
      ema50,
      rsi14,
      macdHist: macd ? macd.hist : null,
      bbUpper: bb ? bb.upper : null,
      bbMiddle: bb ? bb.middle : null,
      bbLower: bb ? bb.lower : null,
      atr14,
      buyingStrength,
      sellingStrength,
      volatilityLabel,
      adx14,
      bbZ: Number(bbZ.toFixed(2)),
      opposingWickPct,
      efficiencyRatio,
      choppinessIndex,
      autocorr1,
      varianceRatio,
      stochK: stoch?.k ?? null,
      stochD: stoch?.d ?? null,
      htfBias,
      regimeLabel,
    },
    factors18,
    evidenceClusters,
    explanation,
    detectedAt: new Date().toISOString(),
    candlesAnalyzed: cleanCandles.length,
    forensicReport,
    expertProof,
    strategyId,
    strategyLabel,
    sniperModeActive: sniperMode,
    sniperApproved,
    confirmationsPassed,
    conflictsDetected,
    institutionalFootprint,
    adaptiveAdjustmentsApplied,
    contextAssessment,
  };
}
