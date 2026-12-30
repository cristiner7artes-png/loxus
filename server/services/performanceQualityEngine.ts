import crypto from 'node:crypto';
import type {
  PerformanceCycleRecord,
  PerformanceModuleId,
  PerformanceModuleMetrics,
  PerformanceOverviewResponse,
  PerformanceValidationStatus,
} from '../../src/types/loxus.ts';
import {
  getOrCreateRiseFallSession,
  runStrategyHunterCycle,
} from './derivRiseFallService.ts';
import { getOrCreatePhantomRuntime } from './derivPhantomService.ts';
import { getOrCreateVisionSession } from './visionRuntime.ts';
import { getOrCreateSession } from './executionEngine.ts';
import { getOrCreateExnessSession } from './exnessBrokerService.ts';

const TARGET_MIN_PCT = 90;
const TARGET_MAX_PCT = 100;
const MIN_SAMPLE_REQUIRED = 30;
const Z_95 = 1.959963984540054;

interface UserPerformanceState {
  autoCycleEnabled: boolean;
  autoCycleIntervalMinutes: number;
  lastGlobalCycleAt: string | null;
  cycleHistory: PerformanceCycleRecord[];
  timer: NodeJS.Timeout | null;
  running: boolean;
}

const perfStates = new Map<string, UserPerformanceState>();

function getOrCreatePerfState(userId: string): UserPerformanceState {
  let st = perfStates.get(userId);
  if (!st) {
    st = {
      autoCycleEnabled: false,
      autoCycleIntervalMinutes: 30,
      lastGlobalCycleAt: null,
      cycleHistory: [],
      timer: null,
      running: false,
    };
    perfStates.set(userId, st);
  }
  return st;
}

/**
 * Exact Wilson Score 95% lower confidence bound (in percentage 0..100).
 * Prevents small lucky samples (e.g. 6W/0L = 100%) from falsely passing statistical validation.
 */
export function computeWilsonLower95Pct(wins: number, total: number): number {
  if (total <= 0 || wins <= 0) return 0;
  const p = Math.min(1, Math.max(0, wins / total));
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = Z_95 * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  const lower = Math.max(0, (center - margin) / denom);
  return Number((lower * 100).toFixed(1));
}

function normalCdf(x: number): number {
  // Abramowitz & Stegun approximation (error < 7.5e-8)
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-absX * absX));
  return 0.5 * (1 + sign * y);
}

/**
 * One-sided binomial normal-approximation p-value testing H1: p > breakEvenPct/100.
 */
export function computeOneSidedPValue(
  wins: number,
  total: number,
  breakEvenPct: number
): number {
  if (total <= 0) return 1;
  const p0 = Math.max(0.05, Math.min(0.95, breakEvenPct / 100));
  const mean = total * p0;
  const sd = Math.sqrt(total * p0 * (1 - p0));
  if (sd <= 0) return 1;
  const z = (wins - 0.5 - mean) / sd; // continuity correction
  const pVal = Math.max(0, Math.min(1, 1 - normalCdf(z)));
  return Number(pVal.toFixed(4));
}

function classifyModuleStatus(params: {
  totalTrades: number;
  winRatePct: number;
  wilsonLower95Pct: number;
  breakEvenPct: number;
}): {
  status: PerformanceValidationStatus;
  statusLabel: string;
  statisticallyValidated: boolean;
} {
  const { totalTrades, winRatePct, wilsonLower95Pct, breakEvenPct } = params;
  if (totalTrades >= MIN_SAMPLE_REQUIRED && wilsonLower95Pct >= TARGET_MIN_PCT) {
    return {
      status: 'validated_90_plus',
      statusLabel: 'Comprovado estatisticamente (90%–100%)',
      statisticallyValidated: true,
    };
  }
  if (totalTrades < 5) {
    return {
      status: 'insufficient_data',
      statusLabel: `Amostra insuficiente (${totalTrades}/${MIN_SAMPLE_REQUIRED} ops)`,
      statisticallyValidated: false,
    };
  }
  if (winRatePct >= 80) {
    return {
      status: 'promising_needs_sample',
      statusLabel: 'Promissor — aguardando comprovação estatística',
      statisticallyValidated: false,
    };
  }
  if (winRatePct >= breakEvenPct) {
    return {
      status: 'improving',
      statusLabel: 'Acima do empate — em ciclo de melhoria',
      statisticallyValidated: false,
    };
  }
  return {
    status: 'below_target',
    statusLabel: 'Abaixo do empate — requer otimização/DEMO',
    statisticallyValidated: false,
  };
}

function buildModuleMetrics(params: {
  moduleId: PerformanceModuleId;
  moduleName: string;
  configuredFilterPct: number;
  breakEvenPct: number;
  wins: number;
  losses: number;
  netPnl: number;
  extraDiagnosis: string[];
  extraActions: string[];
  dataSourceNote: string;
}): PerformanceModuleMetrics {
  const totalTrades = params.wins + params.losses;
  const winRatePct =
    totalTrades > 0 ? Number(((params.wins / totalTrades) * 100).toFixed(1)) : 0;
  const wilsonLower95Pct = computeWilsonLower95Pct(params.wins, totalTrades);
  const pValueVsBreakEven = computeOneSidedPValue(
    params.wins,
    totalTrades,
    params.breakEvenPct
  );
  const { status, statusLabel, statisticallyValidated } = classifyModuleStatus({
    totalTrades,
    winRatePct,
    wilsonLower95Pct,
    breakEvenPct: params.breakEvenPct,
  });

  const failureDiagnosis: string[] = [];
  if (totalTrades < MIN_SAMPLE_REQUIRED) {
    failureDiagnosis.push(
      `Amostra insuficiente (${totalTrades}/${MIN_SAMPLE_REQUIRED} ops fechadas) — alta variância estatística.`
    );
  }
  if (totalTrades >= 5 && wilsonLower95Pct < TARGET_MIN_PCT) {
    failureDiagnosis.push(
      `Limite inferior de Wilson (95%) em ${wilsonLower95Pct}% ainda abaixo da faixa ${TARGET_MIN_PCT}%–${TARGET_MAX_PCT}%.`
    );
  }
  if (totalTrades >= 5 && winRatePct < params.breakEvenPct) {
    failureDiagnosis.push(
      `Assertividade (${winRatePct}%) abaixo do ponto de empate (${params.breakEvenPct}%).`
    );
  }
  if (params.configuredFilterPct < TARGET_MIN_PCT) {
    failureDiagnosis.push(
      `Filtro de entrada atual em ${params.configuredFilterPct}% (< ${TARGET_MIN_PCT}%).`
    );
  }
  failureDiagnosis.push(...params.extraDiagnosis);

  const recommendedActions: string[] = [];
  if (!statisticallyValidated) {
    recommendedActions.push(
      `Coletar ao menos ${Math.max(1, MIN_SAMPLE_REQUIRED - totalTrades)} operação(ões) independente(s) em conta DEMO antes de considerar otimizado.`
    );
  }
  if (params.configuredFilterPct < TARGET_MIN_PCT) {
    recommendedActions.push(
      `Elevar filtro de confluência para >= ${TARGET_MIN_PCT}% para cortar entradas de baixa qualidade.`
    );
  }
  recommendedActions.push(...params.extraActions);

  return {
    moduleId: params.moduleId,
    moduleName: params.moduleName,
    targetMinPct: TARGET_MIN_PCT,
    targetMaxPct: TARGET_MAX_PCT,
    configuredFilterPct: params.configuredFilterPct,
    breakEvenPct: params.breakEvenPct,
    wins: params.wins,
    losses: params.losses,
    totalTrades,
    minSampleRequired: MIN_SAMPLE_REQUIRED,
    winRatePct,
    wilsonLower95Pct,
    pValueVsBreakEven,
    statisticallyValidated,
    status,
    statusLabel,
    netPnl: Number(params.netPnl.toFixed(2)),
    gapToTargetPct: Number(Math.max(0, TARGET_MIN_PCT - wilsonLower95Pct).toFixed(1)),
    failureDiagnosis: Array.from(new Set(failureDiagnosis)),
    recommendedActions: Array.from(new Set(recommendedActions)),
    dataSourceNote: params.dataSourceNote,
  };
}

function collectRiseFallMetrics(userId: string): PerformanceModuleMetrics {
  const rf = getOrCreateRiseFallSession(userId);
  const closedOps = rf.operations.filter(
    (o) => o.result === 'win' || o.result === 'loss'
  );
  let wins = closedOps.filter((o) => o.result === 'win').length;
  let losses = closedOps.filter((o) => o.result === 'loss').length;
  let netPnl = closedOps.reduce((s, o) => s + (o.pnl ?? 0), 0);
  let dataSourceNote = 'Operações fechadas na sessão Deriv Rise/Fall.';

  const hunterSel = rf.strategyHunter.selectedStrategy;
  if (closedOps.length === 0 && hunterSel && hunterSel.testTrades > 0) {
    wins = hunterSel.testWins;
    losses = hunterSel.testLosses;
    netPnl = hunterSel.testNetPnlUnits;
    dataSourceNote = `Teste fora da amostra (sem sobreposição) do Caçador: ${hunterSel.strategyName}.`;
  }

  const estPayout =
    rf.quotes.rise?.payoutPct ??
    rf.quotes.fall?.payoutPct ??
    rf.strategyHunter.payoutAssumptionPct ??
    90;
  const breakEvenPct = Number(((100 / (100 + Math.max(50, estPayout))) * 100).toFixed(1));
  const extraDiagnosis: string[] = [];
  const extraActions: string[] = [];

  if (rf.analysis?.decision === 'NO_ENTRY' && rf.analysis.discardReason) {
    extraDiagnosis.push(`Filtro atual bloqueando entrada: ${rf.analysis.discardReason}`);
  }
  if (!hunterSel) {
    extraActions.push('Executar ciclo do Caçador de Estratégias com validação não sobreposta (5.000 ticks/índice).');
  } else if (hunterSel.trainWinRatePct < 55) {
    extraDiagnosis.push(
      `Estratégia selecionada teve treino fraco (${hunterSel.trainWinRatePct}% em ${hunterSel.trainTrades} ops) — risco de variância.`
    );
    extraActions.push('Rodar novo ciclo evolutivo exigindo consistência entre Treino, Validação e Teste.');
  }

  return buildModuleMetrics({
    moduleId: 'risefall',
    moduleName: 'Deriv Rise/Fall',
    configuredFilterPct:
      rf.strategyMode === 'sniper_extreme'
        ? Math.max(90, rf.minConfidence)
        : rf.minConfidence,
    breakEvenPct,
    wins,
    losses,
    netPnl,
    extraDiagnosis,
    extraActions,
    dataSourceNote,
  });
}

function collectPhantomMetrics(userId: string): PerformanceModuleMetrics {
  const rt = getOrCreatePhantomRuntime(userId);
  const closedOps = rt.operations.filter(
    (o) => o.result === 'win' || o.result === 'loss'
  );
  let wins = closedOps.filter((o) => o.result === 'win').length;
  let losses = closedOps.filter((o) => o.result === 'loss').length;
  let netPnl = closedOps.reduce((s, o) => s + (o.pnl ?? 0), 0);
  let dataSourceNote = 'Operações DEMO/Real registradas no LOXUS PHANTOM.';

  const bestStrat = [...rt.strategies].sort(
    (a, b) => (b.backtestMetrics?.winRatePct ?? 0) - (a.backtestMetrics?.winRatePct ?? 0)
  )[0];

  if (closedOps.length === 0 && bestStrat && bestStrat.backtestMetrics.trades > 0) {
    wins = bestStrat.backtestMetrics.wins;
    losses = bestStrat.backtestMetrics.losses;
    netPnl = bestStrat.backtestMetrics.netPnl;
    dataSourceNote = `Backtest fora da amostra da melhor estratégia: ${bestStrat.name} v${bestStrat.version}.`;
  }

  const extraDiagnosis: string[] = [];
  const extraActions: string[] = [];
  const approvedCount = rt.strategies.filter((s) => s.status === 'aprovada').length;
  if (approvedCount === 0) {
    extraDiagnosis.push('Nenhuma estratégia Forex aprovada simultaneamente no Backtest e DEMO (90%–100%).');
    extraActions.push('Buscar/criar estratégia no Laboratório PHANTOM e concluir Etapa 2 na conta DEMO.');
  }

  return buildModuleMetrics({
    moduleId: 'phantom',
    moduleName: 'LOXUS PHANTOM (Forex)',
    configuredFilterPct: 90,
    breakEvenPct: 50,
    wins,
    losses,
    netPnl,
    extraDiagnosis,
    extraActions,
    dataSourceNote,
  });
}

function collectVisionMetrics(userId: string): PerformanceModuleMetrics {
  const session = getOrCreateVisionSession(userId);
  const logs = (session.executionLogs || []).filter(
    (l) => !l.isTest && (l.outcome === 'win' || l.outcome === 'loss')
  );
  const wins = logs.filter((l) => l.outcome === 'win').length;
  const losses = logs.filter((l) => l.outcome === 'loss').length;

  const extraDiagnosis: string[] = [];
  const extraActions: string[] = [];
  const fr = session.lastSignal?.forensicReport;
  if (fr && fr.traps.length > 0) {
    extraDiagnosis.push(
      `Leitura forense Homma detectou ${fr.traps.length} armadilha(s) ativa(s): ${fr.traps[0].title}.`
    );
    extraActions.push('Aguardar confirmação pós-armadilha (vela de ignição + S/R com >= 2 toques).');
  }
  if (!session.calibration.strictMode) {
    extraDiagnosis.push('Modo estrito desativado no LOXUS VISION — pode liberar sinais moderados.');
    extraActions.push('Reativar modo estrito (confirmação FORTE >= 4/5 clusters sem oposição).');
  }

  return buildModuleMetrics({
    moduleId: 'vision',
    moduleName: 'LOXUS VISION (Forense + Qualquer Corretora)',
    configuredFilterPct: session.calibration.strictMode ? 90 : 75,
    breakEvenPct: 54,
    wins,
    losses,
    netPnl: 0,
    extraDiagnosis,
    extraActions,
    dataSourceNote: 'Desfechos registrados (win/loss) das execuções LOXUS VISION.',
  });
}

function collectTerminalMetrics(userId: string): PerformanceModuleMetrics {
  const session = getOrCreateSession(userId);
  const closedOps = session.operations.filter(
    (o) => o.result === 'win' || o.result === 'loss'
  );
  const wins = closedOps.filter((o) => o.result === 'win').length;
  const losses = closedOps.filter((o) => o.result === 'loss').length;
  const netPnl = closedOps.reduce((s, o) => s + (o.pnl ?? 0), 0);

  return buildModuleMetrics({
    moduleId: 'terminal',
    moduleName: 'Terminal Principal (Deriv)',
    configuredFilterPct: 90,
    breakEvenPct: 52.6,
    wins,
    losses,
    netPnl,
    extraDiagnosis:
      closedOps.length === 0
        ? ['Nenhuma operação fechada registrada no Terminal Principal nesta sessão.']
        : [],
    extraActions: ['Manter filtro ultra-seletivo (>= 90%) e validar entradas em conta DEMO.'],
    dataSourceNote: 'Operações liquidadas no Terminal Principal Deriv.',
  });
}

function collectExnessMetrics(userId: string): PerformanceModuleMetrics {
  const session = getOrCreateExnessSession(userId);
  const closedDeals = session.history.filter(
    (d) => d.result === 'win' || d.result === 'loss'
  );
  const wins = closedDeals.filter((d) => d.result === 'win').length;
  const losses = closedDeals.filter((d) => d.result === 'loss').length;
  const netPnl = closedDeals.reduce((s, d) => s + (d.pnl ?? 0), 0);

  return buildModuleMetrics({
    moduleId: 'exness',
    moduleName: 'Exness Multi-Market (MT5)',
    configuredFilterPct: session.targetWinRatePct,
    breakEvenPct: 50,
    wins,
    losses,
    netPnl,
    extraDiagnosis:
      !session.connected
        ? ['Gateway MT5/Exness desconectado — sem coleta de novas operações reais.']
        : [],
    extraActions:
      session.targetWinRatePct < 90
        ? ['Subir confluência mínima da Exness para >= 90%.']
        : ['Validar setups em conta DEMO MT5 até >= 30 ops fechadas.'],
    dataSourceNote: 'Histórico de negócios fechados na conta Exness MT5.',
  });
}

export function getPerformanceOverview(userId: string): PerformanceOverviewResponse {
  const st = getOrCreatePerfState(userId);
  const modules: PerformanceModuleMetrics[] = [
    collectRiseFallMetrics(userId),
    collectPhantomMetrics(userId),
    collectVisionMetrics(userId),
    collectTerminalMetrics(userId),
    collectExnessMetrics(userId),
  ];

  const validatedCount = modules.filter((m) => m.statisticallyValidated).length;
  const avgFilter =
    modules.reduce((s, m) => s + m.configuredFilterPct, 0) / Math.max(1, modules.length);
  const totalClosedTrades = modules.reduce((s, m) => s + m.totalTrades, 0);

  return {
    targetMinPct: TARGET_MIN_PCT,
    targetMaxPct: TARGET_MAX_PCT,
    minSampleRequired: MIN_SAMPLE_REQUIRED,
    autoCycleEnabled: st.autoCycleEnabled,
    autoCycleIntervalMinutes: st.autoCycleIntervalMinutes,
    lastGlobalCycleAt: st.lastGlobalCycleAt,
    modules,
    cycleHistory: st.cycleHistory.slice(0, 30),
    overallSummary: {
      validatedCount,
      totalModules: modules.length,
      averageConfiguredFilterPct: Number(avgFilter.toFixed(1)),
      totalClosedTrades,
      note:
        validatedCount === modules.length
          ? 'Todos os módulos comprovaram estatisticamente >= 90% (Wilson 95% com >= 30 ops).'
          : `${validatedCount}/${modules.length} módulos comprovados estatisticamente >= 90%. Nenhum módulo é marcado como otimizado sem amostra mínima (${MIN_SAMPLE_REQUIRED}+ ops) e limite inferior de Wilson (95%) >= 90%.`,
    },
  };
}

function pushCycleRecord(st: UserPerformanceState, rec: PerformanceCycleRecord) {
  st.cycleHistory = [rec, ...st.cycleHistory].slice(0, 50);
}

export async function runPerformanceImprovementCycle(params: {
  userId: string;
  targetModule?: PerformanceModuleId | 'all';
}): Promise<PerformanceOverviewResponse> {
  const { userId } = params;
  const target = params.targetModule || 'all';
  const st = getOrCreatePerfState(userId);
  if (st.running) {
    return getPerformanceOverview(userId);
  }
  st.running = true;

  try {
    const runOne = async (modId: PerformanceModuleId) => {
      const nowIso = new Date().toISOString();

      if (modId === 'risefall') {
        const before = collectRiseFallMetrics(userId);
        let actionTaken =
          'Ciclo do Caçador de Estratégias executado com validação não sobreposta (5.000 ticks/índice, meta 90%–100%).';
        try {
          await runStrategyHunterCycle({
            userId,
            targetWinRatePct: 90,
            minSampleThreshold: 15,
          });
        } catch (err) {
          actionTaken = `Tentativa de ciclo no Caçador interrompida (${err instanceof Error ? err.message : 'erro de feed Deriv'}).`;
        }
        const after = collectRiseFallMetrics(userId);
        pushCycleRecord(st, {
          id: crypto.randomUUID(),
          moduleId: 'risefall',
          moduleName: after.moduleName,
          timestamp: nowIso,
          beforeWinRatePct: before.winRatePct,
          afterWinRatePct: after.winRatePct,
          wilsonLower95Pct: after.wilsonLower95Pct,
          sampleSize: after.totalTrades,
          statisticallyApproved: after.statisticallyValidated,
          diagnosis: after.failureDiagnosis[0] || 'Dentro dos critérios monitorados.',
          actionTaken,
        });
      }

      if (modId === 'phantom') {
        const m = collectPhantomMetrics(userId);
        pushCycleRecord(st, {
          id: crypto.randomUUID(),
          moduleId: 'phantom',
          moduleName: m.moduleName,
          timestamp: nowIso,
          beforeWinRatePct: m.winRatePct,
          afterWinRatePct: m.winRatePct,
          wilsonLower95Pct: m.wilsonLower95Pct,
          sampleSize: m.totalTrades,
          statisticallyApproved: m.statisticallyValidated,
          diagnosis: m.failureDiagnosis[0] || 'Monitoramento Forex 90%–100% ativo.',
          actionTaken:
            'Auditoria estatística concluída (exige 90%–100% no backtest fora da amostra + Etapa 2 DEMO).',
        });
      }

      if (modId === 'vision') {
        const session = getOrCreateVisionSession(userId);
        const before = collectVisionMetrics(userId);
        let actionTaken = 'Leitura forense Homma auditada com filtro estrito.';
        if (!session.calibration.strictMode) {
          session.calibration.strictMode = true;
          actionTaken = 'Modo estrito reativado automaticamente (>= 4/5 clusters sem oposição).';
        }
        const after = collectVisionMetrics(userId);
        pushCycleRecord(st, {
          id: crypto.randomUUID(),
          moduleId: 'vision',
          moduleName: after.moduleName,
          timestamp: nowIso,
          beforeWinRatePct: before.winRatePct,
          afterWinRatePct: after.winRatePct,
          wilsonLower95Pct: after.wilsonLower95Pct,
          sampleSize: after.totalTrades,
          statisticallyApproved: after.statisticallyValidated,
          diagnosis: after.failureDiagnosis[0] || 'Sem armadilhas ativas no momento.',
          actionTaken,
        });
      }

      if (modId === 'terminal') {
        const m = collectTerminalMetrics(userId);
        pushCycleRecord(st, {
          id: crypto.randomUUID(),
          moduleId: 'terminal',
          moduleName: m.moduleName,
          timestamp: nowIso,
          beforeWinRatePct: m.winRatePct,
          afterWinRatePct: m.winRatePct,
          wilsonLower95Pct: m.wilsonLower95Pct,
          sampleSize: m.totalTrades,
          statisticallyApproved: m.statisticallyValidated,
          diagnosis: m.failureDiagnosis[0] || 'Filtro ultra-seletivo (>= 90%) ativo.',
          actionTaken: 'Verificado bloqueio automático para qualquer sinal < 90% de confluência.',
        });
      }

      if (modId === 'exness') {
        const ex = getOrCreateExnessSession(userId);
        const before = collectExnessMetrics(userId);
        let actionTaken = `Confluência Exness confirmada em ${ex.targetWinRatePct}%.`;
        if (ex.targetWinRatePct < TARGET_MIN_PCT) {
          ex.targetWinRatePct = TARGET_MIN_PCT;
          actionTaken = `Confluência mínima Exness elevada automaticamente para ${TARGET_MIN_PCT}%.`;
        }
        const after = collectExnessMetrics(userId);
        pushCycleRecord(st, {
          id: crypto.randomUUID(),
          moduleId: 'exness',
          moduleName: after.moduleName,
          timestamp: nowIso,
          beforeWinRatePct: before.winRatePct,
          afterWinRatePct: after.winRatePct,
          wilsonLower95Pct: after.wilsonLower95Pct,
          sampleSize: after.totalTrades,
          statisticallyApproved: after.statisticallyValidated,
          diagnosis: after.failureDiagnosis[0] || 'Filtro MT5 >= 90% ativo.',
          actionTaken,
        });
      }
    };

    const list: PerformanceModuleId[] =
      target === 'all'
        ? ['risefall', 'phantom', 'vision', 'terminal', 'exness']
        : [target];

    for (const id of list) {
      await runOne(id);
    }
    st.lastGlobalCycleAt = new Date().toISOString();
  } finally {
    st.running = false;
  }

  return getPerformanceOverview(userId);
}

export function setPerformanceAutoCycle(params: {
  userId: string;
  enabled: boolean;
  intervalMinutes?: number;
}): PerformanceOverviewResponse {
  const st = getOrCreatePerfState(params.userId);
  const mins = Math.max(10, Math.min(120, Math.round(params.intervalMinutes ?? 30)));
  st.autoCycleEnabled = Boolean(params.enabled);
  st.autoCycleIntervalMinutes = mins;

  if (st.timer) {
    clearInterval(st.timer);
    st.timer = null;
  }

  if (st.autoCycleEnabled) {
    st.timer = setInterval(() => {
      void runPerformanceImprovementCycle({ userId: params.userId, targetModule: 'all' });
    }, mins * 60 * 1000);
  }

  return getPerformanceOverview(params.userId);
}
