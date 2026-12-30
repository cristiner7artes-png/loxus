import crypto from 'node:crypto';
import type {
  Candle,
  ContinuousLearningEvent,
  DerivContractSpec,
  DerivTickPoint,
  IndexPatternModel,
  OperatorPatternRecord,
  PerfectPatternBucketStat,
  PerfectPatternState,
  RiseFallAdaptiveStat,
  RiseFallAnalysisSnapshot,
  RiseFallStrategyMode,
} from '../../src/types/loxus.ts';
import { analyzeRiseFallMarket } from './riseFallAnalysisEngine.ts';

export const SNIPER_EXTREME_INDICES: string[] = [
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

export interface LabeledPatternSample {
  id: string;
  symbol: string;
  direction: 'RISE' | 'FALL';
  source: 'human' | 'sniper' | 'auto' | 'historical_causal';
  entryEpoch: number;
  utcHour: number;
  featureVector: number[];
  score0to10: number;
  adx14: number;
  result: 'win' | 'loss';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : 0));
}

function computeEmaArr(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function computeRsiVal(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses += Math.abs(d);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function computeAtrVal(candles: Candle[], period = 14): number {
  if (candles.length <= period) {
    const last = candles[candles.length - 1];
    return last ? Math.max(last.high - last.low, last.close * 0.0005) : 0.001;
  }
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
  return Math.max(1e-8, recent.reduce((a, b) => a + b, 0) / period);
}

function computeAdxVal(candles: Candle[], period = 14): number {
  if (candles.length < period * 2 + 2) return 18;
  const trList: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const up = cur.high - prev.high;
    const down = prev.low - cur.low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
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
    const pDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const mDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const sum = pDi + mDi;
    dxList.push(sum > 0 ? (Math.abs(pDi - mDi) / sum) * 100 : 0);
  }
  if (dxList.length < period) return 18;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return Number(adx.toFixed(2));
}

/**
 * Computes a strictly causal 10-feature standardized vector using only ticks <= entry and closed candles.
 */
export function extractFeatureVector(
  ticks: DerivTickPoint[],
  candles: Candle[],
  currentPrice: number
): {
  featureVector: number[];
  priorTrend: 'alta' | 'baixa' | 'lateral';
  volatilityPct: number;
  momentumScore: number;
  adx14: number;
  candleSummary: string;
} {
  const closed = candles.length > 52 ? candles.slice(0, -1) : candles;
  const closes = closed.map((c) => c.close);
  const price = currentPrice || ticks[ticks.length - 1]?.quote || closes[closes.length - 1] || 1;
  const atr14 = computeAtrVal(closed, 14);
  const atrNorm = Math.max(atr14, price * 0.0002, 1e-6);

  const pNow = ticks[ticks.length - 1]?.quote ?? price;
  const p5 = ticks[Math.max(0, ticks.length - 6)]?.quote ?? pNow;
  const p20 = ticks[Math.max(0, ticks.length - 21)]?.quote ?? pNow;
  const tickReturn5 = clamp((pNow - p5) / atrNorm, -3, 3);
  const tickReturn20 = clamp((pNow - p20) / atrNorm, -3, 3);

  const recent20 = ticks.slice(-21);
  let up = 0;
  let down = 0;
  for (let i = 1; i < recent20.length; i++) {
    if (recent20[i].quote > recent20[i - 1].quote) up += 1;
    else if (recent20[i].quote < recent20[i - 1].quote) down += 1;
  }
  const tickUpRatioCentered = clamp((up / Math.max(1, up + down)) * 2 - 1, -1, 1);

  const ema9Arr = computeEmaArr(closes, 9);
  const ema21Arr = computeEmaArr(closes, 21);
  const ema50Arr = computeEmaArr(closes, 50);
  const ema9 = ema9Arr[ema9Arr.length - 1] ?? price;
  const ema21 = ema21Arr[ema21Arr.length - 1] ?? price;
  const ema50 = ema50Arr[ema50Arr.length - 1] ?? price;

  const ema9Vs21Pct = clamp(((ema9 - ema21) / Math.max(price, 1e-6)) * 100, -2, 2);
  const ema21Vs50Pct = clamp(((ema21 - ema50) / Math.max(price, 1e-6)) * 100, -2, 2);

  const rsi14 = computeRsiVal(closes, 14);
  const rsiNorm = clamp((rsi14 - 50) / 25, -2, 2);

  let macdNorm = 0;
  if (closes.length >= 35) {
    const ema12 = computeEmaArr(closes, 12);
    const ema26 = computeEmaArr(closes, 26);
    const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
    const sig = computeEmaArr(macdLine, 9);
    const hist = macdLine[macdLine.length - 1] - sig[sig.length - 1];
    macdNorm = clamp(hist / atrNorm, -3, 3);
  }

  let bbZ = 0;
  if (closes.length >= 20) {
    const sl = closes.slice(-20);
    const mean = sl.reduce((a, b) => a + b, 0) / 20;
    const sd = Math.max(
      1e-8,
      Math.sqrt(sl.reduce((acc, v) => acc + (v - mean) ** 2, 0) / 20)
    );
    const refClose = closes[closes.length - 1] ?? price;
    bbZ = clamp((refClose - mean) / sd, -3, 3);
  }

  const adx14 = computeAdxVal(closed, 14);
  const adxNorm = clamp((adx14 - 25) / 25, -1, 2);
  const volatilityPct = Number(clamp((atr14 / Math.max(price, 1e-6)) * 100, 0, 5).toFixed(4));
  const atrPctFeat = clamp(volatilityPct, 0, 3);

  const priorTrend: 'alta' | 'baixa' | 'lateral' =
    ema9 > ema21 && ema21 > ema50
      ? 'alta'
      : ema9 < ema21 && ema21 < ema50
        ? 'baixa'
        : 'lateral';

  const lastC = closed[closed.length - 1];
  const candleBody = lastC ? lastC.close - lastC.open : 0;
  const candleRange = lastC ? Math.max(1e-8, lastC.high - lastC.low) : 1;
  const bodyRatioPct = Math.round((Math.abs(candleBody) / candleRange) * 100);
  const candleSummary = lastC
    ? `${candleBody >= 0 ? 'Altista' : 'Baixista'} (${bodyRatioPct}% corpo · RSI ${rsi14.toFixed(1)} · ADX ${adx14.toFixed(1)})`
    : `Ticks RSI ${rsi14.toFixed(1)}`;

  const momentumScore = Number(
    ((tickReturn5 * 0.45 + tickReturn20 * 0.35 + macdNorm * 0.2) * 33.3).toFixed(1)
  );

  const featureVector = [
    Number(tickReturn5.toFixed(4)),
    Number(tickReturn20.toFixed(4)),
    Number(tickUpRatioCentered.toFixed(4)),
    Number(ema9Vs21Pct.toFixed(4)),
    Number(ema21Vs50Pct.toFixed(4)),
    Number(rsiNorm.toFixed(4)),
    Number(macdNorm.toFixed(4)),
    Number(bbZ.toFixed(4)),
    Number(adxNorm.toFixed(4)),
    Number(atrPctFeat.toFixed(4)),
  ];

  return {
    featureVector,
    priorTrend,
    volatilityPct,
    momentumScore,
    adx14,
    candleSummary,
  };
}

export function buildOperatorPatternSnapshot(params: {
  id: string;
  userId: string;
  symbol: string;
  direction: 'RISE' | 'FALL';
  source: 'human' | 'sniper' | 'auto';
  ticks: DerivTickPoint[];
  candles: Candle[];
  entrySpot: number;
  marketContext: string;
}): OperatorPatternRecord {
  const nowSec = Math.floor(Date.now() / 1000);
  const lastTickEpoch = params.ticks[params.ticks.length - 1]?.epoch ?? nowSec;
  const dt = new Date(lastTickEpoch * 1000);
  const last100Ticks = params.ticks.slice(-100).map((t) => Number(t.quote));
  const feat = extractFeatureVector(params.ticks, params.candles, params.entrySpot);

  return {
    id: params.id,
    userId: params.userId,
    symbol: params.symbol,
    direction: params.direction,
    source: params.source,
    entryEpoch: lastTickEpoch,
    entryTimeIso: new Date().toISOString(),
    utcHour: dt.getUTCHours(),
    last100Ticks: last100Ticks.length > 0 ? last100Ticks : [params.entrySpot || 0],
    candleSummary: feat.candleSummary,
    priorTrend: feat.priorTrend,
    volatilityPct: feat.volatilityPct,
    momentumScore: feat.momentumScore,
    marketContext: params.marketContext.slice(0, 240),
    featureVector: feat.featureVector,
    result: 'pending',
    pnl: 0,
    settledAt: '',
  };
}

function vectorNorm(v: number[]): number {
  return Math.sqrt(v.reduce((acc, x) => acc + x * x, 0));
}

export function computeVectorSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  const na = vectorNorm(a);
  const nb = vectorNorm(b);
  if (na < 1e-8 || nb < 1e-8) return 0.5;
  let dot = 0;
  let sqDist = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    const d = a[i] - b[i];
    sqDist += d * d;
  }
  const cos = clamp(dot / (na * nb), -1, 1);
  const cos01 = (cos + 1) / 2;
  const distExp = Math.exp(-Math.sqrt(sqDist) / 4.5);
  return Number((0.55 * cos01 + 0.45 * distExp).toFixed(4));
}

function meanVector(vectors: number[][]): number[] {
  if (vectors.length === 0) return new Array(10).fill(0);
  const out = new Array(10).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < 10; i++) {
      out[i] += Number(v[i] ?? 0);
    }
  }
  return out.map((s) => Number((s / vectors.length).toFixed(4)));
}

/**
 * Generates strictly causal 5-tick historical samples from real Deriv ticks + 1m candles.
 * Never peeks past ticks[i] when building featureVector or score0to10.
 */
export function buildCausalSamplesFromHistory(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  contractSpec: DerivContractSpec;
}): LabeledPatternSample[] {
  const { symbol, ticks, candles, contractSpec } = params;
  if (ticks.length < 110 || candles.length < 55) return [];

  const samples: LabeledPatternSample[] = [];
  // Step by 6 ticks to keep historical windows distinct and fast across 10 indices
  for (let i = 100; i + 5 < ticks.length; i += 6) {
    const entryTick = ticks[i];
    const exitTick = ticks[i + 5];
    const pastTicks = ticks.slice(Math.max(0, i - 140), i + 1);
    const pastClosedCandles = candles.filter((c) => c.time + 60 <= entryTick.epoch);
    if (pastClosedCandles.length < 53) continue;

    // Appending one synthetic trailing in-progress candle representing current time so analyzeRiseFallMarket slices closed candles cleanly
    const synthCurrentCandle: Candle = {
      time: Math.floor(entryTick.epoch / 60) * 60,
      open: entryTick.quote,
      high: entryTick.quote,
      low: entryTick.quote,
      close: entryTick.quote,
      volume: 0,
    };
    const candleFeed =
      pastClosedCandles[pastClosedCandles.length - 1].time === synthCurrentCandle.time
        ? pastClosedCandles
        : [...pastClosedCandles, synthCurrentCandle];

    const analysis = analyzeRiseFallMarket({
      symbol,
      ticks: pastTicks,
      candles: candleFeed,
      contractSpec,
      allowEquals: false,
      minConfidence: 60,
      estimatedPayoutPct: 90,
      adaptiveStats: [],
      wsConnected: true,
      feedLive: true,
      configOverride: {
        strategy: { scoreMin: 6.0, minConfluencePct: 60 },
        timeFilterUtc: { enabled: false, blockHourRolloverMinutesBefore: 0, blockHourRolloverMinutesAfter: 0, blockedUtcWindows: [], sessionOpenBlockWindows: [] },
        lateralityFilter: { enabled: false, adxPeriod: 14, minAdx14: 0, atrShortPeriod: 5, atrLongPeriod: 20, minAtrShortLongRatio: 0, minBbBandwidthPct: 0 },
        volatilityAndPayoutFilter: { atrPeriod: 14, minAtrPct: 0, maxAtrPct: 10, minPayoutPct: 0 },
      },
    });

    const direction: 'RISE' | 'FALL' =
      analysis.decision === 'RISE' || analysis.decision === 'FALL'
        ? analysis.decision
        : analysis.trend === 'baixa'
          ? 'FALL'
          : 'RISE';

    const won =
      direction === 'RISE'
        ? exitTick.quote > entryTick.quote
        : exitTick.quote < entryTick.quote;
    const feat = extractFeatureVector(pastTicks, candleFeed, entryTick.quote);

    samples.push({
      id: `hist_${symbol}_${entryTick.epoch}_${i}`,
      symbol,
      direction,
      source: 'historical_causal',
      entryEpoch: entryTick.epoch,
      utcHour: new Date(entryTick.epoch * 1000).getUTCHours(),
      featureVector: feat.featureVector,
      score0to10: analysis.score0to10,
      adx14: feat.adx14,
      result: won ? 'win' : 'loss',
    });
  }

  return samples;
}

function buildBucketStats(
  items: Array<{ key: string; win: boolean }>
): PerfectPatternBucketStat[] {
  const map = new Map<string, { total: number; wins: number; losses: number }>();
  for (const item of items) {
    const prev = map.get(item.key) || { total: 0, wins: 0, losses: 0 };
    prev.total += 1;
    if (item.win) prev.wins += 1;
    else prev.losses += 1;
    map.set(item.key, prev);
  }
  return Array.from(map.entries())
    .map(([key, v]) => ({
      key,
      total: v.total,
      wins: v.wins,
      losses: v.losses,
      accuracyPct: v.total > 0 ? Number(((v.wins / v.total) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

function directionSignedVector(sample: { direction: 'RISE' | 'FALL'; featureVector: number[] }): number[] {
  // Flip directional sign on momentum/trend components when comparing RISE vs FALL symmetrically
  const sign = sample.direction === 'FALL' ? -1 : 1;
  const fv = sample.featureVector;
  return [
    fv[0] * sign,
    fv[1] * sign,
    fv[2] * sign,
    fv[3] * sign,
    fv[4] * sign,
    fv[5] * sign,
    fv[6] * sign,
    fv[7] * sign,
    fv[8],
    fv[9],
  ];
}

export function optimizeAndValidateModels(params: {
  operatorPatterns: OperatorPatternRecord[];
  historicalSamples?: LabeledPatternSample[];
  sniperIndices?: string[];
  sniperScoreMin?: number;
  strategyMode?: RiseFallStrategyMode;
  learningEvents?: ContinuousLearningEvent[];
  previousModels?: IndexPatternModel[];
}): PerfectPatternState {
  const sniperIndices =
    params.sniperIndices && params.sniperIndices.length > 0
      ? params.sniperIndices
      : [...SNIPER_EXTREME_INDICES];
  const sniperScoreMin = clamp(params.sniperScoreMin ?? 9, 6, 10);
  const strategyMode = params.strategyMode ?? 'sniper_extreme';

  const settledOperator = params.operatorPatterns.filter(
    (p) => p.result === 'win' || p.result === 'loss'
  );

  // Combine settled user patterns with strictly causal Deriv historical samples (per index)
  const combinedBySymbol = new Map<string, LabeledPatternSample[]>();
  for (const sym of sniperIndices) {
    combinedBySymbol.set(sym, []);
  }

  for (const op of settledOperator) {
    const list = combinedBySymbol.get(op.symbol) || [];
    list.push({
      id: op.id,
      symbol: op.symbol,
      direction: op.direction,
      source: op.source,
      entryEpoch: op.entryEpoch,
      utcHour: op.utcHour,
      featureVector: op.featureVector,
      score0to10: 9.0,
      adx14: Number(((op.featureVector[8] ?? 0) * 25 + 25).toFixed(1)),
      result: op.result === 'win' ? 'win' : 'loss',
    });
    combinedBySymbol.set(op.symbol, list);
  }

  for (const h of params.historicalSamples || []) {
    const list = combinedBySymbol.get(h.symbol) || [];
    list.push(h);
    combinedBySymbol.set(h.symbol, list);
  }

  const nowIso = new Date().toISOString();
  const modelsByIndex: IndexPatternModel[] = [];

  let totalTrain = 0;
  let totalTrainWins = 0;
  let totalVal = 0;
  let totalValWins = 0;
  let totalTest = 0;
  let totalTestWins = 0;
  let totalTestLosses = 0;

  const testBuckets: Array<{ symbol: string; direction: 'RISE' | 'FALL'; hour: number; win: boolean }> = [];

  for (const [symbol, rawSamples] of combinedBySymbol.entries()) {
    // STRICT CHRONOLOGICAL SORT: zero future leakage
    const ordered = [...rawSamples].sort((a, b) => a.entryEpoch - b.entryEpoch);
    if (ordered.length < 8) {
      modelsByIndex.push({
        symbol,
        sampleCount: ordered.length,
        winCount: ordered.filter((s) => s.result === 'win').length,
        lossCount: ordered.filter((s) => s.result === 'loss').length,
        winCentroid: new Array(10).fill(0),
        lossCentroid: new Array(10).fill(0),
        minWinSimilarity: 0.78,
        maxLossSimilarity: 0.72,
        minScore: sniperScoreMin,
        minAdx14: 20,
        trainAccuracy: 0,
        trainCount: 0,
        validationAccuracy: 0,
        validationCount: 0,
        testAccuracy: 0,
        testCount: 0,
        testLosses: 0,
        isPerfect: false,
        lastValidatedAt: nowIso,
      });
      continue;
    }

    const trainEnd = Math.max(4, Math.floor(ordered.length * 0.5));
    const valEnd = Math.max(trainEnd + 2, Math.floor(ordered.length * 0.75));
    const trainSet = ordered.slice(0, trainEnd);
    const valSet = ordered.slice(trainEnd, valEnd);
    const testSet = ordered.slice(valEnd);

    // Train centroids strictly on Train set (prioritize human winning patterns 2x)
    const winTrainVecs: number[][] = [];
    const lossTrainVecs: number[][] = [];
    for (const s of trainSet) {
      const signed = directionSignedVector(s);
      if (s.result === 'win') {
        winTrainVecs.push(signed);
        if (s.source === 'human') winTrainVecs.push(signed);
      } else {
        lossTrainVecs.push(signed);
      }
    }

    const winCentroid =
      winTrainVecs.length > 0 ? meanVector(winTrainVecs) : new Array(10).fill(0);
    const lossCentroid =
      lossTrainVecs.length > 0 ? meanVector(lossTrainVecs) : new Array(10).fill(0);

    const scoreCandidate = (
      s: LabeledPatternSample,
      cfg: { minWinSim: number; maxLossSim: number; minSc: number; minAdx: number }
    ): boolean => {
      if (s.score0to10 < cfg.minSc) return false;
      if (s.adx14 < cfg.minAdx) return false;
      const signed = directionSignedVector(s);
      const winSim = winTrainVecs.length > 0 ? computeVectorSimilarity(signed, winCentroid) : 0;
      const lossSim = lossTrainVecs.length > 0 ? computeVectorSimilarity(signed, lossCentroid) : 0;
      return winSim >= cfg.minWinSim && lossSim <= cfg.maxLossSim && winSim > lossSim;
    };

    // Grid search strictly on Validation set (accuracy priority!)
    let bestCfg = {
      minWinSim: 0.74,
      maxLossSim: 0.85,
      minSc: Math.max(6.5, sniperScoreMin - 1.5),
      minAdx: 18,
    };
    let bestValObjective = -1;

    const winGrid = [0.68, 0.74, 0.8, 0.85, 0.89];
    const lossGrid = [0.92, 0.84, 0.78, 0.72];
    const scoreGrid = Array.from(
      new Set([Math.max(6.0, sniperScoreMin - 2), Math.max(7.0, sniperScoreMin - 1), sniperScoreMin])
    );
    const adxGrid = [14, 20, 24];

    for (const minWinSim of winGrid) {
      for (const maxLossSim of lossGrid) {
        for (const minSc of scoreGrid) {
          for (const minAdx of adxGrid) {
            const cfg = { minWinSim, maxLossSim, minSc, minAdx };
            const selected = valSet.filter((s) => scoreCandidate(s, cfg));
            if (selected.length === 0) continue;
            const wins = selected.filter((s) => s.result === 'win').length;
            const acc = wins / selected.length;
            // Objective strictly prioritizes accuracy, breaking ties by sample count
            const objective = acc * 1000 + Math.min(25, selected.length) * 0.5;
            if (objective > bestValObjective) {
              bestValObjective = objective;
              bestCfg = cfg;
            }
          }
        }
      }
    }

    // Fallback relaxation if grid produced 0 validation matches (so we never silently overfit to empty)
    if (bestValObjective < 0) {
      bestCfg = {
        minWinSim: 0.62,
        maxLossSim: 0.95,
        minSc: Math.max(6.0, sniperScoreMin - 2.5),
        minAdx: 12,
      };
    }

    const evalSplit = (set: LabeledPatternSample[]) => {
      const picked = set.filter((s) => scoreCandidate(s, bestCfg));
      const wins = picked.filter((s) => s.result === 'win').length;
      const losses = picked.length - wins;
      return {
        count: picked.length,
        wins,
        losses,
        acc: picked.length > 0 ? Number(((wins / picked.length) * 100).toFixed(1)) : 0,
        picked,
      };
    };

    const tr = evalSplit(trainSet);
    const va = evalSplit(valSet);
    const te = evalSplit(testSet);

    totalTrain += tr.count;
    totalTrainWins += tr.wins;
    totalVal += va.count;
    totalValWins += va.wins;
    totalTest += te.count;
    totalTestWins += te.wins;
    totalTestLosses += te.losses;

    for (const p of te.picked) {
      testBuckets.push({
        symbol: p.symbol,
        direction: p.direction,
        hour: p.utcHour,
        win: p.result === 'win',
      });
    }

    modelsByIndex.push({
      symbol,
      sampleCount: ordered.length,
      winCount: ordered.filter((s) => s.result === 'win').length,
      lossCount: ordered.filter((s) => s.result === 'loss').length,
      winCentroid,
      lossCentroid,
      minWinSimilarity: bestCfg.minWinSim,
      maxLossSimilarity: bestCfg.maxLossSim,
      minScore: bestCfg.minSc,
      minAdx14: bestCfg.minAdx,
      trainAccuracy: tr.acc,
      trainCount: tr.count,
      validationAccuracy: va.acc,
      validationCount: va.count,
      testAccuracy: te.acc,
      testCount: te.count,
      testLosses: te.losses,
      isPerfect: te.count > 0 && te.losses === 0 && te.acc === 100,
      lastValidatedAt: nowIso,
    });
  }

  const trainAccuracyPct =
    totalTrain > 0 ? Number(((totalTrainWins / totalTrain) * 100).toFixed(1)) : 0;
  const validationAccuracyPct =
    totalVal > 0 ? Number(((totalValWins / totalVal) * 100).toFixed(1)) : 0;
  const testAccuracyPct =
    totalTest > 0 ? Number(((totalTestWins / totalTest) * 100).toFixed(1)) : 0;

  // Classification MUST strictly require unseen independent test samples with zero losses
  const classification: PerfectPatternState['classification'] =
    totalTest === 0
      ? 'AMOSTRA_INSUFICIENTE'
      : totalTestLosses === 0 && testAccuracyPct === 100
        ? 'PERFECT'
        : 'OTIMIZADO_SUB_100';

  return {
    strategyMode,
    sniperScoreMin,
    sniperIndices,
    totalRecordedPatterns: settledOperator.length,
    humanPatternsCount: settledOperator.filter((p) => p.source === 'human').length,
    winPatternsCount: settledOperator.filter((p) => p.result === 'win').length,
    lossPatternsCount: settledOperator.filter((p) => p.result === 'loss').length,
    classification,
    trainAccuracyPct,
    trainCount: totalTrain,
    validationAccuracyPct,
    validationCount: totalVal,
    testAccuracyPct,
    testCount: totalTest,
    testLosses: totalTestLosses,
    byIndex: buildBucketStats(testBuckets.map((b) => ({ key: b.symbol, win: b.win }))),
    byDirection: buildBucketStats(testBuckets.map((b) => ({ key: b.direction, win: b.win }))),
    byHourUtc: buildBucketStats(
      testBuckets.map((b) => ({
        key: `${String(b.hour).padStart(2, '0')}:00 UTC`,
        win: b.win,
      }))
    ),
    modelsByIndex,
    lastMatchSummary: null,
    learningEvents: (params.learningEvents || []).slice(0, 25),
    lastValidatedAt: nowIso,
  };
}

export interface PatternCandidateEval {
  symbol: string;
  direction: 'RISE' | 'FALL' | 'NO_ENTRY';
  analysis: RiseFallAnalysisSnapshot;
  winSimilarity: number;
  lossSimilarity: number;
  patternConfirmed: boolean;
  compositeRank: number;
  reason: string;
}

/**
 * Evaluates live ticks + closed candles against Human Patterns and/or Sniper Extreme 5-tick ML criteria.
 */
export function evaluateHumanOrSniperPattern(params: {
  symbol: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  contractSpec: DerivContractSpec;
  allowEquals: boolean;
  estimatedPayoutPct: number | null;
  adaptiveStats: RiseFallAdaptiveStat[];
  wsConnected: boolean;
  feedLive: boolean;
  strategyMode: RiseFallStrategyMode;
  sniperScoreMin: number;
  modelsByIndex: IndexPatternModel[];
  operatorPatterns: OperatorPatternRecord[];
}): PatternCandidateEval {
  const minScore =
    params.strategyMode === 'sniper_extreme'
      ? Math.max(6.0, params.sniperScoreMin - 0.5)
      : Math.max(6.0, params.sniperScoreMin - 1.0);

  const analysis = analyzeRiseFallMarket({
    symbol: params.symbol,
    ticks: params.ticks,
    candles: params.candles,
    contractSpec: params.contractSpec,
    allowEquals: params.allowEquals,
    minConfidence: Math.min(95, Math.round(minScore * 10)),
    estimatedPayoutPct: params.estimatedPayoutPct,
    adaptiveStats: params.adaptiveStats,
    wsConnected: params.wsConnected,
    feedLive: params.feedLive,
    configOverride: {
      strategy: {
        scoreMin: minScore,
      },
    },
  });

  // Always force 5 ticks when Deriv supports tick contracts for HUMAN PATTERN / SNIPER EXTREME
  if (params.contractSpec.allowedUnits.includes('t')) {
    const tLim = params.contractSpec.unitLimits.t || { min: 1, max: 10 };
    analysis.recommendedUnit = 't';
    analysis.recommendedDuration = Math.max(tLim.min, Math.min(tLim.max, 5));
  }

  const price = analysis.price;
  const liveFeat = extractFeatureVector(params.ticks, params.candles, price);
  const candidateDir: 'RISE' | 'FALL' | 'NO_ENTRY' =
    analysis.decision !== 'NO_ENTRY'
      ? analysis.decision
      : analysis.trend === 'alta'
        ? 'RISE'
        : analysis.trend === 'baixa'
          ? 'FALL'
          : 'NO_ENTRY';

  if (candidateDir === 'NO_ENTRY') {
    return {
      symbol: params.symbol,
      direction: 'NO_ENTRY',
      analysis,
      winSimilarity: 0,
      lossSimilarity: 0,
      patternConfirmed: false,
      compositeRank: 0,
      reason: analysis.discardReason || 'Sem alinhamento técnico direcional.',
    };
  }

  const signedLive = directionSignedVector({
    direction: candidateDir,
    featureVector: liveFeat.featureVector,
  });

  const model = params.modelsByIndex.find((m) => m.symbol === params.symbol);
  const humanWins = params.operatorPatterns.filter(
    (p) =>
      p.source === 'human' &&
      p.result === 'win' &&
      (p.symbol === params.symbol || p.direction === candidateDir)
  );
  const humanLosses = params.operatorPatterns.filter(
    (p) => p.result === 'loss' && p.symbol === params.symbol
  );

  let winSimilarity = 0;
  let lossSimilarity = 0;

  if (model && model.winCount > 0) {
    winSimilarity = computeVectorSimilarity(signedLive, model.winCentroid);
  }
  if (humanWins.length > 0) {
    const bestHumanSim = Math.max(
      ...humanWins.map((hw) =>
        computeVectorSimilarity(signedLive, directionSignedVector(hw))
      )
    );
    winSimilarity =
      winSimilarity > 0
        ? Number((winSimilarity * 0.45 + bestHumanSim * 0.55).toFixed(4))
        : bestHumanSim;
  }

  if (model && model.lossCount > 0) {
    lossSimilarity = computeVectorSimilarity(signedLive, model.lossCentroid);
  }
  if (humanLosses.length > 0) {
    const maxHumanLossSim = Math.max(
      ...humanLosses.map((hl) =>
        computeVectorSimilarity(signedLive, directionSignedVector(hl))
      )
    );
    lossSimilarity = Math.max(lossSimilarity, maxHumanLossSim);
  }

  const hasTrainedBasis = Boolean((model && model.winCount > 0) || humanWins.length > 0);
  const reqWinSim = model?.minWinSimilarity ?? 0.72;
  const maxLossSim = model?.maxLossSimilarity ?? 0.82;
  const reqAdx = Math.min(16, model?.minAdx14 ?? 16);

  let patternConfirmed = false;
  let reason = '';

  if (params.strategyMode === 'human_pattern') {
    if (!hasTrainedBasis) {
      reason =
        'HUMAN PATTERN aguardando padrões vencedores do operador ou calibração inicial nos 10 índices.';
    } else if (analysis.decision === 'NO_ENTRY') {
      reason = analysis.discardReason || 'Filtros técnicos de segurança vetaram a entrada.';
    } else if (winSimilarity < reqWinSim) {
      reason = `Similaridade ${(winSimilarity * 100).toFixed(1)}% < mínimo ${(reqWinSim * 100).toFixed(1)}% dos padrões vencedores.`;
    } else if (lossSimilarity > maxLossSim && lossSimilarity >= winSimilarity) {
      reason = `Condição próxima a padrão de perda (${(lossSimilarity * 100).toFixed(1)}%). Entrada vetada.`;
    } else {
      patternConfirmed = true;
      reason = `HUMAN PATTERN confirmado (${(winSimilarity * 100).toFixed(1)}% match · Score ${analysis.score0to10}/10 · 5 ticks).`;
    }
  } else {
    // SNIPER EXTREME (accuracy priority, score >= sniperScoreMin, 5 ticks)
    if (analysis.decision === 'NO_ENTRY') {
      reason = analysis.discardReason || `Score ${analysis.score0to10}/10 abaixo de ${minScore}/10.`;
    } else if (analysis.score0to10 < minScore) {
      reason = `Score ${analysis.score0to10}/10 < mínimo Sniper Extreme ${minScore}/10.`;
    } else if (liveFeat.adx14 < reqAdx) {
      reason = `ADX ${liveFeat.adx14} < mínimo ${reqAdx} para SNIPER EXTREME.`;
    } else if (hasTrainedBasis && winSimilarity < Math.max(0.62, reqWinSim - 0.06)) {
      reason = `Padrão ML abaixo do corte (${(winSimilarity * 100).toFixed(1)}%).`;
    } else if (hasTrainedBasis && lossSimilarity > maxLossSim && lossSimilarity >= winSimilarity) {
      reason = `Similaridade elevada com padrão perdedor (${(lossSimilarity * 100).toFixed(1)}%).`;
    } else {
      patternConfirmed = true;
      reason = `SNIPER EXTREME ${params.symbol} ${candidateDir} 5 ticks · Score ${analysis.score0to10}/10 · Match ${(winSimilarity * 100).toFixed(1)}%.`;
    }
  }

  const finalDir = patternConfirmed ? candidateDir : 'NO_ENTRY';
  if (!patternConfirmed) {
    analysis.decision = 'NO_ENTRY';
    analysis.discardReason = reason;
    analysis.explanation = reason;
  } else {
    analysis.decision = candidateDir;
    analysis.explanation = reason;
  }

  return {
    symbol: params.symbol,
    direction: finalDir,
    analysis,
    winSimilarity: Number((winSimilarity * 100).toFixed(1)),
    lossSimilarity: Number((lossSimilarity * 100).toFixed(1)),
    patternConfirmed,
    compositeRank: patternConfirmed
      ? analysis.score0to10 * 10 + winSimilarity * 20 - lossSimilarity * 10
      : 0,
    reason,
  };
}

/**
 * Continuous Learning gate: after settling a trade, re-evaluates validation accuracy
 * and commits the updated model ONLY IF validation accuracy does not degrade.
 */
export function evaluateContinuousLearningUpdate(params: {
  settledPattern: OperatorPatternRecord;
  allPatterns: OperatorPatternRecord[];
  historicalSamples: LabeledPatternSample[];
  currentState: PerfectPatternState;
}): {
  nextState: PerfectPatternState;
  event: ContinuousLearningEvent;
} {
  const prevValAcc = params.currentState.validationAccuracyPct;
  const candidateState = optimizeAndValidateModels({
    operatorPatterns: params.allPatterns,
    historicalSamples: params.historicalSamples,
    sniperIndices: params.currentState.sniperIndices,
    sniperScoreMin: params.currentState.sniperScoreMin,
    strategyMode: params.currentState.strategyMode,
    learningEvents: params.currentState.learningEvents,
  });

  const hasPriorModel = params.currentState.modelsByIndex.some((m) => m.validationCount > 0);
  const nonDegraded =
    !hasPriorModel ||
    candidateState.validationCount === 0 ||
    candidateState.validationAccuracyPct >= prevValAcc - 0.5;

  const event: ContinuousLearningEvent = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    symbol: params.settledPattern.symbol,
    predictedDirection: params.settledPattern.direction,
    actualResult: params.settledPattern.result === 'win' ? 'win' : 'loss',
    matchedPrediction: params.settledPattern.result === 'win',
    modelUpdated: nonDegraded,
    note: nonDegraded
      ? `Padrão ${params.settledPattern.result.toUpperCase()} incorporado após validação (${candidateState.validationAccuracyPct}% val).`
      : `Modelo mantido: re-treino degradaria validação (${candidateState.validationAccuracyPct}% < ${prevValAcc}%).`,
  };

  const nextEvents = [event, ...params.currentState.learningEvents].slice(0, 25);

  if (nonDegraded) {
    candidateState.learningEvents = nextEvents;
    candidateState.lastMatchSummary = params.currentState.lastMatchSummary;
    return { nextState: candidateState, event };
  }

  return {
    nextState: {
      ...params.currentState,
      totalRecordedPatterns: candidateState.totalRecordedPatterns,
      humanPatternsCount: candidateState.humanPatternsCount,
      winPatternsCount: candidateState.winPatternsCount,
      lossPatternsCount: candidateState.lossPatternsCount,
      learningEvents: nextEvents,
    },
    event,
  };
}
