import type {
  Candle,
  Timeframe,
  VisionEvidenceCluster,
  VisionFactorEvaluation,
  VisionForensicLevel,
  VisionForensicReport,
  VisionForensicTrap,
  VisionHommaCandle,
  VisionPlatformSource,
  VisionSanpatsuCheck,
  VisionSignalType,
  VisionThreeCandleCheck,
} from '../../src/types/loxus.ts';

function fmtPrice(value: number, calibrated: boolean): string {
  if (!calibrated || !Number.isFinite(value)) return 'NÃO VISÍVEL';
  if (Math.abs(value) < 10) return value.toFixed(5);
  if (Math.abs(value) < 1000) return value.toFixed(3);
  return value.toFixed(2);
}

function fmtRelativePct(value: number, minVal: number, maxVal: number): string {
  const span = Math.max(maxVal - minVal, 1e-6);
  const pct = Math.max(0, Math.min(100, Math.round(((value - minVal) / span) * 100)));
  return `${pct}% da faixa visível`;
}

function findMultiTouchLevels(
  candles: Candle[],
  side: 'support' | 'resistance',
  calibrated: boolean,
  minVal: number,
  maxVal: number
): VisionForensicLevel[] {
  if (candles.length < 6) return [];
  const totalSpan = Math.max(maxVal - minVal, 1e-6);
  const tolerance = totalSpan * 0.032;

  const pivots: number[] = [];
  for (let i = 1; i < candles.length - 1; i++) {
    if (side === 'support') {
      if (candles[i].low <= candles[i - 1].low && candles[i].low <= candles[i + 1].low) {
        pivots.push(candles[i].low);
      }
    } else {
      if (candles[i].high >= candles[i - 1].high && candles[i].high >= candles[i + 1].high) {
        pivots.push(candles[i].high);
      }
    }
  }

  // Fallback: also count raw wick touches near extreme zones if fewer than 2 swing pivots
  if (pivots.length < 2) {
    const refLevel =
      side === 'support'
        ? Math.min(...candles.map((c) => c.low))
        : Math.max(...candles.map((c) => c.high));
    const hits = candles.filter((c) =>
      side === 'support'
        ? Math.abs(c.low - refLevel) <= tolerance
        : Math.abs(c.high - refLevel) <= tolerance
    ).length;
    if (hits >= 2) {
      return [
        {
          label: calibrated
            ? fmtPrice(refLevel, true)
            : `${side === 'support' ? 'Suporte' : 'Resistência'} em ${fmtRelativePct(refLevel, minVal, maxVal)} (preço numérico NÃO VISÍVEL)`,
          touches: hits,
          strength: hits >= 3 ? 'forte' : 'moderada',
        },
      ];
    }
    return [];
  }

  const clusters: Array<{ sum: number; count: number }> = [];
  for (const p of pivots) {
    const match = clusters.find((cl) => Math.abs(cl.sum / cl.count - p) <= tolerance);
    if (match) {
      match.sum += p;
      match.count += 1;
    } else {
      clusters.push({ sum: p, count: 1 });
    }
  }

  // Strict discipline: ONLY levels where price reacted MORE than once (touches >= 2)
  const valid = clusters
    .filter((cl) => cl.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  return valid.map((cl) => {
    const level = cl.sum / cl.count;
    return {
      label: calibrated
        ? fmtPrice(level, true)
        : `${fmtRelativePct(level, minVal, maxVal)} (preço numérico NÃO VISÍVEL)`,
      touches: cl.count,
      strength: cl.count >= 3 ? 'forte' : 'moderada',
    };
  });
}

function detectStructure(candles: Candle[]): {
  structure: 'topos_e_fundos_ascendentes' | 'topos_e_fundos_descendentes' | 'range';
  structureLabel: string;
  lastSwingHigh: number;
  lastSwingLow: number;
} {
  const highPts: number[] = [];
  const lowPts: number[] = [];
  for (let i = 1; i < candles.length - 1; i++) {
    if (candles[i].high >= candles[i - 1].high && candles[i].high >= candles[i + 1].high) {
      highPts.push(candles[i].high);
    }
    if (candles[i].low <= candles[i - 1].low && candles[i].low <= candles[i + 1].low) {
      lowPts.push(candles[i].low);
    }
  }

  const half = Math.max(2, Math.floor(candles.length / 2));
  const firstHalf = candles.slice(0, half);
  const secondHalf = candles.slice(-half);

  const fHigh = Math.max(...firstHalf.map((c) => c.high));
  const sHigh = Math.max(...secondHalf.map((c) => c.high));
  const fLow = Math.min(...firstHalf.map((c) => c.low));
  const sLow = Math.min(...secondHalf.map((c) => c.low));

  const lastSwingHigh = highPts.length > 0 ? highPts[highPts.length - 1] : sHigh;
  const lastSwingLow = lowPts.length > 0 ? lowPts[lowPts.length - 1] : sLow;

  const higherHighs =
    highPts.length >= 2 ? highPts[highPts.length - 1] > highPts[highPts.length - 2] : sHigh > fHigh;
  const higherLows =
    lowPts.length >= 2 ? lowPts[lowPts.length - 1] > lowPts[lowPts.length - 2] : sLow > fLow;
  const lowerHighs =
    highPts.length >= 2 ? highPts[highPts.length - 1] < highPts[highPts.length - 2] : sHigh < fHigh;
  const lowerLows =
    lowPts.length >= 2 ? lowPts[lowPts.length - 1] < lowPts[lowPts.length - 2] : sLow < fLow;

  if (higherHighs && higherLows) {
    return {
      structure: 'topos_e_fundos_ascendentes',
      structureLabel: 'Topos e fundos ascendentes (estrutura compradora)',
      lastSwingHigh,
      lastSwingLow,
    };
  }
  if (lowerHighs && lowerLows) {
    return {
      structure: 'topos_e_fundos_descendentes',
      structureLabel: 'Topos e fundos descendentes (estrutura vendedora)',
      lastSwingHigh,
      lastSwingLow,
    };
  }
  return {
    structure: 'range',
    structureLabel: 'Range / lateralidade (sem progressão limpa de topos e fundos)',
    lastSwingHigh,
    lastSwingLow,
  };
}

function classifyHommaCandle(c: Candle, index: number, total: number): VisionHommaCandle {
  const rng = Math.max(c.high - c.low, 1e-6);
  const body = Math.abs(c.close - c.open);
  const upperWick = Math.max(0, c.high - Math.max(c.open, c.close));
  const lowerWick = Math.max(0, Math.min(c.open, c.close) - c.low);

  const bodyPct = Math.round((body / rng) * 100);
  const upperWickPct = Math.round((upperWick / rng) * 100);
  const lowerWickPct = Math.round((lowerWick / rng) * 100);

  const direction: 'alta' | 'baixa' | 'neutro' =
    bodyPct < 10 ? 'neutro' : c.close > c.open ? 'alta' : 'baixa';

  const offset = total - 1 - index;
  const relativeLabel = offset === 0 ? 'Vela atual' : `Vela -${offset}`;

  let category: 'INDECISÃO' | 'REJEIÇÃO' | 'IGNIÇÃO' = 'INDECISÃO';
  let story = '';

  const hasLongLower = lowerWick >= body * 1.75 && lowerWickPct >= 45;
  const hasLongUpper = upperWick >= body * 1.75 && upperWickPct >= 45;

  if (bodyPct >= 58 && upperWickPct <= 28 && lowerWickPct <= 28) {
    category = 'IGNIÇÃO';
    story =
      direction === 'alta'
        ? `Compradores dominaram do início ao fim (corpo ${bodyPct}%), empurrando o preço para cima com pouca resistência.`
        : `Vendedores dominaram completamente (corpo ${bodyPct}%), pressionando o preço para baixo com pouca defesa.`;
  } else if ((hasLongLower && !hasLongUpper) || (hasLongUpper && !hasLongLower)) {
    category = 'REJEIÇÃO';
    if (hasLongLower) {
      story = `O preço tentou cair e foi fortemente rejeitado (sombra inferior ${lowerWickPct}%) — defesa compradora ativa.`;
    } else {
      story = `O preço tentou subir e foi fortemente rejeitado (sombra superior ${upperWickPct}%) — oferta vendedora defendeu o topo.`;
    }
  } else if (bodyPct <= 30 || (upperWickPct >= 25 && lowerWickPct >= 25)) {
    category = 'INDECISÃO';
    story = `Corpo pequeno (${bodyPct}%) com sombras dos dois lados — empate entre compradores e vendedores.`;
  } else {
    category = bodyPct >= 48 ? 'IGNIÇÃO' : 'INDECISÃO';
    story =
      category === 'IGNIÇÃO'
        ? `Vela de ${direction} com domínio parcial (corpo ${bodyPct}%), mantendo pressão direcional.`
        : `Vela mista de ${direction} (corpo ${bodyPct}%, pavios sup ${upperWickPct}% / inf ${lowerWickPct}%) sem convicção total.`;
  }

  return {
    index,
    relativeLabel,
    direction,
    category,
    bodyPct,
    upperWickPct,
    lowerWickPct,
    story,
  };
}

function isStrongBody(c: Candle): boolean {
  const rng = Math.max(c.high - c.low, 1e-6);
  return Math.abs(c.close - c.open) / rng >= 0.5;
}

function isSmallIndecision(c: Candle): boolean {
  const rng = Math.max(c.high - c.low, 1e-6);
  return Math.abs(c.close - c.open) / rng <= 0.34;
}

function opensInsidePrevBody(cur: Candle, prev: Candle): boolean {
  const lo = Math.min(prev.open, prev.close);
  const hi = Math.max(prev.open, prev.close);
  const tol = Math.abs(prev.high - prev.low) * 0.12;
  return cur.open >= lo - tol && cur.open <= hi + tol;
}

function detectThreeCandlePatterns(
  candles: Candle[],
  primaryTrend: 'alta' | 'baixa' | 'lateral',
  nearSupport: boolean,
  nearResistance: boolean
): VisionThreeCandleCheck[] {
  const n = candles.length;
  const c1 = candles[n - 3];
  const c2 = candles[n - 2];
  const c3 = candles[n - 1];

  // 1) Três Soldados Brancos
  const soldStrict =
    c1.close > c1.open &&
    c2.close > c2.open &&
    c3.close > c3.open &&
    isStrongBody(c1) &&
    isStrongBody(c2) &&
    isStrongBody(c3) &&
    opensInsidePrevBody(c2, c1) &&
    opensInsidePrevBody(c3, c2) &&
    c2.close > c1.close &&
    c3.close > c2.close;
  const soldPartial =
    c2.close > c2.open && c3.close > c3.open && c3.close > c2.close && isStrongBody(c3) && !soldStrict;

  const threeWhiteSoldiers: VisionThreeCandleCheck = soldStrict
    ? {
        name: 'Três Soldados Brancos',
        status: 'completo',
        contextValid: primaryTrend !== 'alta' || nearSupport || c3.close > c1.high,
        detail:
          '3 velas de alta fortes consecutivas, abrindo dentro do corpo anterior e fechando em novas máximas.',
      }
    : soldPartial
      ? {
          name: 'Três Soldados Brancos',
          status: 'incompleto',
          contextValid: false,
          detail: 'Apenas 2 velas compradoras ascendentes visíveis — falta a 3ª confirmação de ignição.',
        }
      : {
          name: 'Três Soldados Brancos',
          status: 'ausente',
          contextValid: false,
          detail: 'Não identificado nas últimas 3 velas fechadas.',
        };

  // 2) Três Corvos Pretos
  const crowStrict =
    c1.close < c1.open &&
    c2.close < c2.open &&
    c3.close < c3.open &&
    isStrongBody(c1) &&
    isStrongBody(c2) &&
    isStrongBody(c3) &&
    opensInsidePrevBody(c2, c1) &&
    opensInsidePrevBody(c3, c2) &&
    c2.close < c1.close &&
    c3.close < c2.close;
  const crowPartial =
    c2.close < c2.open && c3.close < c3.open && c3.close < c2.close && isStrongBody(c3) && !crowStrict;

  const threeBlackCrows: VisionThreeCandleCheck = crowStrict
    ? {
        name: 'Três Corvos Pretos',
        status: 'completo',
        contextValid: primaryTrend !== 'baixa' || nearResistance || c3.close < c1.low,
        detail:
          '3 velas de baixa fortes consecutivas, abrindo dentro do corpo anterior e fechando em novas mínimas.',
      }
    : crowPartial
      ? {
          name: 'Três Corvos Pretos',
          status: 'incompleto',
          contextValid: false,
          detail: 'Apenas 2 velas vendedoras descendentes visíveis — falta a 3ª confirmação de ignição.',
        }
      : {
          name: 'Três Corvos Pretos',
          status: 'ausente',
          contextValid: false,
          detail: 'Não identificado nas últimas 3 velas fechadas.',
        };

  // 3) Estrela da Manhã
  const c1Mid = (c1.open + c1.close) / 2;
  const morningStrict =
    c1.close < c1.open &&
    isStrongBody(c1) &&
    isSmallIndecision(c2) &&
    c3.close > c3.open &&
    isStrongBody(c3) &&
    c3.close >= c1Mid;
  const morningPartial =
    c2.close < c2.open && isStrongBody(c2) && isSmallIndecision(c3);

  const morningStar: VisionThreeCandleCheck = morningStrict
    ? {
        name: 'Estrela da Manhã',
        status: 'completo',
        contextValid: primaryTrend === 'baixa' || nearSupport,
        detail:
          primaryTrend === 'baixa' || nearSupport
            ? 'Vela longa de baixa → indecisão → vela longa de alta fechando dentro da 1ª em zona favorável.'
            : 'Formação presente, mas fora de fundo/suporte — perde relevância contextual.',
      }
    : morningPartial
      ? {
          name: 'Estrela da Manhã',
          status: 'incompleto',
          contextValid: false,
          detail:
            'Queda forte seguida de indecisão — falta a 3ª vela longa de alta para confirmar reversão.',
        }
      : {
          name: 'Estrela da Manhã',
          status: 'ausente',
          contextValid: false,
          detail: 'Não identificada nas últimas 3 velas.',
        };

  // 4) Estrela da Noite
  const eveningStrict =
    c1.close > c1.open &&
    isStrongBody(c1) &&
    isSmallIndecision(c2) &&
    c3.close < c3.open &&
    isStrongBody(c3) &&
    c3.close <= c1Mid;
  const eveningPartial =
    c2.close > c2.open && isStrongBody(c2) && isSmallIndecision(c3);

  const eveningStar: VisionThreeCandleCheck = eveningStrict
    ? {
        name: 'Estrela da Noite',
        status: 'completo',
        contextValid: primaryTrend === 'alta' || nearResistance,
        detail:
          primaryTrend === 'alta' || nearResistance
            ? 'Vela longa de alta → indecisão → vela longa de baixa fechando dentro da 1ª em zona de topo/resistência.'
            : 'Formação presente, mas fora de topo/resistência — perde relevância contextual.',
      }
    : eveningPartial
      ? {
          name: 'Estrela da Noite',
          status: 'incompleto',
          contextValid: false,
          detail:
            'Alta forte seguida de indecisão — falta a 3ª vela longa de baixa para confirmar reversão.',
        }
      : {
          name: 'Estrela da Noite',
          status: 'ausente',
          contextValid: false,
          detail: 'Não identificada nas últimas 3 velas.',
        };

  return [threeWhiteSoldiers, threeBlackCrows, morningStar, eveningStar];
}

function detectSanpatsuMethods(candles: Candle[]): {
  bullish: VisionSanpatsuCheck;
  bearish: VisionSanpatsuCheck;
} {
  const defaultBull: VisionSanpatsuCheck = {
    name: 'Três Métodos de Alta (Sanpatsu)',
    detected: false,
    status: 'ausente',
    detail: 'Não identificado na sequência recente (requer ignição alta → correção contida → nova ignição rompendo topo).',
  };
  const defaultBear: VisionSanpatsuCheck = {
    name: 'Três Métodos de Baixa (Sanban)',
    detected: false,
    status: 'ausente',
    detail: 'Não identificado na sequência recente (requer ignição baixa → repique contido → nova ignição rompendo fundo).',
  };

  if (candles.length < 5) return { bullish: defaultBull, bearish: defaultBear };

  // Check 5-candle window (classic Rising/Falling Three Methods)
  const w = candles.slice(-5);
  const first = w[0];
  const mid = w.slice(1, 4);
  const last = w[4];
  const firstRange = Math.max(first.high - first.low, 1e-6);

  const bullImpulse = first.close > first.open && isStrongBody(first);
  const bullPullbackContained =
    mid.every((m) => m.high <= first.high + firstRange * 0.15 && m.low >= first.low) &&
    mid.some((m) => m.close <= m.open);
  const bullBreak = last.close > last.open && last.close > first.high && isStrongBody(last);

  const bullish: VisionSanpatsuCheck =
    bullImpulse && bullPullbackContained && bullBreak
      ? {
          name: 'Três Métodos de Alta (Sanpatsu)',
          detected: true,
          status: 'completo',
          detail:
            'Ignição forte de alta → 3 velas de correção lateral contidas na faixa da 1ª → nova ignição rompendo a máxima.',
        }
      : bullImpulse && bullPullbackContained && last.close >= first.open
        ? {
            name: 'Três Métodos de Alta (Sanpatsu)',
            detected: false,
            status: 'em_formacao',
            detail:
              'Correção contida dentro da vela de ignição de alta — aguardar fechamento forte acima da máxima da 1ª vela.',
          }
        : defaultBull;

  const bearImpulse = first.close < first.open && isStrongBody(first);
  const bearPullbackContained =
    mid.every((m) => m.low >= first.low - firstRange * 0.15 && m.high <= first.high) &&
    mid.some((m) => m.close >= m.open);
  const bearBreak = last.close < last.open && last.close < first.low && isStrongBody(last);

  const bearish: VisionSanpatsuCheck =
    bearImpulse && bearPullbackContained && bearBreak
      ? {
          name: 'Três Métodos de Baixa (Sanban)',
          detected: true,
          status: 'completo',
          detail:
            'Ignição forte de baixa → 3 velas de repique contidas na faixa da 1ª → nova ignição rompendo a mínima.',
        }
      : bearImpulse && bearPullbackContained && last.close <= first.open
        ? {
            name: 'Três Métodos de Baixa (Sanban)',
            detected: false,
            status: 'em_formacao',
            detail:
              'Recuperação lateral contida dentro da vela de ignição de baixa — aguardar fechamento forte abaixo da mínima da 1ª vela.',
          }
        : defaultBear;

  return { bullish, bearish };
}

export function buildForensicVisionReport(params: {
  candles: Candle[];
  asset: string;
  timeframe: Timeframe;
  platformSource: VisionPlatformSource;
  priceScaleCalibrated: boolean;
  visibleOverlaysDetected?: string[];
  primaryTrend: 'alta' | 'baixa' | 'lateral';
  signal: VisionSignalType;
  factors18: VisionFactorEvaluation[];
  evidenceClusters: VisionEvidenceCluster[];
  support: number;
  resistance: number;
  nearSupport: boolean;
  nearResistance: boolean;
  falseBreakSupport: boolean;
  falseBreakResistance: boolean;
  bullishPinBar: boolean;
  bearishPinBar: boolean;
  isDoji: boolean;
  volatilityLabel: 'baixa' | 'moderada' | 'alta';
  rsi14: number | null;
  macdAvailable: boolean;
  bbAvailable: boolean;
  emaAvailable: boolean;
}): VisionForensicReport {
  const {
    candles,
    asset,
    timeframe,
    priceScaleCalibrated,
    visibleOverlaysDetected,
    primaryTrend,
    signal,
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
    macdAvailable,
    bbAvailable,
    emaAvailable,
  } = params;

  const minVal = Math.min(...candles.map((c) => c.low));
  const maxVal = Math.max(...candles.map((c) => c.high));
  const last = candles[candles.length - 1];
  const hasRealVolume = candles.some((c) => typeof c.volume === 'number' && c.volume > 0);

  const { structure, structureLabel, lastSwingHigh, lastSwingLow } = detectStructure(candles);
  const supportLevels = findMultiTouchLevels(candles, 'support', priceScaleCalibrated, minVal, maxVal);
  const resistanceLevels = findMultiTouchLevels(candles, 'resistance', priceScaleCalibrated, minVal, maxVal);

  const trendInvalidationLabel =
    primaryTrend === 'alta'
      ? priceScaleCalibrated
        ? `Fechamento abaixo do fundo estrutural em ${fmtPrice(lastSwingLow, true)}`
        : `Perda do último fundo estrutural (${fmtRelativePct(lastSwingLow, minVal, maxVal)} · preço numérico NÃO VISÍVEL)`
      : primaryTrend === 'baixa'
        ? priceScaleCalibrated
          ? `Fechamento acima do topo estrutural em ${fmtPrice(lastSwingHigh, true)}`
          : `Rompimento do último topo estrutural (${fmtRelativePct(lastSwingHigh, minVal, maxVal)} · preço numérico NÃO VISÍVEL)`
        : priceScaleCalibrated
          ? `Rompimento consistente acima de ${fmtPrice(resistance, true)} ou abaixo de ${fmtPrice(support, true)}`
          : 'Saída confirmada com fechamento fora do range visível (preço numérico NÃO VISÍVEL)';

  const indicatorsList: string[] = [];
  if (priceScaleCalibrated) {
    if (emaAvailable) indicatorsList.push('EMAs (9/21)');
    if (rsi14 !== null) indicatorsList.push(`RSI(${rsi14.toFixed(1)})`);
    if (macdAvailable) indicatorsList.push('MACD(12/26/9)');
    if (bbAvailable) indicatorsList.push('Bollinger(20/2)');
  } else if (visibleOverlaysDetected && visibleOverlaysDetected.length > 0) {
    indicatorsList.push(...visibleOverlaysDetected);
  }
  const indicatorsVisibleLabel =
    indicatorsList.length > 0
      ? indicatorsList.join(' · ')
      : 'NÃO VISÍVEL (nenhum indicador plotado detectado na imagem)';

  // Munehisa Homma classification on up to last 8 visible candles
  const tail8 = candles.slice(-8);
  const hommaCandles = tail8.map((c, i) => classifyHommaCandle(c, i, tail8.length));
  const ignCount = hommaCandles.filter((c) => c.category === 'IGNIÇÃO').length;
  const rejCount = hommaCandles.filter((c) => c.category === 'REJEIÇÃO').length;
  const indCount = hommaCandles.filter((c) => c.category === 'INDECISÃO').length;
  const lastHomma = hommaCandles[hommaCandles.length - 1];
  const hommaSummary = `Nas últimas ${hommaCandles.length} velas: ${ignCount} de ignição, ${rejCount} de rejeição e ${indCount} de indecisão. Leitura atual (${lastHomma.relativeLabel}): ${lastHomma.category} — ${lastHomma.story}`;

  const threeCandlePatterns = detectThreeCandlePatterns(
    candles,
    primaryTrend,
    nearSupport,
    nearResistance
  );
  const threeMethods = detectSanpatsuMethods(candles);

  // Confluence counting across independent clusters + factors
  const bullishCount = factors18.filter((f) => f.bias === 'CALL').length;
  const bearishCount = factors18.filter((f) => f.bias === 'PUT').length;
  const dominant = bullishCount >= bearishCount ? 'CALL' : 'PUT';
  const contradictingCount = dominant === 'CALL' ? bearishCount : bullishCount;
  const bullClusters = evidenceClusters.filter((c) => c.bias === 'CALL').length;
  const bearClusters = evidenceClusters.filter((c) => c.bias === 'PUT').length;
  const confluenceSummary =
    bullishCount === bearishCount
      ? `Empate técnico: ${bullishCount} fatores de alta, ${bearishCount} de baixa (${Math.max(bullClusters, bearClusters)}/5 clusters). Sem vantagem operacional.`
      : `${bullishCount} fatores de alta vs ${bearishCount} de baixa (${contradictingCount} contradizendo a direção dominante ${dominant}). Clusters alinhados: ${dominant === 'CALL' ? bullClusters : bearClusters}/5.`;

  // As Armadilhas Comuns (MOST IMPORTANT)
  const traps: VisionForensicTrap[] = [];

  if (bullishPinBar && !nearSupport) {
    traps.push({
      type: 'lugar_errado',
      title: 'Padrão no lugar errado (Martelo fora de suporte)',
      severity: primaryTrend === 'alta' ? 'media' : 'alta',
      detail:
        'Sombra inferior longa visível, mas longe de suporte com múltiplos toques — requer confirmação da tendência para evitar pausa falsa.',
    });
  }
  if (bearishPinBar && !nearResistance) {
    traps.push({
      type: 'lugar_errado',
      title: 'Padrão no lugar errado (Estrela Cadente fora de resistência)',
      severity: primaryTrend === 'baixa' ? 'media' : 'alta',
      detail:
        'Sombra superior longa visível longe de resistência confirmada — requer confirmação da tendência para evitar pausa falsa.',
    });
  }

  for (const p of threeCandlePatterns) {
    if (p.status === 'incompleto') {
      traps.push({
        type: 'incompleto',
        title: `Padrão incompleto (${p.name})`,
        severity: 'media',
        detail: p.detail,
      });
    }
  }
  if (threeMethods.bullish.status === 'em_formacao') {
    traps.push({
      type: 'incompleto',
      title: 'Sanpatsu de Alta em formação',
      severity: 'media',
      detail: threeMethods.bullish.detail,
    });
  }
  if (threeMethods.bearish.status === 'em_formacao') {
    traps.push({
      type: 'incompleto',
      title: 'Sanban de Baixa em formação',
      severity: 'media',
      detail: threeMethods.bearish.detail,
    });
  }

  if (falseBreakSupport) {
    traps.push({
      type: 'falso_rompimento',
      title: 'Falso rompimento de suporte (armadilha de liquidez)',
      severity: 'alta',
      detail:
        'O preço perfurou o fundo visível e fechou novamente acima — quem vendeu no rompimento ficou preso na armadilha.',
    });
  }
  if (falseBreakResistance) {
    traps.push({
      type: 'falso_rompimento',
      title: 'Falso rompimento de resistência (armadilha de liquidez)',
      severity: 'alta',
      detail:
        'O preço violou o topo visível e voltou para dentro — risco alto de reversão contra compradores tardios.',
    });
  }

  if (
    (bullishPinBar && primaryTrend === 'baixa' && structure === 'topos_e_fundos_descendentes') ||
    (bearishPinBar && primaryTrend === 'alta' && structure === 'topos_e_fundos_ascendentes')
  ) {
    traps.push({
      type: 'contra_estrutura',
      title: 'Padrão menor contra a estrutura maior',
      severity: 'alta',
      detail:
        'Vela de rejeição tentando reverter sozinha contra uma estrutura principal clara de topos/fundos.',
    });
  }

  if (isDoji || lastHomma.category === 'INDECISÃO') {
    traps.push({
      type: 'indecisao_confundida',
      title: 'Vela de indecisão ≠ reversão confirmada',
      severity: 'alta',
      detail:
        'A vela atual mostra empate entre compradores e vendedores. NÃO opere reversão até surgir uma vela de ignição confirmando a direção.',
    });
  }

  // Scenarios (zero hallucination: exact levels when calibrated, relative zones when image-only)
  const bullTrigger = priceScaleCalibrated
    ? `Fechamento acima de ${fmtPrice(Math.max(last.high, lastSwingHigh), true)} com vela de ignição compradora.`
    : 'Fechamento de vela de ignição acima da máxima atual e da resistência visível (escala numérica NÃO VISÍVEL).';
  const bullInvalidation = priceScaleCalibrated
    ? `Abaixo de ${fmtPrice(Math.min(last.low, support), true)}.`
    : 'Abaixo do suporte/fundo visível recente (preço numérico NÃO VISÍVEL).';
  const bullTarget = priceScaleCalibrated
    ? `Próxima resistência em ${fmtPrice(Math.max(resistance, maxVal), true)}.`
    : 'Topo / resistência mais próxima visível no gráfico (preço numérico NÃO VISÍVEL).';

  const bearTrigger = priceScaleCalibrated
    ? `Fechamento abaixo de ${fmtPrice(Math.min(last.low, lastSwingLow), true)} com vela de ignição vendedora.`
    : 'Fechamento de vela de ignição abaixo da mínima atual e do suporte visível (escala numérica NÃO VISÍVEL).';
  const bearInvalidation = priceScaleCalibrated
    ? `Acima de ${fmtPrice(Math.max(last.high, resistance), true)}.`
    : 'Acima da resistência/topo visível recente (preço numérico NÃO VISÍVEL).';
  const bearTarget = priceScaleCalibrated
    ? `Próximo suporte em ${fmtPrice(Math.min(support, minVal), true)}.`
    : 'Fundo / suporte mais próximo visível no gráfico (preço numérico NÃO VISÍVEL).';

  const conclusion: 'OPERAR_CALL' | 'OPERAR_PUT' | 'NAO_OPERAR' =
    signal === 'CALL' ? 'OPERAR_CALL' : signal === 'PUT' ? 'OPERAR_PUT' : 'NAO_OPERAR';
  const conclusionLabel =
    conclusion === 'OPERAR_CALL'
      ? 'CALL — confirmação forte com confluência'
      : conclusion === 'OPERAR_PUT'
        ? 'PUT — confirmação forte com confluência'
        : 'NÃO OPERAR — aguardar confirmação';

  // Disciplined 0-10 confidence score
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  const maxCluster = Math.max(bullClusters, bearClusters);
  let score = 2.0;

  if (maxCluster >= 4 && contradictingCount <= 2) {
    score += 3.5;
    strengths.push(`${maxCluster}/5 clusters independentes alinhados.`);
  } else if (maxCluster >= 3) {
    score += 1.8;
    strengths.push(`${maxCluster}/5 clusters apontam na mesma direção.`);
  } else {
    weaknesses.push(`Baixa confluência (${maxCluster}/5 clusters alinhados).`);
  }

  if (lastHomma.category === 'IGNIÇÃO') {
    score += 1.3;
    strengths.push(`Vela atual de ignição (${lastHomma.bodyPct}% corpo).`);
  } else if (lastHomma.category === 'INDECISÃO') {
    score -= 1.2;
    weaknesses.push('Vela atual de indecisão (sem domínio claro).');
  }

  const valid3 = threeCandlePatterns.filter((p) => p.status === 'completo' && p.contextValid);
  if (valid3.length > 0) {
    score += 1.2;
    strengths.push(`Padrão de 3 velas completo no contexto: ${valid3.map((v) => v.name).join(', ')}.`);
  }
  if (threeMethods.bullish.detected || threeMethods.bearish.detected) {
    score += 1.0;
    strengths.push(
      `Continuação confirmada: ${threeMethods.bullish.detected ? threeMethods.bullish.name : threeMethods.bearish.name}.`
    );
  }

  if (supportLevels.length > 0 || resistanceLevels.length > 0) {
    score += 0.7;
    strengths.push(
      `Zonas de múltiplos toques visíveis (${supportLevels.length} suporte(s), ${resistanceLevels.length} resistência(s)).`
    );
  } else {
    weaknesses.push('Nenhum nível de S/R com >= 2 toques confirmados na janela.');
  }

  if (volatilityLabel === 'baixa') {
    score -= 1.0;
    weaknesses.push('Volatilidade baixa (mercado travado).');
  }
  if (contradictingCount >= 3) {
    score -= Math.min(2.2, contradictingCount * 0.4);
    weaknesses.push(`${contradictingCount} fatores contradizem a direção dominante.`);
  }
  if (traps.length > 0) {
    const highTraps = traps.filter((t) => t.severity === 'alta').length;
    score -= Math.min(2.8, highTraps * 1.1 + (traps.length - highTraps) * 0.45);
    weaknesses.push(`${traps.length} armadilha(s) detectada(s) (${highTraps} de alta gravidade).`);
  }
  if (!priceScaleCalibrated) {
    score -= 0.4;
    weaknesses.push('Escala numérica de preço não calibrada (leitura visual pura — preços exatos NÃO VISÍVEIS).');
  }
  if (candles.length < 20) {
    score -= 0.7;
    weaknesses.push(`Janela curta (${candles.length} velas visíveis).`);
  }

  if (signal === 'NO_ENTRY') {
    score = Math.min(score, 5.9);
  }

  const score0to10 = Number(Math.max(0, Math.min(10, score)).toFixed(1));
  const justification =
    signal !== 'NO_ENTRY'
      ? `Nota ${score0to10}/10 baseada em ${strengths.length} ponto(s) forte(s) e ${weaknesses.length} ressalva(s).`
      : `Nota ${score0to10}/10 (NÃO OPERAR): ${weaknesses[0] || 'confluência insuficiente para entrada segura.'}`;

  return {
    context: {
      asset: asset?.trim() ? asset : 'NÃO VISÍVEL',
      timeframe: timeframe || 'NÃO VISÍVEL',
      currentPriceLabel: priceScaleCalibrated
        ? fmtPrice(last.close, true)
        : 'NÃO VISÍVEL (leitura visual sem escala OCR)',
      visibleRangeLabel: priceScaleCalibrated
        ? `Mín ${fmtPrice(minVal, true)} · Máx ${fmtPrice(maxVal, true)}`
        : 'NÃO VISÍVEL (escala numérica não calibrada)',
      volumeLabel: hasRealVolume
        ? `Volume visível (${candles.length} barras)`
        : 'NÃO VISÍVEL',
      indicatorsVisibleLabel,
      primaryTrend,
      trendInvalidationLabel,
      structure,
      structureLabel,
      supportLevels,
      resistanceLevels,
      priceScaleCalibrated,
    },
    hommaCandles,
    hommaSummary,
    threeCandlePatterns,
    threeMethods,
    confluence: {
      bullishCount,
      bearishCount,
      contradictingCount,
      summary: confluenceSummary,
    },
    traps,
    scenarios: {
      bullish: {
        trigger: bullTrigger,
        invalidation: bullInvalidation,
        target: bullTarget,
      },
      bearish: {
        trigger: bearTrigger,
        invalidation: bearInvalidation,
        target: bearTarget,
      },
      conclusion,
      conclusionLabel,
    },
    confidence: {
      score0to10,
      strengths,
      weaknesses,
      justification,
    },
  };
}
