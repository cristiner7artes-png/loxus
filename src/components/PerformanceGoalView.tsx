import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  PerformanceModuleId,
  PerformanceOverviewResponse,
} from '../types/loxus';

interface PerformanceGoalViewProps {
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  onNavigateModule: (moduleId: PerformanceModuleId) => void;
}

export const PerformanceGoalView: React.FC<PerformanceGoalViewProps> = ({
  apiFetch,
  onNavigateModule,
}) => {
  const [data, setData] = useState<PerformanceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningTarget, setRunningTarget] = useState<PerformanceModuleId | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<PerformanceOverviewResponse>('/api/performance/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar validação estatística.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunCycle = async (target: PerformanceModuleId | 'all') => {
    setRunningTarget(target);
    setError(null);
    try {
      const res = await apiFetch<PerformanceOverviewResponse>('/api/performance/improve', {
        method: 'POST',
        body: JSON.stringify({ moduleId: target }),
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ciclo de melhoria.');
    } finally {
      setRunningTarget(null);
    }
  };

  const handleToggleAutoCycle = async () => {
    if (!data) return;
    setError(null);
    try {
      const res = await apiFetch<PerformanceOverviewResponse>('/api/performance/auto-cycle', {
        method: 'POST',
        body: JSON.stringify({
          enabled: !data.autoCycleEnabled,
          intervalMinutes: data.autoCycleIntervalMinutes || 30,
        }),
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar ciclo automático.');
    }
  };

  const statusColor = (status: string) => {
    if (status === 'validated_90_plus') return 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10';
    if (status === 'promising_needs_sample') return 'text-sky-300 border-sky-500/40 bg-sky-500/10';
    if (status === 'improving') return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
    if (status === 'below_target') return 'text-rose-400 border-rose-500/40 bg-rose-500/10';
    return 'text-slate-300 border-slate-700 bg-slate-800/40';
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-white font-bold text-lg">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <span>Meta Permanente 90%–100% · Validação Estatística</span>
            </div>
            <p className="text-xs text-slate-400 max-w-3xl leading-relaxed">
              Orienta a pesquisa, seleção e melhoria contínua em todos os módulos. Nenhum módulo é aprovado apenas por porcentagem bruta: exige <strong className="text-slate-200">amostra mínima (30+ ops independentes)</strong> e <strong className="text-slate-200">limite inferior de Wilson (95%) &ge; 90%</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleAutoCycle()}
              disabled={!data}
              className={`px-3.5 py-2.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                data?.autoCycleEnabled
                  ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-[#080B14] border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {data?.autoCycleEnabled
                ? `Ciclo Auto ON (${data.autoCycleIntervalMinutes}m)`
                : 'Ativar Ciclo Automático'}
            </button>
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading || runningTarget !== null}
              className="px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunCycle('all')}
              disabled={runningTarget !== null}
              className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {runningTarget === 'all' ? 'Executando ciclo...' : 'Executar Ciclo em Todos'}
              </span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {data && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
              <div className="text-[11px] text-slate-400">Comprovados &ge; 90%</div>
              <div className="font-mono-tabular text-xl font-bold text-white mt-0.5">
                {data.overallSummary.validatedCount}/{data.overallSummary.totalModules}
              </div>
            </div>
            <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
              <div className="text-[11px] text-slate-400">Filtro Médio Configurado</div>
              <div className="font-mono-tabular text-xl font-bold text-emerald-400 mt-0.5">
                {data.overallSummary.averageConfiguredFilterPct}%
              </div>
            </div>
            <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
              <div className="text-[11px] text-slate-400">Ops Fechadas Avaliadas</div>
              <div className="font-mono-tabular text-xl font-bold text-white mt-0.5">
                {data.overallSummary.totalClosedTrades}
              </div>
            </div>
            <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
              <div className="text-[11px] text-slate-400">Último Ciclo</div>
              <div className="text-sm font-semibold text-slate-200 mt-1.5">
                {data.lastGlobalCycleAt
                  ? new Date(data.lastGlobalCycleAt).toLocaleTimeString('pt-BR')
                  : 'Ainda não executado'}
              </div>
            </div>
          </div>
        )}

        {data && (
          <p className="text-xs text-slate-400 leading-relaxed">{data.overallSummary.note}</p>
        )}
      </div>

      {/* Per-Module Cards */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.modules.map((m) => (
            <div
              key={m.moduleId}
              className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3.5 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">{m.moduleName}</h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">{m.dataSourceNote}</p>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-1 rounded border whitespace-nowrap ${statusColor(m.status)}`}
                  >
                    {m.statisticallyValidated ? (
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Validado 90%+
                      </span>
                    ) : m.status === 'below_target' ? (
                      <span className="inline-flex items-center gap-1">
                        <XCircle className="w-3 h-3" /> Abaixo da meta
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Em validação
                      </span>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">Assertividade</div>
                    <div className="font-mono-tabular font-bold text-white text-sm">
                      {m.totalTrades > 0 ? `${m.winRatePct}%` : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">Wilson 95% (Mín)</div>
                    <div
                      className={`font-mono-tabular font-bold text-sm ${
                        m.wilsonLower95Pct >= 90
                          ? 'text-emerald-400'
                          : m.wilsonLower95Pct >= m.breakEvenPct
                            ? 'text-amber-300'
                            : 'text-rose-400'
                      }`}
                    >
                      {m.totalTrades > 0 ? `${m.wilsonLower95Pct}%` : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">Amostra</div>
                    <div className="font-mono-tabular font-bold text-slate-200 text-sm">
                      {m.wins}V/{m.losses}D ({m.totalTrades})
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">Filtro Atual</div>
                    <div className="font-mono-tabular font-bold text-sky-300 text-sm">
                      &ge; {m.configuredFilterPct}%
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                  <span>Empate: <strong className="text-slate-200">{m.breakEvenPct}%</strong></span>
                  <span>p-valor: <strong className="text-slate-200 font-mono-tabular">{m.pValueVsBreakEven.toFixed(4)}</strong></span>
                  <span>Distância p/ meta (Wilson): <strong className="text-amber-300">{m.gapToTargetPct} pts</strong></span>
                </div>

                {m.failureDiagnosis.length > 0 && (
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5 space-y-1 text-[11px]">
                    <div className="font-semibold text-amber-300">Falhas diagnosticadas</div>
                    {m.failureDiagnosis.slice(0, 3).map((d, i) => (
                      <div key={i} className="text-slate-300 leading-snug">• {d}</div>
                    ))}
                  </div>
                )}

                {m.recommendedActions.length > 0 && (
                  <div className="text-[11px] text-slate-400 space-y-0.5">
                    <div className="font-semibold text-slate-300">Próxima melhoria:</div>
                    {m.recommendedActions.slice(0, 2).map((a, i) => (
                      <div key={i}>→ {a}</div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800/70">
                <button
                  type="button"
                  onClick={() => void handleRunCycle(m.moduleId)}
                  disabled={runningTarget !== null}
                  className="px-3 py-2 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>{runningTarget === m.moduleId ? 'Analisando...' : 'Otimizar & Validar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule(m.moduleId)}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Abrir Módulo
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Cycle History */}
      {data && data.cycleHistory.length > 0 && (
        <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">
            Histórico de Ciclos Contínuos de Melhoria ({data.cycleHistory.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Horário</th>
                  <th className="py-2 pr-3">Módulo</th>
                  <th className="py-2 pr-3">Acerto</th>
                  <th className="py-2 pr-3">Wilson 95%</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Ação Executada</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {data.cycleHistory.slice(0, 15).map((rec) => (
                  <tr key={rec.id}>
                    <td className="py-2 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {new Date(rec.timestamp).toLocaleTimeString('pt-BR')}
                    </td>
                    <td className="py-2 pr-3 font-medium text-slate-200 whitespace-nowrap">
                      {rec.moduleName}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular text-white whitespace-nowrap">
                      {rec.sampleSize > 0 ? `${rec.afterWinRatePct}% (${rec.sampleSize})` : '—'}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular text-amber-300 whitespace-nowrap">
                      {rec.sampleSize > 0 ? `${rec.wilsonLower95Pct}%` : '—'}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {rec.statisticallyApproved ? (
                        <span className="text-emerald-400 font-semibold">Aprovado</span>
                      ) : (
                        <span className="text-amber-300 font-semibold">Em evolução</span>
                      )}
                    </td>
                    <td className="py-2 text-slate-400">{rec.actionTaken}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
