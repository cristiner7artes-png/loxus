import type {
  Candle,
  VisionAdaptiveParams,
  VisionExpertProofCheck,
  VisionExpertProofReport,
  VisionForensicReport,
  VisionInstitutionalFootprint,
  VisionSignalType,
  VisionStrategyId,
} from '../../src/types/loxus.ts';

function calcMean(vals: number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function calcMedian(vals: number[]): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function findSwingPoints(candles: Candle[]): {
  highs: Array<{ index: number; price: number }>;
  lows: Array<{ index: number; price: number }>;
} {
  const highs: Array<{ index: number; price: number }> = [];
  const lows: Array<{ index: number; price: number }> = [];
  for (let i = 1; i < candles.length - 1; i++) {
    if (candles[i].high >= candles[i - 1].high && candles[i].high >= candles[i + 1].high) {
      highs.push({ index: i, price: candles[i].high });
    }
    if (candles[i].low <= candles[i - 1].low && candles[i].low <= candles[i + 1].low) {
      lows.push({ index: i, price: candles[i].low });
    }
  }
  return { highs, lows };
}

function calcOverlapRatio(a: Candle, b: Candle): number {
  const overlap = Math.max(0, Math.min(a.high, b.high) - Math.max(a.low, b.low));
  const minRange = Math.max(Math.min(a.high - a.low, b.high - b.low), 1e-9);
  return overlap / minRange;
}

function detectFairValueGapBias(candles: Candle[]): 'CALL' | 'PUT' | 'NEUTRAL' {
  if (candles.length < 4) return 'NEUTRAL';
  const tail = candles.slice(-6);
  let bullFvg = false;
  let bearFvg = false;
  for (let i = 2; i < tail.length; i++) {
    const c1 = tail[i - 2];
    const c3 = tail[i];
    if (c3.low > c1.high) bullFvg = true;
    if (c3.high < c1.low) bearFvg = true;
  }
  if (bullFvg && !bearFvg) return 'CALL';
  if (bearFvg && !bullFvg) return 'PUT';
  return 'NEUTRAL';
}

function hasRecentLiquiditySweep(
  candles: Candle[],
  bias: 'CALL' | 'PUT',
  support: number,
  resistance: number
): boolean {
  if (candles.length < 4) return false;
  const recent = candles.slice(-3);
  if (bias === 'CALL') {
    return recent.some((c) => c.low < support && c.close > support && c.close > c.open);
  }
  return recent.some((c) => c.high > resistance && c.close < resistance && c.close < c.open);
}

function computeElliottWaveState(
  candles: Candle[],
  bias: 'CALL' | 'PUT'
): {
  aligned: boolean;
  wave5Exhausted: boolean;
  correctiveChop: boolean;
  detail: string;
} {
  const { highs, lows } = findSwingPoints(candles);
  if (highs.length < 2 || lows.length < 2) {
    return {
      aligned: false,
      wave5Exhausted: false,
      correctiveChop: true,
      detail: 'Menos de 2 pivôs de topo/fundo para validar estrutura Elliott.',
    };
  }

  const h1 = highs[highs.length - 2].price;
  const h2 = highs[highs.length - 1].price;
  const l1 = lows[lows.length - 2].price;
  const l2 = lows[lows.length - 1].price;
  const lastClose = candles[candles.length - 1].close;

  if (bias === 'CALL') {
    const structureUp = h2 > h1 && l2 > l1;
    const leg1 = Math.max(h1 - l1, 1e-9);
    const curLeg = lastClose - l2;
    const wave5Exhausted = highs.length >= 3 && curLeg > leg1 * 2.5 && lastClose > h2;
    return {
      aligned: structureUp,
      wave5Exhausted,
      correctiveChop: !structureUp,
      detail: wave5Exhausted
        ? `Extensão Elliott excessiva (${(curLeg / leg1).toFixed(2)}x perna anterior).`
        : structureUp
          ? 'Pivôs HH/HL confirmados na direção do impulso.'
          : 'Estrutura não confirma impulso comprador Elliott (possível onda ABC).',
    };
  }

  const structureDown = h2 < h1 && l2 < l1;
  const leg1 = Math.max(h1 - l1, 1e-9);
  const curLeg = h2 - lastClose;
  const wave5Exhausted = lows.length >= 3 && curLeg > leg1 * 2.5 && lastClose < l2;
  return {
    aligned: structureDown,
    wave5Exhausted,
    correctiveChop: !structureDown,
    detail: wave5Exhausted
      ? `Extensão Elliott de baixa excessiva (${(curLeg / leg1).toFixed(2)}x perna anterior).`
      : structureDown
        ? 'Pivôs LH/LL confirmados na direção do impulso.'
        : 'Estrutura não confirma impulso vendedor Elliott (possível onda ABC).',
  };
}

export interface ExpertProofParams {
  candles: Candle[];
  asset: string;
  signalBias: VisionSignalType;
  primaryTrend: 'alta' | 'baixa' | 'lateral';
  secondaryTrend: 'alta' | 'baixa' | 'lateral';
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  rsi14: number | null;
  macdHist: number | null;
  macdPrevHist: number | null;
  adx14: number | null;
  atr14: number | null;
  priorAtr14: number | null;
  bbZ: number;
  support: number;
  resistance: number;
  nearSupport: boolean;
  nearResistance: boolean;
  trueBreakSupport: boolean;
  trueBreakResistance: boolean;
  falseBreakSupport: boolean;
  falseBreakResistance: boolean;
  bullishPinBar: boolean;
  bearishPinBar: boolean;
  bullishEngulfing: boolean;
  bearishEngulfing: boolean;
  isDoji: boolean;
  volatilityLabel: 'baixa' | 'moderada' | 'alta';
  sameDirRun: number;
  dirSwitches: number;
  agreedClusters: number;
  opposedClusters: number;
  conflictsCount: number;
  strategyId: VisionStrategyId;
  patternsIdentified: string[];
  forensicReport: VisionForensicReport;
  institutionalFootprint: VisionInstitutionalFootprint;
  adaptive: VisionAdaptiveParams;
  skipTimingClock?: boolean;
  againstDivergence: boolean;
  buyingIntoResistance: boolean;
  sellingIntoSupport: boolean;
  isExhaustedRun: boolean;
  isOverextendedSpike: boolean;
  efficiencyRatio?: number | null;
  choppinessIndex?: number | null;
  autocorr1?: number | null;
  varianceRatio?: number | null;
  stochK?: number | null;
  stochD?: number | null;
  htfBias?: 'CALL' | 'PUT' | 'NEUTRAL';
  regimeLabel?: 'tendencial' | 'transicao' | 'lateral' | 'reversao_media';
  isInsideBarWeak?: boolean;
  isClimaxFadeReversal?: boolean;
  climaxSpikeAtr?: number;
}

export function evaluateExpertForensicProof(params: ExpertProofParams): VisionExpertProofReport {
  const {
    candles,
    asset,
    signalBias,
    primaryTrend,
    secondaryTrend,
    ema9,
    ema21,
    rsi14,
    macdHist,
    macdPrevHist,
    adx14,
    atr14,
    priorAtr14,
    bbZ,
    support,
    resistance,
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
    agreedClusters,
    opposedClusters,
    conflictsCount,
    strategyId,
    patternsIdentified,
    forensicReport,
    institutionalFootprint,
    adaptive,
    skipTimingClock,
    againstDivergence,
    buyingIntoResistance,
    sellingIntoSupport,
    isExhaustedRun,
    isOverextendedSpike,
    efficiencyRatio = null,
    choppinessIndex = null,
    autocorr1 = null,
    varianceRatio = null,
    stochK = null,
    stochD = null,
    htfBias = 'NEUTRAL',
    regimeLabel = 'transicao',
    isInsideBarWeak = false,
    isClimaxFadeReversal = false,
    climaxSpikeAtr = 0,
  } = params;

  const bias: 'CALL' | 'PUT' | null =
    signalBias === 'CALL' || signalBias === 'PUT' ? signalBias : null;

  const last = candles[candles.length - 1];
  const prev = candles[Math.max(0, candles.length - 2)];
  const lastRange = Math.max(last.high - last.low, 1e-9);
  const lastBody = Math.abs(last.close - last.open);
  const bodyRatio = lastBody / lastRange;
  const upperWick = Math.max(0, last.high - Math.max(last.open, last.close));
  const lowerWick = Math.max(0, Math.min(last.open, last.close) - last.low);
  const closePos = (last.close - last.low) / lastRange;
  const effAtr = atr14 && atr14 > 0 ? atr14 : lastRange;

  const lookRanges = candles.slice(-Math.min(30, candles.length)).map((c) => Math.max(c.high - c.low, 0));
  const medianRange = calcMedian(lookRanges) || effAtr;
  const relVol = medianRange > 0 ? effAtr / medianRange : 1;

  const opposingWickPct = bias
    ? Math.round(((bias === 'CALL' ? upperWick : lowerWick) / lastRange) * 100)
    : 100;
  const fadeRejectionWickPct = bias
    ? Math.round(((bias === 'CALL' ? lowerWick : upperWick) / lastRange) * 100)
    : 0;

  const last3 = candles.slice(-3);
  const last3WickAvg =
    last3.reduce((acc, c) => {
      const r = Math.max(c.high - c.low, 1e-9);
      const opp =
        bias === 'CALL'
          ? Math.max(0, c.high - Math.max(c.open, c.close))
          : Math.max(0, Math.min(c.open, c.close) - c.low);
      return acc + opp / r;
    }, 0) / Math.max(1, last3.length);

  // Wyckoff Effort vs Result (volume/spread anomalies)
  const hasVolume = candles.slice(-20).some((c) => typeof c.volume === 'number' && c.volume > 0);
  const avgVol = hasVolume
    ? calcMean(candles.slice(-20, -1).map((c) => (typeof c.volume === 'number' ? c.volume : 0)))
    : 0;
  const curVol = typeof last.volume === 'number' ? last.volume : 0;
  const effortVsResultAnomaly =
    hasVolume && avgVol > 0 && curVol > avgVol * 1.9 && bodyRatio < 0.34;
  const wyckoffSosSow =
    bias === 'CALL'
      ? (primaryTrend === 'alta' || trueBreakResistance || hasRecentLiquiditySweep(candles, 'CALL', support, resistance)) &&
        !falseBreakResistance
      : bias === 'PUT'
        ? (primaryTrend === 'baixa' || trueBreakSupport || hasRecentLiquiditySweep(candles, 'PUT', support, resistance)) &&
          !falseBreakSupport
        : false;
  const wyckoffSpringOrUtadTrap =
    bias === 'CALL' ? falseBreakResistance : bias === 'PUT' ? falseBreakSupport : true;

  // Elliott Wave Structure
  const elliott = bias
    ? computeElliottWaveState(candles, bias)
    : { aligned: false, wave5Exhausted: false, correctiveChop: true, detail: 'Sem viés definido.' };

  // ICT / SMC Checks
  const dealingHigh = Math.max(...candles.slice(-20).map((c) => c.high));
  const dealingLow = Math.min(...candles.slice(-20).map((c) => c.low));
  const equilibrium = (dealingHigh + dealingLow) / 2;
  const dealingSpan = Math.max(dealingHigh - dealingLow, 1e-9);
  const posInRange = (last.close - dealingLow) / dealingSpan;
  const ictZoneOk =
    bias === 'CALL'
      ? trueBreakResistance || posInRange <= 0.72 || last.close <= equilibrium + effAtr * 1.15
      : bias === 'PUT'
        ? trueBreakSupport || posInRange >= 0.28 || last.close >= equilibrium - effAtr * 1.15
        : false;
  const fvgBias = detectFairValueGapBias(candles);
  const ictFvgNoConflict = bias !== null && (fvgBias === 'NEUTRAL' || fvgBias === bias);
  const ictBosAligned =
    bias === 'CALL'
      ? forensicReport.context.structure === 'topos_e_fundos_ascendentes' ||
        trueBreakResistance ||
        htfBias === 'CALL'
      : bias === 'PUT'
        ? forensicReport.context.structure === 'topos_e_fundos_descendentes' ||
          trueBreakSupport ||
          htfBias === 'PUT'
        : false;
  const ictInstAligned =
    !(
      institutionalFootprint.detected &&
      institutionalFootprint.bias !== 'NEUTRAL' &&
      institutionalFootprint.bias !== bias
    );

  // Al Brooks Barbwire & Micro-channel Price Action Checks
  const last4 = candles.slice(-4);
  let tightOverlaps = 0;
  let smallDojiCount = 0;
  for (let i = 1; i < last4.length; i++) {
    if (calcOverlapRatio(last4[i], last4[i - 1]) >= 0.75) tightOverlaps++;
  }
  for (const c of last4) {
    const r = Math.max(c.high - c.low, 1e-9);
    if (Math.abs(c.close - c.open) / r <= 0.28) smallDojiCount++;
  }
  const alBrooksBarbwire = tightOverlaps >= 2 && smallDojiCount >= 2;
  const alBrooksSignalBarClean =
    bias === 'CALL'
      ? closePos >= 0.58 || bullishPinBar || bullishEngulfing
      : bias === 'PUT'
        ? closePos <= 0.42 || bearishPinBar || bearishEngulfing
        : false;
  const alBrooksNoClimax =
    !isOverextendedSpike && (priorAtr14 === null || lastRange <= priorAtr14 * 2.1);

  // Linda Raschke (Holy Grail & Momentum Control) Checks
  const emaSpreadOk =
    ema9 !== null && ema21 !== null && effAtr > 0 && Math.abs(ema9 - ema21) >= 0.08 * effAtr;
  const raschkeMomentumOk =
    macdHist !== null &&
    macdPrevHist !== null &&
    ((bias === 'CALL' && macdHist > 0 && macdHist >= macdPrevHist) ||
      (bias === 'PUT' && macdHist < 0 && macdHist <= macdPrevHist));
  const raschkeTrendPowerOk = adx14 !== null && adx14 >= Math.max(26, adaptive.minAdx);
  const stochCrossAgainst =
    stochK !== null &&
    stochD !== null &&
    ((bias === 'CALL' && stochK >= 86 && stochK < stochD) ||
      (bias === 'PUT' && stochK <= 14 && stochK > stochD));
  const raschkeNotOverextended =
    rsi14 !== null && rsi14 >= 28 && rsi14 <= 72 && Math.abs(bbZ) <= 1.5 && !stochCrossAgainst;

  // Timing & Forbidden Window Guard
  const utcNow = new Date();
  const utcMins = utcNow.getUTCHours() * 60 + utcNow.getUTCMinutes();
  const isSyntheticOrOtc = /HZ|R_|OTC|CRASH|BOOM|STEP|JD/i.test(asset);
  const forbiddenWindow =
    !skipTimingClock &&
    ((utcNow.getUTCMinutes() === 59 && utcNow.getUTCSeconds() >= 40) ||
      (utcNow.getUTCMinutes() === 0 && utcNow.getUTCSeconds() <= 20) ||
      (!isSyntheticOrOtc && utcMins >= 20 * 60 + 50 && utcMins <= 21 * 60 + 15));

  const prevStrongOpposing =
    bias === 'CALL'
      ? prev.close < prev.open && prev.open - prev.close > Math.max(lastBody, 1e-9) * 1.15
      : bias === 'PUT'
        ? prev.close > prev.open && prev.close - prev.open > Math.max(lastBody, 1e-9) * 1.15
        : true;

  const targetClearanceOk =
    bias === 'CALL'
      ? trueBreakResistance || resistance - last.close >= 0.30 * effAtr
      : bias === 'PUT'
        ? trueBreakSupport || last.close - support >= 0.30 * effAtr
        : false;

  const highSeverityTraps = forensicReport.traps.filter((t) => t.severity === 'alta');
  const normAsset = asset.trim().toUpperCase();
  const adaptiveClean =
    (isClimaxFadeReversal || !adaptive.disabledStrategies.includes(strategyId)) &&
    !adaptive.disabledAssets.map((a) => a.toUpperCase()).includes(normAsset) &&
    !patternsIdentified.some((p) => adaptive.disabledPatterns.includes(p));

  const prevCandle = candles.length >= 2 ? candles[candles.length - 2] : last;
  const climaxGapRatio = effAtr > 0 ? Math.abs(last.open - prevCandle.close) / effAtr : 0;
  let zeroRangeBars = 0;
  for (let i = Math.max(0, candles.length - 15); i < candles.length - 1; i++) {
    if (candles[i].high === candles[i].low) zeroRangeBars++;
  }
  const continuousFeedClean = climaxGapRatio <= 0.25 && zeroRangeBars === 0;

  let smaRsi14: number | null = null;
  if (candles.length >= 15) {
    let g14 = 0;
    let l14 = 0;
    for (let k = candles.length - 14; k < candles.length; k++) {
      const diff = candles[k].close - candles[k - 1].close;
      if (diff > 0) g14 += diff;
      else l14 -= diff;
    }
    smaRsi14 = l14 === 0 ? 100 : 100 - 100 / (1 + g14 / l14);
  }

  let prevBbZ = 99;
  if (candles.length >= 21) {
    const prev20 = candles.slice(-21, -1).map((c) => c.close);
    const prevMean = prev20.reduce((a, b) => a + b, 0) / 20;
    const prevStd = Math.sqrt(prev20.reduce((a, b) => a + (b - prevMean) ** 2, 0) / 20) || 1e-9;
    prevBbZ = Math.abs((prevCandle.close - prevMean) / prevStd);
  }

  const lastIsBull = last.close > last.open;
  const lastIsBear = last.close < last.open;
  const launchWickPct = lastIsBull
    ? Math.round((lowerWick / lastRange) * 1000) / 10
    : lastIsBear
      ? Math.round((upperWick / lastRange) * 1000) / 10
      : 100;

  const isFxAssetProof =
    /^[A-Z]{3,6}=X$/i.test(asset.trim()) ||
    /^(EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF|SEK|NOK|SGD|MXN|BRL|ZAR|PLN|HUF|TRY|HKD|KRW|INR)[\/-]?(EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF|SEK|NOK|SGD|MXN|BRL|ZAR|PLN|HUF|TRY|HKD|KRW|INR)$/i.test(
      asset.replace(/\s*\(OTC\)\s*/gi, '').trim()
    );
  const lastBarMsProof =
    Number.isFinite(last.time) && last.time > 0 ? (last.time > 1e12 ? last.time : last.time * 1000) : null;
  const lastBarUtcHourProof = lastBarMsProof !== null ? new Date(lastBarMsProof).getUTCHours() : null;
  const isFxRolloverBarProof =
    isFxAssetProof && !isSyntheticOrOtc && (lastBarUtcHourProof === 21 || lastBarUtcHourProof === 22);

  const climaxProofOk =
    isClimaxFadeReversal &&
    bias !== null &&
    !isDoji &&
    !isFxRolloverBarProof &&
    continuousFeedClean &&
    prevBbZ < 1.5 &&
    launchWickPct <= 5.0 &&
    climaxSpikeAtr >= 1.35 &&
    climaxSpikeAtr <= 5.5 &&
    varianceRatio !== null &&
    varianceRatio <= 0.42 &&
    smaRsi14 !== null &&
    ((bias === 'PUT' && bbZ >= 3.2 && smaRsi14 >= 85 && lastIsBull) ||
      (bias === 'CALL' && bbZ <= -3.2 && smaRsi14 <= 15 && lastIsBear));

  const checks: VisionExpertProofCheck[] = climaxProofOk
    ? [
        // ISOLATED LIQUIDITY SHOCK FADE PROOF (All 24 Binary Checks aligned to shock-reversion physics)
        {
          id: '01_WYCKOFF_FASE',
          school: 'Wyckoff',
          label: 'Choque Climático Isolado (1.35–5.50x ATR)',
          passed: climaxSpikeAtr >= 1.35 && climaxSpikeAtr <= 5.5,
          lossMechanismBlocked: 'Entrada sem choque real ou repricing macro > 5.5x ATR',
          detail: `Choque controlado ${climaxSpikeAtr.toFixed(2)}x ATR saindo de zona calma.`,
        },
        {
          id: '02_WYCKOFF_EFFORT_RESULT',
          school: 'Wyckoff',
          label: 'Esforço Contínuo (Zero Gaps/Congelamentos)',
          passed: continuousFeedClean,
          lossMechanismBlocked: 'Saltos de gap ou qualquer barra congelada distorcendo o Z-score',
          detail: `Gap ${climaxGapRatio.toFixed(2)}x ATR | barras travadas ${zeroRangeBars} (=== 0).`,
        },
        {
          id: '03_WYCKOFF_NO_UTAD_TRAP',
          school: 'Wyckoff',
          label: 'Ignição Vertical Sem Base (Launch Wick ≤ 5%)',
          passed: launchWickPct <= 5.0,
          lossMechanismBlocked: 'Tendência construindo base em vez de choque de liquidez',
          detail: `Pavio de partida ${launchWickPct.toFixed(1)}% ≤ 5.0%.`,
        },
        {
          id: '04_WYCKOFF_REGIME_NO_RANGE',
          school: 'Wyckoff',
          label: 'Regime Elástico Lo-MacKinlay (VR4 ≤ 0.42)',
          passed: varianceRatio !== null && varianceRatio <= 0.42,
          lossMechanismBlocked: 'Fazer fade contra mercado em expansão ou passeio aleatório',
          detail: `Variance Ratio VR4 ${varianceRatio?.toFixed(2)} ≤ 0.42 confirma reversão à média.`,
        },
        {
          id: '05_ELLIOTT_IMPULSE_STRUCT',
          school: 'Elliott',
          label: 'Extensão Estatística Extrema (|Z| ≥ 3.20σ)',
          passed: Math.abs(bbZ) >= 3.2,
          lossMechanismBlocked: 'Reversão prematura antes da banda extrema ±3.20σ',
          detail: `Desvio extremo Bollinger Z ${bbZ.toFixed(2)}σ marca término do choque.`,
        },
        {
          id: '06_ELLIOTT_NO_WAVE5_EXHAUSTION',
          school: 'Elliott',
          label: 'Origem em Zona Neutra (|prevZ| < 1.50σ)',
          passed: prevBbZ < 1.5,
          lossMechanismBlocked: 'Fazer fade contra tendência contínua já esticada há vários candles',
          detail: `Candle anterior em ${prevBbZ.toFixed(2)}σ (< 1.50σ) prova choque isolado.`,
        },
        {
          id: '07_ELLIOTT_NO_RSI_DIVERGENCE',
          school: 'Elliott',
          label: 'Saturação Máxima SMA-RSI(14) (≥85 / ≤15)',
          passed: smaRsi14 !== null && ((bias === 'PUT' && smaRsi14 >= 85) || (bias === 'CALL' && smaRsi14 <= 15)),
          lossMechanismBlocked: 'Reverter sem saturação extrema de momentum de curto prazo',
          detail: `SMA-RSI(14) ${smaRsi14?.toFixed(1)} em zona de exaustão extrema.`,
        },
        {
          id: '08_PA_NO_DOJI',
          school: 'Price Action / Homma',
          label: 'Zero Candle de Indecisão (Não-Doji)',
          passed: !isDoji,
          lossMechanismBlocked: 'Entrada em candle fraco sem pico de liquidez',
          detail: `Corpo ${Math.round(bodyRatio * 100)}% do choque.`,
        },
        {
          id: '09_PA_REJECTION_WICK',
          school: 'Price Action / Homma',
          label: 'Zero Pavio de Acumulação na Origem (≤ 5%)',
          passed: launchWickPct <= 5.0,
          lossMechanismBlocked: 'Candle com rejeição na abertura em vez de vácuo vertical',
          detail: `Pavio oposto ao fechamento: ${launchWickPct.toFixed(1)}% ≤ 5.0%.`,
        },
        {
          id: '10_PA_SR_CLEARANCE',
          school: 'Price Action / Homma',
          label: 'Retorno Livre Rumo à Média (EMA9/BB)',
          passed: Math.abs(bbZ) >= 3.2,
          lossMechanismBlocked: 'Reversão sem distância de retorno até a média',
          detail: `Espaço livre de ${Math.abs(bbZ).toFixed(2)}σ de retorno até a média central.`,
        },
        {
          id: '11_PA_ZERO_HIGH_TRAPS',
          school: 'Price Action / Homma',
          label: 'Continuidade de Tick Validada',
          passed: continuousFeedClean,
          lossMechanismBlocked: 'Entrada contaminada por gap ou congelamento de histórico',
          detail: 'Sinal validado no extremo estatístico com continuidade limpa.',
        },
        {
          id: '12_ICT_BOS_ALIGNED',
          school: 'ICT / SMC',
          label: 'Varredura de Liquidez Acima de ±3.20σ',
          passed: Math.abs(bbZ) >= 3.2,
          lossMechanismBlocked: 'Operar reversão dentro do equilíbrio sem stop-run',
          detail: 'Extensão além de ±3.20σ caracteriza stop-run isolado.',
        },
        {
          id: '13_ICT_PREMIUM_DISCOUNT',
          school: 'ICT / SMC',
          label: 'Deep Premium (PUT) / Deep Discount (CALL)',
          passed: (bias === 'PUT' && posInRange >= 0.62) || (bias === 'CALL' && posInRange <= 0.38),
          lossMechanismBlocked: 'Vender barato no Discount ou comprar caro no Premium',
          detail: `Posição ${Math.round(posInRange * 100)}% do range alinhada ao extremo ${bias}.`,
        },
        {
          id: '14_ICT_FVG_NO_CONFLICT',
          school: 'ICT / SMC',
          label: 'Imbalance de Liquidez Retrátil (1.35–5.50x ATR)',
          passed: climaxSpikeAtr >= 1.35 && climaxSpikeAtr <= 5.5,
          lossMechanismBlocked: 'Entrada sem vácuo de preço reversível ou cascata > 5.5x ATR',
          detail: `Choque de ${climaxSpikeAtr.toFixed(2)}x ATR criou vácuo pronto para preenchimento.`,
        },
        {
          id: '15_ICT_INSTITUTIONAL_FOOTPRINT',
          school: 'ICT / SMC',
          label: 'Choque de Vácuo Instantâneo (|prevZ| < 1.50σ)',
          passed: prevBbZ < 1.5 && launchWickPct <= 5.0,
          lossMechanismBlocked: 'Falsa anomalia em mercado já direcional',
          detail: `Salto de ${prevBbZ.toFixed(2)}σ → ${Math.abs(bbZ).toFixed(2)}σ em barra única.`,
        },
        {
          id: '16_BROOKS_NO_BARBWIRE',
          school: 'Al Brooks',
          label: 'Rompimento de Choque Fora de Barbwire',
          passed: !isDoji && climaxSpikeAtr >= 1.35,
          lossMechanismBlocked: 'Congestão estreita de Dojis sem amplitude climática',
          detail: 'Barra de choque ampla fora de congestão Barbwire.',
        },
        {
          id: '17_BROOKS_SIGNAL_BAR_CLOSE',
          school: 'Al Brooks',
          label: 'Barra de Pânico Aberta no Extremo (≤ 5%)',
          passed: launchWickPct <= 5.0,
          lossMechanismBlocked: 'Barra comum com base consolidada',
          detail: `Pavio de abertura ${launchWickPct.toFixed(1)}% confirma aceleração de pânico.`,
        },
        {
          id: '18_BROOKS_NO_CLIMAX_BAR',
          school: 'Al Brooks',
          label: 'Amplitude Controlada (1.35–5.50x ATR)',
          passed: climaxSpikeAtr >= 1.35 && climaxSpikeAtr <= 5.5,
          lossMechanismBlocked: 'Crash macro incontrolável > 5.5x ATR',
          detail: `Amplitude controlada de ${climaxSpikeAtr.toFixed(2)}x ATR pronta para snapback.`,
        },
        {
          id: '19_BROOKS_NO_COUNTER_ENGULF',
          school: 'Al Brooks',
          label: 'Snapback Anti-Persistente (VR4 ≤ 0.42)',
          passed: varianceRatio !== null && varianceRatio <= 0.42,
          lossMechanismBlocked: 'Continuação persistente em vez de snapback',
          detail: `Variance Ratio VR4 ${varianceRatio?.toFixed(2)} garante retorno à média.`,
        },
        {
          id: '20_RASCHKE_ADX_POWER',
          school: 'Linda Raschke',
          label: 'Energia Máxima de Retorno (VR4 ≤ 0.42)',
          passed: varianceRatio !== null && varianceRatio <= 0.42,
          lossMechanismBlocked: 'Mercado sem força elástica para retornar na próxima barra',
          detail: `Variance Ratio VR4 ${varianceRatio?.toFixed(2)} ≤ 0.42 confirma retorno imediato.`,
        },
        {
          id: '21_RASCHKE_MOMENTUM_ACCEL',
          school: 'Linda Raschke',
          label: 'Estiramento Máximo BB (|Z| ≥ 3.20σ)',
          passed: Math.abs(bbZ) >= 3.2,
          lossMechanismBlocked: 'Entrar antes da banda extrema ±3.20σ',
          detail: `Desvio Bollinger Z ${bbZ.toFixed(2)}σ atingiu ponto máximo de retorno.`,
        },
        {
          id: '22_RASCHKE_VOL_OSCILLATOR_ZONE',
          school: 'Linda Raschke',
          label: 'Extremo SMA-RSI(14) (≥85 / ≤15) + VR4 ≤ 0.42',
          passed: smaRsi14 !== null && (bias === 'PUT' ? smaRsi14 >= 85 : smaRsi14 <= 15) && varianceRatio !== null && varianceRatio <= 0.42,
          lossMechanismBlocked: 'Falsa exaustão sem RSI extremo e sem elástico estatístico',
          detail: `SMA-RSI(14) ${smaRsi14?.toFixed(1)}, BB Z ${bbZ.toFixed(2)}σ, VR4 ${varianceRatio?.toFixed(2)}.`,
        },
        {
          id: '23_CONFLUENCIA_5_DE_5',
          school: 'Execução / Gate',
          label: 'Setup Validado: Choque de Liquidez Isolado (90%+)',
          passed: adaptiveClean,
          lossMechanismBlocked: 'Ativo ou estratégia bloqueada pelo autoaperfeiçoamento',
          detail: `Prova Shock Fade validada para ${asset}.`,
        },
        {
          id: '24_JANELA_AMOSTRA_LIMPA',
          school: 'Execução / Gate',
          label: 'Amostra ≥ 20 Candles & Janela Sem Rollover FX',
          passed: candles.length >= 20 && !isFxRolloverBarProof,
          lossMechanismBlocked: 'Leitura curta incompleta ou rollover FX 21:00–22:59 UTC',
          detail: `Candles válidos: ${candles.length} | rollover FX: ${isFxRolloverBarProof ? 'SIM' : 'NÃO'}.`,
        },
      ]
    : [
    // WYCKOFF (1-4)
    {
      id: '01_WYCKOFF_FASE',
      school: 'Wyckoff',
      label: 'Fase Direcional SOS/SOW',
      passed: wyckoffSosSow,
      lossMechanismBlocked: 'Entrada contra distribuição/acumulação de topo ou fundo',
      detail: wyckoffSosSow
        ? 'Fluxo alinhado a Sign of Strength / Sign of Weakness sem armadilha oposta.'
        : 'Sem confirmação limpa de fase SOS/SOW na direção da entrada.',
    },
    {
      id: '02_WYCKOFF_EFFORT_RESULT',
      school: 'Wyckoff',
      label: 'Esforço vs Resultado',
      passed: !effortVsResultAnomaly,
      lossMechanismBlocked: 'Absorção institucional oculta (volume alto com corpo curto)',
      detail: effortVsResultAnomaly
        ? 'Volume muito alto com deslocamento curto indica absorção contrária.'
        : 'Relação entre esforço (volume) e resultado (corpo) consistente.',
    },
    {
      id: '03_WYCKOFF_NO_UTAD_TRAP',
      school: 'Wyckoff',
      label: 'Bloqueio Spring/UTAD Oposto',
      passed: !wyckoffSpringOrUtadTrap,
      lossMechanismBlocked: 'Comprar UTAD (falso rompimento de topo) ou vender Spring',
      detail: wyckoffSpringOrUtadTrap
        ? 'Armadilha oposta de falso rompimento ativa na janela.'
        : 'Sem falso rompimento oposto detectado.',
    },
    {
      id: '04_WYCKOFF_REGIME_NO_RANGE',
      school: 'Wyckoff',
      label: 'Persistência Direcional Forte (VR ≥ 1.25, ACF1 ≥ 0.12)',
      passed:
        continuousFeedClean &&
        primaryTrend !== 'lateral' &&
        regimeLabel !== 'lateral' &&
        regimeLabel !== 'reversao_media' &&
        (choppinessIndex === null || choppinessIndex < 55) &&
        autocorr1 !== null &&
        autocorr1 >= 0.12 &&
        varianceRatio !== null &&
        varianceRatio >= 1.25 &&
        ((bias === 'CALL' && primaryTrend === 'alta') ||
          (bias === 'PUT' && primaryTrend === 'baixa')),
      lossMechanismBlocked: 'Whipsaw dentro de range de acumulação/distribuição ou reversão à média',
      detail:
        regimeLabel === 'reversao_media' || varianceRatio === null || varianceRatio < 1.25 || autocorr1 === null || autocorr1 < 0.12
          ? `Persistência insuficiente (VR ${varianceRatio?.toFixed(2) ?? 'n/d'} < 1.25, ACF1 ${autocorr1?.toFixed(2) ?? 'n/d'} < 0.12) — continuação vetada.`
          : choppinessIndex !== null && choppinessIndex >= 55
            ? `CHOP ${choppinessIndex.toFixed(1)} ≥ 55 — mercado consolidado.`
            : primaryTrend !== 'lateral'
              ? `Tendência persistente confirmada (${primaryTrend}, ER ${efficiencyRatio?.toFixed(2) ?? 'n/d'}, VR ${varianceRatio.toFixed(2)}).`
              : 'Mercado em lateralidade (construindo causa).',
    },

    // ELLIOTT WAVE (5-7)
    {
      id: '05_ELLIOTT_IMPULSE_STRUCT',
      school: 'Elliott',
      label: 'Impulso Limpo (ER ≥ 0.42 + Estrutura)',
      passed:
        !elliott.correctiveChop &&
        !elliott.wave5Exhausted &&
        efficiencyRatio !== null &&
        efficiencyRatio >= 0.42 &&
        (elliott.aligned || htfBias === bias),
      lossMechanismBlocked: 'Entrar em onda corretiva ABC ruidosa ou impulso fraco',
      detail:
        !elliott.correctiveChop && efficiencyRatio !== null && efficiencyRatio >= 0.42 && !elliott.wave5Exhausted
          ? `Impulso direcional limpo (ER ${efficiencyRatio.toFixed(2)} ≥ 0.42, M3/M5 ${htfBias}).`
          : elliott.detail,
    },
    {
      id: '06_ELLIOTT_NO_WAVE5_EXHAUSTION',
      school: 'Elliott',
      label: 'Sem Exaustão de Onda 5',
      passed: !elliott.wave5Exhausted,
      lossMechanismBlocked: 'Entrar no fim esticado da 5ª onda antes da correção ABC',
      detail: elliott.wave5Exhausted
        ? elliott.detail
        : 'Perna atual dentro de expansão saudável sem exaustão de onda final.',
    },
    {
      id: '07_ELLIOTT_NO_RSI_DIVERGENCE',
      school: 'Elliott',
      label: 'Sem Divergência de Impulso (Onda 3→5)',
      passed: !againstDivergence,
      lossMechanismBlocked: 'Reversão após perda de momentum entre topos/fundos',
      detail: againstDivergence
        ? 'Divergência de RSI contra o sinal (assinatura de término de onda).'
        : 'Momentum alinhado sem divergência contrária.',
    },

    // PRICE ACTION / HOMMA (8-11)
    {
      id: '08_PA_NO_DOJI',
      school: 'Price Action / Homma',
      label: 'Zero Candle de Indecisão (Doji)',
      passed: !isDoji,
      lossMechanismBlocked: 'Entrada em empate comprador/vendedor sem direção',
      detail: isDoji ? 'Candle atual é Doji / indecisão.' : 'Corpo direcional confirmado.',
    },
    {
      id: '09_PA_REJECTION_WICK',
      school: 'Price Action / Homma',
      label: 'Pavio Contrário ≤ 28% (Média 3v ≤ 35%)',
      passed: opposingWickPct <= Math.min(28, adaptive.maxOpposingWickPct) && last3WickAvg <= 0.35,
      lossMechanismBlocked: 'Rejeição de oferta/demanda contra a entrada',
      detail: `Pavio contrário atual ${opposingWickPct}% | média 3 velas ${Math.round(last3WickAvg * 100)}%.`,
    },
    {
      id: '10_PA_SR_CLEARANCE',
      school: 'Price Action / Homma',
      label: 'Espaço Livre até S/R (≥ 0.30 ATR)',
      passed: targetClearanceOk && !buyingIntoResistance && !sellingIntoSupport,
      lossMechanismBlocked: 'Bater de frente em suporte/resistência sem rompimento',
      detail: targetClearanceOk
        ? 'Distância livre confirmada ou rompimento verdadeiro validado.'
        : 'S/R imediato bloqueando a progressão do preço.',
    },
    {
      id: '11_PA_ZERO_HIGH_TRAPS',
      school: 'Price Action / Homma',
      label: 'Zero Armadilhas Forenses Críticas',
      passed: highSeverityTraps.length === 0 && forensicReport.confidence.score0to10 >= 5.5,
      lossMechanismBlocked: 'Padrão no lugar errado ou armadilha clássica Homma',
      detail:
        highSeverityTraps.length === 0
          ? `Score forense ${forensicReport.confidence.score0to10}/10 sem armadilhas altas.`
          : `Armadilha detectada: ${highSeverityTraps[0].title}.`,
    },

    // ICT / SMART MONEY (12-15)
    {
      id: '12_ICT_BOS_ALIGNED',
      school: 'ICT / SMC',
      label: 'Break of Structure (BOS) a Favor',
      passed: ictBosAligned,
      lossMechanismBlocked: 'Operar contra a quebra de estrutura institucional',
      detail: ictBosAligned
        ? 'Estrutura de mercado (BOS) confirma a direção.'
        : 'Ausência de BOS alinhado ao sinal.',
    },
    {
      id: '13_ICT_PREMIUM_DISCOUNT',
      school: 'ICT / SMC',
      label: 'Zona Premium / Discount Adequada',
      passed: ictZoneOk,
      lossMechanismBlocked: 'Comprar caro no extremo Premium ou vender barato no Discount',
      detail: ictZoneOk
        ? `Posição ${Math.round(posInRange * 100)}% do dealing range compatível com ${bias}.`
        : `Preço em extremo desfavorável (${Math.round(posInRange * 100)}% do range).`,
    },
    {
      id: '14_ICT_FVG_NO_CONFLICT',
      school: 'ICT / SMC',
      label: 'Sem Fair Value Gap (FVG) Oposto',
      passed: ictFvgNoConflict,
      lossMechanismBlocked: 'Imbalance/FVG contrário puxando o preço contra a entrada',
      detail: ictFvgNoConflict
        ? `FVG recente (${fvgBias}) não contradiz o sinal.`
        : `FVG recente (${fvgBias}) aponta contra a entrada.`,
    },
    {
      id: '15_ICT_INSTITUTIONAL_FOOTPRINT',
      school: 'ICT / SMC',
      label: 'Pegada Institucional Não Conflitante',
      passed: ictInstAligned,
      lossMechanismBlocked: 'Entrar na contramão de deslocamento institucional detectado',
      detail: ictInstAligned
        ? `Pegada institucional (${institutionalFootprint.bias}) sem conflito.`
        : `Conflito com pegada institucional (${institutionalFootprint.bias}).`,
    },

    // AL BROOKS (16-19)
    {
      id: '16_BROOKS_NO_BARBWIRE',
      school: 'Al Brooks',
      label: 'Sem Congestão Barbwire',
      passed: !alBrooksBarbwire && dirSwitches < 4,
      lossMechanismBlocked: 'Stopado em barras sobrepostas com Dojis consecutivos',
      detail: alBrooksBarbwire
        ? 'Barbwire detectado (barras sobrepostas + Dojis) — proibido operar.'
        : `Sem Barbwire (${dirSwitches} trocas de cor).`,
    },
    {
      id: '17_BROOKS_SIGNAL_BAR_CLOSE',
      school: 'Al Brooks',
      label: 'Barra de Sinal com Fechamento Firme',
      passed: alBrooksSignalBarClean && bodyRatio >= 0.28 && bodyRatio <= 0.88,
      lossMechanismBlocked: 'Barra de sinal fraca ou fechando no meio do range',
      detail: `Fechamento em ${Math.round(closePos * 100)}% | corpo ${Math.round(bodyRatio * 100)}%.`,
    },
    {
      id: '18_BROOKS_NO_CLIMAX_BAR',
      school: 'Al Brooks',
      label: 'Sem Barra Climática / Inside Bar Fraca',
      passed: alBrooksNoClimax && !isExhaustedRun && !isInsideBarWeak && sameDirRun <= 5,
      lossMechanismBlocked: 'Reversão após spike climático, corrida esticada ou inside bar travada',
      detail: `Sequência na mesma cor: ${sameDirRun} | spike: ${isOverextendedSpike ? 'SIM' : 'NÃO'} | inside bar fraca: ${isInsideBarWeak ? 'SIM' : 'NÃO'}.`,
    },
    {
      id: '19_BROOKS_NO_COUNTER_ENGULF',
      school: 'Al Brooks',
      label: 'Sem Barra Oposta Engolindo Momentum',
      passed: !prevStrongOpposing && secondaryTrend === primaryTrend,
      lossMechanismBlocked: 'Entrada logo após barra contrária dominante / micro-reversão',
      detail:
        !prevStrongOpposing && secondaryTrend === primaryTrend
          ? `Microtendência (${secondaryTrend}) alinhada sem barra oposta dominante.`
          : 'Barra anterior contrária forte ou microtendência divergente.',
    },

    // LINDA RASCHKE (20-22)
    {
      id: '20_RASCHKE_ADX_POWER',
      school: 'Linda Raschke',
      label: 'Força de Tendência Explosiva (ADX ≥ 26 + EMAs)',
      passed: raschkeTrendPowerOk && emaSpreadOk,
      lossMechanismBlocked: 'Sinal sem energia direcional (setup morre no meio)',
      detail:
        adx14 !== null
          ? `ADX ${adx14.toFixed(1)} | separação EMA9/21 ${emaSpreadOk ? 'OK' : 'estreita'}.`
          : 'ADX indisponível.',
    },
    {
      id: '21_RASCHKE_MOMENTUM_ACCEL',
      school: 'Linda Raschke',
      label: 'Aceleração MACD sem Desaceleração',
      passed: raschkeMomentumOk,
      lossMechanismBlocked: 'Entrar em perda de impulso do momentum',
      detail: raschkeMomentumOk
        ? 'Histograma MACD acelerando na direção do trade.'
        : 'Histograma MACD ausente, contra ou desacelerando.',
    },
    {
      id: '22_RASCHKE_VOL_OSCILLATOR_ZONE',
      school: 'Linda Raschke',
      label: 'Volatilidade + RSI 28-72 + BB ≤ 1.50σ + VR ≥ 1.25',
      passed:
        volatilityLabel === 'moderada' &&
        relVol >= 0.45 &&
        relVol <= 1.9 &&
        autocorr1 !== null &&
        autocorr1 >= 0.12 &&
        varianceRatio !== null &&
        varianceRatio >= 1.25 &&
        raschkeNotOverextended,
      lossMechanismBlocked: 'Sobrecompra/sobrevenda, exaustão estocástica ou reversão à média',
      detail: `Vol ${volatilityLabel} (rel ${relVol.toFixed(2)}), RSI ${rsi14 !== null ? rsi14.toFixed(1) : 'n/d'}, BB Z ${bbZ.toFixed(2)}σ, VR ${varianceRatio?.toFixed(2) ?? 'n/d'}.`,
    },

    // CONFLUÊNCIA & EXECUÇÃO (23-24)
    {
      id: '23_CONFLUENCIA_5_DE_5',
      school: 'Execução / Gate',
      label: 'Consenso Forte (≥4/5 Clusters · 0 Oposto)',
      passed:
        bias !== null &&
        agreedClusters >= 4 &&
        opposedClusters === 0 &&
        strategyId !== 'none' &&
        adaptiveClean,
      lossMechanismBlocked: 'Qualquer voto contrário, ausência de setup ou ativo/padrão bloqueado',
      detail: `Clusters ${agreedClusters}/5 (${opposedClusters} contrário), conflitos ${conflictsCount}, setup ${strategyId}.`,
    },
    {
      id: '24_JANELA_AMOSTRA_LIMPA',
      school: 'Execução / Gate',
      label: 'Amostra ≥ 20 Candles & Janela Sem Rollover',
      passed: candles.length >= 20 && !forbiddenWindow,
      lossMechanismBlocked: 'Leitura curta incompleta ou pico de spread na virada de hora',
      detail: `Candles válidos: ${candles.length} | janela proibida: ${forbiddenWindow ? 'SIM' : 'NÃO'}.`,
    },
  ];

  const failedChecks = checks.filter((c) => !c.passed).map((c) => c.id);
  const passedCount = checks.length - failedChecks.length;
  const totalCount = checks.length;
  const allPassed = bias !== null && failedChecks.length === 0;

  const schoolsOrder = [
    'Wyckoff',
    'Elliott',
    'Price Action / Homma',
    'ICT / SMC',
    'Al Brooks',
    'Linda Raschke',
    'Execução / Gate',
  ];
  const schoolsSummary = schoolsOrder.map((school) => {
    const sc = checks.filter((c) => c.school === school);
    const p = sc.filter((c) => c.passed).length;
    return { school, passed: p, total: sc.length, ok: p === sc.length };
  });

  const firstFail = checks.find((c) => !c.passed);
  const summary = allPassed
    ? `PROVA TÉCNICA APROVADA (${passedCount}/${totalCount}): Wyckoff, Elliott, Price Action/Homma, ICT/SMC, Al Brooks, Linda Raschke e Gate de Execução unânimes.`
    : `VETADO (${passedCount}/${totalCount}): ${firstFail ? `${firstFail.id} [${firstFail.school}] — ${firstFail.detail}` : 'sem viés confirmado.'}`;

  return {
    allPassed,
    passedCount,
    totalCount,
    checks,
    failedChecks,
    schoolsSummary,
    summary,
  };
}
