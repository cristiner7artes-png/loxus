import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  Crosshair,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Trophy,
} from 'lucide-react';
import { formatMoney } from '../lib/format';
import {
  BrokerConnectionState,
  OperatorPatternRecord,
  RiseFallDurationUnit,
  RiseFallMode,
  RiseFallOperationRecord,
  RiseFallSessionState,
  RiseFallStrategyMode,
  TradingConfig,
} from '../types/loxus';
import { RiseFallChart } from './RiseFallChart';

const DEFAULT_SNIPER_INDICES = [
  'R_100',
  'R_75',
  'R_50',
  'R_25',
  'R_10',
  '1HZ100V',
  '1HZ75V',
  '1HZ50V',
  '1HZ25V',
  '1HZ10V',
];

interface DerivRiseFallViewProps {
  connection: BrokerConnectionState;
  config: TradingConfig;
  state: RiseFallSessionState | null;
  operations: RiseFallOperationRecord[];
  operatorPatterns: OperatorPatternRecord[];
  optimizingPatterns: boolean;
  runningHunter: boolean;
  loading: boolean;
  executingDirection: 'RISE' | 'FALL' | null;
  error: string | null;
  onUpdateSettings: (patch: {
    symbol?: string;
    mode?: RiseFallMode;
    autoAuthorized?: boolean;
    autoSelectAsset?: boolean;
    duration?: number;
    durationUnit?: RiseFallDurationUnit;
    stake?: number;
    allowEquals?: boolean;
    minConfidence?: number;
    recoveryEnabled?: boolean;
    resetCircuitBreaker?: boolean;
    strategyMode?: RiseFallStrategyMode;
    sniperScoreMin?: number;
    sniperIndices?: string[];
  }) => Promise<void>;
  onOptimizePatterns: (params?: { sniperIndices?: string[]; sniperScoreMin?: number }) => Promise<void>;
  onRunStrategyHunter: (params?: { payoutAssumptionPct?: number; minSampleThreshold?: number; targetWinRatePct?: number }) => Promise<void>;
  onRefreshQuote: () => Promise<void>;
  onManualBuy: (direction: 'RISE' | 'FALL') => Promise<void>;
  onSellContract: (contractId: string) => Promise<void>;
  onStartAuto: () => Promise<void>;
  onStopAuto: () => Promise<void>;
  onNavigateBroker: () => void;
}

const UNIT_LABELS: Record<RiseFallDurationUnit, string> = {
  t: 'Ticks',
  s: 'Segundos',
  m: 'Minutos',
};

const STAGE_LABELS: Record<string, string> = {
  analyzing: 'Analisando mercado em tempo real',
  opportunity_detected: 'Oportunidade técnica identificada',
  waiting_execution: 'Aguardando confirmação da Deriv',
  executed: 'Contrato em andamento na Deriv',
  settled: 'Contrato liquidado',
  disconnected: 'Feed desconectado',
};

export const DerivRiseFallView: React.FC<DerivRiseFallViewProps> = ({
  connection,
  config,
  state,
  operations,
  operatorPatterns,
  optimizingPatterns,
  runningHunter,
  loading,
  executingDirection,
  error,
  onUpdateSettings,
  onOptimizePatterns,
  onRunStrategyHunter,
  onRefreshQuote,
  onManualBuy,
  onSellContract,
  onStartAuto,
  onStopAuto,
  onNavigateBroker,
}) => {
  const [hunterTab, setHunterTab] = useState<'byIndex' | 'ranking' | 'evaluating' | 'discarded' | 'history'>('byIndex');
  const [hunterTargetWinRate, setHunterTargetWinRate] = useState<number>(
    state?.strategyHunter?.targetWinRatePct ?? 100
  );
  const [draftMinConfidence, setDraftMinConfidence] = useState<number | null>(null);
  const [draftSniperScoreMin, setDraftSniperScoreMin] = useState<number | null>(null);
  const minConfTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sniperScoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraftMinConfidence(null);
  }, [state?.minConfidence]);

  useEffect(() => {
    setDraftSniperScoreMin(null);
  }, [state?.perfectPattern?.sniperScoreMin]);

  useEffect(() => {
    return () => {
      if (minConfTimerRef.current) clearTimeout(minConfTimerRef.current);
      if (sniperScoreTimerRef.current) clearTimeout(sniperScoreTimerRef.current);
    };
  }, []);
  const currency = connection.currency || 'USD';
  const isDerivConnected = connection.brokerId === 'deriv' && connection.status === 'connected';
  const isRealAccount = isDerivConnected && connection.environment === 'real';

  const settledOps = useMemo(
    () => operations.filter((op) => op.orderStatus === 'settled'),
    [operations]
  );
  const wins = useMemo(() => settledOps.filter((o) => o.result === 'win').length, [settledOps]);
  const losses = useMemo(() => settledOps.filter((o) => o.result === 'loss').length, [settledOps]);
  const winRate = settledOps.length > 0 ? (wins / settledOps.length) * 100 : 0;
  const cumulativePnl = useMemo(
    () => settledOps.reduce((acc, o) => acc + o.pnl, 0),
    [settledOps]
  );

  const selectedSymbolObj = useMemo(
    () => state?.activeSymbols.find((s) => s.symbol === state.symbol),
    [state?.activeSymbols, state?.symbol]
  );
  const symbolLabel = selectedSymbolObj
    ? `${selectedSymbolObj.displayName} (${selectedSymbolObj.symbol})`
    : state?.symbol || 'R_100';

  const groupedSymbols = useMemo(() => {
    const groups = new Map<string, typeof state extends null ? never : NonNullable<typeof state>['activeSymbols']>();
    for (const sym of state?.activeSymbols || []) {
      const key = sym.marketDisplayName || 'Derived';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(sym);
    }
    return Array.from(groups.entries());
  }, [state?.activeSymbols]);

  if (loading && !state) {
    return (
      <div className="max-w-7xl space-y-4">
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-8 text-center space-y-2">
          <p className="text-sm font-medium text-white">
            Inicializando terminal Deriv Rise/Fall em tempo real...
          </p>
          <p className="text-xs text-slate-400">
            Sincronizando símbolos ativos, contratos disponíveis e stream oficial de ticks da Deriv.
          </p>
        </div>
      </div>
    );
  }

  const spec = state?.contractSpec;
  const allowedUnits = spec?.allowedUnits || ['t', 's', 'm'];
  const currentUnit = state?.durationUnit || 't';
  const unitLimit = spec?.unitLimits[currentUnit] || { min: 1, max: 10 };
  const analysis = state?.analysis;
  const riseQuote = state?.quotes.rise;
  const fallQuote = state?.quotes.fall;

  const latestOp = operations[0];
  const canExecuteNow = isDerivConnected && connection.executionEnabled && Boolean(state?.feedLive);
  const currentMinConfidence = draftMinConfidence ?? state?.minConfidence ?? 75;
  const activeStrategyProfile =
    currentMinConfidence >= 90
      ? {
          name: 'Sniper',
          summary: '≥ 6/7 indicadores alinhados (ou 5/7 c/ tendência e pressão ≥ 62%), 0 contrários, RSI 30–70, cooldown 2s.',
        }
      : currentMinConfidence >= 80
        ? {
            name: 'Seletivo',
            summary: '≥ 5/7 indicadores alinhados, 0 sinais contrários, confirmação em tempo real nos ticks, cooldown 2s.',
          }
        : currentMinConfidence >= 70
          ? {
              name: 'Equilibrado',
              summary: '≥ 5/7 indicadores alinhados, resposta rápida aos ticks/candles ao vivo, cooldown 2s.',
            }
          : {
              name: 'Frequente',
              summary: '≥ 4/7 indicadores alinhados, pullbacks rápidos, pressão ≥ 52%, alta frequência de entradas, cooldown 2s.',
            };

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Top Broker & Mode Header Bar */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
            <h2 className="font-display text-lg font-semibold text-white mr-1">
              Deriv Rise/Fall
            </h2>
            <span>Corretora: Deriv</span>
            <span aria-hidden="true">·</span>
            <span>Mercado: Rise/Fall</span>
            <span aria-hidden="true">·</span>
            <span className={isDerivConnected ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
              {isDerivConnected
                ? `Conectada (${connection.environment === 'real' ? 'Real' : 'Demo'})`
                : 'Desconectada'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular text-white font-semibold">
              Saldo: {isDerivConnected ? formatMoney(connection.authorizedBalance, currency) : '—'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {state?.statusMessage || 'Acompanhamento em tempo real via WebSocket oficial da Deriv.'}
          </p>
        </div>

        {/* Mode Segmented Switch */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#080B14] border border-slate-800 rounded-lg">
            {(
              [
                { id: 'analysis', label: 'Análise' },
                { id: 'manual', label: 'Operação Manual' },
                { id: 'auto', label: 'Automático' },
              ] as Array<{ id: RiseFallMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => void onUpdateSettings({ mode: m.id })}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  state?.mode === m.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {!isDerivConnected && (
            <button
              type="button"
              onClick={onNavigateBroker}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              Conectar Conta Deriv
            </button>
          )}
        </div>
      </div>

      {/* Real Account Safety Notice (recommends Demo validation first) */}
      {isRealAccount && (
        <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-800/60 flex items-start gap-3 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-amber-100">
              Conta Real da Deriv conectada — atenção ao risco financeiro
            </p>
            <p className="text-slate-300">
              Recomendamos validar todos os parâmetros inicialmente em conta DEMO. Limites ativos: entrada máx.{' '}
              <span className="font-mono-tabular text-white">
                {formatMoney(config.maxEntryLimit, currency)}
              </span>{' '}
              e perda diária máx.{' '}
              <span className="font-mono-tabular text-white">
                {formatMoney(config.maxDailyLoss, currency)}
              </span>{' '}
              (sem aumento automático de stake após perda).
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-800/70 flex items-start gap-3 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      {/* Main DTrader Split: Live Chart (Left 8 cols) + DTrader Order Controls (Right 4 cols) */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* Chart & Live Open Contracts Column */}
        <div className="xl:col-span-8 space-y-6">
          <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5">
            <RiseFallChart
              symbol={state?.symbol || 'R_100'}
              symbolLabel={symbolLabel}
              ticks={state?.ticks || []}
              candles={state?.candles || []}
              analysis={analysis || null}
              openContracts={state?.openContracts || []}
              markers={state?.markers || []}
              feedLive={Boolean(state?.feedLive)}
              wsConnected={Boolean(state?.wsConnected)}
            />
          </div>

          {/* Open Contracts Live Monitor */}
          {state && state.openContracts.length > 0 && (
            <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <h3 className="font-display text-sm font-semibold text-white">
                  Contratos Rise/Fall Abertos ({state.openContracts.length})
                </h3>
                <span className="text-xs text-slate-400">
                  Atualização em tempo real via proposal_open_contract
                </span>
              </div>

              <div className="space-y-2.5">
                {state.openContracts.map((oc) => (
                  <div
                    key={oc.contractId}
                    className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                        <span
                          className={`font-bold ${
                            oc.direction === 'RISE' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {oc.direction} ({oc.contractType})
                        </span>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span className="text-white font-semibold">{oc.symbol}</span>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span className="text-slate-400">Contrato #{oc.contractId}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-slate-400 font-mono-tabular">
                        <span>Entrada: {oc.entrySpot ?? '—'}</span>
                        <span>Atual: {oc.currentSpot ?? '—'}</span>
                        <span>Stake: {formatMoney(oc.buyPrice, currency)}</span>
                        <span>Payout: {formatMoney(oc.payout, currency)}</span>
                        {oc.tickCount > 0 && (
                          <span>
                            Ticks: {oc.currentTick}/{oc.tickCount}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right font-mono-tabular">
                        <p
                          className={`text-sm font-bold ${
                            oc.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {oc.profit >= 0 ? '+' : ''}
                          {formatMoney(oc.profit, currency)}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {oc.profitPct >= 0 ? '+' : ''}
                          {oc.profitPct.toFixed(1)}%
                        </p>
                      </div>

                      {oc.isValidToSell && (
                        <button
                          type="button"
                          onClick={() => void onSellContract(oc.contractId)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                        >
                          Encerrar agora
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live AI Analysis & 7-Factor Breakdown */}
          <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2 text-blue-400">
                <Activity className="w-4 h-4" />
                <h3 className="font-display text-base font-semibold text-white">
                  Análise Especializada Rise/Fall da LOXUS
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                {analysis ? STAGE_LABELS[analysis.aiStage] || analysis.aiStage : 'Iniciando leitura'}
              </span>
            </div>

            {analysis ? (
              <div className="space-y-4">
                <div className="grid sm:grid-cols-4 gap-4">
                  <div>
                    <p className="text-xs text-slate-400">Direção sugerida</p>
                    <p
                      className={`font-display text-lg font-bold mt-0.5 ${
                        analysis.decision === 'RISE'
                          ? 'text-emerald-400'
                          : analysis.decision === 'FALL'
                            ? 'text-rose-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {analysis.decision === 'RISE'
                        ? 'RISE (Subir)'
                        : analysis.decision === 'FALL'
                          ? 'FALL (Descer)'
                          : 'NÃO OPERAR'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Score 0–10 / Confluência</p>
                    <p className="font-mono-tabular text-lg font-bold text-white mt-0.5">
                      {analysis.score0to10.toFixed(1)}/10{' '}
                      <span className="text-xs text-slate-400">(mín {analysis.minScore})</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">ADX(14) · ATR Ratio</p>
                    <p className="font-mono-tabular text-base font-semibold text-blue-400 mt-0.5">
                      {analysis.indicatorsSummary.adx14 ?? '—'} ·{' '}
                      {analysis.indicatorsSummary.atrRatio ?? '—'}x
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Regime · Tendência</p>
                    <p className="text-sm font-semibold text-white capitalize mt-0.5">
                      {analysis.indicatorsSummary.regime} · {analysis.trend}
                    </p>
                  </div>
                </div>

                {/* Filter Approval / Veto Badges */}
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {analysis.approvedFilters.map((f) => (
                    <span
                      key={`ok_${f}`}
                      className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300"
                    >
                      ✓ {f}
                    </span>
                  ))}
                  {analysis.vetoedFilters.map((v) => (
                    <span
                      key={`veto_${v}`}
                      className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/50 text-amber-300"
                    >
                      ✕ {v}
                    </span>
                  ))}
                </div>

                {/* Buying vs Selling Force Bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-mono-tabular">
                    <span className="text-emerald-400">
                      Força Compradora: {analysis.indicatorsSummary.buyingPressure}%
                    </span>
                    <span className="text-rose-400">
                      Força Vendedora: {analysis.indicatorsSummary.sellingPressure}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-rose-950/70 overflow-hidden flex">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${analysis.indicatorsSummary.buyingPressure}%` }}
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 text-xs text-slate-300 leading-relaxed">
                  {analysis.explanation}
                </div>

                {/* Factor Breakdown Grid */}
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {analysis.factors.map((f) => (
                    <div
                      key={f.name}
                      className="p-3 rounded-lg bg-[#080B14] border border-slate-800/90 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-200 truncate">{f.name}</span>
                        <span
                          className={`font-mono-tabular font-semibold shrink-0 ${
                            f.bias === 'RISE'
                              ? 'text-emerald-400'
                              : f.bias === 'FALL'
                                ? 'text-rose-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {f.bias === 'NEUTRAL' ? 'NEUTRO' : f.bias}
                        </span>
                      </div>
                      <p className="font-mono-tabular text-[11px] text-blue-300">{f.valueLabel}</p>
                      <p className="text-[11px] text-slate-400 leading-snug">{f.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                Aguardando ticks em tempo real da Deriv para iniciar a leitura técnica.
              </p>
            )}
          </div>
        </div>

        {/* DTrader Contract Controls Column (Right 4 cols) */}
        <div className="xl:col-span-4 bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h3 className="font-display text-base font-semibold text-white">
              Controles Rise/Fall
            </h3>
            <button
              type="button"
              onClick={() => void onRefreshQuote()}
              className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Atualizar cotação</span>
            </button>
          </div>

          {/* Asset Selector */}
          <div className="space-y-1.5">
            <label htmlFor="rf-asset" className="block text-xs font-medium text-slate-300">
              Ativo negociado (Deriv)
            </label>
            <select
              id="rf-asset"
              value={state?.symbol || 'R_100'}
              onChange={(e) => void onUpdateSettings({ symbol: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
            >
              {groupedSymbols.map(([marketName, list]) => (
                <optgroup key={marketName} label={marketName}>
                  {list.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.displayName} ({s.symbol})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {spec && (
              <p className="text-[11px] text-slate-400 leading-snug">{spec.note}</p>
            )}
          </div>

          {/* Duration Unit + Numeric Stepper synced with contracts_for */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="rf-duration" className="text-xs font-medium text-slate-300">
                Duração da operação
              </label>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                Limites: {unitLimit.min}–{unitLimit.max} {UNIT_LABELS[currentUnit].toLowerCase()}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-[#080B14] border border-slate-800 rounded-lg">
              {(['t', 's', 'm'] as RiseFallDurationUnit[]).map((u) => {
                const supported = allowedUnits.includes(u);
                return (
                  <button
                    key={u}
                    type="button"
                    disabled={!supported}
                    onClick={() => void onUpdateSettings({ durationUnit: u })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      currentUnit === u
                        ? 'bg-blue-600 text-white cursor-pointer'
                        : supported
                          ? 'text-slate-400 hover:text-white cursor-pointer'
                          : 'text-slate-600 opacity-40 cursor-not-allowed'
                    }`}
                  >
                    {UNIT_LABELS[u]}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    duration: Math.max(unitLimit.min, (state?.duration || 5) - 1),
                  })
                }
                className="min-h-[40px] w-10 rounded-lg bg-[#080B14] border border-slate-800 text-slate-200 hover:bg-slate-800 font-mono-tabular cursor-pointer"
              >
                -
              </button>
              <input
                id="rf-duration"
                type="number"
                min={unitLimit.min}
                max={unitLimit.max}
                value={state?.duration ?? 5}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) void onUpdateSettings({ duration: val });
                }}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-center font-mono-tabular text-sm font-semibold text-white focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    duration: Math.min(unitLimit.max, (state?.duration || 5) + 1),
                  })
                }
                className="min-h-[40px] w-10 rounded-lg bg-[#080B14] border border-slate-800 text-slate-200 hover:bg-slate-800 font-mono-tabular cursor-pointer"
              >
                +
              </button>
            </div>
          </div>

          {/* Stake Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="rf-stake" className="text-xs font-medium text-slate-300">
                Valor da entrada (Stake · {currency})
              </label>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                Máx. risco: {formatMoney(config.maxEntryLimit, currency)}
              </span>
            </div>
            <input
              id="rf-stake"
              type="number"
              min={0.35}
              step={0.5}
              value={state?.stake ?? 10}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0.35) {
                  void onUpdateSettings({ stake: v });
                }
              }}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 font-mono-tabular text-sm font-semibold text-white focus:outline-none focus:border-blue-500"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 5, 10, 25].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void onUpdateSettings({ stake: preset })}
                  className="py-1.5 rounded-md bg-[#080B14] hover:bg-slate-800 border border-slate-800 font-mono-tabular text-xs text-slate-300 cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Allow Equals Option (synced with Deriv contracts_for) */}
          <label
            className={`flex items-start gap-2.5 p-3 rounded-lg bg-[#080B14] border border-slate-800 text-xs ${
              spec?.supportsAllowEquals ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!spec?.supportsAllowEquals}
              checked={Boolean(state?.allowEquals && spec?.supportsAllowEquals)}
              onChange={(e) => void onUpdateSettings({ allowEquals: e.target.checked })}
              className="mt-0.5 accent-blue-600"
            />
            <div className="space-y-0.5">
              <span className="font-medium text-slate-200 block">
                Allow Equals (Permitir empate · CALLE/PUTE)
              </span>
              <span className="text-[11px] text-slate-400 block">
                {spec?.supportsAllowEquals
                  ? 'Ganha também se o preço final encerrar exatamente igual ao ponto de entrada.'
                  : 'Não disponibilizado pela Deriv para este ativo ou duração.'}
              </span>
            </div>
          </label>

          {/* Proposal Quote Preview */}
          <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>Cotação Deriv (Payout previsto)</span>
              <span className="font-mono-tabular text-slate-300">
                Spot: {riseQuote?.spot ?? fallQuote?.spot ?? analysis?.price ?? '—'}
              </span>
            </div>
            {state?.quotes.error && !riseQuote && (
              <p className="text-[11px] text-amber-300">{state.quotes.error}</p>
            )}
            <div className="grid grid-cols-2 gap-3 pt-1 font-mono-tabular">
              <div>
                <p className="text-[11px] text-slate-400">Payout RISE</p>
                <p className="text-sm font-bold text-emerald-400">
                  {riseQuote
                    ? `${formatMoney(riseQuote.payout, currency)} (+${riseQuote.payoutPct}%)`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Payout FALL</p>
                <p className="text-sm font-bold text-rose-400">
                  {fallQuote
                    ? `${formatMoney(fallQuote.payout, currency)} (+${fallQuote.payoutPct}%)`
                    : '—'}
                </p>
              </div>
            </div>
          </div>

          {/* Mode-Specific Execution Controls */}
          {state?.mode === 'manual' && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!canExecuteNow || executingDirection !== null}
                  onClick={() => void onManualBuy('RISE')}
                  className="min-h-[54px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-sm">
                    <ArrowUpRight className="w-4 h-4" />
                    <span>{executingDirection === 'RISE' ? 'Comprando...' : 'RISE (Subir)'}</span>
                  </span>
                  {riseQuote && (
                    <span className="text-[11px] font-mono-tabular text-emerald-100">
                      +{riseQuote.payoutPct}%
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!canExecuteNow || executingDirection !== null}
                  onClick={() => void onManualBuy('FALL')}
                  className="min-h-[54px] px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-sm">
                    <ArrowDownRight className="w-4 h-4" />
                    <span>{executingDirection === 'FALL' ? 'Comprando...' : 'FALL (Descer)'}</span>
                  </span>
                  {fallQuote && (
                    <span className="text-[11px] font-mono-tabular text-rose-100">
                      +{fallQuote.payoutPct}%
                    </span>
                  )}
                </button>
              </div>
              {!isDerivConnected && (
                <p className="text-[11px] text-amber-300 text-center">
                  Conecte sua conta Deriv com permissão Trade para habilitar compras reais.
                </p>
              )}
            </div>
          )}

          {/* Dynamic Robot Rigor / Strategy Selectivity Control */}
          <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <label htmlFor="rf-min-conf" className="block text-xs font-semibold text-white">
                  Taxa Mínima / Rigor Técnico (Confluência)
                </label>
                <span className="text-[11px] text-blue-300 font-medium">
                  Modo {activeStrategyProfile.name}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded bg-blue-600/20 border border-blue-500/40 font-mono-tabular text-xs font-bold text-blue-300">
                {currentMinConfidence}%
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {[
                { value: 65, label: '65% Freq.' },
                { value: 75, label: '75% Equil.' },
                { value: 85, label: '85% Selet.' },
                { value: 90, label: '90% Sniper' },
                { value: 95, label: '95% Ultra' },
              ].map((preset) => {
                const isSelected = currentMinConfidence === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => void onUpdateSettings({ minConfidence: preset.value })}
                    className={`py-1.5 px-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-[#0F1629] hover:bg-slate-800 border-slate-800 text-slate-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1">
              <input
                id="rf-min-conf"
                type="range"
                min={60}
                max={95}
                step={1}
                value={currentMinConfidence}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  setDraftMinConfidence(val);
                  if (minConfTimerRef.current) clearTimeout(minConfTimerRef.current);
                  minConfTimerRef.current = setTimeout(() => {
                    void onUpdateSettings({ minConfidence: val });
                  }, 180);
                }}
                className="w-full accent-blue-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500">
                <span>60% (Mais sinais)</span>
                <span>95% (Ultra-seletivo)</span>
              </div>
            </div>

            <p className="text-[11px] text-slate-300 leading-snug">
              {activeStrategyProfile.summary}
            </p>
            <p className="text-[10px] text-slate-400 leading-snug">
              Altera o rigor dos indicadores e frequência das entradas — a taxa de acerto real depende do mercado e não é garantida.
            </p>
          </div>

          {state?.mode === 'auto' && (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-blue-950/30 border border-blue-800/60 text-xs space-y-1">
                <p className="font-semibold text-blue-200">
                  Estratégia Ativa: {activeStrategyProfile.name} (Confluência ≥ {currentMinConfidence}%)
                </p>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  O robô só entra quando a análise atingir <strong>{currentMinConfidence}%</strong> e respeita bloqueio de exaustão/esticamento. Use sempre conta Demo primeiro para validar este perfil.
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#080B14] border border-slate-800 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(state.autoAuthorized)}
                  onChange={(e) => void onUpdateSettings({ autoAuthorized: e.target.checked })}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-slate-200 leading-snug">
                  Autorizo a LOXUS AI a enviar ordens Rise/Fall pela minha conta Deriv respeitando o stake fixo e limites de risco.
                </span>
              </label>

              <label className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(state.autoSelectAsset)}
                  onChange={(e) => void onUpdateSettings({ autoSelectAsset: e.target.checked })}
                  className="accent-blue-600"
                />
                <span className="text-slate-300">
                  Buscar automaticamente outros ativos Deriv quando surgirem entradas ≥ {currentMinConfidence}%
                </span>
              </label>

              {/* Recovery Layer + Circuit Breaker Status */}
              <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800 space-y-2 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(state.recoveryEnabled)}
                    onChange={(e) => void onUpdateSettings({ recoveryEnabled: e.target.checked })}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span className="text-slate-200 leading-snug">
                    Camada de Recuperação (até {state.recoveryMaxDepth} níveis calibrados ao payout; reseta após nível {state.recoveryMaxDepth})
                  </span>
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-400 pt-1 border-t border-slate-800/70">
                  <span>
                    Ciclo: Nível {state.recoveryDepth}/{state.recoveryMaxDepth} · Próx. stake:{' '}
                    <strong className="text-white">{formatMoney(state.nextStakeSuggested, currency)}</strong>
                  </span>
                  <span className={state.circuitBreakerTripped ? 'text-rose-400 font-bold' : ''}>
                    Perdas sessão: {state.sessionLosses}/{state.maxSessionLosses}
                  </span>
                </div>
                {state.circuitBreakerTripped && (
                  <button
                    type="button"
                    onClick={() => void onUpdateSettings({ resetCircuitBreaker: true })}
                    className="w-full py-1.5 px-2.5 rounded bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Circuit Breaker Acionado — Reiniciar Sessão
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!isDerivConnected || !state.autoAuthorized || state.autoRunning}
                  onClick={() => void onStartAuto()}
                  className="min-h-[44px] px-3 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{state.autoRunning ? 'Robô Ativo' : 'Iniciar Automação'}</span>
                </button>

                <button
                  type="button"
                  disabled={!state.autoRunning}
                  onClick={() => void onStopAuto()}
                  className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 disabled:opacity-40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {state.autoRunning ? <Square className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>Interromper</span>
                </button>
              </div>

              {!isDerivConnected && (
                <p className="text-[11px] text-amber-300 text-center">
                  Conecte sua conta Deriv primeiro para habilitar a operação automática.
                </p>
              )}
              {isDerivConnected && !state.autoAuthorized && (
                <p className="text-[11px] text-slate-400 text-center">
                  Marque a caixa de autorização acima para liberar o botão Iniciar Automação.
                </p>
              )}
            </div>
          )}

          {state?.mode === 'analysis' && (
            <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-2.5 text-xs">
              <p className="text-slate-300 leading-relaxed">
                Modo <strong>Análise</strong> ativo: a LOXUS monitora o gráfico em tempo real sem enviar ordens à corretora.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void onUpdateSettings({ mode: 'manual' })}
                  className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-medium cursor-pointer"
                >
                  Ir para Manual
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateSettings({ mode: 'auto' })}
                  className="py-2 px-3 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-200 font-medium cursor-pointer"
                >
                  Ir para Automático
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Operations KPI Strip */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <p className="text-xs text-slate-400">Total de operações</p>
            <p className="font-mono-tabular text-lg font-bold text-white mt-0.5">
              {settledOps.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Vitórias</p>
            <p className="font-mono-tabular text-lg font-bold text-emerald-400 mt-0.5">{wins}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Derrotas</p>
            <p className="font-mono-tabular text-lg font-bold text-rose-400 mt-0.5">{losses}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Taxa de acerto real</p>
            <p className="font-mono-tabular text-lg font-bold text-blue-400 mt-0.5">
              {winRate.toFixed(1)}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Resultado acumulado</p>
            <p
              className={`font-mono-tabular text-lg font-bold mt-0.5 ${
                cumulativePnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {cumulativePnl >= 0 ? '+' : ''}
              {formatMoney(cumulativePnl, currency)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Última entrada / resultado</p>
            <p className="font-mono-tabular text-sm font-semibold text-slate-200 mt-1 truncate">
              {latestOp
                ? `${latestOp.direction} ${latestOp.asset} · ${
                    latestOp.result === 'win'
                      ? 'Vitória'
                      : latestOp.result === 'loss'
                        ? 'Derrota'
                        : 'Aberta'
                  }`
                : 'Sem operações'}
            </p>
          </div>
        </div>
      </div>

      {/* Adaptive Performance Breakdown */}
      {state && state.adaptiveStats.length > 0 && (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
            <h3 className="font-display text-sm font-semibold text-white">
              Aprendizado por Ativo e Duração (Sem alteração dos limites de risco)
            </h3>
            <span className="text-xs text-slate-400">Baseado apenas em operações liquidadas</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {state.adaptiveStats.map((st) => (
              <div
                key={st.key}
                className="p-3 rounded-lg bg-[#080B14] border border-slate-800 text-xs flex items-center justify-between"
              >
                <div>
                  <p className="font-mono-tabular font-semibold text-white">{st.key}</p>
                  <p className="text-slate-400 mt-0.5">
                    {st.wins}/{st.trades} vitórias ({st.winRatePct}%)
                  </p>
                </div>
                <span
                  className={`font-mono-tabular font-bold ${
                    st.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {st.netPnl >= 0 ? '+' : ''}
                  {formatMoney(st.netPnl, currency)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LOXUS PERFECT PATTERN — Operator ML, Human Pattern, Sniper Extreme & Out-of-Sample Validation */}
      {state?.perfectPattern && (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Brain className="w-4 h-4 text-violet-400" />
                <h3 className="font-display text-base font-semibold text-white">
                  Módulo LOXUS PERFECT PATTERN
                </h3>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular font-bold border ${
                    state.perfectPattern.classification === 'PERFECT'
                      ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                      : state.perfectPattern.classification === 'OTIMIZADO_SUB_100'
                        ? 'bg-amber-950/70 border-amber-600/60 text-amber-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {state.perfectPattern.classification === 'PERFECT'
                    ? `PERFECT · 100% (${state.perfectPattern.testCount} ops · 0 perdas)`
                    : state.perfectPattern.classification === 'OTIMIZADO_SUB_100'
                      ? `OTIMIZADO (${state.perfectPattern.testAccuracyPct}% · ${state.perfectPattern.testCount} ops)`
                      : 'AGUARDANDO VALIDAÇÃO'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Captura os últimos 100 ticks e candles de cada operação, treina modelos por índice (ML) e valida estritamente fora da amostra (cronológico, sem dados futuros).
              </p>
            </div>

            <button
              type="button"
              disabled={optimizingPatterns}
              onClick={() =>
                void onOptimizePatterns({
                  sniperIndices: state.perfectPattern.sniperIndices,
                  sniperScoreMin: state.perfectPattern.sniperScoreMin,
                })
              }
              className="min-h-[40px] px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>
                {optimizingPatterns
                  ? 'Validando 10 Índices na Deriv...'
                  : 'Treinar & Validar Out-of-Sample (10 Índices)'}
              </span>
            </button>
          </div>

          {/* Strategy Mode Selector + Score Min + 10 Synthetic Indices */}
          <div className="grid lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-5 space-y-3 p-4 rounded-xl bg-[#080B14] border border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Motor Operacional Rise/Fall</span>
                <span className="text-[11px] font-mono-tabular text-blue-300">
                  Duração 5 Ticks · ACCURACY
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'standard', label: 'Padrão' },
                    { id: 'human_pattern', label: 'HUMAN PATTERN' },
                    { id: 'sniper_extreme', label: 'SNIPER EXTREME' },
                    { id: 'strategy_hunter', label: 'STRATEGY HUNTER' },
                  ] as Array<{ id: RiseFallStrategyMode; label: string }>
                ).map((item) => {
                  const active = state.strategyMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void onUpdateSettings({ strategyMode: item.id })}
                      className={`py-2 px-1.5 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                        active
                          ? item.id === 'strategy_hunter'
                            ? 'bg-emerald-600 border-emerald-500 text-white'
                            : 'bg-violet-600 border-violet-500 text-white'
                          : 'bg-[#0F1629] border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="sniper-score-min" className="text-slate-300">
                    Score Mínimo Sniper Extreme
                  </label>
                  <span className="font-mono-tabular font-bold text-violet-300">
                    {(draftSniperScoreMin ?? state.perfectPattern.sniperScoreMin).toFixed(1)} / 10
                  </span>
                </div>
                <input
                  id="sniper-score-min"
                  type="range"
                  min={6.5}
                  max={10}
                  step={0.5}
                  value={draftSniperScoreMin ?? state.perfectPattern.sniperScoreMin}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!Number.isFinite(val)) return;
                    setDraftSniperScoreMin(val);
                    if (sniperScoreTimerRef.current) clearTimeout(sniperScoreTimerRef.current);
                    sniperScoreTimerRef.current = setTimeout(() => {
                      void onUpdateSettings({ sniperScoreMin: val });
                    }, 180);
                  }}
                  className="w-full accent-violet-500 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500">
                  <span>6.5/10 (Mais trades)</span>
                  <span>9.0/10 (Padrão Sniper)</span>
                  <span>10.0/10</span>
                </div>
              </div>

              {state.perfectPattern.lastMatchSummary && (
                <div className="p-3 rounded-lg bg-[#0F1629] border border-slate-800 text-[11px] space-y-1">
                  <div className="flex items-center justify-between font-mono-tabular">
                    <span className="text-slate-300 font-semibold">
                      Match Ao Vivo ({state.perfectPattern.lastMatchSummary.symbol})
                    </span>
                    <span
                      className={
                        state.perfectPattern.lastMatchSummary.patternConfirmed
                          ? 'text-emerald-400 font-bold'
                          : 'text-amber-300'
                      }
                    >
                      {state.perfectPattern.lastMatchSummary.patternConfirmed
                        ? `CONFIRMADO (${state.perfectPattern.lastMatchSummary.direction})`
                        : 'AGUARDANDO'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono-tabular text-slate-400">
                    <span>Win Sim: {state.perfectPattern.lastMatchSummary.winSimilarity}%</span>
                    <span>Loss Sim: {state.perfectPattern.lastMatchSummary.lossSimilarity}%</span>
                  </div>
                  <p className="text-slate-400 leading-snug">
                    {state.perfectPattern.lastMatchSummary.reason}
                  </p>
                </div>
              )}
            </div>

            {/* 10 Deriv Synthetic Indices Selection + Validation Splits */}
            <div className="lg:col-span-7 space-y-4">
              <div className="p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    Índices Sintéticos Monitorados ({state.perfectPattern.sniperIndices.length}/10 · Modo BEST)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings({ sniperIndices: DEFAULT_SNIPER_INDICES })
                    }
                    className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    Selecionar todos os 10
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {DEFAULT_SNIPER_INDICES.map((idxSym) => {
                    const selected = state.perfectPattern.sniperIndices.includes(idxSym);
                    return (
                      <button
                        key={idxSym}
                        type="button"
                        onClick={() => {
                          const cur = state.perfectPattern.sniperIndices;
                          const next = selected
                            ? cur.length > 1
                              ? cur.filter((s) => s !== idxSym)
                              : cur
                            : [...cur, idxSym];
                          void onUpdateSettings({ sniperIndices: next });
                        }}
                        className={`py-1.5 px-2 rounded-md border text-[11px] font-mono-tabular font-semibold cursor-pointer ${
                          selected
                            ? 'bg-blue-600/20 border-blue-500/60 text-blue-200'
                            : 'bg-[#0F1629] border-slate-800 text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        {idxSym}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Separate Out-of-Sample Train / Validation / Test KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
                  <p className="text-[11px] text-slate-400">Treinamento</p>
                  <p className="font-mono-tabular text-base font-bold text-white mt-0.5">
                    {state.perfectPattern.trainAccuracyPct}%
                  </p>
                  <p className="text-[10px] font-mono-tabular text-slate-400">
                    {state.perfectPattern.trainCount} operações
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
                  <p className="text-[11px] text-slate-400">Validação</p>
                  <p className="font-mono-tabular text-base font-bold text-blue-400 mt-0.5">
                    {state.perfectPattern.validationAccuracyPct}%
                  </p>
                  <p className="text-[10px] font-mono-tabular text-slate-400">
                    {state.perfectPattern.validationCount} operações
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
                  <p className="text-[11px] text-slate-400">Teste Independente</p>
                  <p
                    className={`font-mono-tabular text-base font-bold mt-0.5 ${
                      state.perfectPattern.classification === 'PERFECT'
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {state.perfectPattern.testAccuracyPct}%
                  </p>
                  <p className="text-[10px] font-mono-tabular text-slate-400">
                    {state.perfectPattern.testCount} ops · {state.perfectPattern.testLosses} perdas
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
                  <p className="text-[11px] text-slate-400">Padrões (100 ticks)</p>
                  <p className="font-mono-tabular text-base font-bold text-violet-300 mt-0.5">
                    {state.perfectPattern.totalRecordedPatterns}
                  </p>
                  <p className="text-[10px] font-mono-tabular text-slate-400">
                    {state.perfectPattern.humanPatternsCount} humano · {state.perfectPattern.winPatternsCount}W/{state.perfectPattern.lossPatternsCount}L
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Breakdown Tables: By Index / By Direction / By Hour UTC */}
          {(state.perfectPattern.byIndex.length > 0 ||
            state.perfectPattern.modelsByIndex.length > 0) && (
            <div className="grid lg:grid-cols-3 gap-4">
              {/* Individual Index Models */}
              <div className="lg:col-span-2 p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2.5 overflow-x-auto">
                <h4 className="text-xs font-semibold text-white">
                  Modelos Individuais por Índice (Teste Independente)
                </h4>
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 pr-3">Índice</th>
                      <th className="py-1.5 pr-3">Amostras</th>
                      <th className="py-1.5 pr-3">Treino</th>
                      <th className="py-1.5 pr-3">Validação</th>
                      <th className="py-1.5 pr-3">Teste Indep.</th>
                      <th className="py-1.5 pr-3">Perdas</th>
                      <th className="py-1.5">Classif.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                    {state.perfectPattern.modelsByIndex.map((m) => (
                      <tr key={m.symbol}>
                        <td className="py-1.5 pr-3 font-semibold text-white">{m.symbol}</td>
                        <td className="py-1.5 pr-3 text-slate-300">{m.sampleCount}</td>
                        <td className="py-1.5 pr-3 text-slate-300">
                          {m.trainAccuracy}% ({m.trainCount})
                        </td>
                        <td className="py-1.5 pr-3 text-blue-300">
                          {m.validationAccuracy}% ({m.validationCount})
                        </td>
                        <td
                          className={`py-1.5 pr-3 font-bold ${
                            m.isPerfect ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {m.testAccuracy}% ({m.testCount})
                        </td>
                        <td className="py-1.5 pr-3 text-rose-300">{m.testLosses}</td>
                        <td className="py-1.5">
                          {m.isPerfect ? (
                            <span className="text-emerald-400 font-bold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> PERFECT
                            </span>
                          ) : m.testCount > 0 ? (
                            <span className="text-slate-400">SUB-100</span>
                          ) : (
                            <span className="text-slate-500">N/A</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* By Direction, By Hour & Continuous Learning */}
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2 text-xs">
                  <h4 className="font-semibold text-white">Precisão por Direção (Teste)</h4>
                  {state.perfectPattern.byDirection.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Execute a validação para detalhar RISE/FALL.</p>
                  ) : (
                    <div className="space-y-1.5 font-mono-tabular text-[11px]">
                      {state.perfectPattern.byDirection.map((d) => (
                        <div key={d.key} className="flex items-center justify-between">
                          <span className={d.key === 'RISE' ? 'text-emerald-400' : 'text-rose-400'}>
                            {d.key}
                          </span>
                          <span className="text-slate-200">
                            {d.accuracyPct}% ({d.wins}/{d.total} · {d.losses}L)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2 text-xs">
                  <h4 className="font-semibold text-white">Precisão por Horário UTC (Teste)</h4>
                  {state.perfectPattern.byHourUtc.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Sem janelas medidas no teste.</p>
                  ) : (
                    <div className="space-y-1 font-mono-tabular text-[11px] max-h-28 overflow-y-auto">
                      {state.perfectPattern.byHourUtc.map((h) => (
                        <div key={h.key} className="flex items-center justify-between">
                          <span className="text-slate-300">{h.key}</span>
                          <span className="text-blue-300">
                            {h.accuracyPct}% ({h.wins}/{h.total})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Continuous Learning & Operator Pattern Snapshots */}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-white">Aprendizado Contínuo (Pós-Operação)</h4>
                <span className="text-[11px] text-slate-400">Atualiza apenas após validação</span>
              </div>
              {state.perfectPattern.learningEvents.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  Os resultados das próximas operações serão comparados às previsões e validados antes de atualizar os modelos.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
                  {state.perfectPattern.learningEvents.slice(0, 8).map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2 rounded bg-[#0F1629] border border-slate-800/80 flex items-start justify-between gap-2"
                    >
                      <div>
                        <span className="font-mono-tabular font-semibold text-white">
                          {ev.symbol} · {ev.predictedDirection} → {ev.actualResult.toUpperCase()}
                        </span>
                        <p className="text-slate-400 mt-0.5">{ev.note}</p>
                      </div>
                      <span
                        className={`shrink-0 font-mono-tabular ${
                          ev.modelUpdated ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {ev.modelUpdated ? 'Atualizado' : 'Mantido'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#080B14] border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-white">Padrões Registrados do Operador (100 Ticks)</h4>
                <span className="text-[11px] text-slate-400">{operatorPatterns.length} salvos</span>
              </div>
              {operatorPatterns.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  Cada entrada manual ou automática grava os últimos 100 ticks, candles, tendência e momentum para o modo HUMAN PATTERN.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
                  {operatorPatterns.slice(0, 8).map((pat) => (
                    <div
                      key={pat.id}
                      className="p-2 rounded bg-[#0F1629] border border-slate-800/80 flex items-center justify-between gap-2 font-mono-tabular"
                    >
                      <div className="min-w-0">
                        <p className="text-white font-semibold truncate">
                          {pat.symbol} · {pat.direction} ({pat.source}) · {pat.last100Ticks.length} ticks
                        </p>
                        <p className="text-slate-400 truncate">
                          {pat.priorTrend} · ATR {pat.volatilityPct}% · {pat.candleSummary}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-bold ${
                          pat.result === 'win'
                            ? 'text-emerald-400'
                            : pat.result === 'loss'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {pat.result.toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Nota metodológica: a classificação PERFECT exige 100% de acerto na amostra de teste independente (cronológica, sem uso de operações futuras para prever o passado) com divulgação do número de operações; resultados em teste não garantem 100% em pregão futuro.
          </p>
        </div>
      )}

      {/* LOXUS STRATEGY HUNTER — Busca Automática em 2.520 Combinações & 10 Índices Sintéticos */}
      {state?.strategyHunter && (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Trophy className="w-4 h-4 text-emerald-400" />
                <h3 className="font-display text-base font-semibold text-white">
                  Módulo LOXUS STRATEGY HUNTER
                </h3>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular font-bold border ${
                    state.strategyHunter.target100Achieved
                      ? 'bg-emerald-950/80 border-emerald-500 text-emerald-300'
                      : state.strategyHunter.selectedStrategy?.status === 'active'
                        ? 'bg-cyan-950/70 border-cyan-600/60 text-cyan-300'
                        : state.strategyHunter.selectedStrategy
                          ? 'bg-amber-950/70 border-amber-600/60 text-amber-300'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {state.strategyHunter.target100Achieved && state.strategyHunter.selectedStrategy
                    ? `META 100% · ${state.strategyHunter.selectedStrategy.testWins}V/0D (${state.strategyHunter.selectedStrategy.testTrades} ops)`
                    : state.strategyHunter.selectedStrategy
                      ? `${state.strategyHunter.selectedStrategy.testWinRatePct}% WR · ${state.strategyHunter.selectedStrategy.testTrades} ops`
                      : 'AGUARDANDO BUSCA 100%'}
                </span>
                {state.strategyMode === 'strategy_hunter' && (
                  <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-600/20 border border-emerald-500/50 text-emerald-300">
                    SNIPER ATIVO (5 Ticks)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Busca automaticamente entre todos os 8 arquétipos (4.320+ combinações + refinamento causal Train/Val) em 5.000 ticks de cada um dos 10 índices sintéticos da Deriv, priorizando estratégias com <strong>100% de acerto (0 derrotas)</strong> no Teste Final independente.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center gap-1.5 bg-[#080B14] border border-slate-800 rounded-lg px-2.5 py-1.5">
                <label htmlFor="hunter-target-wr" className="text-[11px] text-slate-400 whitespace-nowrap">
                  Taxa Alvo:
                </label>
                <select
                  id="hunter-target-wr"
                  value={hunterTargetWinRate}
                  onChange={(e) => setHunterTargetWinRate(Number(e.target.value))}
                  className="bg-transparent text-xs font-mono-tabular font-bold text-emerald-400 outline-none cursor-pointer"
                >
                  <option value={90} className="bg-[#080B14] text-white">90%</option>
                  <option value={92} className="bg-[#080B14] text-white">92%</option>
                  <option value={95} className="bg-[#080B14] text-white">95%</option>
                  <option value={98} className="bg-[#080B14] text-white">98%</option>
                  <option value={100} className="bg-[#080B14] text-white">100%</option>
                </select>
              </div>
              {state.strategyMode !== 'strategy_hunter' && (
                <button
                  type="button"
                  onClick={() => void onUpdateSettings({ strategyMode: 'strategy_hunter' })}
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-emerald-600/50 text-emerald-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Ativar Sniper Strategy Hunter
                </button>
              )}
              <button
                type="button"
                disabled={runningHunter || state.strategyHunter.runningDiscovery}
                onClick={() => void onRunStrategyHunter({ targetWinRatePct: hunterTargetWinRate })}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                <span>
                  {runningHunter || state.strategyHunter.runningDiscovery
                    ? `Buscando Estratégia ${hunterTargetWinRate}% (10 Índices)...`
                    : `Buscar Estratégia ${hunterTargetWinRate}% (10 Índices)`}
                </span>
              </button>
            </div>
          </div>

          {/* Primary KPI Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800 md:col-span-2">
              <p className="text-[11px] text-slate-400">Estratégia Atualmente Selecionada</p>
              <p className="text-sm font-bold text-white mt-0.5 truncate" title={state.strategyHunter.selectedStrategy?.strategyName}>
                {state.strategyHunter.selectedStrategy?.strategyName || 'Nenhuma selecionada ainda'}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                {state.strategyHunter.selectedStrategy?.statusReason || 'Execute a busca automática para classificar combinações.'}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
              <p className="text-[11px] text-slate-400">Melhor Índice</p>
              <p className="font-mono-tabular text-base font-bold text-cyan-400 mt-0.5">
                {state.strategyHunter.bestIndex || '—'}
              </p>
              <p className="text-[10px] text-slate-400">Deriv Synthetic 5t</p>
            </div>

            <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
              <p className="text-[11px] text-slate-400">Acerto Validado (Teste)</p>
              <p className="font-mono-tabular text-base font-bold text-emerald-400 mt-0.5">
                {state.strategyHunter.selectedStrategy
                  ? `${state.strategyHunter.selectedStrategy.testWinRatePct}%`
                  : '—'}
              </p>
              <p className="text-[10px] font-mono-tabular text-slate-400">
                {state.strategyHunter.selectedStrategy
                  ? `${state.strategyHunter.selectedStrategy.testWins}V / ${state.strategyHunter.selectedStrategy.testLosses}D (${state.strategyHunter.selectedStrategy.testTrades} ops)`
                  : '0 ops testadas'}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
              <p className="text-[11px] text-slate-400">Resultado Líquido (Payout)</p>
              <p
                className={`font-mono-tabular text-base font-bold mt-0.5 ${
                  (state.strategyHunter.selectedStrategy?.testNetPnlUnits ?? 0) >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {state.strategyHunter.selectedStrategy
                  ? `${state.strategyHunter.selectedStrategy.testNetPnlUnits >= 0 ? '+' : ''}${state.strategyHunter.selectedStrategy.testNetPnlUnits.toFixed(2)}u`
                  : '—'}
              </p>
              <p className="text-[10px] font-mono-tabular text-slate-400">
                Max DD: {state.strategyHunter.selectedStrategy?.maxDrawdownUnits ?? 0}u
              </p>
            </div>

            <div className="p-3 rounded-lg bg-[#080B14] border border-slate-800">
              <p className="text-[11px] text-slate-400">Última Otimização</p>
              <p className="font-mono-tabular text-xs font-semibold text-white mt-1">
                {state.strategyHunter.lastOptimizedAt
                  ? new Date(state.strategyHunter.lastOptimizedAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Nunca'}
              </p>
              <p className="text-[10px] font-mono-tabular text-slate-400 mt-0.5">
                {state.strategyHunter.combinationsTested} comb. · {state.strategyHunter.ticksAnalyzedTotal} barras
              </p>
            </div>
          </div>

          {/* Live Sniper Candidate Banner */}
          {state.strategyHunter.lastSniperCandidate && (
            <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <span className="text-slate-400">Monitoramento Sniper (10 Índices · 5 Ticks): </span>
                <span className="font-mono-tabular font-bold text-white">
                  {state.strategyHunter.lastSniperCandidate.symbol}
                </span>
                <span className="text-slate-400"> · {state.strategyHunter.lastSniperCandidate.strategyName}</span>
                <p className="text-[11px] text-slate-400">
                  {state.strategyHunter.lastSniperCandidate.reason}
                </p>
              </div>
              <span
                className={`font-mono-tabular font-bold px-2.5 py-1 rounded border shrink-0 ${
                  state.strategyHunter.lastSniperCandidate.direction === 'RISE'
                    ? 'bg-emerald-950/60 border-emerald-600/50 text-emerald-300'
                    : state.strategyHunter.lastSniperCandidate.direction === 'FALL'
                      ? 'bg-rose-950/60 border-rose-600/50 text-rose-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {state.strategyHunter.lastSniperCandidate.direction === 'NO_ENTRY'
                  ? 'AGUARDANDO CONFIRMAÇÃO'
                  : `${state.strategyHunter.lastSniperCandidate.direction} (${state.strategyHunter.lastSniperCandidate.confidencePct}%)`}
              </span>
            </div>
          )}

          {/* Selected Strategy Per-Direction & Per-Hour Breakdown */}
          {state.strategyHunter.selectedStrategy && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-1.5 text-xs">
                <p className="font-semibold text-white">Consistência & Splits Cronológicos</p>
                <div className="flex justify-between font-mono-tabular text-[11px] text-slate-300">
                  <span>Treino (50%):</span>
                  <span>
                    {state.strategyHunter.selectedStrategy.trainWinRatePct}% ({state.strategyHunter.selectedStrategy.trainTrades})
                  </span>
                </div>
                <div className="flex justify-between font-mono-tabular text-[11px] text-blue-300">
                  <span>Validação (25%):</span>
                  <span>
                    {state.strategyHunter.selectedStrategy.validationWinRatePct}% ({state.strategyHunter.selectedStrategy.validationTrades})
                  </span>
                </div>
                <div className="flex justify-between font-mono-tabular text-[11px] text-emerald-300">
                  <span>Teste Final (25%):</span>
                  <span>
                    {state.strategyHunter.selectedStrategy.testWinRatePct}% ({state.strategyHunter.selectedStrategy.testTrades})
                  </span>
                </div>
                <div className="flex justify-between font-mono-tabular text-[11px] text-slate-400 pt-1 border-t border-slate-800/70">
                  <span>Consistência / Streak Loss:</span>
                  <span>
                    {state.strategyHunter.selectedStrategy.periodConsistencyPct}% / {state.strategyHunter.selectedStrategy.maxConsecutiveLosses}L
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-1.5 text-xs">
                <p className="font-semibold text-white">Desempenho por Direção (Teste)</p>
                {state.strategyHunter.selectedStrategy.byDirection.map((d) => (
                  <div key={d.key} className="flex justify-between font-mono-tabular text-[11px]">
                    <span className={d.key === 'RISE' ? 'text-emerald-400' : 'text-rose-400'}>{d.key}</span>
                    <span className="text-slate-200">
                      {d.accuracyPct}% ({d.wins}/{d.total} · {d.losses}D)
                    </span>
                  </div>
                ))}
              </div>

              <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-1.5 text-xs">
                <p className="font-semibold text-white">Desempenho por Horário UTC (Teste)</p>
                <div className="max-h-24 overflow-y-auto space-y-1 font-mono-tabular text-[11px]">
                  {state.strategyHunter.selectedStrategy.byHourUtc.map((h) => (
                    <div key={h.key} className="flex justify-between">
                      <span className="text-slate-300">{h.key}</span>
                      <span className="text-cyan-300">
                        {h.accuracyPct}% ({h.wins}/{h.total})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Strategy Hunter Detail Tabs */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-2.5">
              {(
                [
                  { id: 'byIndex', label: `Ativas por Índice (${state.strategyHunter.activeByIndex.length})` },
                  { id: 'ranking', label: `Ranking Validadas (${state.strategyHunter.ranking.length})` },
                  { id: 'evaluating', label: `Em Avaliação (${state.strategyHunter.evaluatingStrategies.length})` },
                  { id: 'discarded', label: `Descartadas (${state.strategyHunter.discardedStrategies.length})` },
                  {
                    id: 'history',
                    label: `Histórico & Aprendizado (${state.strategyHunter.testHistory.length}/${state.strategyHunter.learningEvents.length})`,
                  },
                ] as Array<{ id: typeof hunterTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHunterTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    hunterTab === tab.id
                      ? 'bg-emerald-600/20 border border-emerald-500/50 text-emerald-200'
                      : 'bg-[#080B14] border border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {hunterTab === 'byIndex' && (
              <div className="overflow-x-auto rounded-lg bg-[#080B14] border border-slate-800">
                {state.strategyHunter.activeByIndex.length === 0 ? (
                  <p className="p-4 text-xs text-slate-400">
                    Execute a busca automática para selecionar a melhor estratégia específica de cada um dos 10 índices sintéticos da Deriv.
                  </p>
                ) : (
                  <table className="w-full text-left text-[11px]">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-2 px-3">Índice</th>
                        <th className="py-2 px-3">Estratégia Atribuída</th>
                        <th className="py-2 px-3">Acerto Teste</th>
                        <th className="py-2 px-3">V / D (Ops)</th>
                        <th className="py-2 px-3">Net PnL</th>
                        <th className="py-2 px-3">Max Streak / DD</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                      {state.strategyHunter.activeByIndex.map((a) => (
                        <tr key={a.symbol}>
                          <td className="py-2 px-3 font-bold text-white">{a.symbol}</td>
                          <td className="py-2 px-3 font-sans text-slate-200">{a.strategyName}</td>
                          <td className="py-2 px-3 text-emerald-400 font-bold">{a.validatedWinRatePct}%</td>
                          <td className="py-2 px-3 text-slate-300">
                            {a.testWins}V / {a.testLosses}D ({a.testTrades})
                          </td>
                          <td className={`py-2 px-3 font-bold ${a.netPnlUnits >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {a.netPnlUnits >= 0 ? '+' : ''}
                            {a.netPnlUnits.toFixed(2)}u
                          </td>
                          <td className="py-2 px-3 text-slate-300">
                            {a.maxConsecutiveLosses}L / {a.maxDrawdownUnits.toFixed(2)}u
                          </td>
                          <td className="py-2 px-3">
                            <span className={a.status === 'active' ? 'text-emerald-400' : 'text-amber-300'}>
                              {a.status === 'active' ? 'ATIVA' : 'AVALIANDO'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {(hunterTab === 'ranking' || hunterTab === 'evaluating' || hunterTab === 'discarded') && (
              <div className="overflow-x-auto rounded-lg bg-[#080B14] border border-slate-800">
                {(() => {
                  const list =
                    hunterTab === 'ranking'
                      ? state.strategyHunter.ranking
                      : hunterTab === 'evaluating'
                        ? state.strategyHunter.evaluatingStrategies
                        : state.strategyHunter.discardedStrategies;
                  if (list.length === 0) {
                    return (
                      <p className="p-4 text-xs text-slate-400">
                        Nenhuma estratégia nesta categoria para a última execução.
                      </p>
                    );
                  }
                  return (
                    <table className="w-full text-left text-[11px]">
                      <thead className="text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-2 px-3">Estratégia</th>
                          <th className="py-2 px-3">Treino / Val / Teste</th>
                          <th className="py-2 px-3">Ops (V/D)</th>
                          <th className="py-2 px-3">PnL Teste</th>
                          <th className="py-2 px-3">DD / Streak</th>
                          <th className="py-2 px-3">Melhor Ativo</th>
                          <th className="py-2 px-3">Motivo / Classificação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                        {list.map((s) => (
                          <tr key={s.strategyId}>
                            <td className="py-2 px-3 font-sans font-semibold text-white max-w-[220px] truncate" title={s.strategyName}>
                              {s.strategyName}
                            </td>
                            <td className="py-2 px-3 text-slate-200 whitespace-nowrap">
                              {s.trainWinRatePct}% / {s.validationWinRatePct}% /{' '}
                              <span className="text-emerald-400 font-bold">{s.testWinRatePct}%</span>
                            </td>
                            <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                              {s.testTrades} ({s.testWins}V/{s.testLosses}D)
                            </td>
                            <td className={`py-2 px-3 font-bold whitespace-nowrap ${s.testNetPnlUnits >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {s.testNetPnlUnits >= 0 ? '+' : ''}
                              {s.testNetPnlUnits.toFixed(2)}u
                            </td>
                            <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                              {s.maxDrawdownUnits.toFixed(2)}u / {s.maxConsecutiveLosses}L
                            </td>
                            <td className="py-2 px-3 text-cyan-300 font-bold">{s.bestSymbol}</td>
                            <td className="py-2 px-3 font-sans text-slate-400">{s.statusReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            )}

            {hunterTab === 'history' && (
              <div className="grid lg:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-2 text-xs">
                  <h4 className="font-semibold text-white">Histórico de Otimizações Executadas</h4>
                  {state.strategyHunter.testHistory.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Nenhuma execução registrada ainda.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px] font-mono-tabular">
                      {state.strategyHunter.testHistory.map((h) => (
                        <div key={h.id} className="p-2 rounded bg-[#0F1629] border border-slate-800/80 space-y-0.5">
                          <div className="flex justify-between">
                            <span className="text-white font-semibold">{h.selectedStrategyName}</span>
                            <span className="text-emerald-400 font-bold">{h.validatedWinRatePct}%</span>
                          </div>
                          <div className="flex justify-between text-slate-400">
                            <span>
                              {h.bestIndex} · {h.totalTestWins}V/{h.totalTestLosses}D ({h.totalTestTrades} ops)
                            </span>
                            <span>{new Date(h.optimizedAt).toLocaleString('pt-BR')}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 space-y-2 text-xs">
                  <h4 className="font-semibold text-white">Aprendizado Contínuo Pós-Operação</h4>
                  {state.strategyHunter.learningEvents.length === 0 ? (
                    <p className="text-[11px] text-slate-400">
                      Cada operação liquidada no Strategy Hunter atualiza as estatísticas e retesta desafiantes fora da amostra antes de substituir a estratégia ativa.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                      {state.strategyHunter.learningEvents.map((ev) => (
                        <div key={ev.id} className="p-2 rounded bg-[#0F1629] border border-slate-800/80 flex justify-between gap-2">
                          <div>
                            <p className="font-mono-tabular font-semibold text-white">
                              {ev.symbol} · {ev.predictedDirection} → {ev.actualResult.toUpperCase()} ({ev.pnl >= 0 ? '+' : ''}
                              {ev.pnl})
                            </p>
                            <p className="text-slate-400">{ev.note}</p>
                          </div>
                          <span className={ev.strategyReplaced ? 'text-cyan-300 font-semibold shrink-0' : 'text-slate-400 shrink-0'}>
                            {ev.strategyReplaced ? 'Substituída' : ev.reEvaluated ? 'Reavaliada' : 'OK'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Detailed Rise/Fall Operations Table */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-white">
            Histórico Auditado Deriv Rise/Fall
          </h3>
          <span className="text-xs text-slate-400">{operations.length} registros</span>
        </div>

        {operations.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Nenhuma operação Rise/Fall confirmada pela Deriv ainda nesta conta. Utilize uma conta DEMO para validar suas primeiras entradas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#080B14] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-medium">Horário</th>
                  <th className="py-3 px-4 font-medium">Ativo</th>
                  <th className="py-3 px-4 font-medium">Direção / Contrato</th>
                  <th className="py-3 px-4 font-medium">Duração</th>
                  <th className="py-3 px-4 font-medium">Spot Entrada / Saída</th>
                  <th className="py-3 px-4 font-medium text-right">Stake</th>
                  <th className="py-3 px-4 font-medium text-right">Payout</th>
                  <th className="py-3 px-4 font-medium text-right">Resultado</th>
                  <th className="py-3 px-4 font-medium">Indicadores & Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {operations.slice(0, 60).map((op) => (
                  <tr key={op.id} className="hover:bg-slate-800/20">
                    <td className="py-3 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {new Date(op.executedAt).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 font-semibold text-white whitespace-nowrap">
                      {op.asset}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-mono-tabular font-semibold ${
                          op.direction === 'RISE' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {op.direction}
                      </span>{' '}
                      <span className="text-slate-400 font-mono-tabular">
                        ({op.contractType} · {op.mode})
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {op.duration} {UNIT_LABELS[op.durationUnit]}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {op.entrySpot || '—'} → {op.exitSpot || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-right text-slate-200 whitespace-nowrap">
                      {formatMoney(op.stake, currency)}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-right text-slate-300 whitespace-nowrap">
                      {formatMoney(op.payout, currency)}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-right whitespace-nowrap">
                      {op.orderStatus === 'settled' ? (
                        <span
                          className={`font-bold ${
                            op.result === 'win'
                              ? 'text-emerald-400'
                              : op.result === 'loss'
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }`}
                        >
                          {op.result === 'win' ? 'WIN' : op.result === 'loss' ? 'LOSS' : 'EMPATE'} (
                          {op.pnl >= 0 ? '+' : ''}
                          {formatMoney(op.pnl, currency)})
                        </span>
                      ) : (
                        <span className="text-amber-300">Em aberto</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-xs">
                      <p className="text-[11px] text-blue-300 truncate">{op.indicatorsSummary}</p>
                      <p className="text-[11px] text-slate-400 truncate" title={op.decisionReason}>
                        {op.decisionReason}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Signal Audit Log (Approved & Vetoed Reasons) */}
      {state && state.signalLogs && state.signalLogs.length > 0 && (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-white">
              Log de Sinais & Vetos (Candle Fechado)
            </h3>
            <span className="text-xs text-slate-400">
              Últimos {state.signalLogs.length} ciclos analisados
            </span>
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#080B14] text-slate-400 border-b border-slate-800 sticky top-0">
                <tr>
                  <th className="py-2 px-4 font-medium">Hora</th>
                  <th className="py-2 px-4 font-medium">Ativo</th>
                  <th className="py-2 px-4 font-medium">Decisão</th>
                  <th className="py-2 px-4 font-medium">Score</th>
                  <th className="py-2 px-4 font-medium">ADX / ATRr</th>
                  <th className="py-2 px-4 font-medium">Filtros Aprovados / Motivo Descarte</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {state.signalLogs.slice(0, 20).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString('pt-BR')}
                    </td>
                    <td className="py-2 px-4 font-semibold text-white whitespace-nowrap">{log.symbol}</td>
                    <td
                      className={`py-2 px-4 font-mono-tabular font-bold whitespace-nowrap ${
                        log.decision === 'RISE'
                          ? 'text-emerald-400'
                          : log.decision === 'FALL'
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {log.decision}
                    </td>
                    <td className="py-2 px-4 font-mono-tabular text-slate-200 whitespace-nowrap">
                      {log.score0to10.toFixed(1)}/{log.minScore}
                    </td>
                    <td className="py-2 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {log.adx14 ?? '—'} / {log.atrRatio ?? '—'}
                    </td>
                    <td className="py-2 px-4 text-slate-300">
                      {log.discardReason ? (
                        <span className="text-amber-300">{log.discardReason}</span>
                      ) : (
                        <span className="text-emerald-300">{log.approvedFilters.join(' · ')}</span>
                      )}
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
