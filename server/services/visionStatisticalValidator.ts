import type { Timeframe } from '../../src/types/loxus.ts';

export interface WilsonInterval95 {
  pointPct: number | null;
  lowerPct: number | null;
  upperPct: number | null;
  sampleSize: number;
}

export interface VisionStatisticalCheck {
  id:
    | 'jump_isolation'
    | 'vr_multi_lag'
    | 'feed_integrity'
    | 'phase_boundary'
    | 'ignition_purity'
    | 'momentum_saturation'
    | 'session_drift_guard';
  passed: boolean;
  detail: string;
}

export interface VisionStatisticalValidationInput {
  direction: 'CALL' | 'PUT';
  timeframe: Timeframe;
  sniperMode: boolean;
  closes: number[];
  bbZ: number;
  prevBbZ: number;
  smaRsi14: number | null;
  varianceRatio4: number | null;
  climaxSpikeAtr: number;
  climaxZeroBars: number;
  climaxGapRatio: number;
  launchWickRatio: number;
  isFxRolloverBar: boolean;
  isDoji: boolean;
  liveStats?: {
    wins: number;
    losses: number;
    consecutiveLosses: number;
  };
}

export interface VisionStatisticalValidationResult {
  approved: boolean;
  modeTier: 'sniper_100' | 'fast_96_8' | 'auto_tightened_sniper';
  driftTightened: boolean;
  driftHalted: boolean;
  effectiveVrLimit: number;
  effectiveMaxAtr: number;
  jumpSigma: number;
  vr2: number | null;
  vr4: number | null;
  liveWilson95: WilsonInterval95;
  checks: VisionStatisticalCheck[];
  checksPassed: number;
  totalChecks: number;
  reason: string | null;
}

export function calcWilsonInterval95(wins: number, total: number, z = 1.96): WilsonInterval95 {
  if (!Number.isFinite(total) || total <= 0) {
    return { pointPct: null, lowerPct: null, upperPct: null, sampleSize: 0 };
  }
  const safeWins = Math.max(0, Math.min(total, wins));
  const p = safeWins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return {
    pointPct: Number((p * 100).toFixed(1)),
    lowerPct: Number((Math.max(0, (center - spread) / denom) * 100).toFixed(1)),
    upperPct: Number((Math.min(1, (center + spread) / denom) * 100).toFixed(1)),
    sampleSize: total,
  };
}

/**
 * Causal Lo-MacKinlay Variance Ratio for arbitrary lag q on price differences.
 * VR(q) < 1 indicates anti-persistence / mean reversion; VR(q) <= 0.45 is strong elastic snapback.
 */
export function calcVarianceRatioLag(closes: number[], q = 2, window = 32): number | null {
  if (closes.length < Math.max(12, q * 3)) return null;
  const slice = closes.slice(-Math.min(closes.length, window));
  const r1: number[] = [];
  for (let i = 1; i < slice.length; i++) r1.push(slice[i] - slice[i - 1]);
  const rq: number[] = [];
  for (let i = q; i < slice.length; i++) rq.push(slice[i] - slice[i - q]);
  if (r1.length < 6 || rq.length < 4) return null;
  const variance = (arr: number[]) => {
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    return arr.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, arr.length - 1);
  };
  const v1 = variance(r1);
  if (v1 <= 1e-18) return 1;
  const vr = variance(rq) / (q * v1);
  return Number.isFinite(vr) ? Number(Math.max(0, Math.min(4, vr)).toFixed(3)) : null;
}

/**
 * 7-gate causal statistical consistency routine enforced in BOTH Sniper Mode and Fast Mode.
 * Dynamically tightens Fast Mode up to Sniper bounds if live session drift drops below 90% win rate.
 */
export function evaluateVisionStatisticalConsistency(
  input: VisionStatisticalValidationInput
): VisionStatisticalValidationResult {
  const liveWins = Math.max(0, Math.floor(input.liveStats?.wins ?? 0));
  const liveLosses = Math.max(0, Math.floor(input.liveStats?.losses ?? 0));
  const liveN = liveWins + liveLosses;
  const liveWilson95 = calcWilsonInterval95(liveWins, liveN);

  const driftDetected =
    liveN >= 10 && liveWilson95.pointPct !== null && liveWilson95.pointPct < 90.0;
  const driftHalted =
    liveN >= 15 &&
    liveWilson95.pointPct !== null &&
    liveWilson95.pointPct < 80.0 &&
    liveWilson95.lowerPct !== null &&
    liveWilson95.lowerPct < 65.0;

  const useTightBounds = input.sniperMode || driftDetected;
  const effectiveVrLimit = useTightBounds ? 0.42 : 0.45;
  const effectiveMaxAtr = useTightBounds ? 5.5 : 6.0;
  const modeTier: VisionStatisticalValidationResult['modeTier'] = input.sniperMode
    ? 'sniper_100'
    : driftDetected
      ? 'auto_tightened_sniper'
      : 'fast_96_8';

  const absZ = Math.abs(input.bbZ);
  const jumpSigma = Number((absZ - input.prevBbZ).toFixed(2));
  const vr2 = calcVarianceRatioLag(input.closes, 2, 32);
  const vr4 = input.varianceRatio4;

  const jumpIsolationOk =
    input.prevBbZ < 1.5 && absZ >= 3.2 && jumpSigma >= 1.7;
  const vrMultiLagOk =
    vr4 !== null &&
    vr4 <= effectiveVrLimit &&
    (vr2 === null || vr2 <= 0.85);
  const feedIntegrityOk =
    input.timeframe !== '15m' &&
    !input.isFxRolloverBar &&
    !input.isDoji &&
    input.climaxZeroBars === 0 &&
    input.climaxGapRatio <= 0.25;
  const phaseBoundaryOk =
    input.climaxSpikeAtr >= 1.35 && input.climaxSpikeAtr <= effectiveMaxAtr;
  const ignitionPurityOk = input.launchWickRatio <= 0.05;
  const momentumSaturationOk =
    input.smaRsi14 !== null &&
    ((input.direction === 'PUT' && input.smaRsi14 >= 85) ||
      (input.direction === 'CALL' && input.smaRsi14 <= 15));
  const sessionDriftOk = !driftHalted;

  const checks: VisionStatisticalCheck[] = [
    {
      id: 'jump_isolation',
      passed: jumpIsolationOk,
      detail: `Salto discreto ${jumpSigma.toFixed(2)}σ (prev ${input.prevBbZ.toFixed(2)}σ → ${absZ.toFixed(2)}σ).`,
    },
    {
      id: 'vr_multi_lag',
      passed: vrMultiLagOk,
      detail: `VR4 ${vr4?.toFixed(2) ?? 'n/d'} ≤ ${effectiveVrLimit.toFixed(2)} | VR2 ${vr2?.toFixed(2) ?? 'n/d'} ≤ 0.85.`,
    },
    {
      id: 'feed_integrity',
      passed: feedIntegrityOk,
      detail: `Zero barras congeladas (${input.climaxZeroBars}), gap ${input.climaxGapRatio.toFixed(2)}x ATR, sem rollover/15m.`,
    },
    {
      id: 'phase_boundary',
      passed: phaseBoundaryOk,
      detail: `Amplitude ${input.climaxSpikeAtr.toFixed(2)}x ATR dentro de [1.35, ${effectiveMaxAtr.toFixed(1)}].`,
    },
    {
      id: 'ignition_purity',
      passed: ignitionPurityOk,
      detail: `Pavio de partida ${(input.launchWickRatio * 100).toFixed(1)}% ≤ 5.0%.`,
    },
    {
      id: 'momentum_saturation',
      passed: momentumSaturationOk,
      detail: `SMA-RSI(14) ${input.smaRsi14?.toFixed(1) ?? 'n/d'} em saturação extrema.`,
    },
    {
      id: 'session_drift_guard',
      passed: sessionDriftOk,
      detail:
        liveN === 0
          ? 'Sem deriva na sessão atual (amostra inicial limpa).'
          : driftHalted
            ? `Deriva crítica detectada (${liveWins}W/${liveLosses}L, ${liveWilson95.pointPct}% < 80%) — proteção ativada.`
            : driftDetected
              ? `Auto-aperto Sniper ativado (${liveWins}W/${liveLosses}L, ${liveWilson95.pointPct}% < 90%).`
              : `Consistência viva preservada (${liveWins}W/${liveLosses}L, ${liveWilson95.pointPct}%, Wilson95 ${liveWilson95.lowerPct}%).`,
    },
  ];

  const failed = checks.filter((c) => !c.passed);
  const approved = failed.length === 0;
  return {
    approved,
    modeTier,
    driftTightened: !input.sniperMode && driftDetected,
    driftHalted,
    effectiveVrLimit,
    effectiveMaxAtr,
    jumpSigma,
    vr2,
    vr4,
    liveWilson95,
    checks,
    checksPassed: checks.length - failed.length,
    totalChecks: checks.length,
    reason: approved
      ? null
      : `Validador estatístico bloqueou [${failed.map((f) => f.id).join(', ')}]: ${failed[0].detail}`,
  };
}
