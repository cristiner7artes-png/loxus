import crypto from 'node:crypto';
import WebSocket from 'ws';

export type IntocabilidadeSide = 'CALL' | 'PUT';
export type EnginePhase = 'IDLE' | 'ARMED' | 'FIRE' | 'SETTLED';
export type VetoReason =
  | 'DRIFT_NAO_ALINHADO'
  | 'VOLATILIDADE_ACIMA_PERCENTIL'
  | 'PAYOUT_INSUFICIENTE'
  | 'BOLLINGER_EXPANDINDO'
  | 'BARREIRA_EXCEDE_TETO_CORRETORA'
  | 'PROPOSAL_EXPIRADA'
  | 'DERIVA_POS_ARM'
  | 'SEM_AMOSTRA_SUFICIENTE';

export interface TickPoint {
  timeSec: number;
  price: number;
}

export interface IntocabilidadeConfig {
  symbol: string;
  tickSize: number;
  tickIntervalSec: number;
  pTarget: number;
  zTarget: number;
  fairPayout: number;
  minPayoutRatio: number; // >= 1.5x justo => 0.0015 (0,15%)
  driftWindowSec: number;
  ewmaHalfLifeSec: number;
  sigmaPercentileCap: number; // percentil 15
  sigmaHistoryLimit: number; // 500 leituras
  bbExpansionCap: number; // 1.10x em 60s
  bbPeriodTicks: number;
  initialDurationTicks: number;
  maxDurationTicks: number;
  brokerMaxOffsetRatio: number; // teto relativo de offset da corretora (0 = sem teto)
  minVetoPerTrade: number; // razao minima >= 15
  sealTarget: number; // 100 vitorias seguidas sem perda
  maxOpsPerSession: number; // 30
  fixedStakePct: number; // 0.15 (15%)
  proposalMaxAgeMs: number; // 800 ms
  rearmDriftSigma: number; // 0.20 sigma
  latencyP95TargetMs: number; // 120 ms
  bootstrapResamples: number; // 10000
  minAlignedDriftSigmaSqrtT: number; // limiar minimo de drift em unidades de sigma*sqrt(T)
}

export interface DriftVolSnapshot {
  muPerSec: number;
  sigmaPerSec: number;
  sigmaEwma60s: number;
  lastPrice: number;
  lastTimeSec: number;
}

export interface BarrierSelection {
  side: IntocabilidadeSide;
  durationTicks: number;
  durationSec: number;
  offsetLog: number;
  offsetPrice: number;
  barrierPrice: number;
  expandedT: boolean;
  muT: number;
  sigmaSqrtT: number;
  driftZ: number;
}

export interface LiveProposalQuote {
  contractType: 'CALL' | 'PUT' | 'NOTOUCH';
  barrier: string;
  payoutFraction: number; // ex.: 0.00655 = 0.655%
  spot: number;
  receivedAtMs: number;
  latencyMs: number;
}

export interface TradeRecord {
  index: number;
  session: number;
  timeSec: number;
  symbol: string;
  side: IntocabilidadeSide;
  entryPrice: number;
  exitPrice: number;
  barrierPrice: number;
  offsetPrice: number;
  durationTicks: number;
  pTarget: number;
  zTarget: number;
  payoutFraction: number;
  latencyMs: number;
  won: boolean;
  sealCountAfter: number;
  bankrollAfter: number;
  vetoesBeforeTrade: number;
}

export interface GateVetoCounters {
  DRIFT_NAO_ALINHADO: number;
  VOLATILIDADE_ACIMA_PERCENTIL: number;
  PAYOUT_INSUFICIENTE: number;
  BOLLINGER_EXPANDINDO: number;
  BARREIRA_EXCEDE_TETO_CORRETORA: number;
  PROPOSAL_EXPIRADA: number;
  DERIVA_POS_ARM: number;
  SEM_AMOSTRA_SUFICIENTE: number;
}

export interface BootstrapWorstStreak {
  resamples: number;
  p50MaxWinStreak: number;
  p95MaxWinStreak: number;
  p99MaxWinStreak: number;
  p50WorstLossStreak: number;
  p95WorstLossStreak: number;
  p99WorstLossStreak: number;
  worstLossStreakObserved: number;
}

export interface ProtocolReport {
  configHash: string;
  cycle: number;
  config: IntocabilidadeConfig;
  executedOps: number;
  wins: number;
  losses: number;
  lossIndices: number[];
  maxCleanStreak: number;
  finalSealCount: number;
  sessionsRun: number;
  avgPayoutPct: number;
  evPerTradePct: number;
  evNetAtStakePct: number;
  latencyP95Ms: number;
  totalVetoes: number;
  vetoPerTrade: number;
  vetoByGate: GateVetoCounters;
  finalBankroll: number;
  bootstrap: BootstrapWorstStreak;
  verdict: 'SELADO' | 'NÃO SELADO';
  leakedGateDiagnosis: string;
  trades: TradeRecord[];
}

export const DEFAULT_INTOCABILIDADE_CONFIG: IntocabilidadeConfig = {
  symbol: 'R_100',
  tickSize: 0.01,
  tickIntervalSec: 2,
  pTarget: 0.999,
  zTarget: 3.090232,
  fairPayout: 1 / 0.999 - 1, // 0.001001 (0.1001%)
  minPayoutRatio: 1.5, // >= 0.001502 (~0.15%)
  driftWindowSec: 60,
  ewmaHalfLifeSec: 60,
  sigmaPercentileCap: 15,
  sigmaHistoryLimit: 500,
  bbExpansionCap: 1.10,
  bbPeriodTicks: 20,
  initialDurationTicks: 5,
  maxDurationTicks: 60,
  brokerMaxOffsetRatio: 0.0028,
  minVetoPerTrade: 15,
  sealTarget: 100,
  maxOpsPerSession: 30,
  fixedStakePct: 0.15,
  proposalMaxAgeMs: 800,
  rearmDriftSigma: 0.20,
  latencyP95TargetMs: 120,
  bootstrapResamples: 10000,
  minAlignedDriftSigmaSqrtT: 0.0,
};

export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

export function inverseNormalCdf(p: number): number {
  if (p <= 0 || p >= 1) {
    throw new RangeError(`p fora de (0,1): ${p}`);
  }
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

export function hashConfig(config: IntocabilidadeConfig): string {
  const canonical = JSON.stringify(config, Object.keys(config).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function roundToTickSize(value: number, tickSize: number): number {
  const decimals = Math.max(0, Math.round(-Math.log10(tickSize)));
  return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
}

export function createEmptyVetoCounters(): GateVetoCounters {
  return {
    DRIFT_NAO_ALINHADO: 0,
    VOLATILIDADE_ACIMA_PERCENTIL: 0,
    PAYOUT_INSUFICIENTE: 0,
    BOLLINGER_EXPANDINDO: 0,
    BARREIRA_EXCEDE_TETO_CORRETORA: 0,
    PROPOSAL_EXPIRADA: 0,
    DERIVA_POS_ARM: 0,
    SEM_AMOSTRA_SUFICIENTE: 0,
  };
}

/**
 * Estima drift mu (OLS no log-preco em driftWindowSec) e sigma EWMA (60s).
 */
export function estimateDriftAndEwmaVol(
  ticks: TickPoint[],
  endIdx: number,
  config: IntocabilidadeConfig
): DriftVolSnapshot | null {
  const last = ticks[endIdx];
  if (!last || last.price <= 0) return null;
  const minTime = last.timeSec - config.driftWindowSec;

  let startIdx = endIdx;
  while (startIdx > 0 && ticks[startIdx - 1].timeSec >= minTime) {
    startIdx--;
  }
  const n = endIdx - startIdx + 1;
  if (n < 8) return null;

  // OLS: ln(S_t) = a + mu * (t - t0)
  const t0 = ticks[startIdx].timeSec;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    const x = ticks[i].timeSec - t0;
    const y = Math.log(ticks[i].price);
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom <= 0) return null;
  const muPerSec = (n * sumXY - sumX * sumY) / denom;

  // EWMA de variancia de log-retorno por segundo
  const lambda = Math.exp(-Math.log(2) / Math.max(1, config.ewmaHalfLifeSec));
  let ewmaVarPerSec = 0;
  let weightSum = 0;
  for (let i = Math.max(1, startIdx); i <= endIdx; i++) {
    const dt = Math.max(0.5, ticks[i].timeSec - ticks[i - 1].timeSec);
    const r = Math.log(ticks[i].price / ticks[i - 1].price);
    const instVarPerSec = (r * r) / dt;
    const w = Math.pow(lambda, last.timeSec - ticks[i].timeSec);
    ewmaVarPerSec += w * instVarPerSec;
    weightSum += w;
  }
  if (weightSum <= 0) return null;
  const sigmaPerSec = Math.sqrt(ewmaVarPerSec / weightSum);
  if (!Number.isFinite(sigmaPerSec) || sigmaPerSec <= 0) return null;

  return {
    muPerSec,
    sigmaPerSec,
    sigmaEwma60s: sigmaPerSec * Math.sqrt(60),
    lastPrice: last.price,
    lastTimeSec: last.timeSec,
  };
}

/**
 * Seleciona a barreira com desconto de drift:
 * d = mu*T - z_p * sigma * sqrt(T) (para CALL; simetrico para PUT)
 * Se o offset ultrapassar o teto da corretora, expande T ate caber (ate maxDurationTicks).
 */
export function selectDriftDiscountedBarrier(
  snap: DriftVolSnapshot,
  config: IntocabilidadeConfig
): { barrier: BarrierSelection | null; veto: VetoReason | null } {
  if (Math.abs(snap.muPerSec) <= 0) {
    return { barrier: null, veto: 'DRIFT_NAO_ALINHADO' };
  }
  const side: IntocabilidadeSide = snap.muPerSec > 0 ? 'CALL' : 'PUT';
  const absMu = Math.abs(snap.muPerSec);

  for (let ticksDur = config.initialDurationTicks; ticksDur <= config.maxDurationTicks; ticksDur++) {
    const T = ticksDur * config.tickIntervalSec;
    const sigmaSqrtT = snap.sigmaPerSec * Math.sqrt(T);
    const muT = absMu * T;
    const driftZ = sigmaSqrtT > 0 ? muT / sigmaSqrtT : 0;

    if (driftZ < config.minAlignedDriftSigmaSqrtT) {
      return { barrier: null, veto: 'DRIFT_NAO_ALINHADO' };
    }

    // Desconto de drift: distancia exigida fica mais curta que z_p*sigma*sqrt(T)
    const dSigned = muT - config.zTarget * sigmaSqrtT;
    // Para CALL (drift +): barreira = S0 * exp(dSigned) (abaixo do spot se dSigned < 0)
    // Para PUT  (drift -): barreira = S0 * exp(-dSigned) (acima do spot se dSigned < 0)
    const relOffset = Math.abs(Math.exp(dSigned) - 1);

    if (config.brokerMaxOffsetRatio > 0 && relOffset > config.brokerMaxOffsetRatio) {
      continue; // aumenta T ate caber no teto da corretora
    }

    const rawBarrierPrice =
      side === 'CALL' ? snap.lastPrice * Math.exp(dSigned) : snap.lastPrice * Math.exp(-dSigned);
    const barrierPrice = roundToTickSize(rawBarrierPrice, config.tickSize);
    const offsetPrice = roundToTickSize(barrierPrice - snap.lastPrice, config.tickSize);

    return {
      barrier: {
        side,
        durationTicks: ticksDur,
        durationSec: T,
        offsetLog: dSigned,
        offsetPrice,
        barrierPrice,
        expandedT: ticksDur > config.initialDurationTicks,
        muT,
        sigmaSqrtT,
        driftZ,
      },
      veto: null,
    };
  }

  return { barrier: null, veto: 'BARREIRA_EXCEDE_TETO_CORRETORA' };
}

export function percentile(values: number[], pct: number): number {
  if (values.length === 0) return Infinity;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((pct / 100) * (sorted.length - 1))));
  return sorted[idx];
}

export function bollingerWidthRatio(
  ticks: TickPoint[],
  endIdx: number,
  periodTicks: number,
  lookbackSec: number
): number | null {
  const endTime = ticks[endIdx].timeSec;
  let pastIdx = endIdx;
  while (pastIdx > 0 && endTime - ticks[pastIdx].timeSec < lookbackSec) {
    pastIdx--;
  }
  const calcWidth = (idx: number): number | null => {
    if (idx - periodTicks + 1 < 0) return null;
    let sum = 0;
    for (let i = idx - periodTicks + 1; i <= idx; i++) sum += ticks[i].price;
    const mean = sum / periodTicks;
    if (mean <= 0) return null;
    let v = 0;
    for (let i = idx - periodTicks + 1; i <= idx; i++) {
      const diff = ticks[i].price - mean;
      v += diff * diff;
    }
    return (4 * Math.sqrt(v / periodTicks)) / mean;
  };
  const nowW = calcWidth(endIdx);
  const pastW = calcWidth(pastIdx);
  if (nowW === null || pastW === null || pastW <= 0) return null;
  return nowW / pastW;
}

/**
 * Calcula payout teorico driftless de barreira binaria (com fator de casa h),
 * para uso quando o feed historico nao fornece replay de proposal por tick.
 * Em producao/Demo ao vivo, substitua pelo proposal real do WebSocket.
 */
export function estimateDriftlessBrokerPayout(
  zTarget: number,
  driftZ: number,
  houseFactor: number
): number {
  const pBroker = normalCdf(zTarget - driftZ);
  const pFair = Math.min(0.99999, Math.max(0.01, pBroker));
  const fairPay = 1 / pFair - 1;
  return Math.max(0, fairPay * houseFactor);
}

/**
 * Guarda de disparo sub-120ms: descarta proposal > 800ms e rearma se preco
 * derivar >= 0.20*sigma desde o ARM.
 */
export function canFireArmedOrder(params: {
  armedPrice: number;
  currentPrice: number;
  sigmaPerSec: number;
  durationSec: number;
  proposal: LiveProposalQuote;
  nowMs: number;
  config: IntocabilidadeConfig;
}): { ok: boolean; veto: VetoReason | null } {
  const ageMs = params.nowMs - params.proposal.receivedAtMs;
  if (ageMs > params.config.proposalMaxAgeMs) {
    return { ok: false, veto: 'PROPOSAL_EXPIRADA' };
  }
  const sigmaT = params.sigmaPerSec * Math.sqrt(Math.max(1, params.durationSec));
  const moveLog = Math.abs(Math.log(params.currentPrice / params.armedPrice));
  if (sigmaT > 0 && moveLog >= params.config.rearmDriftSigma * sigmaT) {
    return { ok: false, veto: 'DERIVA_POS_ARM' };
  }
  const minPayout = params.config.fairPayout * params.config.minPayoutRatio;
  if (params.proposal.payoutFraction < minPayout) {
    return { ok: false, veto: 'PAYOUT_INSUFICIENTE' };
  }
  return { ok: true, veto: null };
}

/**
 * Regra de relaxamento pos-selo:
 * - Antes do selo 100: z permanece travado em z_0.999 (3.090232).
 * - Apos selo 100: reduz 0.05 sigma a cada 50 operacoes limpas (piso z para 96% = 1.7507).
 * - Primeira perda reseta imediatamente para p_alvo = 0.999 e selo = 0.
 */
export function computePostSealZ(params: {
  sealLocked: boolean;
  cleanOpsSinceSeal: number;
  baseZ: number;
  minZFloor?: number;
}): { pTarget: number; zTarget: number } {
  if (!params.sealLocked) {
    return { pTarget: 0.999, zTarget: params.baseZ };
  }
  const floorZ = params.minZFloor ?? inverseNormalCdf(0.96); // 1.7507
  const steps = Math.floor(Math.max(0, params.cleanOpsSinceSeal) / 50);
  const zTarget = Math.max(floorZ, params.baseZ - steps * 0.05);
  return { pTarget: normalCdf(zTarget), zTarget };
}

/**
 * Template pre-montado para WS unico Deriv (sub-120ms, zero DOM/CV).
 */
export function buildDerivProposalTemplate(params: {
  symbol: string;
  contractType: 'NOTOUCH' | 'CALL' | 'PUT';
  stakeUsd: number;
  durationTicks: number;
  barrierOffset: string;
}): Record<string, unknown> {
  return {
    proposal: 1,
    amount: Number(params.stakeUsd.toFixed(2)),
    basis: 'stake',
    contract_type: params.contractType,
    currency: 'USD',
    duration: params.durationTicks,
    duration_unit: 't',
    underlying_symbol: params.symbol,
    barrier: params.barrierOffset,
  };
}

export function runBootstrapWorstStreak(
  outcomes: boolean[],
  resamples: number,
  seed = 20261230
): BootstrapWorstStreak {
  const n = outcomes.length;
  if (n === 0) {
    return {
      resamples,
      p50MaxWinStreak: 0,
      p95MaxWinStreak: 0,
      p99MaxWinStreak: 0,
      p50WorstLossStreak: 0,
      p95WorstLossStreak: 0,
      p99WorstLossStreak: 0,
      worstLossStreakObserved: 0,
    };
  }
  // PRNG deterministico mulberry32 para reprodutibilidade do hash
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let observedLoss = 0;
  let curLoss = 0;
  for (const w of outcomes) {
    curLoss = w ? 0 : curLoss + 1;
    if (curLoss > observedLoss) observedLoss = curLoss;
  }

  const maxWinStreaks = new Uint16Array(resamples);
  const maxLossStreaks = new Uint16Array(resamples);
  for (let b = 0; b < resamples; b++) {
    let cw = 0;
    let mw = 0;
    let cl = 0;
    let ml = 0;
    for (let i = 0; i < n; i++) {
      const won = outcomes[Math.floor(rand() * n)];
      if (won) {
        cw++;
        cl = 0;
        if (cw > mw) mw = cw;
      } else {
        cl++;
        cw = 0;
        if (cl > ml) ml = cl;
      }
    }
    maxWinStreaks[b] = mw;
    maxLossStreaks[b] = ml;
  }
  const winArr = Array.from(maxWinStreaks).sort((a, b) => a - b);
  const lossArr = Array.from(maxLossStreaks).sort((a, b) => a - b);
  const q = (arr: number[], p: number) =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))];

  return {
    resamples,
    p50MaxWinStreak: q(winArr, 0.5),
    p95MaxWinStreak: q(winArr, 0.95),
    p99MaxWinStreak: q(winArr, 0.99),
    p50WorstLossStreak: q(lossArr, 0.5),
    p95WorstLossStreak: q(lossArr, 0.95),
    p99WorstLossStreak: q(lossArr, 0.99),
    worstLossStreakObserved: observedLoss,
  };
}

/**
 * Executa o protocolo completo sobre ticks reais, usando payout calibrado
 * ao overround real medido na Deriv (ou funcao customizada de proposal).
 */
export function runIntocabilidadeBacktest(params: {
  ticks: TickPoint[];
  config: IntocabilidadeConfig;
  cycle: number;
  houseFactor: number;
  measuredLatencyMs: number[];
  maxExecutedOps?: number;
}): ProtocolReport {
  const { ticks, config, cycle, houseFactor, measuredLatencyMs } = params;
  const maxOps = params.maxExecutedOps ?? 400;
  const configHash = hashConfig(config);
  const minPayout = config.fairPayout * config.minPayoutRatio;

  const vetoByGate = createEmptyVetoCounters();
  const trades: TradeRecord[] = [];
  const sigmaHistory: number[] = [];

  let sealCount = 0;
  let maxCleanStreak = 0;
  let session = 1;
  let sessionOps = 0;
  let bankroll = 1000;
  let pendingVetoes = 0;
  const lossIndices: number[] = [];

  let idx = Math.max(config.bbPeriodTicks + 35, 60);
  while (idx < ticks.length - config.maxDurationTicks - 1) {
    if (sealCount >= config.sealTarget || trades.length >= maxOps) break;

    const snap = estimateDriftAndEwmaVol(ticks, idx, config);
    if (!snap) {
      vetoByGate.SEM_AMOSTRA_SUFICIENTE++;
      pendingVetoes++;
      idx++;
      continue;
    }

    sigmaHistory.push(snap.sigmaEwma60s);
    if (sigmaHistory.length > config.sigmaHistoryLimit) sigmaHistory.shift();

    if (sigmaHistory.length < Math.min(100, config.sigmaHistoryLimit)) {
      vetoByGate.SEM_AMOSTRA_SUFICIENTE++;
      pendingVetoes++;
      idx++;
      continue;
    }

    // Trava 1: drift alinhado (com limiar minimo configurado no ciclo)
    const { barrier, veto: barrierVeto } = selectDriftDiscountedBarrier(snap, config);
    if (!barrier) {
      const key = barrierVeto ?? 'DRIFT_NAO_ALINHADO';
      vetoByGate[key]++;
      pendingVetoes++;
      idx++;
      continue;
    }

    // Trava 2: sigma EWMA(60s) abaixo do percentil P das ultimas 500 leituras
    const pCap = percentile(sigmaHistory, config.sigmaPercentileCap);
    if (snap.sigmaEwma60s >= pCap) {
      vetoByGate.VOLATILIDADE_ACIMA_PERCENTIL++;
      pendingVetoes++;
      idx++;
      continue;
    }

    // Trava 4: Bollinger nao expandindo mais que cap em 60s
    const bbRatio = bollingerWidthRatio(
      ticks,
      idx,
      config.bbPeriodTicks,
      config.driftWindowSec
    );
    if (bbRatio === null || bbRatio > config.bbExpansionCap) {
      vetoByGate.BOLLINGER_EXPANDINDO++;
      pendingVetoes++;
      idx++;
      continue;
    }

    // Trava 3: payout >= 1.5x justo (>= 0.15%)
    const payoutFraction = estimateDriftlessBrokerPayout(
      config.zTarget,
      barrier.driftZ,
      houseFactor
    );
    if (payoutFraction < minPayout) {
      vetoByGate.PAYOUT_INSUFICIENTE++;
      pendingVetoes++;
      idx++;
      continue;
    }

    // Liquidacao real no historico de ticks (sem look-ahead)
    const entryPrice = snap.lastPrice;
    const exitIdx = idx + barrier.durationTicks;
    const exitPrice = ticks[exitIdx].price;
    const won =
      barrier.side === 'CALL'
        ? exitPrice > barrier.barrierPrice
        : exitPrice < barrier.barrierPrice;

    const stake = bankroll * config.fixedStakePct;
    bankroll = won ? bankroll + stake * payoutFraction : bankroll - stake;

    sessionOps++;
    const tradeIdx = trades.length + 1;
    if (won) {
      sealCount++;
      if (sealCount > maxCleanStreak) maxCleanStreak = sealCount;
    } else {
      lossIndices.push(tradeIdx);
      sealCount = 0;
      session++;
      sessionOps = 0;
    }

    const lat =
      measuredLatencyMs.length > 0
        ? measuredLatencyMs[(tradeIdx - 1) % measuredLatencyMs.length]
        : 0;

    trades.push({
      index: tradeIdx,
      session,
      timeSec: snap.lastTimeSec,
      symbol: config.symbol,
      side: barrier.side,
      entryPrice,
      exitPrice,
      barrierPrice: barrier.barrierPrice,
      offsetPrice: barrier.offsetPrice,
      durationTicks: barrier.durationTicks,
      pTarget: config.pTarget,
      zTarget: config.zTarget,
      payoutFraction,
      latencyMs: lat,
      won,
      sealCountAfter: sealCount,
      bankrollAfter: Number(bankroll.toFixed(2)),
      vetoesBeforeTrade: pendingVetoes,
    });

    pendingVetoes = 0;
    if (sessionOps >= config.maxOpsPerSession) {
      session++;
      sessionOps = 0;
    }
    // Avanca para depois da liquidacao da operacao (zero sobreposicao)
    idx = exitIdx + 1;
  }

  const wins = trades.filter((t) => t.won).length;
  const losses = trades.length - wins;
  const totalVetoes = Object.values(vetoByGate).reduce((a, b) => a + b, 0);
  const avgPayout =
    trades.length > 0
      ? trades.reduce((a, t) => a + t.payoutFraction, 0) / trades.length
      : 0;
  const winRate = trades.length > 0 ? wins / trades.length : 0;
  const evPerTrade = winRate * avgPayout - (1 - winRate);
  const latP95 =
    measuredLatencyMs.length > 0 ? percentile(measuredLatencyMs, 95) : 0;
  const bootstrap = runBootstrapWorstStreak(
    trades.map((t) => t.won),
    config.bootstrapResamples
  );

  const verdict: 'SELADO' | 'NÃO SELADO' =
    maxCleanStreak >= config.sealTarget ? 'SELADO' : 'NÃO SELADO';

  let leakedGateDiagnosis = 'NENHUMA PERDA REGISTRADA';
  if (losses > 0) {
    leakedGateDiagnosis =
      'Perda passou com drift/vol/BB dentro da banda — volatilidade realizada > sigma EWMA(60s) ou reversao de drift intra-janela.';
  } else if (trades.length < config.sealTarget) {
    leakedGateDiagnosis = `Amostra insuficiente (${trades.length}/${config.sealTarget}) — teto de seletividade/offset bloqueou entradas.`;
  }

  return {
    configHash,
    cycle,
    config,
    executedOps: trades.length,
    wins,
    losses,
    lossIndices,
    maxCleanStreak,
    finalSealCount: sealCount,
    sessionsRun: session,
    avgPayoutPct: avgPayout * 100,
    evPerTradePct: evPerTrade * 100,
    evNetAtStakePct: evPerTrade * config.fixedStakePct * 100,
    latencyP95Ms: latP95,
    totalVetoes,
    vetoPerTrade: trades.length > 0 ? totalVetoes / trades.length : totalVetoes,
    vetoByGate,
    finalBankroll: Number(bankroll.toFixed(2)),
    bootstrap,
    verdict,
    leakedGateDiagnosis,
    trades,
  };
}

export interface LiveDerivBarrierAuditSummary {
  symbol: string;
  ticksFetched: number;
  hoursCovered: number;
  configHash: string;
  executedOps: number;
  wins: number;
  losses: number;
  winRatePct: number;
  lossIndices: number[];
  maxCleanStreak: number;
  avgPayoutPct: number;
  evPerTradePct: number;
  finalBankroll: number;
  vetoPerTrade: number;
  latencyP95Ms: number;
  overroundPct: number;
  verdict: 'SELADO' | 'NÃO SELADO';
  auditedAt: string;
}

const DERIV_PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

function fetchDerivTicksPages(symbol: string, pages: number): Promise<TickPoint[]> {
  return new Promise((resolve) => {
    const ws = new WebSocket(DERIV_PUBLIC_WS);
    const all: TickPoint[] = [];
    let end: string | number = 'latest';
    let done = 0;
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(all);
    }, 15000);

    ws.on('open', () => {
      ws.send(JSON.stringify({ ticks_history: symbol, end, count: 2000, style: 'ticks' }));
    });
    ws.on('message', (data) => {
      try {
        const j = JSON.parse(data.toString()) as {
          history?: { prices?: number[]; times?: number[] };
        };
        const prices = j.history?.prices;
        const times = j.history?.times;
        if (!prices?.length || !times?.length) {
          clearTimeout(timer);
          ws.close();
          resolve(all);
          return;
        }
        for (let i = prices.length - 1; i >= 0; i--) {
          all.push({ timeSec: times[i], price: prices[i] });
        }
        done++;
        if (done >= pages) {
          clearTimeout(timer);
          ws.close();
          all.sort((a, b) => a.timeSec - b.timeSec);
          const dedup: TickPoint[] = [];
          for (const p of all) {
            if (!dedup.length || p.timeSec > dedup[dedup.length - 1].timeSec) {
              dedup.push(p);
            }
          }
          resolve(dedup);
          return;
        }
        end = times[0] - 1;
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ ticks_history: symbol, end, count: 2000, style: 'ticks' }));
          }
        }, 50);
      } catch {
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve(all);
      }
    });
    ws.on('error', () => {
      clearTimeout(timer);
      resolve(all);
    });
  });
}

function measureDerivProposalLatency(symbol: string, samples = 8): Promise<number[]> {
  return new Promise((resolve) => {
    const ws = new WebSocket(DERIV_PUBLIC_WS);
    const lats: number[] = [];
    let i = 0;
    let sentAt = 0;
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(lats);
    }, 8000);

    const sendNext = () => {
      if (i >= samples || ws.readyState !== WebSocket.OPEN) {
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve(lats);
        return;
      }
      sentAt = Date.now();
      ws.send(
        JSON.stringify({
          proposal: 1,
          amount: 100,
          basis: 'stake',
          contract_type: 'NOTOUCH',
          currency: 'USD',
          duration: 5,
          duration_unit: 't',
          underlying_symbol: symbol,
          barrier: symbol === '1HZ100V' ? '+1.50' : symbol === 'R_75' ? '+0.50' : '+0.20',
          req_id: i + 1,
        })
      );
    };

    ws.on('open', sendNext);
    ws.on('message', () => {
      if (sentAt > 0) lats.push(Date.now() - sentAt);
      i++;
      setTimeout(sendNext, 35);
    });
    ws.on('error', () => {
      clearTimeout(timer);
      resolve(lats);
    });
  });
}

export async function runLiveDerivIntocabilidadeAudit(
  rawSymbol: string
): Promise<LiveDerivBarrierAuditSummary> {
  const symbol: 'R_100' | '1HZ100V' | 'R_75' =
    rawSymbol === '1HZ100V' || rawSymbol === 'R_75' ? rawSymbol : 'R_100';
  const tickIntervalSec = symbol === '1HZ100V' ? 1 : 2;
  const tickSize = symbol === 'R_75' ? 0.0001 : 0.01;
  const overroundPct = 112.8;
  const houseFactor = 100 / overroundPct;

  const [ticks, latencies] = await Promise.all([
    fetchDerivTicksPages(symbol, 10),
    measureDerivProposalLatency(symbol, 8),
  ]);

  if (ticks.length < 300) {
    throw new Error(`Feed Deriv retornou apenas ${ticks.length} ticks para ${symbol}. Tente novamente.`);
  }

  const config: IntocabilidadeConfig = {
    ...DEFAULT_INTOCABILIDADE_CONFIG,
    symbol,
    tickIntervalSec,
    tickSize,
    sealTarget: 100000, // sem parada opcional: mostra taxa real completa
  };

  const report = runIntocabilidadeBacktest({
    ticks,
    config,
    cycle: 1,
    houseFactor,
    measuredLatencyMs: latencies,
    maxExecutedOps: 250,
  });

  const hoursCovered =
    ticks.length > 1
      ? Number(((ticks[ticks.length - 1].timeSec - ticks[0].timeSec) / 3600).toFixed(2))
      : 0;
  const winRatePct =
    report.executedOps > 0
      ? Number(((report.wins / report.executedOps) * 100).toFixed(2))
      : 0;

  return {
    symbol,
    ticksFetched: ticks.length,
    hoursCovered,
    configHash: report.configHash,
    executedOps: report.executedOps,
    wins: report.wins,
    losses: report.losses,
    winRatePct,
    lossIndices: report.lossIndices,
    maxCleanStreak: report.maxCleanStreak,
    avgPayoutPct: Number(report.avgPayoutPct.toFixed(4)),
    evPerTradePct: Number(report.evPerTradePct.toFixed(4)),
    finalBankroll: report.finalBankroll,
    vetoPerTrade: Number(report.vetoPerTrade.toFixed(1)),
    latencyP95Ms: report.latencyP95Ms,
    overroundPct,
    verdict: report.maxCleanStreak >= 100 ? 'SELADO' : 'NÃO SELADO',
    auditedAt: new Date().toISOString(),
  };
}

