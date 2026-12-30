import type { AiDecision, Candle, TechnicalIndicators } from '../../src/types/loxus.ts';
import { analyzeVisionCandles } from './visionAnalysisEngine.ts';

export interface AnalyzeCandlesOptions {
  timeframe?: '1m' | '5m' | '15m';
  useClosedCandleOnly?: boolean;
  asset?: string;
}

function isValidCandle(c: Candle): boolean {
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

export function analyzeCandles(
  candles: Candle[],
  options?: AnalyzeCandlesOptions
): {
  indicators: TechnicalIndicators;
  quantDecision: AiDecision;
  quantConfidence: number;
  quantReason: string;
} {
  const clean = candles.filter(isValidCandle);
  const targetCandles =
    options?.useClosedCandleOnly && clean.length > 26 ? clean.slice(0, -1) : clean;

  if (targetCandles.length < 25) {
    return {
      indicators: {
        ema9: null,
        ema21: null,
        rsi14: null,
        atr14: null,
        supportLevel: null,
        resistanceLevel: null,
        trend: 'lateral',
        volatilityLevel: 'baixa',
        priceBehavior: 'Histórico insuficiente para leitura estrutural.',
      },
      quantDecision: 'NO_TRADE',
      quantConfidence: 0,
      quantReason: 'Aguardando mínimo de 25 candles válidos confirmados para análise técnica.',
    };
  }

  const visionSnap = analyzeVisionCandles({
    candles: targetCandles,
    asset: options?.asset?.trim() || 'MARKET',
    timeframe: options?.timeframe ?? '1m',
    platformSource: 'deriv_feed',
    strictMode: true,
    skipTimingClock: true,
  });

  const windowCandles = targetCandles.slice(-Math.min(30, targetCandles.length), -1);
  const supportLevel =
    windowCandles.length > 0 ? Math.min(...windowCandles.map((c) => c.low)) : null;
  const resistanceLevel =
    windowCandles.length > 0 ? Math.max(...windowCandles.map((c) => c.high)) : null;

  const quantDecision: AiDecision =
    visionSnap.signal === 'CALL' || visionSnap.signal === 'PUT'
      ? visionSnap.signal
      : 'NO_TRADE';

  return {
    indicators: {
      ema9: visionSnap.indicatorsSummary.ema9,
      ema21: visionSnap.indicatorsSummary.ema21,
      rsi14: visionSnap.indicatorsSummary.rsi14,
      atr14: visionSnap.indicatorsSummary.atr14,
      supportLevel,
      resistanceLevel,
      trend: visionSnap.trend,
      volatilityLevel: visionSnap.indicatorsSummary.volatilityLabel,
      priceBehavior:
        visionSnap.patternsIdentified.length > 0
          ? visionSnap.patternsIdentified.join(' · ')
          : visionSnap.explanation,
    },
    quantDecision,
    quantConfidence: visionSnap.confidenceScore,
    quantReason: visionSnap.explanation,
  };
}

