import React, { useEffect, useState } from 'react';
import { Save, Target, Wallet } from 'lucide-react';
import { formatMoney } from '../lib/format';
import { GoalType, TradingConfig } from '../types/loxus';

interface GoalsEntriesViewProps {
  config: TradingConfig;
  confirmedNetPnl: number;
  currency?: string;
  onSaveConfig: (next: TradingConfig) => Promise<void>;
}

const GOAL_PRESETS = [100, 200, 500];
const ENTRY_PRESETS = [2, 5, 10, 20];

export const GoalsEntriesView: React.FC<GoalsEntriesViewProps> = ({
  config,
  confirmedNetPnl,
  currency = 'USD',
  onSaveConfig,
}) => {
  const [draft, setDraft] = useState<TradingConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedMsg(null);

    if (draft.entryAmount <= 0 || draft.maxEntryLimit <= 0) {
      setErrorMsg('Os valores de entrada e limite máximo devem ser maiores que zero.');
      return;
    }
    if (draft.entryAmount > draft.maxEntryLimit) {
      setErrorMsg('O valor de entrada nunca pode ultrapassar o limite máximo autorizado.');
      return;
    }
    if (draft.goalAmount <= 0) {
      setErrorMsg('O valor da meta deve ser maior que zero.');
      return;
    }

    setSaving(true);
    try {
      await onSaveConfig(draft);
      setSavedMsg('Meta e parâmetros de entrada salvos e sincronizados com segurança.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  };

  const progressPct =
    draft.goalAmount > 0
      ? Math.max(0, Math.min(100, (confirmedNetPnl / draft.goalAmount) * 100))
      : 0;

  return (
    <form onSubmit={handleSave} className="space-y-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-white">
            Metas e Valor de Entrada
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Defina seu objetivo de resultado líquido e os limites rigorosos de capital por operação ({currency}).
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="min-h-[42px] px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white text-sm font-semibold flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap self-start"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'Salvando...' : 'Salvar configurações'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
          {errorMsg}
        </div>
      )}
      {savedMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
          {savedMsg}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Goal Configuration */}
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2.5 text-blue-400">
            <Target className="w-5 h-5" />
            <h3 className="font-display text-lg font-semibold text-white">
              Escolha da Meta
            </h3>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300">Tipo de meta</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'daily', label: 'Diária' },
                  { id: 'weekly', label: 'Semanal' },
                  { id: 'monthly', label: 'Mensal' },
                  { id: 'custom', label: 'Personalizada' },
                ] as Array<{ id: GoalType; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDraft({ ...draft, goalType: item.id })}
                  className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    draft.goalType === item.id
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-[#080B14] border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300">Valores sugeridos ({currency})</label>
            <div className="flex flex-wrap gap-2">
              {GOAL_PRESETS.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDraft({ ...draft, goalAmount: val })}
                  className={`px-3.5 py-2 rounded-lg text-xs font-mono-tabular font-semibold border transition-colors cursor-pointer ${
                    draft.goalAmount === val
                      ? 'bg-violet-600/25 border-violet-500 text-white'
                      : 'bg-[#080B14] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {formatMoney(val, currency)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="goalAmount" className="text-xs font-medium text-slate-300">
              Valor personalizado da meta ({currency})
            </label>
            <input
              id="goalAmount"
              type="number"
              min={1}
              step="1"
              value={draft.goalAmount}
              onChange={(e) =>
                setDraft({ ...draft, goalAmount: Math.max(1, Number(e.target.value) || 0) })
              }
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="pt-3 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Lucro líquido confirmado vs Meta</span>
              <span className="font-mono-tabular text-white font-semibold">
                {formatMoney(confirmedNetPnl, currency)} / {formatMoney(draft.goalAmount, currency)} ({progressPct.toFixed(0)}%)
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-blue-500 to-violet-500 transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <p className="text-xs text-slate-400 leading-relaxed pt-1">
              A meta é um objetivo operacional, nunca uma promessa de ganho. A LOXUS AI nunca aumenta o risco nem força operações para tentar atingi-la.
            </p>
          </div>
        </div>

        {/* Entry Value Configuration */}
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2.5 text-violet-400">
            <Wallet className="w-5 h-5" />
            <h3 className="font-display text-lg font-semibold text-white">
              Valor de Entrada
            </h3>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300">Modo de entrada</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, entryMode: 'fixed' })}
                className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  draft.entryMode === 'fixed'
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#080B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Valor fixo por operação
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, entryMode: 'custom' })}
                className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  draft.entryMode === 'custom'
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#080B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Configuração personalizada
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300">Atalhos de valor ({currency})</label>
            <div className="flex flex-wrap gap-2">
              {ENTRY_PRESETS.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      entryAmount: val,
                      maxEntryLimit: Math.max(draft.maxEntryLimit, val),
                    })
                  }
                  className={`px-3.5 py-2 rounded-lg text-xs font-mono-tabular font-semibold border transition-colors cursor-pointer ${
                    draft.entryAmount === val
                      ? 'bg-blue-600/25 border-blue-500 text-white'
                      : 'bg-[#080B14] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {formatMoney(val, currency)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="entryAmount" className="text-xs font-medium text-slate-300">
                Valor por operação ({currency})
              </label>
              <input
                id="entryAmount"
                type="number"
                min={1}
                step="0.5"
                value={draft.entryAmount}
                onChange={(e) =>
                  setDraft({ ...draft, entryAmount: Math.max(1, Number(e.target.value) || 0) })
                }
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="maxEntryLimit" className="text-xs font-medium text-slate-300">
                Limite máximo autorizado ({currency})
              </label>
              <input
                id="maxEntryLimit"
                type="number"
                min={1}
                step="1"
                value={draft.maxEntryLimit}
                onChange={(e) =>
                  setDraft({ ...draft, maxEntryLimit: Math.max(1, Number(e.target.value) || 0) })
                }
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="expirationMinutes" className="text-xs font-medium text-slate-300">
                Expiração da ordem (minutos)
              </label>
              <select
                id="expirationMinutes"
                value={draft.expirationMinutes}
                onChange={(e) =>
                  setDraft({ ...draft, expirationMinutes: Number(e.target.value) })
                }
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
              >
                <option value={1}>1 minuto</option>
                <option value={5}>5 minutos</option>
                <option value={15}>15 minutos</option>
              </select>
            </div>

            <div className="flex items-end">
              <label className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] border border-slate-800 flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs text-slate-200 font-medium">
                  Autorizar modo automático
                </span>
                <input
                  type="checkbox"
                  checked={draft.autoModeAuthorized}
                  onChange={(e) =>
                    setDraft({ ...draft, autoModeAuthorized: e.target.checked })
                  }
                  className="w-4 h-4 accent-blue-600"
                />
              </label>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed pt-2 border-t border-slate-800/80">
            Proteção fixa: a LOXUS AI nunca dobra entradas após derrota (sem Martingale) e nunca ultrapassa o limite máximo autorizado.
          </p>
        </div>
      </div>
    </form>
  );
};
