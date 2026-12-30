import React, { useMemo, useState } from 'react';
import { History, Trash2 } from 'lucide-react';
import { formatMoney, formatSignedMoney } from '../lib/format';
import { TradeOperation } from '../types/loxus';

interface OperationsHistoryViewProps {
  operations: TradeOperation[];
  currency?: string;
  onClearHistory?: () => Promise<void>;
}

type PeriodFilter = 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export const OperationsHistoryView: React.FC<OperationsHistoryViewProps> = ({
  operations,
  currency = 'USD',
  onClearHistory,
}) => {
  const [period, setPeriod] = useState<PeriodFilter>('7d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const filtered = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const oneDayMs = 24 * 60 * 60 * 1000;

    return operations.filter((op) => {
      const ts = new Date(op.executedAt).getTime();
      if (Number.isNaN(ts)) return true;

      if (period === 'today') return ts >= startOfToday;
      if (period === 'yesterday') {
        return ts >= startOfToday - oneDayMs && ts < startOfToday;
      }
      if (period === '7d') return ts >= now.getTime() - 7 * oneDayMs;
      if (period === '30d') return ts >= now.getTime() - 30 * oneDayMs;
      if (period === 'custom') {
        const s = customStart ? new Date(customStart).getTime() : -Infinity;
        const e = customEnd ? new Date(customEnd).getTime() + oneDayMs - 1 : Infinity;
        return ts >= s && ts <= e;
      }
      return true;
    });
  }, [operations, period, customStart, customEnd]);

  const handleConfirmClear = async () => {
    if (!onClearHistory || clearing) return;
    setClearing(true);
    try {
      await onClearHistory();
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-semibold text-white">
            Histórico de Operações
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Registro persistente de todas as ordens confirmadas e liquidadas na conta individual.
          </p>
        </div>

        {onClearHistory && operations.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleConfirmClear()}
                  className="min-h-[38px] px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {clearing ? 'Limpando...' : 'Confirmar Limpeza'}
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[38px] px-3 py-2 rounded-lg bg-[#0F1629] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[38px] px-3.5 py-2 rounded-lg bg-[#0F1629] hover:bg-rose-950/50 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar Histórico</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Period Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0F1629] border border-slate-800 rounded-lg self-start">
          {(
            [
              { id: 'today', label: 'Hoje' },
              { id: 'yesterday', label: 'Ontem' },
              { id: '7d', label: 'Últimos 7 dias' },
              { id: '30d', label: 'Últimos 30 dias' },
              { id: 'custom', label: 'Período personalizado' },
            ] as Array<{ id: PeriodFilter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setPeriod(f.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                period === f.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0F1629] border border-slate-800 text-white"
            />
            <span className="text-slate-400">até</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0F1629] border border-slate-800 text-white"
            />
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-12 text-center space-y-2">
          <History className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">
            Nenhuma operação confirmada no período selecionado
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            A LOXUS AI só registra operações quando uma ordem real é confirmada pela corretora autorizada. Nenhuma entrada fictícia é adicionada ao histórico.
          </p>
        </div>
      ) : (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Data e horário</th>
                  <th className="py-3 px-4 font-medium">Ativo</th>
                  <th className="py-3 px-4 font-medium">Direção</th>
                  <th className="py-3 px-4 font-medium text-right">Valor</th>
                  <th className="py-3 px-4 font-medium">Resultado</th>
                  <th className="py-3 px-4 font-medium text-right">Lucro / Prejuízo</th>
                  <th className="py-3 px-4 font-medium">Estado da ordem</th>
                  <th className="py-3 px-4 font-medium">ID da ordem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filtered.map((op) => (
                  <tr key={op.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {new Date(op.executedAt).toLocaleString('pt-BR')}
                    </td>
                    <td className="py-3 px-4 font-semibold text-white">{op.asset}</td>
                    <td
                      className={`py-3 px-4 font-mono-tabular font-semibold ${
                        op.direction === 'CALL' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {op.direction}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-right text-slate-200">
                      {formatMoney(op.amount, currency)}
                    </td>
                    <td className="py-3 px-4 text-slate-200">
                      {op.result === 'win'
                        ? 'Vitória'
                        : op.result === 'loss'
                          ? 'Derrota'
                          : op.result === 'pending'
                            ? 'Em aberto'
                            : 'Rejeitada'}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono-tabular text-right font-semibold ${
                        op.pnl > 0
                          ? 'text-emerald-400'
                          : op.pnl < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSignedMoney(op.pnl, currency)}
                    </td>
                    <td className="py-3 px-4 text-slate-300">{op.orderStatus}</td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-400">
                      {op.brokerOrderId || '—'}
                    </td>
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
