import React from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import { formatAssetLabel, formatMoney } from '../lib/format';
import {
  BrokerConnectionState,
  Candle,
  EngineSnapshot,
  Timeframe,
  TradeOperation,
  TradingConfig,
} from '../types/loxus';
import { CandlestickChart } from './CandlestickChart';
import { GoalAchievedBanner } from './GoalAchievedBanner';

interface DashboardViewProps {
  config: TradingConfig;
  connection: BrokerConnectionState;
  snapshot: EngineSnapshot;
  candles: Candle[];
  operations: TradeOperation[];
  supportedAssets: string[];
  actionError: string | null;
  analyzing: boolean;
  onChangeAsset: (asset: string) => Promise<void>;
  onChangeTimeframe: (tf: Timeframe) => Promise<void>;
  onAnalyzeNow: () => Promise<void>;
  onStartEngine: () => Promise<void>;
  onPauseEngine: () => Promise<void>;
  onStopEngine: () => Promise<void>;
  onResetSession: () => Promise<void>;
  onNavigate: (tab: 'broker' | 'models' | 'goals' | 'risk' | 'history') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  config,
  connection,
  snapshot,
  candles,
  operations,
  supportedAssets,
  actionError,
  analyzing,
  onChangeAsset,
  onChangeTimeframe,
  onAnalyzeNow,
  onStartEngine,
  onPauseEngine,
  onStopEngine,
  onResetSession,
  onNavigate,
}) => {
  const currency = connection.currency || 'USD';
  const settled = operations.filter((o) => o.orderStatus === 'settled');
  const todayPrefix = new Date().toISOString().slice(0, 10);

  let dailyProfit = 0;
  let dailyLoss = 0;
  let confirmedNetPnl = 0;
  let wins = 0;
  let losses = 0;

  for (const op of settled) {
    confirmedNetPnl += op.pnl;
    if (op.result === 'win') wins += 1;
    if (op.result === 'loss') losses += 1;
    if (op.executedAt.startsWith(todayPrefix)) {
      if (op.pnl > 0) dailyProfit += op.pnl;
      if (op.pnl < 0) dailyLoss += Math.abs(op.pnl);
    }
  }

  const goalProgress =
    config.goalAmount > 0
      ? Math.max(0, Math.min(100, (confirmedNetPnl / config.goalAmount) * 100))
      : 0;

  const analysis = snapshot.lastAnalysis;
  const decisionLabel =
    analysis?.decision === 'CALL'
      ? 'CALL (Compra)'
      : analysis?.decision === 'PUT'
        ? 'PUT (Venda)'
        : 'NÃO OPERAR (Aguardar)';

  const decisionColor =
    analysis?.decision === 'CALL'
      ? 'text-emerald-400'
      : analysis?.decision === 'PUT'
        ? 'text-rose-400'
        : 'text-slate-300';

  const engineLabel =
    snapshot.status === 'running'
      ? 'Ligada · Automático ativo'
      : snapshot.status === 'paused'
        ? 'Pausada'
        : 'Desligada';

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Goal Achieved Banner */}
      {snapshot.goalAchieved && (
        <GoalAchievedBanner
          goalAmount={config.goalAmount}
          confirmedNetPnl={confirmedNetPnl}
          currency={currency}
          totalOperations={settled.length}
          wins={wins}
          losses={losses}
          achievedAt={snapshot.goalAchievedAt}
          onStartNewSession={onResetSession}
        />
      )}

      {/* Automation Control Bar */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-semibold text-white">
              Controle da Automação
            </h2>
            <span className="text-xs text-slate-400">
              Status da IA: <strong className="text-white">{engineLabel}</strong>
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {snapshot.pauseReason ||
              'A execução automática só inicia quando todos os 8 pré-requisitos operacionais estiverem validados.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onStartEngine}
            disabled={snapshot.status === 'running'}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white text-xs font-semibold flex items-center gap-2 transition-all disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>INICIAR LOXUS AI</span>
          </button>

          <button
            type="button"
            onClick={onPauseEngine}
            disabled={snapshot.status !== 'running'}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Pause className="w-3.5 h-3.5" />
            <span>PAUSAR LOXUS AI</span>
          </button>

          <button
            type="button"
            onClick={onStopEngine}
            disabled={snapshot.status === 'stopped'}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5" />
            <span>PARAR LOXUS AI</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-800/60 flex items-start gap-3 text-xs text-amber-200">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Execução automática impedida pelas regras de segurança</p>
            <p className="text-slate-300">{actionError}</p>
          </div>
        </div>
      )}

      {/* Account Metrics + LOXUS Metrics (Flat, Single-Elevation Grid) */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* Account Information */}
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h3 className="font-display text-base font-semibold text-white">
              Informações da conta
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('broker')}
              className="text-xs text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
            >
              Gerenciar corretora
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-slate-400">Saldo atual</p>
              <p className="font-mono-tabular text-base font-semibold text-white mt-0.5">
                {connection.status === 'connected'
                  ? formatMoney(connection.authorizedBalance, currency)
                  : 'Não autorizado'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Lucro do dia</p>
              <p className="font-mono-tabular text-base font-semibold text-emerald-400 mt-0.5">
                {formatMoney(dailyProfit, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Prejuízo do dia</p>
              <p className="font-mono-tabular text-base font-semibold text-rose-400 mt-0.5">
                {formatMoney(dailyLoss, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Resultado líquido</p>
              <p
                className={`font-mono-tabular text-base font-semibold mt-0.5 ${
                  confirmedNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatMoney(confirmedNetPnl, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Corretora conectada</p>
              <p className="text-sm font-medium text-white mt-0.5">
                {connection.brokerName}
                {connection.status === 'connected' && (
                  <span className="text-xs text-slate-400 ml-1.5">
                    ({connection.environment === 'real' ? 'Real' : 'Demo'})
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Status da conexão</p>
              <p
                className={`text-sm font-medium mt-0.5 ${
                  connection.status === 'connected' ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {connection.status === 'connected'
                  ? 'Conectada'
                  : connection.status === 'pending_official_api'
                    ? 'Aguardando API oficial'
                    : 'Desconectada'}
              </p>
            </div>
          </div>
        </div>

        {/* LOXUS AI Information */}
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h3 className="font-display text-base font-semibold text-white">
              Informações da LOXUS
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('goals')}
              className="text-xs text-violet-400 hover:text-violet-300 transition-colors cursor-pointer"
            >
              Ajustar meta e entrada
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-slate-400">Meta escolhida</p>
              <p className="font-mono-tabular text-base font-semibold text-white mt-0.5">
                {formatMoney(config.goalAmount, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Progresso da meta</p>
              <p className="font-mono-tabular text-base font-semibold text-blue-400 mt-0.5">
                {goalProgress.toFixed(0)}%
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Valor de entrada</p>
              <p className="font-mono-tabular text-base font-semibold text-white mt-0.5">
                {formatMoney(config.entryAmount, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Operações · Vitórias · Derrotas</p>
              <p className="font-mono-tabular text-sm font-semibold text-white mt-0.5">
                {settled.length} · <span className="text-emerald-400">{wins}V</span> ·{' '}
                <span className="text-rose-400">{losses}D</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Sequência de losses</p>
              <p className="font-mono-tabular text-base font-semibold text-amber-400 mt-0.5">
                {snapshot.consecutiveLosses} / {config.consecutiveLossLimit}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Modo automático</p>
              <p className="text-sm font-medium text-slate-200 mt-0.5">
                {config.autoModeAuthorized ? 'Autorizado' : 'Pendente'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Main Chart + Autonomous AI Decision Column */}
      <div className="grid xl:grid-cols-3 gap-6">
        {/* Candlestick Chart Area */}
        <div className="xl:col-span-2 bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Selecionar ativo"
                value={config.selectedAsset}
                onChange={(e) => onChangeAsset(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#080B14] border border-slate-800 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
              >
                {supportedAssets.map((a) => (
                  <option key={a} value={a}>
                    {formatAssetLabel(a)}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-[#080B14] border border-slate-800 rounded-lg">
                {(['1m', '5m', '15m'] as Timeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onChangeTimeframe(tf)}
                    className={`px-2.5 py-1 text-xs font-mono-tabular rounded-md transition-colors cursor-pointer ${
                      config.timeframe === tf
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onAnalyzeNow}
              disabled={analyzing}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
              <span>Analisar mercado agora</span>
            </button>
          </div>

          <CandlestickChart
            candles={candles}
            asset={config.selectedAsset}
            analysis={analysis}
            live={snapshot.marketSourceLive}
            sourceName={snapshot.marketSourceName}
          />
        </div>

        {/* Autonomous AI Reading */}
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2 text-blue-400">
                <Activity className="w-4 h-4" />
                <h3 className="font-display text-base font-semibold text-white">
                  Análise Autônoma da IA
                </h3>
              </div>
              <span className="text-xs font-mono-tabular text-slate-400">
                {analysis ? new Date(analysis.timestamp).toLocaleTimeString('pt-BR') : '—'}
              </span>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-slate-400">Decisão atual</p>
              <p className={`font-display text-xl font-bold ${decisionColor}`}>
                {decisionLabel}
              </p>
              {analysis && (
                <p className="text-xs text-slate-400 font-mono-tabular">
                  Qualidade da oportunidade: {analysis.confidence}% · Modelo: {analysis.modelId}
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800 text-xs text-slate-300 leading-relaxed">
              {analysis?.reason ||
                'Clique em Analisar mercado agora para ler os candles em tempo real.'}
            </div>

            {analysis && (
              <div className="grid grid-cols-2 gap-3 text-xs pt-2">
                <div>
                  <p className="text-slate-400">Tendência</p>
                  <p className="text-white font-medium capitalize mt-0.5">
                    {analysis.indicators.trend}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Volatilidade</p>
                  <p className="text-white font-medium capitalize mt-0.5">
                    {analysis.indicators.volatilityLevel}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">RSI (14)</p>
                  <p className="font-mono-tabular text-white mt-0.5">
                    {analysis.indicators.rsi14 !== null
                      ? analysis.indicators.rsi14.toFixed(2)
                      : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">EMA 9 / EMA 21</p>
                  <p className="font-mono-tabular text-white mt-0.5">
                    {analysis.indicators.ema9 && analysis.indicators.ema21
                      ? `${analysis.indicators.ema9.toFixed(analysis.indicators.ema9 < 10 ? 5 : 2)} / ${analysis.indicators.ema21.toFixed(analysis.indicators.ema21 < 10 ? 5 : 2)}`
                      : '—'}
                  </p>
                </div>
                <div className="col-span-2">
                  <p className="text-slate-400">Comportamento do preço</p>
                  <p className="text-slate-200 mt-0.5">{analysis.indicators.priceBehavior}</p>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('models')}
            className="w-full py-2.5 px-3 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            Trocar modelo de IA (BazaarLink)
          </button>
        </div>
      </div>

      {/* 8-Point Preflight Checklist */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <h3 className="font-display text-base font-semibold text-white">
            Verificações de Segurança Pré-Execução
          </h3>
          <span className="text-xs text-slate-400">
            {snapshot.canExecuteRealOrders
              ? 'Todas as condições atendidas'
              : 'Execução automática bloqueada até atendimento completo'}
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {snapshot.preflightChecks.map((check) => (
            <div
              key={check.key}
              className="p-3.5 rounded-lg bg-[#080B14] border border-slate-800/90 space-y-1"
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                {check.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className={check.passed ? 'text-slate-200' : 'text-slate-300'}>
                  {check.label}
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-snug">{check.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
