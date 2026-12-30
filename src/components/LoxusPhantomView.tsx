import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  GitBranch,
  OctagonAlert,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatMoney } from '../lib/format';
import {
  BrokerConnectionState,
  Candle,
  PhantomLabMethod,
  PhantomRiskConfig,
  PhantomSessionState,
  PhantomStrategyRecord,
  Timeframe,
} from '../types/loxus';

interface LoxusPhantomViewProps {
  connection: BrokerConnectionState;
  state: PhantomSessionState | null;
  loading: boolean;
  error: string | null;
  onSelectLabMethod: (method: PhantomLabMethod) => Promise<void>;
  onRunLab: (method: PhantomLabMethod) => Promise<void>;
  onSelectStrategy: (strategyId: string) => Promise<void>;
  onSelectPair: (pair: string) => Promise<void>;
  onStartDemoValidation: (strategyId: string) => Promise<void>;
  onEvolveStrategy: (strategyId: string) => Promise<void>;
  onUpdateRiskConfig: (patch: Partial<PhantomRiskConfig>) => Promise<void>;
  onStartContinuous: () => Promise<void>;
  onPauseContinuous: () => Promise<void>;
  onResumeContinuous: () => Promise<void>;
  onStopContinuous: () => Promise<void>;
  onEmergencyStop: () => Promise<void>;
  onNavigateBroker: () => void;
}

type PhantomSubTab = 'lab' | 'operations' | 'repository' | 'risk';

function formatPairLabel(symbol: string): string {
  if (symbol.startsWith('frx') && symbol.length === 9) {
    return `${symbol.slice(3, 6)}/${symbol.slice(6, 9)}`;
  }
  return symbol;
}

function getStatusLabel(status: PhantomStrategyRecord['status']): string {
  switch (status) {
    case 'aprovada':
      return 'APROVADA (90%–100%)';
    case 'validando_demo':
      return 'ETAPA 2 · DEMO DERIV';
    case 'suspensa':
      return 'SUSPENSA (< 90%)';
    case 'reprovada':
    default:
      return 'REPROVADA (< 90%)';
  }
}

function getStatusColor(status: PhantomStrategyRecord['status']): string {
  switch (status) {
    case 'aprovada':
      return 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10';
    case 'validando_demo':
      return 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10';
    case 'suspensa':
      return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
    case 'reprovada':
    default:
      return 'text-rose-400 border-rose-500/40 bg-rose-500/10';
  }
}

const ForexMiniChart: React.FC<{ candles: Candle[]; pair: string }> = ({ candles, pair }) => {
  const view = candles.slice(-72);
  if (view.length < 2) {
    return (
      <div className="h-56 sm:h-64 rounded-xl bg-[#070B14] border border-slate-800/80 flex items-center justify-center text-xs text-slate-500">
        Sincronizando gráfico Forex em tempo real da Deriv ({formatPairLabel(pair)})...
      </div>
    );
  }

  const minPrice = Math.min(...view.map((c) => c.low));
  const maxPrice = Math.max(...view.map((c) => c.high));
  const span = Math.max(maxPrice - minPrice, 1e-6);
  const pad = span * 0.08;
  const lo = minPrice - pad;
  const hi = maxPrice + pad;
  const totalSpan = hi - lo;

  const w = 680;
  const h = 230;
  const stepX = w / view.length;
  const candleW = Math.max(2.5, Math.min(8, stepX * 0.62));
  const toY = (price: number) => h - ((price - lo) / totalSpan) * (h - 24) - 12;

  const lastClose = view[view.length - 1].close;
  const decimals = lastClose < 10 ? 5 : 3;

  return (
    <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3">
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-xs font-semibold text-slate-200 tracking-wide">
          {formatPairLabel(pair)} · Deriv Forex
        </span>
        <span className="text-xs font-mono tabular-nums text-cyan-300 font-semibold">
          {lastClose.toFixed(decimals)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-48 sm:h-56 select-none"
        preserveAspectRatio="none"
      >
        {[0.25, 0.5, 0.75].map((pct) => (
          <line
            key={pct}
            x1={0}
            y1={h * pct}
            x2={w}
            y2={h * pct}
            stroke="rgba(148,163,184,0.10)"
            strokeDasharray="3 4"
          />
        ))}
        {view.map((c, idx) => {
          const xCenter = idx * stepX + stepX / 2;
          const bull = c.close >= c.open;
          const color = bull ? '#10B981' : '#F43F5E';
          const yHigh = toY(c.high);
          const yLow = toY(c.low);
          const yOpen = toY(c.open);
          const yClose = toY(c.close);
          const bodyTop = Math.min(yOpen, yClose);
          const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
          return (
            <g key={c.time}>
              <line x1={xCenter} y1={yHigh} x2={xCenter} y2={yLow} stroke={color} strokeWidth={1.2} />
              <rect
                x={xCenter - candleW / 2}
                y={bodyTop}
                width={candleW}
                height={bodyHeight}
                fill={color}
                rx={1}
              />
            </g>
          );
        })}
        <line
          x1={0}
          y1={toY(lastClose)}
          x2={w}
          y2={toY(lastClose)}
          stroke="#22D3EE"
          strokeWidth={1}
          strokeDasharray="4 3"
        />
      </svg>
    </div>
  );
};

export const LoxusPhantomView: React.FC<LoxusPhantomViewProps> = ({
  connection,
  state,
  loading,
  error,
  onSelectLabMethod,
  onRunLab,
  onSelectStrategy,
  onSelectPair,
  onStartDemoValidation,
  onEvolveStrategy,
  onUpdateRiskConfig,
  onStartContinuous,
  onPauseContinuous,
  onResumeContinuous,
  onStopContinuous,
  onEmergencyStop,
  onNavigateBroker,
}) => {
  const [subTab, setSubTab] = useState<PhantomSubTab>('lab');
  const [repoFilter, setRepoFilter] = useState<'all' | 'aprovada' | 'validando_demo' | 'reprovada' | 'suspensa'>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<string | null>(null);
  const [confirmRealCheck, setConfirmRealCheck] = useState(false);

  const strategies = state?.strategies ?? [];
  const operations = state?.operations ?? [];
  const openOps = state?.openOperations ?? [];
  const pairs = state?.pairs ?? [];
  const risk = state?.riskConfig;

  const approvedStrategies = useMemo(
    () => strategies.filter((s) => s.status === 'aprovada'),
    [strategies]
  );
  const demoPendingStrategies = useMemo(
    () => strategies.filter((s) => s.status === 'validando_demo'),
    [strategies]
  );
  const rejectedStrategies = useMemo(
    () => strategies.filter((s) => s.status === 'reprovada' || s.status === 'suspensa'),
    [strategies]
  );

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.id === state?.selectedStrategyId) || null,
    [strategies, state?.selectedStrategyId]
  );

  const settledOps = useMemo(
    () => operations.filter((o) => o.orderStatus === 'settled'),
    [operations]
  );
  const totalWins = useMemo(
    () => settledOps.filter((o) => o.result === 'win').length,
    [settledOps]
  );
  const totalLosses = settledOps.length - totalWins;
  const totalNetPnl = useMemo(
    () => settledOps.reduce((acc, o) => acc + o.pnl, 0),
    [settledOps]
  );

  const filteredRepo = useMemo(() => {
    if (repoFilter === 'all') return strategies;
    return strategies.filter((s) => s.status === repoFilter);
  }, [strategies, repoFilter]);

  const activePairQuote = useMemo(
    () => pairs.find((p) => p.symbol === state?.selectedPair) || pairs[0] || null,
    [pairs, state?.selectedPair]
  );

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setLocalMsg(null);
    try {
      await fn();
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : 'Falha na operação.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !state) {
    return (
      <div className="rounded-2xl bg-[#0B1020] border border-slate-800 p-8 text-center text-sm text-slate-400">
        Inicializando módulo LOXUS PHANTOM (Forex na Deriv)...
      </div>
    );
  }

  const continuousLabel =
    state?.continuousStatus === 'running'
      ? 'EM OPERAÇÃO CONTÍNUA'
      : state?.continuousStatus === 'paused'
        ? 'PAUSADO'
        : state?.continuousStatus === 'emergency_stopped'
          ? 'PARADA DE EMERGÊNCIA'
          : state?.continuousStatus === 'stopped'
            ? 'PARADO'
            : 'AGUARDANDO';

  const accountModeText =
    connection.status !== 'connected'
      ? 'DESCONECTADA'
      : connection.environment === 'real'
        ? 'REAL'
        : 'DEMO';

  return (
    <div className="space-y-5 pb-12">
      {/* Header + 90%-100% Non-Negotiable Principle */}
      <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <FlaskConical className="w-5 h-5 text-cyan-400 shrink-0" />
              <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
                LOXUS PHANTOM · Forex na Deriv
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Laboratório quantitativo e automação contínua de Forex. Regra obrigatória:{' '}
              <span className="text-emerald-400 font-semibold">
                cada estratégia individual precisa alcançar 90% a 100% de acerto
              </span>{' '}
              no Backtest e na Conta DEMO antes de operar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateBroker}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
            >
              Deriv: {accountModeText}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('emergency', onEmergencyStop)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <OctagonAlert className="w-4 h-4 shrink-0" />
              <span>PARADA DE EMERGÊNCIA</span>
            </button>
          </div>
        </div>

        {(error || localMsg) && (
          <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 px-4 py-3 text-xs sm:text-sm text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error || localMsg}</span>
          </div>
        )}

        {/* Primary KPI Grid — Win Rate % strictly separated from Profit/Loss ($) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Saldo Deriv</p>
            <p className="mt-1 text-lg font-bold font-mono tabular-nums text-white">
              {connection.status === 'connected'
                ? formatMoney(state?.derivBalance ?? connection.authorizedBalance, state?.derivCurrency || 'USD')
                : 'Não conectado'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Conta: {accountModeText}</p>
          </div>

          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Resultado Líquido</p>
            <p
              className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                totalNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {totalNetPnl >= 0 ? '+' : ''}
              {formatMoney(totalNetPnl, state?.derivCurrency || 'USD')}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Hoje: {formatMoney(state?.dailyPnlUsd ?? 0, state?.derivCurrency || 'USD')}
            </p>
          </div>

          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Estratégia & Acerto</p>
            <p className="mt-1 text-lg font-bold font-mono tabular-nums text-cyan-300">
              {selectedStrategy ? `${selectedStrategy.winRatePct.toFixed(1)}%` : '--'}
            </p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {selectedStrategy
                ? `${selectedStrategy.name} v${selectedStrategy.version}`
                : `${approvedStrategies.length} aprovada(s) >=90%`}
            </p>
          </div>

          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Operações Forex</p>
            <p className="mt-1 text-lg font-bold font-mono tabular-nums text-white">
              {settledOps.length}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({totalWins}V / {totalLosses}D)
              </span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Abertas agora: {openOps.length}</p>
          </div>

          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Par Analisado</p>
            <p className="mt-1 text-lg font-bold font-mono tabular-nums text-white">
              {formatPairLabel(state?.selectedPair || 'frxEURUSD')}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {activePairQuote?.signal === 'BUY'
                ? 'Sinal: COMPRA'
                : activePairQuote?.signal === 'SELL'
                  ? 'Sinal: VENDA'
                  : 'Sem entrada forçada'}
            </p>
          </div>

          <div className="rounded-xl bg-[#080B14] border border-slate-800/90 p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Motor Phantom</p>
            <p className="mt-1 text-sm font-bold text-white truncate">{continuousLabel}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              WS Deriv: {state?.wsConnected ? 'Online' : 'Reconectando'}
            </p>
          </div>
        </div>

        {/* Android-Friendly Scrollable Sub-Navigation */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'lab', label: '1. Laboratório & Validação' },
              { id: 'operations', label: '2. Operações Contínuas' },
              { id: 'repository', label: `3. Estratégias (${approvedStrategies.length} Aprov.)` },
              { id: 'risk', label: '4. Risco & Histórico' },
            ] as Array<{ id: PhantomSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[46px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                subTab === t.id
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                  : 'bg-[#080B14] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </section>

      {/* =================================================================== */}
      {/* TAB 1: LABORATÓRIO DE ESTRATÉGIAS & PIPELINE DE 3 ETAPAS            */}
      {/* =================================================================== */}
      {subTab === 'lab' && (
        <div className="space-y-5">
          {/* Mandatory Choice: Option 1 Search vs Option 2 Create */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Escolha o Método do Laboratório Antes de Iniciar
                </h2>
                <p className="text-xs text-slate-400">
                  Você pode alternar entre Buscar ou Criar a qualquer momento. Todas passam pela regra rígida de 90%–100%.
                </p>
              </div>
              {risk && (
                <div className="flex items-center gap-2">
                  {(['1m', '5m', '15m'] as Timeframe[]).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() =>
                        void runAction(`tf_${tf}`, () => onUpdateRiskConfig({ timeframe: tf }))
                      }
                      className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                        risk.timeframe === tf
                          ? 'bg-cyan-600 text-white'
                          : 'bg-[#080B14] text-slate-400 border border-slate-800 hover:text-white'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* OPÇÃO 1 — BUSCAR ESTRATÉGIA */}
              <div
                className={`rounded-2xl p-4 sm:p-5 border transition-colors flex flex-col justify-between gap-4 ${
                  state?.labMethod === 'search'
                    ? 'bg-cyan-950/20 border-cyan-500/60'
                    : 'bg-[#080B14] border-slate-800'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                      Opção 1
                    </span>
                    {state?.labMethod === 'search' && (
                      <span className="text-[11px] font-semibold text-cyan-300">SELECIONADA</span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Search className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>BUSCAR ESTRATÉGIA</span>
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    A IA pesquisa estratégias de Forex (Bollinger + RSI Reversal, Varredura de Liquidez, Exaustão, Pullback EMA, Engolfo e S/R), ajusta perfil Deriv Multiplier (TP/SL calibrado), executa backtest cronológico fora da amostra e reprova qualquer uma abaixo de 90%.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction('select_search', () => onSelectLabMethod('search'))
                    }
                    className="min-h-[48px] flex-1 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    Selecionar Busca
                  </button>
                  <button
                    type="button"
                    disabled={state?.labRunning || busyAction !== null}
                    onClick={() => void runAction('run_search', () => onRunLab('search'))}
                    className="min-h-[48px] flex-1 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Search className="w-4 h-4 shrink-0" />
                    <span>{busyAction === 'run_search' ? 'Buscando...' : 'Buscar e Testar'}</span>
                  </button>
                </div>
              </div>

              {/* OPÇÃO 2 — CRIAR ESTRATÉGIA */}
              <div
                className={`rounded-2xl p-4 sm:p-5 border transition-colors flex flex-col justify-between gap-4 ${
                  state?.labMethod === 'create'
                    ? 'bg-violet-950/20 border-violet-500/60'
                    : 'bg-[#080B14] border-slate-800'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-violet-300">
                      Opção 2
                    </span>
                    {state?.labMethod === 'create' && (
                      <span className="text-[11px] font-semibold text-violet-300">SELECIONADA</span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
                    <span>CRIAR ESTRATÉGIA</span>
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    A IA sintetiza estratégias próprias com nomes únicos combinando EMAs, ADX, RSI, Bollinger, Price Action e gestão Deriv Multiplier, evoluindo versões em múltiplas gerações até alcançar 90%–100% fora da amostra.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction('select_create', () => onSelectLabMethod('create'))
                    }
                    className="min-h-[48px] flex-1 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    Selecionar Criação
                  </button>
                  <button
                    type="button"
                    disabled={state?.labRunning || busyAction !== null}
                    onClick={() => void runAction('run_create', () => onRunLab('create'))}
                    className="min-h-[48px] flex-1 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{busyAction === 'run_create' ? 'Criando...' : 'Criar e Testar'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#080B14] border border-slate-800 px-4 py-3 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <span>{state?.labStatusMessage}</span>
              {state?.labLastRunAt && (
                <span className="text-slate-500 font-mono shrink-0">
                  Último teste: {new Date(state.labLastRunAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </section>

          {/* 3-Stage Pipeline: Backtest -> Deriv DEMO -> Final Approval */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Validação Obrigatória em 3 Etapas (Sem Falsificação de Dados)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Etapa 1 evolui e testa até encontrar 90%–100% no histórico real; Etapa 2 valida rápido na Conta DEMO Deriv (até 3 pares em paralelo e Take Profit curto via Multiplier).
                </p>
              </div>
              {risk && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <span className="text-slate-400">Duração DEMO/Real:</span>
                    <select
                      value={risk.durationMinutes}
                      onChange={(e) =>
                        void runAction('dur_min', () =>
                          onUpdateRiskConfig({ durationMinutes: Number(e.target.value) || 2 })
                        )
                      }
                      className="min-h-[42px] px-3 rounded-xl bg-[#080B14] border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                    >
                      <option value={1}>1 min (Ultra-Rápido / Multiplier)</option>
                      <option value={2}>2 min (Auto Rápido — Padrão)</option>
                      <option value={5}>5 min (ou mín. Deriv)</option>
                      <option value={15}>15 min (CALL/PUT clássico)</option>
                      <option value={30}>30 min</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <span className="text-slate-400">Amostra DEMO:</span>
                    <select
                      value={risk.minDemoSample}
                      onChange={(e) =>
                        void runAction('min_demo', () =>
                          onUpdateRiskConfig({ minDemoSample: Number(e.target.value) || 5 })
                        )
                      }
                      className="min-h-[42px] px-3 rounded-xl bg-[#080B14] border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                    >
                      <option value={3}>3 ops (Rápida · 100%)</option>
                      <option value={5}>5 ops (Padrão · 100%)</option>
                      <option value={10}>10 ops (Rigorosa · 90%+)</option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-1.5">
                <p className="text-xs font-bold text-cyan-300">ETAPA 1 · BACKTESTING (RÁPIDO)</p>
                <p className="text-xs text-slate-300">
                  Otimizador evolutivo testa centenas de combinações sobre até 3.900 candles reais paginados por par (55% treino / 45% teste cego) até isolar estratégias 90%–100%.
                </p>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-1.5">
                <p className="text-xs font-bold text-amber-300">ETAPA 2 · DEMO DERIV (RÁPIDA &amp; REAL)</p>
                <p className="text-xs text-slate-300">
                  Valida {risk?.minDemoSample ?? 5} ordens reais na Conta DEMO Deriv usando Multiplier com Take Profit / Stop Loss calibrados em até 3 pares simultâneos, reprovando com certeza matemática se perder a meta de 90%.
                </p>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-1.5">
                <p className="text-xs font-bold text-emerald-400">ETAPA 3 · APROVAÇÃO FINAL</p>
                <p className="text-xs text-slate-300">
                  Só é liberada com &ge; 90% de acerto individual, amostra mínima cumprida, expectativa matemática positiva e lucro líquido positivo.
                </p>
              </div>
            </div>

            {(state?.demoValidationRunning ||
              state?.continuousStatusMessage?.includes('Etapa 2') ||
              state?.continuousStatusMessage?.includes('DEMO')) && (
              <div className="rounded-xl bg-[#080B14] border border-cyan-500/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                    {state?.demoValidationRunning
                      ? 'Validação DEMO em Execução'
                      : 'Status da Validação DEMO'}
                  </p>
                  <p className="text-xs text-slate-200">{state?.continuousStatusMessage}</p>
                </div>
                {state?.demoValidationRunning && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('stop_demo', onStopContinuous)}
                    className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Parar Validação</span>
                  </button>
                )}
              </div>
            )}

            {demoPendingStrategies.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                  Candidatas Prontas para Etapa 2 (Validação na Conta DEMO Deriv)
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {demoPendingStrategies.slice(0, 6).map((s) => {
                    const isValidating =
                      state?.demoValidationRunning && state?.demoValidationStrategyId === s.id;
                    return (
                      <div
                        key={s.id}
                        className="rounded-xl bg-[#080B14] border border-cyan-500/30 p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-white">
                              {s.name}{' '}
                              <span className="text-xs text-slate-400 font-mono">v{s.version}</span>
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">{s.indicatorsUsed}</p>
                          </div>
                          <span className="text-sm font-bold font-mono tabular-nums text-emerald-400 shrink-0">
                            {s.backtestMetrics.winRatePct.toFixed(1)}%
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                          <div className="rounded-lg bg-slate-900/70 p-2">
                            <span className="text-[10px] text-slate-400 block">Backtest</span>
                            <span className="text-white font-semibold">
                              {s.backtestMetrics.wins}V/{s.backtestMetrics.losses}D
                            </span>
                          </div>
                          <div className="rounded-lg bg-slate-900/70 p-2">
                            <span className="text-[10px] text-slate-400 block">Lucro BT</span>
                            <span className="text-emerald-400 font-semibold">
                              +${s.backtestMetrics.netPnl.toFixed(2)}
                            </span>
                          </div>
                          <div className="rounded-lg bg-slate-900/70 p-2">
                            <span className="text-[10px] text-slate-400 block">DEMO Deriv</span>
                            <span className="text-cyan-300 font-semibold">
                              {s.demoMetrics.trades}/{risk?.minDemoSample ?? 5} ops
                            </span>
                          </div>
                        </div>

                        {isValidating ? (
                          <div className="flex gap-2">
                            <div className="flex-1 min-h-[46px] px-3 rounded-xl bg-cyan-950/60 border border-cyan-500/40 text-xs font-semibold text-cyan-200 flex items-center justify-center gap-2">
                              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                              <span>Validando na DEMO ({s.demoMetrics.trades}/{risk?.minDemoSample ?? 5})...</span>
                            </div>
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void runAction(`stop_demo_${s.id}`, onStopContinuous)}
                              className="min-h-[46px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              <Square className="w-3.5 h-3.5" />
                              <span>Parar</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction !== null || Boolean(state?.demoValidationRunning)}
                            onClick={() =>
                              void runAction(`demo_${s.id}`, () => onStartDemoValidation(s.id))
                            }
                            className="w-full min-h-[46px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                          >
                            Iniciar Validação na Conta DEMO Deriv
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: MOTOR DE OPERAÇÕES CONTÍNUAS & MONITOR FOREX DERIV           */}
      {/* =================================================================== */}
      {subTab === 'operations' && (
        <div className="space-y-5">
          {/* Continuous Controls */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Motor de Operações Contínuas (Deriv Forex)
                </h2>
                <p className="text-xs text-slate-400">{state?.continuousStatusMessage}</p>
              </div>
            </div>

            {/* Approved Strategy Selector */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-2.5">
                <label className="text-xs font-semibold text-slate-300 block">
                  Estratégia Aprovada (Obrigatório 90%–100%)
                </label>
                {approvedStrategies.length === 0 ? (
                  <p className="text-xs text-amber-300 leading-relaxed">
                    Nenhuma estratégia possui aprovação final (Etapas 1 + 2 + 3) ainda. Vá ao Laboratório, busque/crie uma estratégia &ge; 90% e conclua a validação na Conta DEMO.
                  </p>
                ) : (
                  <select
                    value={state?.selectedStrategyId || ''}
                    onChange={(e) => void onSelectStrategy(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  >
                    <option value="">Selecione uma estratégia aprovada...</option>
                    {approvedStrategies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} v{s.version} · {s.winRatePct.toFixed(1)}% ({s.wins}V/{s.losses}D)
                      </option>
                    ))}
                  </select>
                )}

                {risk && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        void runAction('mode_demo', () =>
                          onUpdateRiskConfig({ accountMode: 'demo', realAccountAuthorized: false })
                        )
                      }
                      className={`min-h-[46px] rounded-xl text-xs font-bold border cursor-pointer ${
                        risk.accountMode === 'demo'
                          ? 'bg-cyan-600/20 border-cyan-400 text-cyan-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      Operar em DEMO
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction('mode_real', () =>
                          onUpdateRiskConfig({ accountMode: 'real' })
                        )
                      }
                      className={`min-h-[46px] rounded-xl text-xs font-bold border cursor-pointer ${
                        risk.accountMode === 'real'
                          ? 'bg-emerald-600/20 border-emerald-400 text-emerald-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      Operar em REAL
                    </button>
                  </div>
                )}
              </div>

              {/* Express Authorizations */}
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-3">
                <label className="flex items-start gap-3 text-xs text-slate-200 cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={Boolean(risk?.automationAuthorized)}
                    onChange={(e) =>
                      void onUpdateRiskConfig({ automationAuthorized: e.target.checked })
                    }
                    className="mt-0.5 w-5 h-5 accent-cyan-500 rounded shrink-0"
                  />
                  <span>
                    Autorizo o robô LOXUS PHANTOM a monitorar pares Forex e executar operações contínuas automaticamente dentro dos limites de risco configurados.
                  </span>
                </label>

                {risk?.accountMode === 'real' && (
                  <label className="flex items-start gap-3 text-xs text-amber-200 bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(risk?.realAccountAuthorized) && confirmRealCheck}
                      onChange={(e) => {
                        setConfirmRealCheck(e.target.checked);
                        void onUpdateRiskConfig({ realAccountAuthorized: e.target.checked });
                      }}
                      className="mt-0.5 w-5 h-5 accent-amber-500 rounded shrink-0"
                    />
                    <span>
                      CONFIRMAÇÃO EXPRESSA DE CONTA REAL: Confirmo que a conta Deriv conectada é REAL e autorizo ordens com capital real usando exclusivamente estratégia APROVADA (&ge; 90%).
                    </span>
                  </label>
                )}
              </div>
            </div>

            {/* 4 Mandatory Continuous Control Buttons (Android >= 48px) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <button
                type="button"
                disabled={busyAction !== null || state?.continuousStatus === 'running'}
                onClick={() => void runAction('start_auto', onStartContinuous)}
                className="min-h-[50px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 shrink-0" />
                <span>INICIAR OPERAÇÕES CONTÍNUAS</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null || state?.continuousStatus !== 'running'}
                onClick={() => void runAction('pause_auto', onPauseContinuous)}
                className="min-h-[50px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <Pause className="w-4 h-4 shrink-0" />
                <span>PAUSAR OPERAÇÕES</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null || state?.continuousStatus !== 'paused'}
                onClick={() => void runAction('resume_auto', onResumeContinuous)}
                className="min-h-[50px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>RETOMAR OPERAÇÕES</span>
              </button>

              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  (state?.continuousStatus !== 'running' && state?.continuousStatus !== 'paused')
                }
                onClick={() => void runAction('stop_auto', onStopContinuous)}
                className="min-h-[50px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <Square className="w-4 h-4 shrink-0" />
                <span>PARAR COMPLETAMENTE</span>
              </button>
            </div>
          </section>

          {/* Real-Time Forex Chart + Pair Scanner */}
          <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2">
              <ForexMiniChart
                candles={state?.candles ?? []}
                pair={state?.selectedPair || 'frxEURUSD'}
              />
            </div>

            <div className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-white">Pares Forex Deriv em Tempo Real</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {pairs.map((p) => {
                  const selected = p.symbol === state?.selectedPair;
                  return (
                    <button
                      key={p.symbol}
                      type="button"
                      onClick={() => void onSelectPair(p.symbol)}
                      className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer ${
                        selected
                          ? 'bg-cyan-950/30 border-cyan-500/50'
                          : 'bg-[#080B14] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">{p.displayName}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          ADX {p.adx14 ?? '--'} · RSI {p.rsi14 ?? '--'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-mono tabular-nums text-white">
                          {p.price !== null ? p.price.toFixed(p.symbol.includes('JPY') ? 3 : 5) : '--'}
                        </p>
                        <p
                          className={`text-[11px] font-semibold ${
                            p.signal === 'BUY'
                              ? 'text-emerald-400'
                              : p.signal === 'SELL'
                                ? 'text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {p.signal === 'BUY' ? 'COMPRA' : p.signal === 'SELL' ? 'VENDA' : 'AGUARDA'}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: REPOSITÓRIO INDIVIDUAL DE ESTRATÉGIAS (APROVADAS/REPROVADAS) */}
      {/* =================================================================== */}
      {subTab === 'repository' && (
        <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white">
                Monitoramento Individual das Estratégias
              </h2>
              <p className="text-xs text-slate-400">
                Cada estratégia e versão é contabilizada separadamente. Resultados de estratégias diferentes nunca são misturados.
              </p>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {(
                [
                  { id: 'all', label: `Todas (${strategies.length})` },
                  { id: 'aprovada', label: `Aprovadas (${approvedStrategies.length})` },
                  { id: 'validando_demo', label: `DEMO (${demoPendingStrategies.length})` },
                  { id: 'reprovada', label: `Reprovadas (${rejectedStrategies.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRepoFilter(f.id)}
                  className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    repoFilter === f.id
                      ? 'bg-cyan-600 text-white'
                      : 'bg-[#080B14] text-slate-400 border border-slate-800'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredRepo.length === 0 ? (
            <div className="rounded-xl bg-[#080B14] border border-slate-800 p-6 text-center text-xs text-slate-400">
              Nenhuma estratégia nesta categoria ainda. Execute o Laboratório (Buscar ou Criar) para testar estratégias reais em Forex.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRepo.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white">
                          {s.name} · v{s.version}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border ${getStatusColor(
                            s.status
                          )}`}
                        >
                          {getStatusLabel(s.status)}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Método: {s.method === 'search' ? 'Buscada' : 'Criada IA'} · {s.timeframe}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">{s.rulesSummary}</p>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <p
                        className={`text-lg font-bold font-mono tabular-nums ${
                          s.winRatePct >= 90 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {s.winRatePct.toFixed(1)}% acerto
                      </p>
                      <p className="text-xs font-mono tabular-nums text-slate-400">
                        {s.wins}V / {s.losses}D ({s.totalTrades} ops) ·{' '}
                        <span className={s.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {s.netPnl >= 0 ? '+' : ''}${s.netPnl.toFixed(2)}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-900/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-400 block">
                        Etapa 1 · Backtest
                      </span>
                      <span className="font-mono text-white">
                        {s.backtestMetrics.winRatePct.toFixed(1)}% ({s.backtestMetrics.wins}V/
                        {s.backtestMetrics.losses}D) · ${s.backtestMetrics.netPnl.toFixed(2)}
                      </span>
                    </div>
                    <div className="rounded-lg bg-slate-900/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-400 block">
                        Etapa 2 · DEMO Deriv
                      </span>
                      <span className="font-mono text-white">
                        {s.demoMetrics.trades > 0
                          ? `${s.demoMetrics.winRatePct.toFixed(1)}% (${s.demoMetrics.wins}V/${s.demoMetrics.losses}D) · $${s.demoMetrics.netPnl.toFixed(2)}`
                          : 'Aguardando DEMO'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-slate-900/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-400 block">
                        Etapa 3 · Conta REAL
                      </span>
                      <span className="font-mono text-white">
                        {s.realMetrics.trades > 0
                          ? `${s.realMetrics.winRatePct.toFixed(1)}% (${s.realMetrics.wins}V/${s.realMetrics.losses}D) · $${s.realMetrics.netPnl.toFixed(2)}`
                          : 'Sem ops reais'}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 bg-slate-900/50 rounded-lg px-3 py-2">
                    {s.rejectionReason}
                  </p>

                  <div className="flex flex-wrap gap-2">
                    {s.status === 'aprovada' && (
                      <button
                        type="button"
                        onClick={() => void runAction(`sel_${s.id}`, () => onSelectStrategy(s.id))}
                        className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Usar nas Operações Contínuas</span>
                      </button>
                    )}
                    {s.status === 'validando_demo' &&
                      (state?.demoValidationRunning && state?.demoValidationStrategyId === s.id ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void runAction(`stop_demo_${s.id}`, onStopContinuous)}
                          className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          <span>Parar Validação DEMO</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction !== null || Boolean(state?.demoValidationRunning)}
                          onClick={() =>
                            void runAction(`demo_${s.id}`, () => onStartDemoValidation(s.id))
                          }
                          className="min-h-[44px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                        >
                          Validar na Conta DEMO Deriv
                        </button>
                      ))}
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction(`ev_${s.id}`, () => onEvolveStrategy(s.id))}
                      className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <GitBranch className="w-4 h-4" />
                      <span>Evoluir Nova Versão (v{s.version + 1})</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* TAB 4: GERENCIAMENTO DE RISCO, HISTÓRICO & APRENDIZADO ADAPTATIVO    */}
      {/* =================================================================== */}
      {subTab === 'risk' && risk && (
        <div className="space-y-5">
          {/* Risk Management */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Gerenciamento de Risco (Sem Martingale)
                </h2>
              </div>
              <span className="text-xs font-semibold text-emerald-400">
                Risco fixo: nunca aumenta após perdas
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                {
                  label: 'Risco Fixo por Operação ($)',
                  val: risk.riskPerTradeUsd,
                  min: 0.5,
                  step: 0.5,
                  key: 'riskPerTradeUsd' as const,
                },
                {
                  label: 'Limite de Perda Diária ($)',
                  val: risk.dailyLossLimitUsd,
                  min: 5,
                  step: 5,
                  key: 'dailyLossLimitUsd' as const,
                },
                {
                  label: 'Limite de Drawdown (%)',
                  val: risk.maxDrawdownPct,
                  min: 2,
                  step: 1,
                  key: 'maxDrawdownPct' as const,
                },
                {
                  label: 'Máx. Operações Simultâneas',
                  val: risk.maxConcurrentOps,
                  min: 1,
                  step: 1,
                  key: 'maxConcurrentOps' as const,
                },
                {
                  label: 'Exposição Máxima Aberta ($)',
                  val: risk.maxExposureUsd,
                  min: 1,
                  step: 1,
                  key: 'maxExposureUsd' as const,
                },
                {
                  label: 'Trava de Perdas Consecutivas',
                  val: risk.consecutiveLossLimit,
                  min: 1,
                  step: 1,
                  key: 'consecutiveLossLimit' as const,
                },
              ].map((field) => (
                <div
                  key={field.key}
                  className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-1.5"
                >
                  <label className="text-xs text-slate-400 block">{field.label}</label>
                  <input
                    type="number"
                    min={field.min}
                    step={field.step}
                    value={field.val}
                    onChange={(e) => {
                      const num = Number(e.target.value);
                      if (Number.isFinite(num) && num >= field.min) {
                        void onUpdateRiskConfig({ [field.key]: num });
                      }
                    }}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono tabular-nums text-white"
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Adaptive Learning Log */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-3">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-violet-400" />
              <span>Inteligência Adaptativa & Histórico de Versões</span>
            </h3>
            {(state?.adaptiveEvents ?? []).length === 0 ? (
              <p className="text-xs text-slate-400">
                Quando ocorrer perda, mudança de regime ou queda abaixo de 90%, o diagnóstico automático e a nova versão aparecerão aqui.
              </p>
            ) : (
              <div className="space-y-2">
                {state!.adaptiveEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl bg-[#080B14] border border-slate-800 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-violet-300">
                        {ev.strategyName} · v{ev.fromVersion} → v{ev.toVersion}
                      </span>
                      <span className="text-slate-500 font-mono">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-slate-300">{ev.diagnosis}</p>
                    <p className="text-cyan-300">{ev.actionTaken}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Operations History */}
          <section className="rounded-2xl bg-[#0B1020] border border-slate-800 p-4 sm:p-6 space-y-3">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>Histórico Completo de Operações Forex (Deriv)</span>
            </h3>
            {operations.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhuma ordem Forex executada na Deriv ainda.
              </p>
            ) : (
              <div className="space-y-2">
                {operations.map((op) => (
                  <div
                    key={op.id}
                    className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {formatPairLabel(op.pair)}
                        </span>
                        <span
                          className={`text-[11px] font-bold flex items-center gap-1 ${
                            op.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {op.direction === 'BUY' ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5" />
                          )}
                          {op.direction}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {op.accountMode.toUpperCase()} · {op.strategyName} v{op.strategyVersion}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">
                        Contrato {op.brokerOrderId} · {op.decisionReason}
                      </p>
                    </div>
                    <div className="text-left sm:text-right shrink-0">
                      <p
                        className={`text-sm font-bold font-mono tabular-nums ${
                          op.result === 'win'
                            ? 'text-emerald-400'
                            : op.result === 'loss'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {op.orderStatus === 'settled'
                          ? `${op.pnl >= 0 ? '+' : ''}$${op.pnl.toFixed(2)}`
                          : 'Em andamento'}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Entrada ${op.stake.toFixed(2)} ·{' '}
                        {new Date(op.executedAt).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
