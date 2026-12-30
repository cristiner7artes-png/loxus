import React, { useEffect, useState } from 'react';
import { AlertOctagon, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { EngineSnapshot, SystemLogEntry, TradingConfig } from '../types/loxus';

interface RiskManagementViewProps {
  config: TradingConfig;
  snapshot: EngineSnapshot;
  logs: SystemLogEntry[];
  currency?: string;
  onSaveConfig: (next: TradingConfig) => Promise<void>;
  onAuthorizeResume: () => Promise<void>;
}

export const RiskManagementView: React.FC<RiskManagementViewProps> = ({
  config,
  snapshot,
  logs,
  currency = 'USD',
  onSaveConfig,
  onAuthorizeResume,
}) => {
  const [draft, setDraft] = useState<TradingConfig>(config);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await onSaveConfig({
        ...draft,
        consecutiveLossLimit: Math.max(1, Math.min(20, draft.consecutiveLossLimit)),
      });
      setMessage('Limites de gerenciamento de risco atualizados.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-white">
            Gerenciamento de Risco
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Módulo independente do modelo de IA. Valida perdas consecutivas, exposição, saldo e idempotência antes de qualquer ordem.
          </p>
        </div>
      </div>

      {/* Active Pause Alert */}
      {snapshot.status === 'paused' && snapshot.pauseReason && (
        <div className="p-5 rounded-xl bg-amber-950/40 border border-amber-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
              <AlertOctagon className="w-4 h-4 shrink-0" />
              <span>Automação pausada pelo controle de segurança</span>
            </div>
            <p className="text-xs text-slate-200">{snapshot.pauseReason}</p>
          </div>
          <button
            type="button"
            onClick={onAuthorizeResume}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Autorizar retomada</span>
          </button>
        </div>
      )}

      {message && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
          {message}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-6"
      >
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2 text-blue-400">
            <ShieldCheck className="w-5 h-5" />
            <h3 className="font-display text-lg font-semibold text-white">
              Regras e Trava de Segurança
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            Padrão inicial: 2 losses consecutivos · Sem Martingale
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="consecutiveLossLimit" className="text-xs font-medium text-slate-300">
              Limite de perdas consecutivas
            </label>
            <input
              id="consecutiveLossLimit"
              type="number"
              min={1}
              max={20}
              value={draft.consecutiveLossLimit}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  consecutiveLossLimit: Math.max(1, Math.min(20, Number(e.target.value) || 2)),
                })
              }
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
            />
            <p className="text-xs text-slate-500">
              Ao atingir esse número de derrotas seguidas, a IA pausa e pede sua autorização.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxLossPerTrade" className="text-xs font-medium text-slate-300">
              Prejuízo máximo por operação ({currency})
            </label>
            <input
              id="maxLossPerTrade"
              type="number"
              min={1}
              value={draft.maxLossPerTrade}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  maxLossPerTrade: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxDailyLoss" className="text-xs font-medium text-slate-300">
              Prejuízo máximo diário ({currency})
            </label>
            <input
              id="maxDailyLoss"
              type="number"
              min={1}
              value={draft.maxDailyLoss}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  maxDailyLoss: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxConcurrentExposure" className="text-xs font-medium text-slate-300">
              Máximo de operações abertas
            </label>
            <input
              id="maxConcurrentExposure"
              type="number"
              min={1}
              max={10}
              value={draft.maxConcurrentExposure}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  maxConcurrentExposure: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                })
              }
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2 flex items-end">
            <label className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-[#080B14] border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-slate-200 font-medium">
                Pausa automática obrigatória ao atingir limites de risco ou meta
              </span>
              <input
                type="checkbox"
                checked={draft.autoPauseEnabled}
                onChange={(e) =>
                  setDraft({ ...draft, autoPauseEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            Proteções permanentes: Verificação de saldo · Proteção contra ordens duplicadas (idempotência) · Bloqueio de Martingale.
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white text-sm font-semibold flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap self-start"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Salvando...' : 'Salvar limites de risco'}</span>
          </button>
        </div>
      </form>

      {/* Audit & Risk Logs */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-lg font-semibold text-white">
          Registros de Auditoria e Segurança
        </h3>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-400">
            Nenhum evento de risco ou auditoria registrado nesta conta ainda.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {logs.slice(0, 15).map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <span className="font-semibold text-slate-200">{log.category}</span>
                  <span className="mx-2 text-slate-500" aria-hidden="true">·</span>
                  <span
                    className={
                      log.level === 'risk' || log.level === 'error'
                        ? 'text-rose-400'
                        : log.level === 'warning'
                          ? 'text-amber-400'
                          : 'text-blue-400'
                    }
                  >
                    {log.level.toUpperCase()}
                  </span>
                  <p className="text-slate-300">{log.message}</p>
                </div>
                <span className="font-mono-tabular text-slate-500 whitespace-nowrap">
                  {log.timestampIso
                    ? new Date(log.timestampIso).toLocaleString('pt-BR')
                    : 'Registrado'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
