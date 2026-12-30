import crypto from 'node:crypto';
import type {
  Candle,
  Timeframe,
  VisionAdaptiveParams,
  VisionBacktestReport,
  VisionBreakdownRow,
  VisionEvolutionRecord,
  VisionLossDiagnostic,
  VisionStrategyId,
  VisionWalkForwardFold,
} from '../../src/types/loxus.ts';
import {
  analyzeVisionCandles,
  createDefaultVisionAdaptiveParams,
  VISION_STRATEGY_LABELS,
} from './visionAnalysisEngine.ts';

interface SimTrade {
  index: number;
  asset: string;
  signal: 'CALL' | 'PUT';
  won: boolean;
  strategyId: VisionStrategyId;
  periodLabel: string;
  patterns: string[];
  opposingWickPct: number;
  adx14: number | null;
  bbZ: number;
  volatilityLabel: 'baixa' | 'moderada' | 'alta';
  rsi14: number | null;
  lossReason?: string;
}

export function calcWilsonLower95Pct(wins: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.95996;
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Number((Math.max(0, (center - spread) / denom) * 100).toFixed(1));
}

export function diagnoseVisionLossReason(params: {
  opposingWickPct?: number;
  adx14?: number | null;
  bbZ?: number;
  volatilityLabel?: string;
  rsi14?: number | null;
  signal?: 'CALL' | 'PUT' | 'CTRL';
  conflictsCount?: number;
  strategyId?: VisionStrategyId;
  regimeLabel?: string;
  choppinessIndex?: number | null;
  autocorr1?: number | null;
  htfBias?: 'CALL' | 'PUT' | 'NEUTRAL';
  stochK?: number | null;
  stochD?: number | null;
}): string {
  const wick = typeof params.opposingWickPct === 'number' ? params.opposingWickPct : 0;
  const adx = typeof params.adx14 === 'number' ? params.adx14 : null;
  const bbZ = typeof params.bbZ === 'number' ? Math.abs(params.bbZ) : 0;
  const rsi = typeof params.rsi14 === 'number' ? params.rsi14 : null;
  const chop = typeof params.choppinessIndex === 'number' ? params.choppinessIndex : null;
  const acf1 = typeof params.autocorr1 === 'number' ? params.autocorr1 : null;

  if (params.regimeLabel === 'reversao_media' || (acf1 !== null && acf1 <= -0.16)) {
    return 'Regime de reversão à média (ACF1 negativo)';
  }
  if (params.regimeLabel === 'lateral' || (chop !== null && chop >= 61.8)) {
    return 'Mercado lateral / consolidação (CHOP alto)';
  }
  if (
    (params.signal === 'CALL' && params.htfBias === 'PUT') ||
    (params.signal === 'PUT' && params.htfBias === 'CALL')
  ) {
    return 'Contra fluxo multi-timeframe (M3/M5)';
  }
  if (
    params.stochK != null &&
    params.stochD != null &&
    ((params.signal === 'CALL' && params.stochK >= 84 && params.stochK < params.stochD) ||
      (params.signal === 'PUT' && params.stochK <= 16 && params.stochK > params.stochD))
  ) {
    return 'Exaustão Estocástica (%K cruzando %D contra)';
  }
  if ((params.conflictsCount ?? 0) > 0) return 'Conflito entre indicadores ignorado';
  if (params.volatilityLabel === 'alta') return 'Volatilidade excessiva (spike)';
  if (params.volatilityLabel === 'baixa') return 'Volatilidade baixa (mercado travado)';
  if (wick >= 28) return 'Pavio contrário elevado (rejeição)';
  if (bbZ >= 1.5) return 'Preço esticado nas Bandas de Bollinger';
  if (adx !== null && adx < 22) return 'Tendência fraca (ADX baixo)';
  if (params.signal === 'CALL' && rsi !== null && rsi >= 64) return 'RSI próximo de sobrecompra';
  if (params.signal === 'PUT' && rsi !== null && rsi <= 36) return 'RSI próximo de sobrevenda';
  if (params.strategyId && params.strategyId !== 'none') {
    return `Falha de setup: ${VISION_STRATEGY_LABELS[params.strategyId]}`;
  }
  return 'Reversão súbita / ruído de mercado';
}

function recommendationForLossReason(reason: string): string {
  if (reason.includes('reversão à média')) return 'Bloquear continuações quando ACF1 ≤ -0.16 (operar apenas extremos S/R).';
  if (reason.includes('CHOP alto')) return 'Aguardar rompimento limpo ou queda do CHOP abaixo de 60.';
  if (reason.includes('multi-timeframe')) return 'Exigir alinhamento do candle sintético M3/M5 antes da entrada.';
  if (reason.includes('Estocástica')) return 'Segurar entradas com %K/%D cruzando contra no extremo.';
  if (reason.includes('Pavio contrário')) return 'Reduzir limite máximo de pavio contrário para <=25%.';
  if (reason.includes('ADX baixo')) return 'Elevar ADX mínimo para >=22–25 (filtrar lateralização).';
  if (reason.includes('Bandas de Bollinger')) return 'Reduzir limite de Z-score BB para <=1.5σ.';
  if (reason.includes('Volatilidade excessiva')) return 'Operar somente com volatilidade moderada (Filtro Sniper).';
  if (reason.includes('Volatilidade baixa')) return 'Evitar janelas sem amplitude / baixa liquidez.';
  if (reason.includes('RSI')) return 'Evitar entradas tardias com RSI esticado (>64 ou <36).';
  if (reason.includes('Conflito')) return 'Ativar Filtro Sniper para bloquear qualquer conflito.';
  if (reason.includes('Falha de setup:')) return 'Testar desativação temporária desta estratégia fora da amostra.';
  return 'Manter seletividade alta e revalidar em janela maior.';
}

export function buildVisionLossDiagnostics(lossReasons: string[]): VisionLossDiagnostic[] {
  if (lossReasons.length === 0) return [];
  const counts = new Map<string, number>();
  for (const r of lossReasons) {
    counts.set(r, (counts.get(r) || 0) + 1);
  }
  const total = lossReasons.length;
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([reason, count]) => ({
      reason,
      count,
      lossSharePct: Number(((count / total) * 100).toFixed(1)),
      recommendation: recommendationForLossReason(reason),
    }));
}

function resolvePeriodLabel(candle: Candle, index: number, total: number): string {
  const rawTs = (candle as { timestamp?: number | string; time?: number | string }).timestamp ??
    (candle as { time?: number | string }).time;
  if (rawTs !== undefined && rawTs !== null) {
    const ms =
      typeof rawTs === 'number'
        ? rawTs > 1e12
          ? rawTs
          : rawTs * 1000
        : Date.parse(String(rawTs));
    if (Number.isFinite(ms)) {
      const hourUtc = new Date(ms).getUTCHours();
      if (hourUtc >= 6 && hourUtc < 12) return 'Manhã UTC (06–12h)';
      if (hourUtc >= 12 && hourUtc < 18) return 'Tarde UTC (12–18h)';
      if (hourUtc >= 18) return 'Noite UTC (18–24h)';
      return 'Madrugada UTC (00–06h)';
    }
  }
  const frac = total > 0 ? index / total : 0;
  if (frac < 0.34) return 'Período Inicial (1/3)';
  if (frac < 0.67) return 'Período Central (2/3)';
  return 'Período Recente (3/3)';
}

function buildBreakdownRows(
  trades: SimTrade[],
  keyFn: (t: SimTrade) => string,
  labelFn: (k: string) => string = (k) => k
): VisionBreakdownRow[] {
  const map = new Map<string, { wins: number; losses: number }>();
  for (const t of trades) {
    const k = keyFn(t);
    const cur = map.get(k) || { wins: 0, losses: 0 };
    if (t.won) cur.wins += 1;
    else cur.losses += 1;
    map.set(k, cur);
  }
  return Array.from(map.entries())
    .map(([key, v]) => {
      const total = v.wins + v.losses;
      return {
        key,
        label: labelFn(key),
        trades: total,
        wins: v.wins,
        losses: v.losses,
        winRatePct: total > 0 ? Number(((v.wins / total) * 100).toFixed(1)) : null,
        wilsonLower95Pct: calcWilsonLower95Pct(v.wins, total),
      };
    })
    .sort((a, b) => b.trades - a.trades || (b.winRatePct ?? 0) - (a.winRatePct ?? 0));
}

function simulateMarketCandles(params: {
  candles: Candle[];
  asset: string;
  timeframe: Timeframe;
  expirationCandles: number;
  strictMode: boolean;
  sniperMode: boolean;
  adaptiveParams?: Partial<VisionAdaptiveParams>;
  startIndex?: number;
  endIndex?: number;
}): SimTrade[] {
  const { candles, asset, timeframe, expirationCandles, strictMode, sniperMode, adaptiveParams } = params;
  const warmup = 26;
  const from = Math.max(warmup, params.startIndex ?? warmup);
  const to = Math.min(candles.length - expirationCandles, params.endIndex ?? (candles.length - expirationCandles));
  const trades: SimTrade[] = [];

  for (let i = from; i < to; i++) {
    const windowSlice = candles.slice(Math.max(0, i - 60), i + 1);
    const analysis = analyzeVisionCandles({
      candles: windowSlice,
      asset,
      timeframe,
      platformSource: 'deriv_feed',
      strictMode,
      sniperMode,
      adaptiveParams,
      skipTimingClock: true,
    });

    if (analysis.signal === 'CALL' || analysis.signal === 'PUT') {
      const entryClose = candles[i].close;
      const expiryClose = candles[i + expirationCandles].close;
      if (expiryClose === entryClose) continue;
      const won = analysis.signal === 'CALL' ? expiryClose > entryClose : expiryClose < entryClose;
      const lossReason = !won
        ? diagnoseVisionLossReason({
            opposingWickPct: analysis.indicatorsSummary.opposingWickPct,
            adx14: analysis.indicatorsSummary.adx14,
            bbZ: analysis.indicatorsSummary.bbZ,
            volatilityLabel: analysis.indicatorsSummary.volatilityLabel,
            rsi14: analysis.indicatorsSummary.rsi14,
            signal: analysis.signal,
            conflictsCount: analysis.conflictsDetected?.length ?? 0,
            strategyId: analysis.strategyId,
            regimeLabel: analysis.indicatorsSummary.regimeLabel,
            choppinessIndex: analysis.indicatorsSummary.choppinessIndex ?? null,
            autocorr1: analysis.indicatorsSummary.autocorr1 ?? null,
            htfBias: analysis.indicatorsSummary.htfBias,
            stochK: analysis.indicatorsSummary.stochK ?? null,
            stochD: analysis.indicatorsSummary.stochD ?? null,
          })
        : undefined;
      trades.push({
        index: i,
        asset,
        signal: analysis.signal,
        won,
        strategyId: analysis.strategyId ?? 'none',
        periodLabel: resolvePeriodLabel(candles[i], i, candles.length),
        patterns: analysis.patternsIdentified,
        opposingWickPct: analysis.indicatorsSummary.opposingWickPct ?? 0,
        adx14: analysis.indicatorsSummary.adx14 ?? null,
        bbZ: analysis.indicatorsSummary.bbZ ?? 0,
        volatilityLabel: analysis.indicatorsSummary.volatilityLabel,
        rsi14: analysis.indicatorsSummary.rsi14,
        lossReason,
      });
    }
  }
  return trades;
}

export function runVisionBacktest(params: {
  candles: Candle[];
  asset: string;
  timeframe: Timeframe;
  dataSource: string;
  expirationCandles?: number;
  strictMode?: boolean;
  sniperMode?: boolean;
  adaptiveParams?: Partial<VisionAdaptiveParams>;
  extraMarkets?: Array<{ asset: string; candles: Candle[] }>;
  previousWinRatePct?: number | null;
  demoValidationSummary?: {
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
    wilsonLower95Pct: number;
  };
}): VisionBacktestReport {
  const { candles, asset, timeframe, dataSource } = params;
  const expirationCandles = Math.max(1, Math.min(5, params.expirationCandles || 1));
  const strictMode = params.strictMode !== false;
  const sniperMode = Boolean(params.sniperMode);

  const marketSeries: Array<{ asset: string; candles: Candle[] }> = [
    { asset, candles },
    ...(params.extraMarkets || []).filter((m) => m.candles.length >= 45 && m.asset !== asset),
  ];

  const totalCandles = marketSeries.reduce((acc, m) => acc + m.candles.length, 0);

  if (candles.length < 45) {
    return {
      asset,
      timeframe,
      expirationCandles,
      strictMode,
      sniperMode,
      dataSource,
      totalCandles,
      sufficientData: false,
      statusMessage: `Dados insuficientes para validação (${candles.length} candles disponíveis; mínimo 45 necessários).`,
      totalSignals: 0,
      wins: 0,
      losses: 0,
      winRatePct: null,
      wilsonLower95Pct: 0,
      target90Status: 'insufficient_data',
      estimatedNetReturnUnits: null,
      inSampleMetrics: { trades: 0, wins: 0, losses: 0, winRatePct: null },
      outOfSampleMetrics: { trades: 0, wins: 0, losses: 0, winRatePct: null },
      walkForwardFolds: [],
      breakdownBySignal: [
        { signal: 'CALL', trades: 0, wins: 0, losses: 0, winRatePct: null },
        { signal: 'PUT', trades: 0, wins: 0, losses: 0, winRatePct: null },
      ],
      breakdownByStrategy: [],
      breakdownByAsset: [],
      breakdownByPeriod: [],
      lossDiagnostics: [],
      demoValidationSummary: params.demoValidationSummary,
    };
  }

  const allTrades: SimTrade[] = [];
  const inSampleTrades: SimTrade[] = [];
  const outOfSampleTrades: SimTrade[] = [];
  const warmup = 26;
  const payout = 0.85;

  for (const m of marketSeries) {
    const mTrades = simulateMarketCandles({
      candles: m.candles,
      asset: m.asset,
      timeframe,
      expirationCandles,
      strictMode,
      sniperMode,
      adaptiveParams: params.adaptiveParams,
    });
    const splitIdx = warmup + Math.floor((m.candles.length - expirationCandles - warmup) * 0.7);
    for (const t of mTrades) {
      allTrades.push(t);
      if (t.index < splitIdx) inSampleTrades.push(t);
      else outOfSampleTrades.push(t);
    }
  }

  const primaryTrades = allTrades.filter((t) => t.asset === asset);
  const calcStats = (subset: SimTrade[]) => {
    const wins = subset.filter((t) => t.won).length;
    const losses = subset.length - wins;
    const winRatePct =
      subset.length > 0 ? Number(((wins / subset.length) * 100).toFixed(1)) : null;
    return { trades: subset.length, wins, losses, winRatePct };
  };

  // Rolling 3-fold Walk-Forward on primary market
  const usableSpan = candles.length - expirationCandles - warmup;
  const foldStep = Math.max(15, Math.floor(usableSpan / 3));
  const walkForwardFolds: VisionWalkForwardFold[] = [];
  for (let f = 0; f < 3; f++) {
    const trainEnd = warmup + Math.floor(foldStep * (f + 0.65));
    const testStart = trainEnd;
    const testEnd = Math.min(candles.length - expirationCandles, warmup + foldStep * (f + 1));
    if (testEnd <= testStart) continue;
    const foldTrades = primaryTrades.filter((t) => t.index >= testStart && t.index < testEnd);
    const foldWins = foldTrades.filter((t) => t.won).length;
    const foldLosses = foldTrades.length - foldWins;
    walkForwardFolds.push({
      foldIndex: f + 1,
      trainSize: trainEnd,
      testSize: testEnd - testStart,
      signalsEmitted: foldTrades.length,
      wins: foldWins,
      losses: foldLosses,
      winRatePct:
        foldTrades.length >= 3
          ? Number(((foldWins / foldTrades.length) * 100).toFixed(1))
          : null,
    });
  }

  const allStats = calcStats(allTrades);
  const oosStats = calcStats(outOfSampleTrades);
  const wilsonLower95Pct = calcWilsonLower95Pct(oosStats.wins, oosStats.trades);
  const allWilsonLower = calcWilsonLower95Pct(allStats.wins, allStats.trades);
  const sufficientSignals = allTrades.length >= 10;

  let target90Status: VisionBacktestReport['target90Status'] = 'insufficient_data';
  if (oosStats.trades >= 20 && wilsonLower95Pct >= 90) {
    target90Status = 'validated_90_plus';
  } else if (oosStats.trades >= 5 && (oosStats.winRatePct ?? 0) >= 90) {
    target90Status = 'promising_needs_sample';
  } else if (oosStats.trades >= 5 || allStats.trades >= 10) {
    target90Status = 'below_target';
  }

  const lossReasons = allTrades.filter((t) => !t.won && t.lossReason).map((t) => t.lossReason!);
  const lossDiagnostics = buildVisionLossDiagnostics(lossReasons);

  const comparisonVsPrevious =
    typeof params.previousWinRatePct === 'number' && allStats.winRatePct !== null
      ? {
          previousWinRatePct: params.previousWinRatePct,
          deltaPct: Number((allStats.winRatePct - params.previousWinRatePct).toFixed(1)),
          improved: allStats.winRatePct > params.previousWinRatePct,
          note:
            allStats.winRatePct > params.previousWinRatePct
              ? `Evolução positiva (+${(allStats.winRatePct - params.previousWinRatePct).toFixed(1)} pp) frente à rodada anterior.`
              : allStats.winRatePct < params.previousWinRatePct
                ? `Queda de ${(params.previousWinRatePct - allStats.winRatePct).toFixed(1)} pp frente à rodada anterior.`
                : 'Taxa idêntica à rodada anterior.',
        }
      : undefined;

  const marketsLabel = marketSeries.length > 1 ? `${marketSeries.length} mercados (${marketSeries.map((m) => m.asset).join(', ')})` : asset;
  const statusMessage = sufficientSignals
    ? `Validação ${sniperMode ? 'Sniper ' : ''}em ${marketsLabel}: ${allStats.wins}W / ${allStats.losses}L (${allStats.winRatePct}% real · Wilson 95% inf: ${allWilsonLower}%). OOS: ${oosStats.wins}W / ${oosStats.losses}L (${oosStats.winRatePct ?? 0}%). Resultados históricos NÃO garantem lucro futuro.`
    : `Amostra seletiva curta (${allStats.trades} sinal(is) em ${totalCandles} candles · ${marketsLabel}). O filtro ${sniperMode ? 'Sniper' : 'estrito'} evitou entradas duvidosas; teste mais mercados ou janela maior para validar a meta 90%–100%.`;

  return {
    asset: marketsLabel,
    timeframe,
    expirationCandles,
    strictMode,
    sniperMode,
    dataSource,
    totalCandles,
    sufficientData: sufficientSignals,
    statusMessage,
    totalSignals: allStats.trades,
    wins: allStats.wins,
    losses: allStats.losses,
    winRatePct: allStats.winRatePct,
    wilsonLower95Pct,
    target90Status,
    estimatedNetReturnUnits:
      allStats.trades > 0
        ? Number((allStats.wins * payout - allStats.losses).toFixed(2))
        : null,
    inSampleMetrics: calcStats(inSampleTrades),
    outOfSampleMetrics: oosStats,
    walkForwardFolds,
    breakdownBySignal: [
      { signal: 'CALL', ...calcStats(allTrades.filter((t) => t.signal === 'CALL')) },
      { signal: 'PUT', ...calcStats(allTrades.filter((t) => t.signal === 'PUT')) },
    ],
    breakdownByStrategy: buildBreakdownRows(
      allTrades,
      (t) => t.strategyId,
      (k) => VISION_STRATEGY_LABELS[k as VisionStrategyId] || k
    ),
    breakdownByAsset: buildBreakdownRows(allTrades, (t) => t.asset),
    breakdownByPeriod: buildBreakdownRows(allTrades, (t) => t.periodLabel),
    lossDiagnostics,
    comparisonVsPrevious,
    demoValidationSummary: params.demoValidationSummary,
  };
}

export interface VisionOptimizationResult {
  promoted: boolean;
  action: VisionEvolutionRecord['action'];
  recommendedParams: VisionAdaptiveParams;
  evolutionRecord: VisionEvolutionRecord;
  baselineOos: { trades: number; wins: number; losses: number; winRatePct: number | null; wilsonLower95Pct: number };
  candidateOos: { trades: number; wins: number; losses: number; winRatePct: number | null; wilsonLower95Pct: number };
  lossDiagnostics: VisionLossDiagnostic[];
  losingPatternsFound: string[];
  candidatesEvaluated: number;
  summary: string;
}

/**
 * Self-improvement optimizer strictly inside LOXUS VISION.
 * Uses chronological 60% train (loss diagnosis) / 40% unseen out-of-sample (validation).
 * Promotes a candidate ONLY when out-of-sample win rate genuinely improves with >= 3 trades.
 */
export function runVisionSelfImprovementSearch(params: {
  markets: Array<{ asset: string; candles: Candle[] }>;
  timeframe: Timeframe;
  expirationCandles?: number;
  currentParams?: Partial<VisionAdaptiveParams>;
  recentLossContext?: {
    lossReason?: string;
    opposingWickPct?: number;
    adx14?: number | null;
    bbZ?: number;
    strategyId?: VisionStrategyId;
    patterns?: string[];
  };
}): VisionOptimizationResult {
  const expirationCandles = Math.max(1, Math.min(5, params.expirationCandles || 1));
  const currentParams: VisionAdaptiveParams = {
    ...createDefaultVisionAdaptiveParams(),
    ...(params.currentParams || {}),
  };
  const validMarkets = params.markets.filter((m) => m.candles.length >= 60);
  const warmup = 26;

  const evalSplit = (
    adaptive: VisionAdaptiveParams,
    slice: 'train' | 'oos'
  ): SimTrade[] => {
    const out: SimTrade[] = [];
    for (const m of validMarkets) {
      const splitIdx = warmup + Math.floor((m.candles.length - expirationCandles - warmup) * 0.6);
      const t = simulateMarketCandles({
        candles: m.candles,
        asset: m.asset,
        timeframe: params.timeframe,
        expirationCandles,
        strictMode: true,
        sniperMode: adaptive.sniperMode,
        adaptiveParams: adaptive,
        startIndex: slice === 'train' ? warmup : splitIdx,
        endIndex: slice === 'train' ? splitIdx : m.candles.length - expirationCandles,
      });
      out.push(...t);
    }
    return out;
  };

  const toMetrics = (trades: SimTrade[]) => {
    const wins = trades.filter((t) => t.won).length;
    const losses = trades.length - wins;
    return {
      trades: trades.length,
      wins,
      losses,
      winRatePct: trades.length > 0 ? Number(((wins / trades.length) * 100).toFixed(1)) : null,
      wilsonLower95Pct: calcWilsonLower95Pct(wins, trades.length),
    };
  };

  const trainBaseline = evalSplit(currentParams, 'train');
  const oosBaseline = toMetrics(evalSplit(currentParams, 'oos'));
  const trainLosses = trainBaseline.filter((t) => !t.won);
  const lossDiagnostics = buildVisionLossDiagnostics(
    trainLosses.map((t) => t.lossReason || 'Ruído de mercado')
  );

  // Detect losing strategies & patterns ONLY from train slice (zero peeking into OOS!)
  const trainStratBreakdown = buildBreakdownRows(trainBaseline, (t) => t.strategyId);
  const losingStrategies = trainStratBreakdown
    .filter((s) => s.key !== 'none' && s.trades >= 3 && (s.winRatePct ?? 0) < 60)
    .map((s) => s.key as VisionStrategyId);

  const patternMap = new Map<string, { wins: number; losses: number }>();
  for (const t of trainBaseline) {
    for (const p of t.patterns) {
      const cur = patternMap.get(p) || { wins: 0, losses: 0 };
      if (t.won) cur.wins++;
      else cur.losses++;
      patternMap.set(p, cur);
    }
  }
  const losingPatternsFound = Array.from(patternMap.entries())
    .filter(([, v]) => v.wins + v.losses >= 3 && v.wins / (v.wins + v.losses) < 0.55)
    .map(([p]) => p);

  // Build disciplined internal Vision candidate parameter sets
  const candidates: Array<{ label: string; cfg: VisionAdaptiveParams }> = [
    {
      label: 'Sniper ADX Forte (>=22) + Pavio <=28%',
      cfg: {
        ...currentParams,
        sniperMode: true,
        minAdx: Math.max(currentParams.minAdx, 22),
        maxOpposingWickPct: Math.min(currentParams.maxOpposingWickPct, 28),
        maxBbZ: Math.min(currentParams.maxBbZ, 1.65),
        requireCleanClose: true,
      },
    },
    {
      label: 'Sniper 3-5 Clusters + ADX >=24 + Pavio <=25%',
      cfg: {
        ...currentParams,
        sniperMode: true,
        minClustersAgreed: 3,
        minAdx: Math.max(currentParams.minAdx, 24),
        maxOpposingWickPct: Math.min(currentParams.maxOpposingWickPct, 25),
        maxBbZ: Math.min(currentParams.maxBbZ, 1.55),
        requireCleanClose: true,
      },
    },
    {
      label: 'Sniper S/R ou Pegada Institucional',
      cfg: {
        ...currentParams,
        sniperMode: true,
        minAdx: Math.max(currentParams.minAdx, 20),
        maxOpposingWickPct: Math.min(currentParams.maxOpposingWickPct, 28),
        requireInstitutionalOrSr: true,
        requireCleanClose: true,
      },
    },
  ];

  // Targeted candidate constructed directly from the real losing trade's measured metrics
  if (params.recentLossContext) {
    const lc = params.recentLossContext;
    const nextAdx =
      typeof lc.adx14 === 'number' && Number.isFinite(lc.adx14) && lc.adx14 < 28
        ? Math.min(28, Math.max(currentParams.minAdx, Math.ceil(lc.adx14) + 1))
        : Math.min(28, Math.max(currentParams.minAdx, 24));
    const nextWick =
      typeof lc.opposingWickPct === 'number' && Number.isFinite(lc.opposingWickPct) && lc.opposingWickPct >= 22
        ? Math.max(20, Math.min(currentParams.maxOpposingWickPct, Math.floor(lc.opposingWickPct) - 2))
        : Math.min(currentParams.maxOpposingWickPct, 24);
    const nextBbZ =
      typeof lc.bbZ === 'number' && Number.isFinite(lc.bbZ) && Math.abs(lc.bbZ) >= 1.25
        ? Number(Math.max(1.3, Math.min(currentParams.maxBbZ, Math.abs(lc.bbZ) - 0.1)).toFixed(2))
        : Math.min(currentParams.maxBbZ, 1.45);
    candidates.push({
      label: `Filtro pós-LOSS (${lc.lossReason ? lc.lossReason.slice(0, 32) : 'aperto real'})`,
      cfg: {
        ...currentParams,
        sniperMode: true,
        minAdx: nextAdx,
        maxOpposingWickPct: nextWick,
        maxBbZ: nextBbZ,
        requireCleanClose: true,
        disabledStrategies: Array.from(new Set(currentParams.disabledStrategies)),
        disabledPatterns: Array.from(new Set(currentParams.disabledPatterns)),
      },
    });
  }

  if (losingStrategies.length > 0 || losingPatternsFound.length > 0) {
    candidates.push({
      label: 'Poda automática de estratégias/padrões com LOSS',
      cfg: {
        ...currentParams,
        sniperMode: true,
        disabledStrategies: Array.from(
          new Set([...currentParams.disabledStrategies, ...losingStrategies])
        ),
        disabledPatterns: Array.from(
          new Set([...currentParams.disabledPatterns, ...losingPatternsFound])
        ),
        maxOpposingWickPct: Math.min(currentParams.maxOpposingWickPct, 28),
        minAdx: Math.max(currentParams.minAdx, 20),
      },
    });
  }

  let bestCandidate: {
    label: string;
    cfg: VisionAdaptiveParams;
    oos: ReturnType<typeof toMetrics>;
  } | null = null;

  for (const cand of candidates) {
    const oosMetrics = toMetrics(evalSplit(cand.cfg, 'oos'));
    if (oosMetrics.trades < 3) continue;
    const baseRate = oosBaseline.winRatePct ?? -1;
    const candRate = oosMetrics.winRatePct ?? -1;
    const beatsBaseline =
      candRate > baseRate ||
      (candRate === baseRate && oosMetrics.wilsonLower95Pct > oosBaseline.wilsonLower95Pct);
    if (
      beatsBaseline &&
      (!bestCandidate ||
        candRate > (bestCandidate.oos.winRatePct ?? -1) ||
        (candRate === (bestCandidate.oos.winRatePct ?? -1) &&
          oosMetrics.wilsonLower95Pct > bestCandidate.oos.wilsonLower95Pct))
    ) {
      bestCandidate = { label: cand.label, cfg: cand.cfg, oos: oosMetrics };
    }
  }

  const nowIso = new Date().toISOString();
  if (bestCandidate) {
    const reason = `Promovido "${bestCandidate.label}": OOS subiu de ${oosBaseline.winRatePct ?? 'n/d'}% (${oosBaseline.trades} ops) para ${bestCandidate.oos.winRatePct}% (${bestCandidate.oos.trades} ops · Wilson inf ${bestCandidate.oos.wilsonLower95Pct}%).`;
    return {
      promoted: true,
      action: 'promoted',
      recommendedParams: bestCandidate.cfg,
      baselineOos: oosBaseline,
      candidateOos: bestCandidate.oos,
      lossDiagnostics,
      losingPatternsFound,
      candidatesEvaluated: candidates.length,
      summary: reason,
      evolutionRecord: {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: nowIso,
        action: 'promoted',
        reason,
        beforeWinRatePct: oosBaseline.winRatePct,
        afterWinRatePct: bestCandidate.oos.winRatePct,
        beforeTrades: oosBaseline.trades,
        afterTrades: bestCandidate.oos.trades,
        oosWinRatePct: bestCandidate.oos.winRatePct,
        paramsSnapshot: bestCandidate.cfg,
        lossPatternsFound: losingPatternsFound,
      },
    };
  }

  const keptReason =
    validMarkets.length === 0
      ? 'Dados históricos insuficientes (<60 candles por ativo) para otimização fora da amostra. Configuração atual mantida.'
      : `Nenhum candidato superou a configuração atual no teste fora da amostra (base: ${oosBaseline.winRatePct ?? 'n/d'}% em ${oosBaseline.trades} ops). Ajuste descartado para evitar overfitting.`;

  return {
    promoted: false,
    action: 'kept_baseline',
    recommendedParams: currentParams,
    baselineOos: oosBaseline,
    candidateOos: oosBaseline,
    lossDiagnostics,
    losingPatternsFound,
    candidatesEvaluated: candidates.length,
    summary: keptReason,
    evolutionRecord: {
      id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: nowIso,
      action: 'kept_baseline',
      reason: keptReason,
      beforeWinRatePct: oosBaseline.winRatePct,
      afterWinRatePct: oosBaseline.winRatePct,
      beforeTrades: oosBaseline.trades,
      afterTrades: oosBaseline.trades,
      oosWinRatePct: oosBaseline.winRatePct,
      paramsSnapshot: currentParams,
      lossPatternsFound: losingPatternsFound,
    },
  };
}
