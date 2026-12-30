import React from 'react';
import { Award, RotateCcw } from 'lucide-react';
import { formatMoney } from '../lib/format';

interface GoalAchievedBannerProps {
  goalAmount: number;
  confirmedNetPnl: number;
  currency?: string;
  totalOperations: number;
  wins: number;
  losses: number;
  achievedAt: string | null;
  onStartNewSession: () => Promise<void>;
}

export const GoalAchievedBanner: React.FC<GoalAchievedBannerProps> = ({
  goalAmount,
  confirmedNetPnl,
  currency = 'USD',
  totalOperations,
  wins,
  losses,
  achievedAt,
  onStartNewSession,
}) => {
  return (
    <div className="bg-gradient-to-r from-blue-950/70 via-violet-950/60 to-slate-900 border border-blue-500/50 rounded-xl p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="p-2.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 shrink-0">
            <Award className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
              SUA META JÁ FOI BATIDA!
            </h3>
            <p className="text-xs text-slate-300">
              Novas entradas foram interrompidas automaticamente. A LOXUS AI permanecerá pausada até que você configure uma nova sessão e autorize novamente.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onStartNewSession}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap self-start md:self-center"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Configurar nova sessão</span>
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-4 border-t border-slate-800/80 text-xs">
        <div>
          <p className="text-slate-400">Meta estabelecida</p>
          <p className="font-mono-tabular text-sm font-semibold text-white mt-0.5">
            {formatMoney(goalAmount, currency)}
          </p>
        </div>
        <div>
          <p className="text-slate-400">Lucro líquido alcançado</p>
          <p className="font-mono-tabular text-sm font-semibold text-emerald-400 mt-0.5">
            {formatMoney(confirmedNetPnl, currency)}
          </p>
        </div>
        <div>
          <p className="text-slate-400">Operações</p>
          <p className="font-mono-tabular text-sm font-semibold text-white mt-0.5">
            {totalOperations}
          </p>
        </div>
        <div>
          <p className="text-slate-400">Vitórias</p>
          <p className="font-mono-tabular text-sm font-semibold text-emerald-400 mt-0.5">
            {wins}
          </p>
        </div>
        <div>
          <p className="text-slate-400">Derrotas</p>
          <p className="font-mono-tabular text-sm font-semibold text-rose-400 mt-0.5">
            {losses}
          </p>
        </div>
        <div>
          <p className="text-slate-400">Horário atingido</p>
          <p className="font-mono-tabular text-sm font-semibold text-white mt-0.5">
            {achievedAt ? new Date(achievedAt).toLocaleTimeString('pt-BR') : '—'}
          </p>
        </div>
      </div>
    </div>
  );
};
