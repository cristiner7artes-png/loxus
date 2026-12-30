import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Candle,
  DerivContractSpec,
  DerivTickPoint,
  RiseFallAdaptiveStat,
  RiseFallAnalysisSnapshot,
  RiseFallBotConfig,
  RiseFallContractType,
  RiseFallDurationUnit,
  RiseFallSignalFactor,
} from '../../src/types/loxus.ts';

const CONFIG_PATH = path.resolve(process.cwd(), 'server/config/riseFallBotConfig.json');

let cachedBotConfig: { value: RiseFallBotConfig; expiresAt: number } | null = null;

export function loadRiseFallBotConfig(): RiseFallBotConfig {
  const now = Date.now();
  if (cachedBotConfig && cachedBotConfig.expiresAt > now) {
    return cachedBotConfig.value;
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as RiseFallBotConfig;
    cachedBotConfig = { value: parsed, expiresAt: now + 5000 };
    return parsed;
  } catch {
    const fallback: RiseFallBotConfig = {
      strategy: {
        scoreMin: 6.5,
        minConfluencePct: 75,
        cooldownSeconds: 2,
        entryOnClosedCandleOnly: false,
        tickVetoMaxAdverseAtr: 0.65,
        allowCounterTrend: false,
      },
      lateralityFilter: {
        enabled: true,
        adxPeriod: 14,
        minAdx14: 14,
        atrShortPeriod: 5,
        atrLongPeriod: 20,
        minAtrShortLongRatio: 0.65,
        minBbBandwidthPct: 0.015,
      },
      volatilityAndPayoutFilter: {
        atrPeriod: 14,
        minAtrPct: 0.008,
        maxAtrPct: 0.65,
        minPayoutPct: 0,
      },
      timeFilterUtc: {
        enabled: false,
        blockHourRolloverMinutesBefore: 0,
        blockHourRolloverMinutesAfter: 0,
        blockedUtcWindows: [],
        sessionOpenBlockWindows: [],
      },
      recovery: {
        enabled: false,
        maxDepth: 2,
        multiplier: 2.0,
        resetAfterMaxDepth: true,
      },
      circuitBreaker: {
        enabled: true,
        maxSessionLosses: 6,
        maxConsecutiveLosses: 4,
      },
      logging: {
        maxSignalLogs: 60,
      },
    };
    cachedBotConfig = { value: fallback, expiresAt: now + 5000 };
    return fallback;
  }
}

export type PartialRiseFallBotConfig = {
  strategy?: Partial<RiseFallBotConfig['strategy']>;
  lateralityFilter?: Partial<RiseFallBotConfig['lateralityFilter']>;
  volatilityAndPayoutFilter?: Partial<RiseFallBotConfig['volatilityAndPayoutFilter']>;
  timeFilterUtc?: Partial<RiseFallBotConfig['timeFilterUtc']>;
  recovery?: Partial<RiseFallBotConfig['recovery']>;
  circuitBreaker?: Partial<RiseFallBotConfig['circuitBreaker']>;
};

export function mergeBotConfig(
  base: RiseFallBotConfig,
  override?: PartialRiseFallBotConfig
): RiseFallBotConfig {
  if (!override) return base;
  return {
    strategy: { ...base.strategy, ...override.strategy },
    lateralityFilter: { ...base.lateralityFilter, ...override.lateralityFilter },
    volatilityAndPayoutFilter: {
      ...base.volatilityAndPayoutFilter,
      ...override.volatilityAndPayoutFilter,
    },
    timeFilterUtc: { ...base.timeFilterUtc, ...override.timeFilterUtc },
    recovery: { ...base.recovery, ...override.recovery },
    circuitBreaker: { ...base.circuitBreaker, ...override.circuitBreaker },
    logging: base.logging,
  };
}

function computeEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function computeRsi(closes: number[], period = 14): number | null {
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
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function computeMacdHist(closes: number[]): { hist: number | null; prevHist: number | null } {
  if (closes.length < 35) return { hist: null, prevHist: null };
  const ema12 = computeEma(closes, 12);
  const ema26 = computeEma(closes, 26);
  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalLine = computeEma(macdLine, 9);
  const n = closes.length - 1;
  const h = macdLine[n] - signalLine[n];
  const ph = macdLine[n - 1] - signalLine[n - 1];
  if (!Number.isFinite(h) || !Number.isFinite(ph)) return { hist: null, prevHist: null };
  return {
    hist: Number(h.toFixed(6)),
    prevHist: Number(ph.toFixed(6)),
  };
}

function computeBollinger(
  closes: number[],
  period = 20,
  mult = 2
): { upper: number | null; middle: number | null; lower: number | null; bandwidthPct: number | null } {
  if (closes.length < period) {
    return { upper: null, middle: null, lower: null, bandwidthPct: null };
  }
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period;
  const sd = Math.sqrt(variance);
  const upper = mean + mult * sd;
  const lower = mean - mult * sd;
  const bandwidthPct = mean > 0 ? Number((((upper - lower) / mean) * 100).toFixed(4)) : null;
  return { upper, middle: mean, lower, bandwidthPct };
}

function computeAtr(candles: Candle[], period = 14): number | null {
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
  const recent = trs.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / period;
}

function computeAdx(candles: Candle[], period = 14): number | null {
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
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;
    dxList.push(dx);
  }

  if (dxList.length < period) return null;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return Number(adx.toFixed(2));
}

function parseHhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function evaluateUtcTimeFilter(
  epochSec: number,
  timeCfg: RiseFallBotConfig['timeFilterUtc']
): { allowed: boolean; reason: string | null } {
  if (!timeCfg.enabled || epochSec <= 0) {
    return { allowed: true, reason: null };
  }
  const dt = new Date(epochSec * 1000);
  const minInHour = dt.getUTCMinutes();
  if (
    minInHour < timeCfg.blockHourRolloverMinutesAfter ||
    minInHour >= 60 - timeCfg.blockHourRolloverMinutesBefore
  ) {
    return {
      allowed: false,
      reason: `Virada de hora UTC bloqueada (${String(dt.getUTCHours()).padStart(2, '0')}:${String(minInHour).padStart(2, '0')} UTC).`,
    };
  }
  const dayMin = dt.getUTCHours() * 60 + minInHour;
  for (const w of timeCfg.sessionOpenBlockWindows) {
    const s = parseHhMmToMinutes(w.start);
    const e = parseHhMmToMinutes(w.end);
    if (dayMin >= s && dayMin <= e) {
      return { allowed: false, reason: w.reason };
    }
  }
  for (const w of timeCfg.blockedUtcWindows) {
    const s = parseHhMmToMinutes(w.start);
    const e = parseHhMmToMinutes(w.end);
    if (dayMin >= s && dayMin <= e) {
      return { allowed: false, reason: w.reason };
    }
  }
  return { allowed: true, reason: null };
}

/**
 * Exact recovery stake calculator calibrated to real Deriv payout percentage.
 * Level 0 = baseStake; Levels 1..maxDepth recover accumulated cycle losses + 1 base profit.
 */
export function computeRecoveryStake(params: {
  baseStake: number;
  accumulatedLosses: number;
  depth: number;
  maxDepth: number;
  payoutPct: number;
  multiplier: number;
}): { stake: number; effectiveDepth: number; resetTriggered: boolean } {
  const base = Math.max(0.35, Number(params.baseStake.toFixed(2)));
  if (params.depth <= 0 || params.accumulatedLosses <= 0) {
    return { stake: base, effectiveDepth: 0, resetTriggered: false };
  }
  if (params.depth > params.maxDepth) {
    return { stake: base, effectiveDepth: 0, resetTriggered: true };
  }
  const netRate = Math.max(0.5, (params.payoutPct > 0 ? params.payoutPct : 90) / 100);
  const targetProfit = base * netRate;
  const exactPayoutStake = (params.accumulatedLosses + targetProfit) / netRate;
  const maxAllowedByMult = base * Math.pow(Math.max(1.5, params.multiplier), params.depth);
  const nextStake = Number(Math.min(exactPayoutStake, maxAllowedByMult).toFixed(2));
  return {
    stake: Math.max(base, nextStake),
    effectiveDepth: params.depth,
    resetTriggered: false,
  };
}

function clampDurationToSpec(
  spec: DerivContractSpec,
  preferredUnit: RiseFallDurationUnit,
  preferredValue: number
): { duration: number; unit: RiseFallDurationUnit } {
  const units =
    spec.allowedUnits.length > 0 ? spec.allowedUnits : (['t', 'm'] as RiseFallDurationUnit[]);
  const unit = units.includes(preferredUnit) ? preferredUnit : units[0];
  const limits =
    spec.unitLimits[unit] ||
    (unit === 't'
      ? { min: 1, max: 10 }
      : unit === 's'
        ? { min: 15, max: 3600 }
        : { min: 1, max: 1440 });
  const duration = Math.max(limits.min, Math.min(limits.max, Math.round(preferredValue)));
  return { duration, unit };
}

export function analyzeRiseFallMarket(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  contractSpec: DerivContractSpec;
  allowEquals: boolean;
  minConfidence?: number;
  estimatedPayoutPct?: number | null;
  adaptiveStats: RiseFallAdaptiveStat[];
  wsConnected: boolean;
  feedLive: boolean;
  configOverride?: PartialRiseFallBotConfig;
}): RiseFallAnalysisSnapshot {
  const baseCfg = loadRiseFallBotConfig();
  const cfg = mergeBotConfig(baseCfg, params.configOverride);

  const { symbol, ticks, candles, contractSpec, allowEquals, wsConnected, feedLive } = params;
  const targetMinConf = Math.max(
    60,
    Math.min(95, Math.round(params.minConfidence ?? cfg.strategy.minConfluencePct))
  );
  const minScore =
    params.configOverride?.strategy?.scoreMin ??
    (targetMinConf >= 90
      ? Math.max(7.5, cfg.strategy.scoreMin)
      : targetMinConf >= 80
        ? 7.0
        : targetMinConf >= 70
          ? 6.0
          : 5.5);

  const latestTick = ticks[ticks.length - 1];
  const latestCandle = candles[candles.length - 1];
  const price = latestTick?.quote ?? latestCandle?.close ?? 0;
  const lastTickEpoch = latestTick?.epoch ?? latestCandle?.time ?? 0;
  const nowEpoch = Math.floor(Date.now() / 1000);
  const tickAgeSec = lastTickEpoch > 0 ? nowEpoch - lastTickEpoch : 9999;
  const fallbackDuration = clampDurationToSpec(contractSpec, 't', 5);

  // Strictly use closed candles when entryOnClosedCandleOnly is true (no intra-candle repaint or lookahead)
  const evalCandles =
    cfg.strategy.entryOnClosedCandleOnly && candles.length > 52
      ? candles.slice(0, -1)
      : candles;

  if (
    !wsConnected ||
    !feedLive ||
    tickAgeSec > 20 ||
    ticks.length < 12 ||
    evalCandles.length < 52
  ) {
    const disconnected = !wsConnected || !feedLive || tickAgeSec > 20;
    return {
      id: crypto.randomUUID(),
      symbol,
      decision: 'NO_ENTRY',
      contractType: allowEquals && contractSpec.supportsAllowEquals ? 'CALLE' : 'CALL',
      recommendedDuration: fallbackDuration.duration,
      recommendedUnit: fallbackDuration.unit,
      confidence: 0,
      score0to10: 0,
      minScore,
      trend: 'lateral',
      volatilityLevel: 'baixa',
      aiStage: disconnected ? 'disconnected' : 'analyzing',
      price,
      lastTickEpoch,
      indicatorsSummary: {
        ema9: null,
        ema21: null,
        ema50: null,
        rsi14: null,
        macdHist: null,
        bbUpper: null,
        bbMiddle: null,
        bbLower: null,
        bbBandwidthPct: null,
        atr14: null,
        adx14: null,
        atrRatio: null,
        supportLevel: null,
        resistanceLevel: null,
        tickMomentum: 0,
        buyingPressure: 50,
        sellingPressure: 50,
        regime: 'consolidacao',
      },
      indicatorsUsed: [],
      approvedFilters: [],
      vetoedFilters: [disconnected ? 'Feed/WS desconectado' : 'Aguardando 52+ candles fechados'],
      discardReason: disconnected
        ? 'Feed em tempo real da Deriv desconectado ou desatualizado.'
        : 'Aguardando histórico suficiente de candles fechados para ADX/ATR/EMA50.',
      factors: [],
      explanation: disconnected
        ? 'Feed em tempo real da Deriv desconectado ou desatualizado. Operações suspensas por segurança.'
        : 'Coletando candles fechados e ticks em tempo real suficientes para análise Rise/Fall.',
      detectedAt: new Date().toISOString(),
    };
  }

  const closes = evalCandles.map((c) => c.close);
  const ema9Arr = computeEma(closes, 9);
  const ema21Arr = computeEma(closes, 21);
  const ema50Arr = computeEma(closes, 50);
  const ema9 = ema9Arr[ema9Arr.length - 1];
  const ema21 = ema21Arr[ema21Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const prevEma9 = ema9Arr[ema9Arr.length - 2] ?? ema9;
  const rsi14 = computeRsi(closes, 14);
  const macd = computeMacdHist(closes);
  const bb = computeBollinger(closes, 20, 2);
  const atr14 = computeAtr(evalCandles, cfg.volatilityAndPayoutFilter.atrPeriod);
  const atrShort = computeAtr(evalCandles, cfg.lateralityFilter.atrShortPeriod);
  const atrLong = computeAtr(evalCandles, cfg.lateralityFilter.atrLongPeriod);
  const atrRatio =
    atrShort && atrLong && atrLong > 0 ? Number((atrShort / atrLong).toFixed(3)) : null;
  const adx14 = computeAdx(evalCandles, cfg.lateralityFilter.adxPeriod);

  // Structure strictly on prior closed candles (no lookahead)
  const closedRef = evalCandles[evalCandles.length - 1];
  const prevClosed = evalCandles[evalCandles.length - 2];
  const structureWindow = evalCandles.slice(-26, -1);
  const supportLevel = Math.min(...structureWindow.map((c) => c.low));
  const resistanceLevel = Math.max(...structureWindow.map((c) => c.high));

  const atrPct = atr14 && closedRef.close > 0 ? Number(((atr14 / closedRef.close) * 100).toFixed(4)) : 0;
  const volatilityLevel: 'baixa' | 'moderada' | 'alta' =
    atrPct < cfg.volatilityAndPayoutFilter.minAtrPct
      ? 'baixa'
      : atrPct > cfg.volatilityAndPayoutFilter.maxAtrPct * 0.6
        ? 'alta'
        : 'moderada';

  // Tick microstructure used ONLY as veto / telemetry, never as trigger
  const recentTicks = ticks.slice(-15);
  let upTicks = 0;
  let downTicks = 0;
  for (let i = 1; i < recentTicks.length; i++) {
    if (recentTicks[i].quote > recentTicks[i - 1].quote) upTicks += 1;
    else if (recentTicks[i].quote < recentTicks[i - 1].quote) downTicks += 1;
  }
  const tickBuyRatio = upTicks / Math.max(1, upTicks + downTicks);
  const microWindow = recentTicks.slice(-5);
  const microNet =
    microWindow.length >= 2
      ? microWindow[microWindow.length - 1].quote - microWindow[0].quote
      : 0;
  const normBase = atr14 && atr14 > 0 ? atr14 : Math.max(closedRef.close * 0.0002, 1e-6);
  const tickMomentum = Number(Math.max(-1, Math.min(1, microNet / (normBase * 0.5))).toFixed(3));

  const closedRange = Math.max(1e-9, closedRef.high - closedRef.low);
  const closedPos = (closedRef.close - closedRef.low) / closedRange;
  const prevRange = Math.max(1e-9, prevClosed.high - prevClosed.low);
  const buyingPressure = Math.round(
    Math.max(5, Math.min(95, tickBuyRatio * 45 + closedPos * 55))
  );
  const sellingPressure = 100 - buyingPressure;

  // Macro & Fast Trend alignment (requires EMA50 confirmation or strong EMA9+EMA21 aligned slope)
  const ema9Slope = ema9 - prevEma9;
  const prevEma21 = ema21Arr[ema21Arr.length - 2] ?? ema21;
  const ema21Slope = ema21 - prevEma21;
  let trend: 'alta' | 'baixa' | 'lateral' = 'lateral';
  if (
    ema9 > ema21 &&
    closedRef.close > ema9 &&
    ((ema21 > ema50 && closedRef.close > ema50) ||
      (ema9Slope > 0 && ema21Slope > 0 && closedRef.close > ema50 && tickMomentum >= 0.15))
  ) {
    trend = 'alta';
  } else if (
    ema9 < ema21 &&
    closedRef.close < ema9 &&
    ((ema21 < ema50 && closedRef.close < ema50) ||
      (ema9Slope < 0 && ema21Slope < 0 && closedRef.close < ema50 && tickMomentum <= -0.15))
  ) {
    trend = 'baixa';
  }

  // Filter checks
  const approvedFilters: string[] = [];
  const vetoedFilters: string[] = [];

  // 1. Time Filter UTC
  const timeEval = evaluateUtcTimeFilter(lastTickEpoch, cfg.timeFilterUtc);
  if (timeEval.allowed) approvedFilters.push('Janela Horária UTC');
  else vetoedFilters.push(`Horário UTC: ${timeEval.reason}`);

  // 2. Volatility & Payout Filter
  const volOk =
    atrPct >= cfg.volatilityAndPayoutFilter.minAtrPct &&
    atrPct <= cfg.volatilityAndPayoutFilter.maxAtrPct;
  if (volOk) approvedFilters.push(`ATR ${atrPct.toFixed(3)}%`);
  else vetoedFilters.push(`Volatilidade ATR (${atrPct.toFixed(3)}% fora de ${cfg.volatilityAndPayoutFilter.minAtrPct}–${cfg.volatilityAndPayoutFilter.maxAtrPct}%)`);

  const minReqPayout = Math.max(0, cfg.volatilityAndPayoutFilter.minPayoutPct ?? 0);
  const payoutOk =
    params.estimatedPayoutPct === undefined ||
    params.estimatedPayoutPct === null ||
    (params.estimatedPayoutPct > 0 && params.estimatedPayoutPct >= minReqPayout);
  if (payoutOk) {
    approvedFilters.push(
      params.estimatedPayoutPct
        ? `Payout Deriv +${params.estimatedPayoutPct.toFixed(1)}%`
        : 'Payout Deriv'
    );
  } else {
    vetoedFilters.push(
      minReqPayout > 0
        ? `Payout insuficiente (+${params.estimatedPayoutPct?.toFixed(1)}% < +${minReqPayout}%)`
        : `Payout inválido (+${params.estimatedPayoutPct?.toFixed(1)}%)`
    );
  }

  // 3. Laterality Filter (ADX + ATR short/long ratio + BB Bandwidth)
  const adxOk = adx14 !== null && adx14 >= cfg.lateralityFilter.minAdx14;
  const atrRatioOk = atrRatio !== null && atrRatio >= cfg.lateralityFilter.minAtrShortLongRatio;
  const bbWidthOk =
    bb.bandwidthPct !== null && bb.bandwidthPct >= cfg.lateralityFilter.minBbBandwidthPct;
  const notLateral =
    !cfg.lateralityFilter.enabled || (adxOk && atrRatioOk && bbWidthOk && trend !== 'lateral');
  if (notLateral) {
    approvedFilters.push(`Tendência Ativa (ADX ${adx14 ?? '—'} · ATRr ${atrRatio ?? '—'})`);
  } else {
    const reasons: string[] = [];
    if (!adxOk) reasons.push(`ADX ${adx14 ?? '—'} < ${cfg.lateralityFilter.minAdx14}`);
    if (!atrRatioOk) reasons.push(`ATRr ${atrRatio ?? '—'} < ${cfg.lateralityFilter.minAtrShortLongRatio}`);
    if (!bbWidthOk) reasons.push(`BBw ${bb.bandwidthPct ?? '—'}% < ${cfg.lateralityFilter.minBbBandwidthPct}%`);
    if (trend === 'lateral') reasons.push('EMAs cruzadas/laterais');
    vetoedFilters.push(`Lateralidade: ${reasons.join(', ')}`);
  }

  // 0-10 Directional Scoring (strictly on closed candle!)
  const factors: RiseFallSignalFactor[] = [];
  let riseScore = 0;
  let fallScore = 0;

  // Factor 1: Macro Trend EMAs 9/21/50 (Weight: 2.0 pts)
  let trendBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (trend === 'alta' && closedRef.close > ema9) {
    trendBias = 'RISE';
    riseScore += 2.0;
  } else if (trend === 'baixa' && closedRef.close < ema9) {
    trendBias = 'FALL';
    fallScore += 2.0;
  }
  factors.push({
    name: 'Estrutura EMA 9/21/50',
    bias: trendBias,
    valueLabel: `EMA9 ${ema9.toFixed(price < 10 ? 5 : 2)} / ADX ${adx14 ?? '—'}`,
    detail:
      trendBias === 'RISE'
        ? 'Tendência de alta alinhada no candle fechado (+2.0 pts).'
        : trendBias === 'FALL'
          ? 'Tendência de baixa alinhada no candle fechado (+2.0 pts).'
          : 'Sem alinhamento macro estrito EMA 9/21/50.',
  });

  // Factor 2: Exhaustion + Confirmed Breakout / Rejection on Closed Candle (Weight: 2.0 pts)
  const bullRejection =
    prevClosed.low < Math.min(prevClosed.open, prevClosed.close) - prevRange * 0.4 &&
    closedRef.close > closedRef.open &&
    closedRef.close > prevClosed.high;
  const bearRejection =
    prevClosed.high > Math.max(prevClosed.open, prevClosed.close) + prevRange * 0.4 &&
    closedRef.close < closedRef.open &&
    closedRef.close < prevClosed.low;
  const bullBreakout =
    closedRef.close > closedRef.open &&
    ((closedRef.close > prevClosed.high && closedPos >= 0.58) ||
      (closedPos >= 0.62 && tickMomentum >= 0.2));
  const bearBreakout =
    closedRef.close < closedRef.open &&
    ((closedRef.close < prevClosed.low && closedPos <= 0.42) ||
      (closedPos <= 0.38 && tickMomentum <= -0.2));

  let paBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (trend === 'alta' && (bullRejection || bullBreakout)) {
    paBias = 'RISE';
    riseScore += 2.0;
  } else if (trend === 'baixa' && (bearRejection || bearBreakout)) {
    paBias = 'FALL';
    fallScore += 2.0;
  }
  factors.push({
    name: 'Candle & Rompimento Ao Vivo',
    bias: paBias,
    valueLabel: bullRejection || bearRejection ? 'Exaustão + Engolfo' : bullBreakout || bearBreakout ? 'Impulso confirmado' : 'Sem gatilho',
    detail:
      paBias === 'RISE'
        ? 'Momentum comprador confirmou rompimento/impulso ativo (+2.0 pts).'
        : paBias === 'FALL'
          ? 'Momentum vendedor confirmou rompimento/impulso ativo (+2.0 pts).'
          : 'Aguardando confirmação de rompimento ou rejeição direcional.',
  });

  // Factor 3: RSI 14 contextual window (Weight: 1.5 pts)
  let rsiBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (rsi14 !== null) {
    if (trend === 'alta' && rsi14 >= 52 && rsi14 <= 68) {
      rsiBias = 'RISE';
      riseScore += 1.5;
    } else if (trend === 'baixa' && rsi14 <= 48 && rsi14 >= 32) {
      rsiBias = 'FALL';
      fallScore += 1.5;
    }
  }
  factors.push({
    name: 'RSI (14) Contextual',
    bias: rsiBias,
    valueLabel: rsi14 !== null ? rsi14.toFixed(1) : '—',
    detail:
      rsiBias === 'RISE'
        ? 'RSI comprador entre 52 e 68 sem sobrecompra (+1.5 pts).'
        : rsiBias === 'FALL'
          ? 'RSI vendedor entre 32 e 48 sem sobrevenda (+1.5 pts).'
          : 'RSI fora da zona ideal de continuação.',
  });

  // Factor 4: MACD Momentum (Weight: 1.5 pts)
  let macdBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (macd.hist !== null && macd.prevHist !== null) {
    if (macd.hist > 0 && macd.hist > macd.prevHist) {
      macdBias = 'RISE';
      riseScore += 1.5;
    } else if (macd.hist < 0 && macd.hist < macd.prevHist) {
      macdBias = 'FALL';
      fallScore += 1.5;
    }
  }
  factors.push({
    name: 'MACD (12, 26, 9)',
    bias: macdBias,
    valueLabel: macd.hist !== null ? macd.hist.toFixed(5) : '—',
    detail:
      macdBias === 'RISE'
        ? 'Histograma positivo acelerando (+1.5 pts).'
        : macdBias === 'FALL'
          ? 'Histograma negativo acelerando (+1.5 pts).'
          : 'Histograma sem aceleração clara.',
  });

  // Factor 5: Bollinger Envelope & Anti-Overextension (Weight: 1.5 pts)
  const bbStd =
    bb.upper !== null && bb.middle !== null ? Math.max((bb.upper - bb.middle) / 2, 1e-9) : null;
  const bbZ = bbStd !== null && bb.middle !== null ? (closedRef.close - bb.middle) / bbStd : 0;
  let bbBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (bb.middle !== null && trend === 'alta' && bbZ > 0.15 && bbZ <= 1.45) {
    bbBias = 'RISE';
    riseScore += 1.5;
  } else if (bb.middle !== null && trend === 'baixa' && bbZ < -0.15 && bbZ >= -1.45) {
    bbBias = 'FALL';
    fallScore += 1.5;
  }
  factors.push({
    name: 'Bollinger (20,2) & Esticamento',
    bias: bbBias,
    valueLabel: `Z-score ${bbZ.toFixed(2)}σ`,
    detail:
      bbBias === 'RISE'
        ? 'Expansão altista saudável dentro de +1.45σ (+1.5 pts).'
        : bbBias === 'FALL'
          ? 'Expansão baixista saudável dentro de -1.45σ (+1.5 pts).'
          : 'Preço lateral na banda ou esticado além de 1.45σ.',
  });

  // Factor 6: Support & Resistance Clearance (Weight: 1.5 pts)
  const distToRes = resistanceLevel - closedRef.close;
  const distToSup = closedRef.close - supportLevel;
  const blockedIntoResistance = distToRes >= 0 && distToRes < normBase * 0.4;
  const blockedIntoSupport = distToSup >= 0 && distToSup < normBase * 0.4;
  let srBias: 'RISE' | 'FALL' | 'NEUTRAL' = 'NEUTRAL';
  if (trend === 'alta' && !blockedIntoResistance && (closedRef.close > resistanceLevel || distToRes >= normBase * 0.65)) {
    srBias = 'RISE';
    riseScore += 1.5;
  } else if (trend === 'baixa' && !blockedIntoSupport && (closedRef.close < supportLevel || distToSup >= normBase * 0.65)) {
    srBias = 'FALL';
    fallScore += 1.5;
  }
  factors.push({
    name: 'Suportes & Resistências',
    bias: srBias,
    valueLabel: `S ${supportLevel.toFixed(price < 10 ? 5 : 2)} · R ${resistanceLevel.toFixed(price < 10 ? 5 : 2)}`,
    detail:
      srBias === 'RISE'
        ? 'Espaço livre ou rompimento confirmado acima da resistência (+1.5 pts).'
        : srBias === 'FALL'
          ? 'Espaço livre ou rompimento confirmado abaixo do suporte (+1.5 pts).'
          : 'Barreira S/R próxima bloqueando continuação.',
  });

  // Strict 3-way decision logic: RISE, FALL, or NO_ENTRY (NÃO OPERAR)
  const rawCandidate: 'RISE' | 'FALL' | 'NO_ENTRY' =
    riseScore >= minScore && riseScore > fallScore && buyingPressure >= 52
      ? 'RISE'
      : fallScore >= minScore && fallScore > riseScore && sellingPressure >= 52
        ? 'FALL'
        : 'NO_ENTRY';

  const score0to10 = Number(
    (rawCandidate === 'RISE' ? riseScore : rawCandidate === 'FALL' ? fallScore : Math.max(riseScore, fallScore)).toFixed(1)
  );

  // Anti-trap microstructure & candle quality vetoes (wick rejection, exhausted run, RSI divergence)
  const closedUpperWick = Math.max(0, closedRef.high - Math.max(closedRef.open, closedRef.close));
  const closedLowerWick = Math.max(0, Math.min(closedRef.open, closedRef.close) - closedRef.low);
  const opposingWickVeto =
    (rawCandidate === 'RISE' && closedUpperWick / closedRange >= 0.45) ||
    (rawCandidate === 'FALL' && closedLowerWick / closedRange >= 0.45);

  let sameColorRun = 0;
  if (rawCandidate === 'RISE' || rawCandidate === 'FALL') {
    for (let i = evalCandles.length - 1; i >= 0; i--) {
      const c = evalCandles[i];
      const match = rawCandidate === 'RISE' ? c.close > c.open : c.close < c.open;
      if (match) sameColorRun += 1;
      else break;
    }
  }
  const exhaustedRunVeto =
    (rawCandidate === 'RISE' && sameColorRun >= 4 && bbZ >= 1.25) ||
    (rawCandidate === 'FALL' && sameColorRun >= 4 && bbZ <= -1.25);

  // Simple recent RSI/Price divergence veto
  let divergenceVeto = false;
  if (evalCandles.length >= 28 && (rawCandidate === 'RISE' || rawCandidate === 'FALL')) {
    const recIdx = evalCandles.length - 1;
    const prevIdx = evalCandles.length - 7;
    const rsiPrev7 = computeRsi(closes.slice(0, prevIdx + 1), 14);
    if (rsi14 !== null && rsiPrev7 !== null) {
      if (
        rawCandidate === 'RISE' &&
        evalCandles[recIdx].high > evalCandles[prevIdx].high &&
        rsi14 < rsiPrev7 - 4 &&
        rsi14 >= 56
      ) {
        divergenceVeto = true;
      } else if (
        rawCandidate === 'FALL' &&
        evalCandles[recIdx].low < evalCandles[prevIdx].low &&
        rsi14 > rsiPrev7 + 4 &&
        rsi14 <= 44
      ) {
        divergenceVeto = true;
      }
    }
  }

  // Tick microstructure veto if price moved strongly against the setup
  let tickVetoReason: string | null = null;
  const maxAdverseMove = normBase * cfg.strategy.tickVetoMaxAdverseAtr;
  if (opposingWickVeto) {
    tickVetoReason = `Pavio de rejeição forte contra ${rawCandidate} (${Math.round(((rawCandidate === 'RISE' ? closedUpperWick : closedLowerWick) / closedRange) * 100)}%).`;
  } else if (exhaustedRunVeto) {
    tickVetoReason = `Sequência esticada (${sameColorRun} velas seguidas com Z-score ${bbZ.toFixed(2)}σ).`;
  } else if (divergenceVeto) {
    tickVetoReason = `Divergência de RSI detectada contra ${rawCandidate}.`;
  } else if (rawCandidate === 'RISE') {
    if (price < closedRef.close - maxAdverseMove) {
      tickVetoReason = 'Tick atual recuou contra RISE.';
    } else if (tickMomentum < -0.65) {
      tickVetoReason = 'Micro-fluxo de ticks virando fortemente contra RISE.';
    }
  } else if (rawCandidate === 'FALL') {
    if (price > closedRef.close + maxAdverseMove) {
      tickVetoReason = 'Tick atual subiu contra FALL.';
    } else if (tickMomentum > 0.65) {
      tickVetoReason = 'Micro-fluxo de ticks virando fortemente contra FALL.';
    }
  }
  if (tickVetoReason) vetoedFilters.push(`Veto Qualidade: ${tickVetoReason}`);
  else approvedFilters.push('Veto Tick & Qualidade OK');

  // Duration recommendation matched to contractSpec
  const preferredUnit: RiseFallDurationUnit = contractSpec.allowedUnits.includes('t')
    ? 't'
    : contractSpec.allowedUnits[0] || 'm';
  const rec = clampDurationToSpec(contractSpec, preferredUnit, preferredUnit === 't' ? 5 : 1);

  const statKey = `${symbol}:${rec.duration}${rec.unit}`;
  const matchingStat = params.adaptiveStats.find((s) => s.key === statKey);
  const weakAdaptiveHistory = Boolean(
    matchingStat && matchingStat.trades >= 5 && matchingStat.winRatePct < 48
  );
  if (weakAdaptiveHistory && matchingStat) {
    vetoedFilters.push(
      `Histórico adaptativo fraco em ${statKey} (${matchingStat.winRatePct.toFixed(0)}% em ${matchingStat.trades} ops)`
    );
  }

  const directionalDominance = Math.abs(riseScore - fallScore);
  const meetsAssertiveness =
    score0to10 >= minScore &&
    directionalDominance >= 1.0 &&
    timeEval.allowed &&
    volOk &&
    payoutOk &&
    notLateral;

  const rawConfidence = Math.round(
    Math.min(
      98,
      Math.max(
        15,
        score0to10 * 9.2 +
          (notLateral && adx14 ? Math.min(8, (adx14 - 16) * 0.4) : -10) +
          (directionalDominance >= 3 ? 4 : 0)
      )
    )
  );

  const allGatesPassed =
    rawCandidate !== 'NO_ENTRY' &&
    meetsAssertiveness &&
    !tickVetoReason &&
    !weakAdaptiveHistory &&
    rawConfidence >= targetMinConf;

  const decision: 'RISE' | 'FALL' | 'NO_ENTRY' = allGatesPassed ? rawCandidate : 'NO_ENTRY';
  const confidence =
    decision !== 'NO_ENTRY'
      ? Math.min(98, rawConfidence)
      : Math.min(Math.max(0, targetMinConf - 1), rawConfidence);

  const discardReasons: string[] = [];
  if (rawCandidate === 'NO_ENTRY') {
    discardReasons.push(
      `Score ${score0to10}/10 < mínimo ${minScore}/10 ou pressão direcional insuficiente (Compra ${buyingPressure}% · Venda ${sellingPressure}%).`
    );
  }
  if (!timeEval.allowed && timeEval.reason) discardReasons.push(timeEval.reason);
  if (!volOk) discardReasons.push(`Volatilidade ATR ${atrPct.toFixed(3)}% fora da faixa.`);
  if (!payoutOk) discardReasons.push('Payout abaixo do mínimo configurado.');
  if (!notLateral) discardReasons.push('Mercado lateral / sem força de tendência (ADX/EMAs).');
  if (tickVetoReason) discardReasons.push(tickVetoReason);
  if (weakAdaptiveHistory) discardReasons.push('Taxa histórica adaptativa baixa neste ativo/duração.');
  if (rawCandidate !== 'NO_ENTRY' && meetsAssertiveness && rawConfidence < targetMinConf) {
    discardReasons.push(
      `Confiança real calculada (${rawConfidence}%) abaixo do mínimo exigido (${targetMinConf}%).`
    );
  }

  const discardReason =
    decision === 'NO_ENTRY'
      ? discardReasons[0] ||
        `Aguardando confluência mínima de ${targetMinConf}% (Score ${score0to10}/${minScore}).`
      : null;

  const contractType: RiseFallContractType =
    decision === 'FALL'
      ? allowEquals && contractSpec.supportsAllowEquals
        ? 'PUTE'
        : 'PUT'
      : allowEquals && contractSpec.supportsAllowEquals
        ? 'CALLE'
        : 'CALL';

  const regime: 'tendencia' | 'reversao' | 'consolidacao' =
    !notLateral
      ? 'consolidacao'
      : bullRejection || bearRejection
        ? 'reversao'
        : 'tendencia';

  const alignedNames = factors
    .filter((f) => (decision === 'NO_ENTRY' ? f.bias !== 'NEUTRAL' : f.bias === decision))
    .map((f) => f.name.split(' (')[0]);

  const explanation =
    decision === 'RISE'
      ? `CALL/RISE aprovado (Score ${score0to10}/10 · Confiança ${confidence}% · ADX ${adx14 ?? '—'}): ${alignedNames.join(', ')}.`
      : decision === 'FALL'
        ? `PUT/FALL aprovado (Score ${score0to10}/10 · Confiança ${confidence}% · ADX ${adx14 ?? '—'}): ${alignedNames.join(', ')}.`
        : `NÃO OPERAR: ${discardReason} (${vetoedFilters.slice(0, 2).join(' · ') || 'sem alinhamento completo'}).`;

  return {
    id: crypto.randomUUID(),
    symbol,
    decision,
    contractType,
    recommendedDuration: rec.duration,
    recommendedUnit: rec.unit,
    confidence,
    score0to10,
    minScore,
    trend,
    volatilityLevel,
    aiStage: 'opportunity_detected',
    price,
    lastTickEpoch,
    indicatorsSummary: {
      ema9,
      ema21,
      ema50,
      rsi14,
      macdHist: macd.hist,
      bbUpper: bb.upper,
      bbMiddle: bb.middle,
      bbLower: bb.lower,
      bbBandwidthPct: bb.bandwidthPct,
      atr14,
      adx14,
      atrRatio,
      supportLevel,
      resistanceLevel,
      tickMomentum,
      buyingPressure,
      sellingPressure,
      regime,
    },
    indicatorsUsed: alignedNames,
    approvedFilters,
    vetoedFilters,
    discardReason,
    factors,
    explanation,
    detectedAt: new Date().toISOString(),
  };
}
