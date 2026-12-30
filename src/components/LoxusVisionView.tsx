import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  KeyRound,
  Monitor,
  MousePointerClick,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Smartphone,
  Square,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  VisionAnalysisSnapshot,
  VisionBacktestReport,
  VisionCalibration,
  VisionCaptureStatus,
  VisionCvExtractionResult,
  VisionExecutionConfig,
  VisionPlatformSource,
  VisionSessionState,
  VisionSignalRecord,
} from '../types/loxus';
import {
  downloadFreeChromeExtensionZip,
  downloadFreePythonClickerScript,
} from '../utils/visionBridgeBundle';

export type VisionSubTab =
  | 'live'
  | 'execution'
  | 'calibration'
  | 'backtest'
  | 'history'
  | 'clients';

interface LoxusVisionViewProps {
  activeSubTab: VisionSubTab;
  onChangeSubTab: (tab: VisionSubTab) => void;
  calibration: VisionCalibration;
  captureStatus: VisionCaptureStatus;
  stream: MediaStream | null;
  cvResult: VisionCvExtractionResult | null;
  signalSnapshot: VisionAnalysisSnapshot | null;
  visionSession: VisionSessionState | null;
  bridgeToken: string | null;
  captureError: string | null;
  captureNotice?: string | null;
  captureMode?: 'screen' | 'extension' | 'feed' | 'print';
  printPreviewUrl?: string | null;
  screenCaptureSupported?: boolean;
  processingFrame: boolean;
  signalHistory: VisionSignalRecord[];
  floatingOpen: boolean;
  supportedAssets: string[];
  onToggleFloating: () => void;
  onSaveCalibration: (cal: VisionCalibration) => Promise<void>;
  onStartReading: () => Promise<void>;
  onStartFeedFallback?: () => Promise<void>;
  onPauseReading: () => Promise<void>;
  onResumeReading: () => Promise<void>;
  onStopReading: () => Promise<void>;
  onCaptureNow: () => Promise<void>;
  onAnalyzeImageFile?: (file: File) => Promise<void>;
  onRunBacktest: (params: {
    asset: string;
    timeframe: '1m' | '5m' | '15m';
    expirationCandles: number;
    strictMode: boolean;
    sniperMode?: boolean;
    useAdaptiveParams?: boolean;
    multiMarket?: boolean;
    previousWinRatePct?: number | null;
  }) => Promise<VisionBacktestReport>;
  onMarkOutcome: (signalId: string, outcome: 'win' | 'loss' | 'skipped') => Promise<void>;
  onLoadBridgeToken: () => Promise<string>;
  onRotateBridgeToken: () => Promise<string>;
  onUpdateExecutionConfig: (
    patch: Partial<VisionExecutionConfig> & { resetCounters?: boolean }
  ) => Promise<void>;
  onTestBridgeClick: (direction: 'CALL' | 'PUT') => Promise<void>;
  onRecordExecutionOutcome: (logId: string, outcome: 'win' | 'loss') => Promise<void>;
  onRunSelfImprove?: (params: {
    asset: string;
    timeframe: '1m' | '5m' | '15m';
    expirationCandles: number;
  }) => Promise<{ promoted: boolean; summary: string }>;
  onRollbackSelfImprove?: () => Promise<void>;
  onResetSelfImprove?: () => Promise<void>;
  onRunScanner?: () => Promise<{
    scannedPairs: number;
    livePairs: number;
    stalePairs: number;
    unavailablePairs: number;
    elapsedMs: number;
    scannedAt: string;
    approvedSignals: Array<{
      asset: string;
      timeframe: '1m' | '5m' | '15m';
      sourceName: string;
      signal: 'CALL' | 'PUT' | 'NO_ENTRY';
      confidenceScore: number;
      bbZ: number;
      absBbZ: number;
      distanceToShockPct: number;
      rsi14: number | null;
      candleAgeSec: number;
      explanation: string;
    }>;
    closestSetups: Array<{
      asset: string;
      timeframe: '1m' | '5m' | '15m';
      sourceName: string;
      signal: 'CALL' | 'PUT' | 'NO_ENTRY';
      confidenceScore: number;
      bbZ: number;
      absBbZ: number;
      distanceToShockPct: number;
      rsi14: number | null;
      candleAgeSec: number;
      explanation: string;
    }>;
  }>;
  onRunBarrierAudit?: (symbol: 'R_100' | '1HZ100V' | 'R_75') => Promise<{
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
  }>;
  onClearExecutionLogs?: () => Promise<void>;
  onClearSignalHistory?: () => Promise<void>;
}

const SUB_TABS: Array<{ id: VisionSubTab; label: string }> = [
  { id: 'live', label: 'Monitoramento ao Vivo' },
  { id: 'execution', label: 'Operar Sem API (Grátis)' },
  { id: 'calibration', label: 'Calibração Visual' },
  { id: 'backtest', label: 'Backtest & Walk-Forward' },
  { id: 'history', label: 'Histórico & Estatísticas' },
  { id: 'clients', label: 'Apps Windows, Android & Python' },
];

const DEFAULT_EXEC_CONFIG: VisionExecutionConfig = {
  enabled: false,
  channel: 'free_local_bridge',
  minConfirmation: 'moderada',
  minConfidencePct: 75,
  cooldownSeconds: 60,
  maxTradesPerSession: 12,
  maxConsecutiveLosses: 2,
  callClickX: 0.91,
  callClickY: 0.42,
  putClickX: 0.91,
  putClickY: 0.54,
  callSelector: '',
  putSelector: '',
  stakeLabel: 'Entrada configurada na corretora',
};

export const LoxusVisionView: React.FC<LoxusVisionViewProps> = ({
  activeSubTab,
  onChangeSubTab,
  calibration,
  captureStatus,
  stream,
  cvResult,
  signalSnapshot,
  visionSession,
  bridgeToken,
  captureError,
  captureNotice,
  captureMode = 'screen',
  printPreviewUrl = null,
  screenCaptureSupported = true,
  processingFrame,
  signalHistory,
  floatingOpen,
  supportedAssets,
  onToggleFloating,
  onSaveCalibration,
  onStartReading,
  onStartFeedFallback,
  onPauseReading,
  onResumeReading,
  onStopReading,
  onCaptureNow,
  onAnalyzeImageFile,
  onRunBacktest,
  onMarkOutcome,
  onLoadBridgeToken,
  onRotateBridgeToken,
  onUpdateExecutionConfig,
  onTestBridgeClick,
  onRecordExecutionOutcome,
  onRunSelfImprove,
  onRollbackSelfImprove,
  onResetSelfImprove,
  onRunScanner,
  onRunBarrierAudit,
  onClearExecutionLogs,
  onClearSignalHistory,
}) => {
  const [draftCal, setDraftCal] = useState<VisionCalibration>(calibration);
  const [savingCal, setSavingCal] = useState(false);
  const [calSavedMsg, setCalSavedMsg] = useState<string | null>(null);

  const [execDraft, setExecDraft] = useState<VisionExecutionConfig>(
    visionSession?.executionConfig || DEFAULT_EXEC_CONFIG
  );
  const [savingExec, setSavingExec] = useState(false);
  const [execFeedback, setExecFeedback] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const [btAsset, setBtAsset] = useState(calibration.asset || 'R_100');
  const [btTimeframe, setBtTimeframe] = useState<'1m' | '5m' | '15m'>(calibration.timeframe);
  const [btExpCandles, setBtExpCandles] = useState(1);
  const [btStrict, setBtStrict] = useState(true);
  const [btSniper, setBtSniper] = useState(true);
  const [btMultiMarket, setBtMultiMarket] = useState(true);
  const [btUseAdaptive, setBtUseAdaptive] = useState(true);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [btReport, setBtReport] = useState<VisionBacktestReport | null>(null);
  const [selfOptLoading, setSelfOptLoading] = useState(false);
  const [selfOptMsg, setSelfOptMsg] = useState<string | null>(null);
  const [scannerLoading, setScannerLoading] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [scannerAuto, setScannerAuto] = useState(false);
  const [barrierSymbol, setBarrierSymbol] = useState<'R_100' | '1HZ100V' | 'R_75'>('R_100');
  const [barrierLoading, setBarrierLoading] = useState(false);
  const [barrierError, setBarrierError] = useState<string | null>(null);
  const [confirmClearExecLogs, setConfirmClearExecLogs] = useState(false);
  const [clearingExecLogs, setClearingExecLogs] = useState(false);
  const [confirmClearSignals, setConfirmClearSignals] = useState(false);
  const [clearingSignals, setClearingSignals] = useState(false);
  const [barrierResult, setBarrierResult] = useState<{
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
  } | null>(null);
  const [scannerReport, setScannerReport] = useState<{
    scannedPairs: number;
    livePairs: number;
    stalePairs: number;
    unavailablePairs: number;
    elapsedMs: number;
    scannedAt: string;
    approvedSignals: Array<{
      asset: string;
      timeframe: '1m' | '5m' | '15m';
      sourceName: string;
      signal: 'CALL' | 'PUT' | 'NO_ENTRY';
      confidenceScore: number;
      bbZ: number;
      absBbZ: number;
      distanceToShockPct: number;
      rsi14: number | null;
      candleAgeSec: number;
      explanation: string;
    }>;
    closestSetups: Array<{
      asset: string;
      timeframe: '1m' | '5m' | '15m';
      sourceName: string;
      signal: 'CALL' | 'PUT' | 'NO_ENTRY';
      confidenceScore: number;
      bbZ: number;
      absBbZ: number;
      distanceToShockPct: number;
      rsi14: number | null;
      candleAgeSec: number;
      explanation: string;
    }>;
  } | null>(null);

  const runLiveScanner = async () => {
    if (!onRunScanner || scannerLoading) return;
    setScannerLoading(true);
    setScannerError(null);
    try {
      const report = await onRunScanner();
      setScannerReport(report);
    } catch (err) {
      setScannerError(
        err instanceof Error ? err.message : 'Falha ao consultar scanner multi-mercado.'
      );
    } finally {
      setScannerLoading(false);
    }
  };

  useEffect(() => {
    if (!scannerAuto || !onRunScanner) return;
    const id = window.setInterval(() => {
      void runLiveScanner();
    }, 15000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerAuto, onRunScanner]);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);
  const execDirtyRef = useRef(false);
  const calDirtyRef = useRef(false);
  const execSaveTimerRef = useRef<number | null>(null);
  const [execDirty, setExecDirty] = useState(false);

  useEffect(() => {
    return () => {
      if (execSaveTimerRef.current !== null) {
        window.clearTimeout(execSaveTimerRef.current);
      }
    };
  }, []);

  const lastServerExecJsonRef = useRef<string>(
    visionSession?.executionConfig ? JSON.stringify(visionSession.executionConfig) : ''
  );
  const lastServerCalJsonRef = useRef<string>(JSON.stringify(calibration));

  useEffect(() => {
    const nextJson = JSON.stringify(calibration);
    if (calDirtyRef.current || nextJson === lastServerCalJsonRef.current) return;
    lastServerCalJsonRef.current = nextJson;
    setDraftCal(calibration);
  }, [calibration]);

  useEffect(() => {
    const incoming = visionSession?.executionConfig;
    if (!incoming) return;
    const nextJson = JSON.stringify(incoming);
    if (execDirtyRef.current || nextJson === lastServerExecJsonRef.current) return;
    lastServerExecJsonRef.current = nextJson;
    setExecDraft(incoming);
  }, [visionSession?.executionConfig]);

  const scheduleExecAutoSave = (next: VisionExecutionConfig) => {
    if (execSaveTimerRef.current !== null) {
      window.clearTimeout(execSaveTimerRef.current);
    }
    execSaveTimerRef.current = window.setTimeout(() => {
      execSaveTimerRef.current = null;
      void (async () => {
        try {
          await onUpdateExecutionConfig(next);
          lastServerExecJsonRef.current = JSON.stringify(next);
          execDirtyRef.current = false;
          setExecDirty(false);
          setExecFeedback('Parâmetros salvos automaticamente.');
        } catch {
          setExecFeedback('Falha ao salvar automaticamente — clique em Salvar.');
        }
      })();
    }, 450);
  };

  const patchExecDraft = (patch: Partial<VisionExecutionConfig>, autoSave = true) => {
    execDirtyRef.current = true;
    setExecDirty(true);
    setExecFeedback(null);
    setExecDraft((prev) => {
      const next = { ...prev, ...patch };
      if (autoSave) {
        scheduleExecAutoSave(next);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!bridgeToken) {
      void onLoadBridgeToken().catch(() => {});
    }
  }, [bridgeToken, onLoadBridgeToken]);

  useEffect(() => {
    if (bridgeToken && typeof window !== 'undefined') {
      window.postMessage(
        {
          type: 'LOXUS_BRIDGE_SYNC',
          serverUrl: window.location.origin,
          bridgeToken,
        },
        window.location.origin
      );
    }
  }, [bridgeToken]);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream, activeSubTab]);

  // History performance aggregations
  const historyStats = useMemo(() => {
    const finalized = signalHistory.filter(
      (s) => s.observedOutcome === 'win' || s.observedOutcome === 'loss'
    );
    const wins = finalized.filter((s) => s.observedOutcome === 'win').length;
    const losses = finalized.filter((s) => s.observedOutcome === 'loss').length;
    const winRate =
      finalized.length > 0 ? Number(((wins / finalized.length) * 100).toFixed(1)) : null;

    const groupBy = (keyFn: (s: VisionSignalRecord) => string) => {
      const map = new Map<string, { wins: number; losses: number }>();
      for (const s of finalized) {
        const k = keyFn(s);
        const cur = map.get(k) || { wins: 0, losses: 0 };
        if (s.observedOutcome === 'win') cur.wins++;
        else cur.losses++;
        map.set(k, cur);
      }
      return Array.from(map.entries()).map(([label, v]) => {
        const total = v.wins + v.losses;
        return {
          label,
          total,
          wins: v.wins,
          losses: v.losses,
          winRatePct: total > 0 ? Number(((v.wins / total) * 100).toFixed(1)) : null,
        };
      });
    };

    return {
      totalSignals: signalHistory.length,
      finalizedCount: finalized.length,
      wins,
      losses,
      winRate,
      byAsset: groupBy((s) => s.asset),
      byTimeframe: groupBy((s) => s.timeframe),
      byExpiration: groupBy((s) => `${s.suggestedExpirationMinutes} min`),
    };
  }, [signalHistory]);

  const handleSaveCal = async () => {
    setSavingCal(true);
    setCalSavedMsg(null);
    try {
      await onSaveCalibration(draftCal);
      lastServerCalJsonRef.current = JSON.stringify(draftCal);
      calDirtyRef.current = false;
      setCalSavedMsg('Calibração visual salva e sincronizada entre dispositivos.');
    } finally {
      setSavingCal(false);
    }
  };

  const BROKER_PRESETS: Record<
    VisionPlatformSource,
    {
      name: string;
      roiX: number;
      roiY: number;
      roiW: number;
      roiH: number;
      bullishHex: string;
      bearishHex: string;
      colorTolerance: number;
      defaultAsset?: string;
    }
  > = {
    universal_screen: {
      name: 'Universal Multi-Mercado — Auto-Detect',
      roiX: 0.04,
      roiY: 0.10,
      roiW: 0.86,
      roiH: 0.76,
      bullishHex: '#0FAF59',
      bearishHex: '#F6465D',
      colorTolerance: 62,
    },
    tradingview_screen: {
      name: 'TradingView — Gráfico Multi-Mercado',
      roiX: 0.05,
      roiY: 0.09,
      roiW: 0.86,
      roiH: 0.77,
      bullishHex: '#089981',
      bearishHex: '#F23645',
      colorTolerance: 58,
    },
    exness_mt_screen: {
      name: 'Exness / MetaTrader 4 & 5',
      roiX: 0.03,
      roiY: 0.08,
      roiW: 0.87,
      roiH: 0.78,
      bullishHex: '#00B073',
      bearishHex: '#E5484D',
      colorTolerance: 64,
    },
    quotex_iq_screen: {
      name: 'Quotex / IQ Option / Pocket Option',
      roiX: 0.05,
      roiY: 0.11,
      roiW: 0.82,
      roiH: 0.74,
      bullishHex: '#0FAF59',
      bearishHex: '#FF6251',
      colorTolerance: 60,
    },
    stockity_screen: {
      name: 'Stockity — Desktop / Mobile',
      roiX: 0.06,
      roiY: 0.12,
      roiW: 0.78,
      roiH: 0.72,
      bullishHex: '#0FAF59',
      bearishHex: '#F6465D',
      colorTolerance: 58,
    },
    puma_screen: {
      name: 'Puma / Web Terminal',
      roiX: 0.05,
      roiY: 0.10,
      roiW: 0.84,
      roiH: 0.75,
      bullishHex: '#10B981',
      bearishHex: '#EF4444',
      colorTolerance: 60,
    },
    generic_screen: {
      name: 'Janela Personalizada (Qualquer Corretora)',
      roiX: 0.04,
      roiY: 0.10,
      roiW: 0.86,
      roiH: 0.76,
      bullishHex: '#22C55E',
      bearishHex: '#EF4444',
      colorTolerance: 64,
    },
    deriv_feed: {
      name: 'Feed Oficial em Tempo Real',
      roiX: 0.04,
      roiY: 0.10,
      roiW: 0.86,
      roiH: 0.76,
      bullishHex: '#0FAF59',
      bearishHex: '#F6465D',
      colorTolerance: 58,
      defaultAsset: 'R_100',
    },
  };

  const handleQuickSourceChange = async (source: VisionPlatformSource) => {
    const preset = BROKER_PRESETS[source];
    const next: VisionCalibration = {
      ...draftCal,
      platformSource: source,
      name: preset.name,
      roiX: preset.roiX,
      roiY: preset.roiY,
      roiW: preset.roiW,
      roiH: preset.roiH,
      bullishHex: preset.bullishHex,
      bearishHex: preset.bearishHex,
      colorTolerance: preset.colorTolerance,
      asset:
        source === 'deriv_feed' && draftCal.asset === 'EUR/USD'
          ? 'R_100'
          : draftCal.asset,
    };
    setDraftCal(next);
    await onSaveCalibration(next);
  };

  const applyBrokerPreset = (source: VisionPlatformSource, mobile = false) => {
    setCalSavedMsg(null);
    const preset = BROKER_PRESETS[source];
    setDraftCal((prev) => ({
      ...prev,
      name: mobile ? `${preset.name} (Mobile Portrait)` : preset.name,
      platformSource: source,
      roiX: mobile ? 0.03 : preset.roiX,
      roiY: mobile ? 0.16 : preset.roiY,
      roiW: mobile ? 0.92 : preset.roiW,
      roiH: mobile ? 0.58 : preset.roiH,
      bullishHex: preset.bullishHex,
      bearishHex: preset.bearishHex,
      colorTolerance: preset.colorTolerance,
    }));
  };

  const handleRunBt = async () => {
    setBtLoading(true);
    setBtError(null);
    try {
      const report = await onRunBacktest({
        asset: btAsset,
        timeframe: btTimeframe,
        expirationCandles: btExpCandles,
        strictMode: btStrict,
        sniperMode: btSniper,
        useAdaptiveParams: btUseAdaptive,
        multiMarket: btMultiMarket,
        previousWinRatePct: btReport?.winRatePct ?? null,
      });
      setBtReport(report);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Falha ao executar backtesting.');
    } finally {
      setBtLoading(false);
    }
  };

  const handleRunSelfImprove = async () => {
    if (!onRunSelfImprove) return;
    setSelfOptLoading(true);
    setSelfOptMsg(null);
    try {
      const res = await onRunSelfImprove({
        asset: btAsset,
        timeframe: btTimeframe,
        expirationCandles: btExpCandles,
      });
      setSelfOptMsg(res.summary);
    } catch (err) {
      setSelfOptMsg(err instanceof Error ? err.message : 'Falha ao executar autoaperfeiçoamento.');
    } finally {
      setSelfOptLoading(false);
    }
  };

  const sig = signalSnapshot?.signal || 'NO_ENTRY';
  const sigCardTone = !signalSnapshot || !signalSnapshot.readingAvailable
    ? 'border-slate-700 bg-[#0F1629]'
    : sig === 'CALL'
      ? 'border-emerald-500/50 bg-emerald-950/25'
      : sig === 'PUT'
        ? 'border-rose-500/50 bg-rose-950/25'
        : 'border-blue-500/35 bg-[#0F1629]';

  const sigHeadline = !signalSnapshot
    ? 'AGUARDANDO LEITURA DO GRÁFICO'
    : !signalSnapshot.readingAvailable
      ? 'LEITURA INDISPONÍVEL'
      : sig === 'CALL'
        ? 'CALL — COMPRA'
        : sig === 'PUT'
          ? 'PUT — VENDA'
          : 'SEM ENTRADA';

  const sigTextColor = !signalSnapshot || !signalSnapshot.readingAvailable
    ? 'text-slate-300'
    : sig === 'CALL'
      ? 'text-emerald-400'
      : sig === 'PUT'
        ? 'text-rose-400'
        : 'text-blue-300';

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            LOXUS VISION
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Escolha a corretora, defina se quer só analisar ou operar pela extensão e clique em Leitura Contínua.
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleFloating}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            floatingOpen
              ? 'bg-blue-600/20 border-blue-500/50 text-blue-200'
              : 'bg-[#0F1629] hover:bg-slate-800 border-slate-700 text-slate-200'
          }`}
        >
          <PictureInPicture2 className="w-4 h-4 shrink-0" />
          <span>{floatingOpen ? 'Ocultar Painel Flutuante' : 'Abrir Painel Flutuante'}</span>
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-3">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onChangeSubTab(t.id)}
            className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeSubTab === t.id
                ? 'bg-blue-600 text-white'
                : 'bg-[#0F1629] text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {captureError && (
        <div className="rounded-xl bg-rose-950/30 border border-rose-500/40 px-4 py-3 text-xs text-rose-200">
          {captureError}
        </div>
      )}

      {captureNotice && !captureError && (
        <div className="rounded-xl bg-blue-950/30 border border-blue-500/40 px-4 py-3 text-xs text-blue-200 leading-relaxed">
          {captureNotice}
        </div>
      )}

      {/* TAB 1: LIVE MONITORING — SINGLE UNIFIED FLOW */}
      {activeSubTab === 'live' && (
        <div className="space-y-6">
          {/* Unified Control Bar: 1. Corretora -> 2. Analisar ou Operar -> 3. Leitura Contínua */}
          <section className="rounded-2xl bg-[#0F1629] border border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              {/* Step 1: Single Broker Dropdown */}
              <label className="lg:col-span-4 space-y-1.5 block">
                <span className="text-xs font-medium text-slate-300 block">
                  1. Corretora / Gráfico aberto
                </span>
                <select
                  value={draftCal.platformSource}
                  onChange={(e) =>
                    void handleQuickSourceChange(e.target.value as VisionPlatformSource)
                  }
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#080B14] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="universal_screen">Qualquer Corretora (Auto-Detect Universal)</option>
                  <option value="quotex_iq_screen">Quotex / IQ Option / Pocket Option</option>
                  <option value="stockity_screen">Stockity (Web / Android)</option>
                  <option value="exness_mt_screen">Exness / MetaTrader 4 &amp; 5</option>
                  <option value="tradingview_screen">TradingView / Binance / Crypto</option>
                  <option value="deriv_feed">Deriv (Feed Direto Sem Tela)</option>
                  <option value="puma_screen">Puma / Web Terminal</option>
                  <option value="generic_screen">Outra Janela Personalizada</option>
                </select>
              </label>

              {/* Step 2: Single Mode Toggle */}
              <div className="lg:col-span-4 space-y-1.5">
                <span className="text-xs font-medium text-slate-300 block">
                  2. O que o LOXUS VISION deve fazer
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const next = { ...execDraft, enabled: false };
                      setExecDraft(next);
                      await onUpdateExecutionConfig(next);
                    }}
                    className={`min-h-[46px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                      !execDraft.enabled
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#080B14] border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    Somente Analisar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const next: VisionExecutionConfig = {
                        ...execDraft,
                        enabled: true,
                        channel:
                          execDraft.channel === 'deriv_free_ws'
                            ? 'deriv_free_ws'
                            : 'free_local_bridge',
                      };
                      setExecDraft(next);
                      await onUpdateExecutionConfig(next);
                    }}
                    className={`min-h-[46px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                      execDraft.enabled
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-[#080B14] border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    {execDraft.channel === 'deriv_free_ws'
                      ? 'Analisar + Operar (Deriv)'
                      : 'Analisar + Operar (Extensão)'}
                  </button>
                </div>
              </div>

              {/* Step 3: Single Primary Reading Action */}
              <div className="lg:col-span-4 flex flex-wrap sm:flex-nowrap items-center gap-2">
                {captureStatus !== 'reading' && captureStatus !== 'paused' ? (
                  <button
                    type="button"
                    onClick={onStartReading}
                    className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 shrink-0" />
                    <span>Iniciar Leitura Contínua</span>
                  </button>
                ) : captureStatus === 'paused' ? (
                  <button
                    type="button"
                    onClick={onResumeReading}
                    className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 shrink-0" />
                    <span>Retomar Leitura</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onPauseReading}
                    className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Pause className="w-4 h-4 shrink-0" />
                    <span>Pausar Leitura</span>
                  </button>
                )}

                {(stream || captureStatus !== 'idle') && (
                  <button
                    type="button"
                    onClick={onStopReading}
                    className="min-h-[46px] px-4 py-2.5 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Square className="w-4 h-4 shrink-0" />
                    <span>Encerrar</span>
                  </button>
                )}
              </div>
            </div>

            {/* 2ª Opção: Alternativa sem gravação de tela (Mobile Chrome / Print) */}
            <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
              <div className="text-slate-400">
                <span className="font-semibold text-slate-200">
                  2ª Opção (Alternativa sem captura de tela):
                </span>{' '}
                use o Feed de Mercado ao vivo ou envie um print do gráfico.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...draftCal, sniperMode: !Boolean(draftCal.sniperMode) };
                    setDraftCal(next);
                    void onSaveCalibration(next);
                  }}
                  className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 border cursor-pointer whitespace-nowrap transition-colors ${
                    Boolean(draftCal.sniperMode)
                      ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#080B14] border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {Boolean(draftCal.sniperMode) ? 'Modo Sniper: ATIVO' : 'Modo Rápido: ATIVO'}
                  </span>
                </button>
                {onStartFeedFallback && (
                  <button
                    type="button"
                    onClick={() => void onStartFeedFallback()}
                    disabled={processingFrame}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>Feed de Mercado ({draftCal.asset})</span>
                  </button>
                )}
                {onAnalyzeImageFile && (
                  <>
                    <input
                      ref={screenshotInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          void onAnalyzeImageFile(file);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={processingFrame}
                      onClick={() => screenshotInputRef.current?.click()}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>Analisar Print</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Inline Extension Status & Android Tab Reader Guide (shown on Android, Extension mode, or Analisar + Operar) */}
            {(execDraft.enabled || !screenCaptureSupported || captureMode === 'extension') && (
              <div className="pt-4 border-t border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs">
                <div className="space-y-1 text-slate-300 leading-relaxed">
                  <div className="flex flex-wrap items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-semibold text-white">
                      {execDraft.enabled && execDraft.channel === 'deriv_free_ws'
                        ? 'Canal Deriv WebSocket Ativo'
                        : visionSession?.executionStats?.bridgeConnected
                          ? 'Extensão Conectada ao Vivo (Lendo Aba da Corretora)'
                          : !screenCaptureSupported
                            ? 'Ler Aba de Qualquer Corretora no Android (Igual ao PC)'
                            : 'Aguardando Extensão na aba da corretora'}
                    </span>
                  </div>
                  <p className="text-slate-400">
                    <strong className="text-slate-200">No Android (Mises Browser ou Kiwi Browser):</strong> baixe o arquivo <code className="text-slate-200">.zip</code> ao lado, abra <code className="text-slate-200">mises://extensions</code>, ative o <strong className="text-slate-200">Modo do desenvolvedor</strong> e toque em <strong className="text-slate-200">+ (from .zip/.crx)</strong> escolhendo o <code className="text-slate-200">.zip</code> direto sem extrair. Depois abra qualquer corretora (Quotex, Stockity, IQ Option, Deriv, Exness, TradingView) e toque em <strong className="text-slate-200">Ler Esta Aba Agora</strong> na extensão — o sinal CALL/PUT aparece ao vivo em cima do gráfico!{' '}
                    <strong className="text-slate-200">No PC (Chrome / Edge):</strong> extraia o ZIP, ative o Modo do desenvolvedor em <code className="text-slate-200">chrome://extensions</code> e clique em <strong className="text-slate-200">Carregar sem compactação</strong>.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      const tok = bridgeToken || (await onLoadBridgeToken());
                      downloadFreeChromeExtensionZip({
                        serverUrl: window.location.origin,
                        bridgeToken: tok,
                      });
                    }}
                    className="min-h-[42px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Baixar Extensão (.zip)</span>
                  </button>
                  {execDraft.enabled && (
                    <button
                      type="button"
                      onClick={() => onChangeSubTab('execution')}
                      className="min-h-[42px] px-3.5 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Testar Cliques &amp; Risco
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Main Grid: Signal Card + Live Capture Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Signal Panel */}
            <div className={`lg:col-span-5 rounded-2xl border p-6 space-y-5 ${sigCardTone}`}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Sinal Técnico LOXUS VISION
                </span>
                <span className="text-xs font-mono-tabular text-slate-300">
                  Confiança: <strong>{signalSnapshot?.confidenceScore ?? 0}%</strong>
                </span>
              </div>

              <div>
                <div className={`font-display text-3xl font-bold tracking-tight ${sigTextColor}`}>
                  {sigHeadline}
                </div>
                <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                  {signalSnapshot?.entryTimingMessage ||
                    'Clique em "Iniciar Leitura Contínua" e selecione a janela ou aba de qualquer corretora para análise multi-mercado 24h.'}
                </p>
                {(signalSnapshot?.signal === 'CALL' || signalSnapshot?.signal === 'PUT') &&
                  visionSession?.executionStats?.lastAutoTradeReason && (
                    <p
                      className={`text-xs font-medium mt-2 ${
                        visionSession.executionStats.lastAutoTradeStatus === 'dispatched'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {visionSession.executionStats.lastAutoTradeReason}
                    </p>
                  )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/80 text-xs">
                <div>
                  <span className="text-slate-400">Nível de Confirmação</span>
                  <div className="text-sm font-semibold text-white uppercase mt-0.5">
                    {signalSnapshot?.confirmationLevel || 'fraca'}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400">Expiração Sugerida</span>
                  <div className="text-sm font-semibold text-white font-mono-tabular mt-0.5">
                    {signalSnapshot?.suggestedExpirationMinutes || 1} min
                  </div>
                </div>
                <div>
                  <span className="text-slate-400">Tendência Principal</span>
                  <div className="text-sm font-semibold text-white capitalize mt-0.5">
                    {signalSnapshot?.trend || 'lateral'}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400">Clusters Independentes</span>
                  <div className="text-sm font-semibold text-white font-mono-tabular mt-0.5">
                    {signalSnapshot?.independentClustersAgreed ?? 0} /{' '}
                    {signalSnapshot?.totalClustersEvaluated ?? 5}
                  </div>
                </div>
              </div>

              {signalSnapshot?.patternsIdentified && signalSnapshot.patternsIdentified.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80">
                  <div className="text-xs text-slate-400 mb-1">Padrões Identificados</div>
                  <div className="text-xs font-medium text-blue-300">
                    {signalSnapshot.patternsIdentified.join(' · ')}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-800/80 space-y-2">
                <div className="text-xs text-slate-400">Explicação Detalhada</div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {signalSnapshot?.explanation ||
                    'O motor avalia 18 fatores agrupados em 5 clusters descorrelacionados e libera entradas com 3, 4 ou 5 clusters alinhados sem conflitos críticos.'}
                </p>
              </div>

              <button
                type="button"
                onClick={onCaptureNow}
                disabled={processingFrame}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${processingFrame ? 'animate-spin' : ''}`} />
                <span>{processingFrame ? 'Processando quadro...' : 'Capturar & Analisar Agora'}</span>
              </button>
            </div>

            {/* Live Stream Preview & CV Diagnostics */}
            <div className="lg:col-span-7 rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Eye className="w-4 h-4 text-blue-400" />
                  <span>Preview de Captura &amp; Ativo Monitorado</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={draftCal.asset}
                    onChange={(e) => {
                      const next = { ...draftCal, asset: e.target.value };
                      setDraftCal(next);
                      void onSaveCalibration(next);
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#080B14] border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    {supportedAssets.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                  <select
                    value={draftCal.timeframe}
                    onChange={(e) => {
                      const next = {
                        ...draftCal,
                        timeframe: e.target.value as '1m' | '5m' | '15m',
                      };
                      setDraftCal(next);
                      void onSaveCalibration(next);
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#080B14] border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    <option value="1m">M1</option>
                    <option value="5m">M5</option>
                    <option value="15m">M15</option>
                  </select>
                </div>
              </div>

              {draftCal.platformSource === 'deriv_feed' || captureMode === 'feed' ? (
                <div className="h-64 rounded-xl bg-[#080B14] border border-slate-800 flex flex-col items-center justify-center text-center p-6">
                  <Activity className="w-8 h-8 text-blue-400 mb-2" />
                  <div className="text-sm font-semibold text-white">
                    Feed em Tempo Real Ativo ({draftCal.asset} · {draftCal.timeframe})
                  </div>
                  <p className="text-xs text-slate-400 mt-1 max-w-md leading-relaxed">
                    {!screenCaptureSupported
                      ? 'Funcionando direto no navegador do celular sem depender de gravação de tela. Para leitura visual da tela de outra corretora, use o Mises Browser com a Extensão ou toque em "Analisar Print".'
                      : 'Candles sincronizados diretamente pela fonte de mercado em tempo real para validação contínua dos 18 fatores técnicos.'}
                  </p>
                </div>
              ) : captureMode === 'extension' ? (
                <div className="h-64 rounded-xl bg-[#080B14] border border-emerald-500/40 flex flex-col items-center justify-center text-center p-6">
                  <Zap className="w-8 h-8 text-emerald-400 mb-2" />
                  <div className="text-sm font-semibold text-white">
                    Captura Automática pela Extensão Conectada
                  </div>
                  <p className="text-xs text-slate-400 mt-1 max-w-md leading-relaxed">
                    Mude agora para a aba da sua corretora no navegador. A extensão captura o gráfico continuamente e atualiza os sinais aqui ao vivo.
                  </p>
                </div>
              ) : captureMode === 'print' && printPreviewUrl ? (
                <div className="relative h-64 rounded-xl bg-[#080B14] border border-blue-500/40 overflow-hidden flex items-center justify-center">
                  <img
                    src={printPreviewUrl}
                    alt="Print analisado pelo LOXUS VISION"
                    className="w-full h-full object-contain"
                  />
                  <div
                    style={{
                      left: `${draftCal.roiX * 100}%`,
                      top: `${draftCal.roiY * 100}%`,
                      width: `${draftCal.roiW * 100}%`,
                      height: `${draftCal.roiH * 100}%`,
                    }}
                    className="absolute border-2 border-dashed border-blue-400 bg-blue-500/10 pointer-events-none"
                  >
                    <span className="absolute -top-5 left-0 text-[10px] font-mono-tabular text-blue-300 bg-[#080B14]/90 px-1.5 py-0.5 rounded">
                      ROI do Print
                    </span>
                  </div>
                </div>
              ) : captureMode === 'print' && printPreviewUrl ? (
                <div className="relative h-64 rounded-xl bg-[#080B14] border border-blue-500/40 overflow-hidden flex items-center justify-center">
                  <img
                    src={printPreviewUrl}
                    alt="Print analisado pelo LOXUS VISION"
                    className="w-full h-full object-contain"
                  />
                  <div
                    style={{
                      left: `${draftCal.roiX * 100}%`,
                      top: `${draftCal.roiY * 100}%`,
                      width: `${draftCal.roiW * 100}%`,
                      height: `${draftCal.roiH * 100}%`,
                    }}
                    className="absolute border-2 border-dashed border-blue-400 bg-blue-500/10 pointer-events-none"
                  >
                    <span className="absolute -top-5 left-0 text-[10px] font-mono-tabular text-blue-300 bg-[#080B14]/90 px-1.5 py-0.5 rounded">
                      ROI do Print
                    </span>
                  </div>
                </div>
              ) : (
                <div className="relative h-64 rounded-xl bg-[#080B14] border border-slate-800 overflow-hidden flex items-center justify-center">
                  {stream ? (
                    <>
                      <video
                        ref={previewVideoRef}
                        muted
                        playsInline
                        className="w-full h-full object-contain"
                      />
                      {/* Calibrated ROI Guide Overlay */}
                      <div
                        style={{
                          left: `${draftCal.roiX * 100}%`,
                          top: `${draftCal.roiY * 100}%`,
                          width: `${draftCal.roiW * 100}%`,
                          height: `${draftCal.roiH * 100}%`,
                        }}
                        className="absolute border-2 border-dashed border-blue-400 bg-blue-500/10 pointer-events-none"
                      >
                        <span className="absolute -top-5 left-0 text-[10px] font-mono-tabular text-blue-300 bg-[#080B14]/90 px-1.5 py-0.5 rounded">
                          ROI Monitorado
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="text-center p-6">
                      <Monitor className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                      <p className="text-sm font-medium text-slate-300">
                        Nenhuma captura de tela ativa
                      </p>
                      <p className="text-xs text-slate-500 mt-1 max-w-sm leading-relaxed">
                        Clique em “Iniciar Leitura Contínua” e selecione a janela, aba do navegador ou monitor da corretora.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* CV Extraction Diagnostics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                <div className="rounded-lg bg-[#080B14] border border-slate-800/80 p-3">
                  <span className="text-slate-400">Candles Verdes</span>
                  <div className="font-mono-tabular text-base font-bold text-emerald-400 mt-0.5">
                    {cvResult?.bullishCount ?? 0}
                  </div>
                </div>
                <div className="rounded-lg bg-[#080B14] border border-slate-800/80 p-3">
                  <span className="text-slate-400">Candles Vermelhos</span>
                  <div className="font-mono-tabular text-base font-bold text-rose-400 mt-0.5">
                    {cvResult?.bearishCount ?? 0}
                  </div>
                </div>
                <div className="rounded-lg bg-[#080B14] border border-slate-800/80 p-3">
                  <span className="text-slate-400">Força Compradora</span>
                  <div className="font-mono-tabular text-base font-bold text-white mt-0.5">
                    {signalSnapshot?.indicatorsSummary.buyingStrength ?? 0}%
                  </div>
                </div>
                <div className="rounded-lg bg-[#080B14] border border-slate-800/80 p-3">
                  <span className="text-slate-400">Força Vendedora</span>
                  <div className="font-mono-tabular text-base font-bold text-white mt-0.5">
                    {signalSnapshot?.indicatorsSummary.sellingStrength ?? 0}%
                  </div>
                </div>
              </div>

              {cvResult && (
                <div className="space-y-1 text-xs text-slate-400">
                  <p>
                    Motor CV: <strong className="text-slate-200">{cvResult.engineUsed}</strong>
                    {cvResult.orientationDetected && (
                      <>
                        {' '}
                        · Orientação:{' '}
                        <strong className="text-slate-200">
                          {cvResult.orientationDetected === 'portrait'
                            ? 'Retrato (Mobile Android)'
                            : 'Paisagem (Desktop Windows)'}
                        </strong>
                      </>
                    )}{' '}
                    · {cvResult.reason}
                  </p>
                  {cvResult.visibleOverlaysDetected && cvResult.visibleOverlaysDetected.length > 0 && (
                    <p className="text-blue-300">
                      Traços visíveis no gráfico: {cvResult.visibleOverlaysDetected.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Seletor Direto de Modo (Rápido / Sniper / Auditoria Barreira p=0,999) */}
          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Modos de Operação — Realidade de Acerto vs Payout
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Não existe 98,42% com payout de 80%. Acerto alto exige barreira distante com payout de 0,30%–0,40% (onde o overround da corretora costuma tornar o EV negativo).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {/* Modo Rápido */}
              <div
                className={`rounded-xl border p-4 space-y-2.5 ${
                  !Boolean(draftCal.sniperMode)
                    ? 'bg-emerald-500/10 border-emerald-500/50'
                    : 'bg-[#080B14] border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Modo Filtrado (4/5 · 1/Vela)</span>
                  <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    {!Boolean(draftCal.sniperMode) ? 'ATIVO' : 'INATIVO'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 space-y-1 font-mono-tabular">
                  <div>Travas: 4/5 clusters, 0 contrário, BB ≤ 2σ</div>
                  <div>Pavio máx: 35% · 1 ordem/vela (60s)</div>
                  <div>Pós-loss: espera 60s + 4/5 (stop em 2L)</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextCal = { ...draftCal, sniperMode: false };
                    setDraftCal(nextCal);
                    void onSaveCalibration(nextCal);
                    const nextExec = {
                      ...execDraft,
                      minConfirmation: 'moderada' as const,
                      minConfidencePct: 75,
                      cooldownSeconds: 60,
                    };
                    setExecDraft(nextExec);
                    if (onUpdateExecutionConfig) {
                      void onUpdateExecutionConfig(nextExec);
                    }
                  }}
                  className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Ativar Modo Filtrado (75% · 60s · Demo)
                </button>
              </div>

              {/* Modo Sniper */}
              <div
                className={`rounded-xl border p-4 space-y-2.5 ${
                  Boolean(draftCal.sniperMode)
                    ? 'bg-blue-500/10 border-blue-500/50'
                    : 'bg-[#080B14] border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Modo Sniper (3,20σ · 24 Provas)</span>
                  <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    {Boolean(draftCal.sniperMode) ? 'ATIVO' : 'INATIVO'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 space-y-1 font-mono-tabular">
                  <div>Frequência: 0 sinais em 102.444 velas</div>
                  <div>Exige: |BB Z| ≥ 3,20σ + RSI ≥ 85/≤ 15</div>
                  <div>Payout típico: ~80%</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextCal = { ...draftCal, sniperMode: true };
                    setDraftCal(nextCal);
                    void onSaveCalibration(nextCal);
                  }}
                  className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Ativar Modo Sniper (Ultra-Raro)
                </button>
              </div>

              {/* Barreira Deslocada p=0.999 (Auditoria Real Deriv) */}
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-200">
                    Barreira Deslocada (p=0,999)
                  </span>
                  <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded bg-amber-500/20 text-amber-200">
                    AUDITORIA
                  </span>
                </div>
                <div className="text-[11px] text-amber-100/80 space-y-1 font-mono-tabular">
                  <div>Acerto medido: ~98,42% (1.181W/19L)</div>
                  <div>Payout médio: 0,30%–0,40% (EV negativo)</div>
                  <div>Overround Deriv live: 112,8%</div>
                </div>
                {onRunBarrierAudit && (
                  <div className="flex items-center gap-2">
                    <select
                      value={barrierSymbol}
                      onChange={(e) =>
                        setBarrierSymbol(e.target.value as 'R_100' | '1HZ100V' | 'R_75')
                      }
                      className="min-h-[36px] px-2 rounded-lg bg-[#080B14] border border-slate-700 text-white text-xs font-mono-tabular"
                    >
                      <option value="R_100">R_100</option>
                      <option value="1HZ100V">1HZ100V</option>
                      <option value="R_75">R_75</option>
                    </select>
                    <button
                      type="button"
                      disabled={barrierLoading}
                      onClick={async () => {
                        setBarrierLoading(true);
                        setBarrierError(null);
                        try {
                          const res = await onRunBarrierAudit(barrierSymbol);
                          setBarrierResult(res);
                        } catch (err) {
                          setBarrierError(
                            err instanceof Error ? err.message : 'Falha na auditoria ao vivo.'
                          );
                        } finally {
                          setBarrierLoading(false);
                        }
                      }}
                      className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600/80 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
                    >
                      {barrierLoading ? 'Auditando ticks...' : 'Auditar ao Vivo'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {barrierError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                {barrierError}
              </div>
            )}

            {barrierResult && (
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    Resultado Real ({barrierResult.symbol} · {barrierResult.ticksFetched.toLocaleString('pt-BR')} ticks · {barrierResult.hoursCovered}h)
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    SHA-256: {barrierResult.configHash.slice(0, 12)}… · p95: {barrierResult.latencyP95Ms}ms
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 font-mono-tabular">
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">Acerto</div>
                    <div className="text-emerald-300 font-semibold">{barrierResult.winRatePct}%</div>
                  </div>
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">Placar</div>
                    <div className="text-white">{barrierResult.wins}W / {barrierResult.losses}L</div>
                  </div>
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">Payout Méd.</div>
                    <div className="text-amber-300">{barrierResult.avgPayoutPct.toFixed(3)}%</div>
                  </div>
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">EV / Trade</div>
                    <div className={barrierResult.evPerTradePct >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                      {barrierResult.evPerTradePct >= 0 ? '+' : ''}
                      {barrierResult.evPerTradePct.toFixed(3)}%
                    </div>
                  </div>
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">Banca ($1.000)</div>
                    <div className={barrierResult.finalBankroll >= 1000 ? 'text-emerald-300' : 'text-rose-400'}>
                      ${barrierResult.finalBankroll.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-[#0F1629] rounded-lg p-2">
                    <div className="text-[10px] text-slate-400">Maior Seq.</div>
                    <div className="text-white">{barrierResult.maxCleanStreak} limpas</div>
                  </div>
                </div>
                <div className="text-[11px] text-amber-200/90">
                  {barrierResult.evPerTradePct < 0
                    ? `Alerta: acerto de ${barrierResult.winRatePct}% com payout de ${barrierResult.avgPayoutPct.toFixed(3)}% deu EV negativo (${barrierResult.evPerTradePct.toFixed(3)}%). Não use em dinheiro real.`
                    : `Amostra de ${barrierResult.executedOps} ops (vetos/op: ${barrierResult.vetoPerTrade}). Valide em Demo antes de qualquer risco real.`}
                </div>
              </div>
            )}
          </div>

          {/* Parallel Real-Time 32-Market Scanner (Strict 3.20σ filter intact) */}
          {onRunScanner && (
            <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Zap className="w-4 h-4 text-emerald-400" />
                    <span>Scanner Paralelo 32 Mercados (Filtro 3,20σ Intacto)</span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Varre 16 ativos líquidos em M1 e M5 ao vivo para encontrar o par mais próximo do choque isolado sem reduzir as travas de segurança.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !scannerAuto;
                      setScannerAuto(next);
                      if (next && !scannerReport) {
                        void runLiveScanner();
                      }
                    }}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      scannerAuto
                        ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                        : 'bg-[#080B14] border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {scannerAuto ? 'Auto 15s: Ligado' : 'Auto 15s: Desligado'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runLiveScanner()}
                    disabled={scannerLoading}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scannerLoading ? 'animate-spin' : ''}`} />
                    <span>{scannerLoading ? 'Escaneando...' : 'Escanear Agora'}</span>
                  </button>
                </div>
              </div>

              {scannerError && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/40 px-3 py-2 text-xs text-red-300">
                  {scannerError}
                </div>
              )}

              {scannerReport && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                    <span>
                      Varredura: <strong className="text-white">{scannerReport.livePairs}/{scannerReport.scannedPairs}</strong> pares ao vivo
                    </span>
                    <span>
                      Tempo: <strong className="text-white font-mono-tabular">{scannerReport.elapsedMs} ms</strong>
                    </span>
                    <span>
                      Aprovados: <strong className={scannerReport.approvedSignals.length > 0 ? 'text-emerald-400' : 'text-slate-200'}>{scannerReport.approvedSignals.length}</strong>
                    </span>
                    {scannerReport.stalePairs > 0 && (
                      <span className="text-amber-300">
                        {scannerReport.stalePairs} congelados ignorados
                      </span>
                    )}
                  </div>

                  {scannerReport.approvedSignals.length > 0 && (
                    <div className="space-y-2">
                      {scannerReport.approvedSignals.map((item) => (
                        <div
                          key={`${item.asset}-${item.timeframe}`}
                          className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-xs font-bold text-emerald-300">
                              {item.signal} · {item.asset} ({item.timeframe}) · {item.confidenceScore}%
                            </div>
                            <div className="text-[11px] text-slate-300 mt-0.5">
                              BB Z {item.bbZ.toFixed(2)}σ · RSI {item.rsi14 !== null ? item.rsi14.toFixed(1) : 'n/d'} · {item.explanation}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...draftCal, asset: item.asset, timeframe: item.timeframe };
                              setDraftCal(next);
                              void onSaveCalibration(next);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                          >
                            Abrir Ativo
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {scannerReport.closestSetups.slice(0, 8).map((item) => (
                      <div
                        key={`${item.asset}-${item.timeframe}`}
                        className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white">
                            {item.asset} <span className="text-slate-400">{item.timeframe}</span>
                          </span>
                          <span className="text-[11px] font-mono-tabular text-blue-300">
                            {item.absBbZ.toFixed(2)}σ
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-blue-500"
                            style={{ width: `${Math.min(100, item.distanceToShockPct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>{item.distanceToShockPct.toFixed(1)}% de 3,20σ</span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...draftCal, asset: item.asset, timeframe: item.timeframe };
                              setDraftCal(next);
                              void onSaveCalibration(next);
                            }}
                            className="text-blue-400 hover:text-blue-300 font-semibold cursor-pointer"
                          >
                            Monitorar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sniper Precision Intelligence: Confirmations, Conflicts & Apparent Institutional Footprint */}
          {signalSnapshot && signalSnapshot.readingAvailable && (
            <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Inteligência de Confirmação, Conflitos &amp; Pegada Institucional Aparente
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {signalSnapshot.contextAssessment || 'Contexto pré-operação validado exclusivamente no motor interno do LOXUS VISION.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                  <span className="px-2.5 py-1 rounded-lg bg-[#080B14] border border-slate-700 text-slate-200 font-medium">
                    Setup: {signalSnapshot.strategyLabel || 'Em avaliação'}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-lg font-semibold border ${
                      signalSnapshot.sniperApproved
                        ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                        : signalSnapshot.sniperModeActive
                          ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                          : 'bg-[#080B14] border-slate-700 text-slate-400'
                    }`}
                  >
                    {signalSnapshot.sniperApproved
                      ? 'Sniper APROVADO'
                      : signalSnapshot.sniperModeActive
                        ? 'Sniper AGUARDANDO'
                        : 'Sniper Desativado'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-2">
                  <div className="font-semibold text-emerald-300">
                    Confirmações ({signalSnapshot.confirmationsPassed?.length ?? 0})
                  </div>
                  {(signalSnapshot.confirmationsPassed?.length ?? 0) === 0 ? (
                    <p className="text-slate-500">Nenhuma confirmação relevante ainda.</p>
                  ) : (
                    <ul className="space-y-1 text-slate-300">
                      {signalSnapshot.confirmationsPassed!.slice(0, 6).map((c) => (
                        <li key={c} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-2">
                  <div className="font-semibold text-rose-300">
                    Conflitos Detectados ({signalSnapshot.conflictsDetected?.length ?? 0})
                  </div>
                  {(signalSnapshot.conflictsDetected?.length ?? 0) === 0 ? (
                    <p className="text-emerald-400/90">Zero conflitos detectados neste candle.</p>
                  ) : (
                    <ul className="space-y-1 text-rose-200">
                      {signalSnapshot.conflictsDetected!.slice(0, 6).map((c) => (
                        <li key={c} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-2">
                  <div className="font-semibold text-blue-300">
                    Pegada Institucional Aparente
                  </div>
                  <p className="text-slate-200 leading-relaxed">
                    {signalSnapshot.institutionalFootprint?.summary || 'Sem pegada detectada.'}
                  </p>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {signalSnapshot.institutionalFootprint?.dataAvailabilityNote}
                  </p>
                  {signalSnapshot.adaptiveAdjustmentsApplied &&
                    signalSnapshot.adaptiveAdjustmentsApplied.length > 0 && (
                      <div className="pt-1 text-[11px] text-amber-300">
                        Autoaperfeiçoamento: {signalSnapshot.adaptiveAdjustmentsApplied.join(' · ')}
                      </div>
                    )}
                </div>
              </div>
            </div>
          )}

          {/* 5 Independent Evidence Clusters + 18 Technical Factors */}
          {signalSnapshot && signalSnapshot.factors18.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white">
                  5 Clusters Independentes (Anti-Duplicidade)
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Indicadores correlacionados (como RSI + MACD) votam dentro de um único cluster independente para evitar falsas confluências.
                </p>
                <div className="space-y-2 pt-1">
                  {signalSnapshot.evidenceClusters.map((c) => (
                    <div
                      key={c.cluster}
                      className="rounded-lg bg-[#080B14] border border-slate-800 p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-slate-300 truncate">{c.label.split(' (')[0]}</span>
                      <span
                        className={`font-semibold whitespace-nowrap ${
                          c.bias === 'CALL'
                            ? 'text-emerald-400'
                            : c.bias === 'PUT'
                              ? 'text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {c.bias === 'NEUTRAL' ? 'Neutro' : c.bias}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-8 rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white">
                  Matriz Completa de 18 Fatores Técnicos
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Fator Avaliado</th>
                        <th className="py-2 pr-3">Viés</th>
                        <th className="py-2">Leitura</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {signalSnapshot.factors18.map((f) => (
                        <tr key={f.id}>
                          <td className="py-2 pr-3 font-mono-tabular text-slate-500">{f.id}</td>
                          <td className="py-2 pr-3 font-medium text-slate-200 whitespace-nowrap">
                            {f.name}
                          </td>
                          <td
                            className={`py-2 pr-3 font-semibold whitespace-nowrap ${
                              f.bias === 'CALL'
                                ? 'text-emerald-400'
                                : f.bias === 'PUT'
                                  ? 'text-rose-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {f.bias === 'NEUTRAL' ? 'Neutro' : f.bias}
                          </td>
                          <td className="py-2 text-slate-400">{f.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Forensic Technical + Munehisa Homma 8-Step Analysis */}
          {signalSnapshot?.forensicReport && (() => {
            const fr = signalSnapshot.forensicReport;
            return (
              <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-4">
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Leitura Forense — Disciplina Técnica &amp; Munehisa Homma
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Somente dados visíveis e confirmados. Qualquer item sem escala ou ausente é declarado explicitamente como <strong className="text-slate-200">NÃO VISÍVEL</strong>.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="rounded-xl bg-[#080B14] border border-slate-700 px-3.5 py-2 text-right">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Confiança (0–10)
                      </div>
                      <div
                        className={`font-mono-tabular text-lg font-extrabold ${
                          fr.confidence.score0to10 >= 7
                            ? 'text-emerald-400'
                            : fr.confidence.score0to10 >= 5
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {fr.confidence.score0to10.toFixed(1)}/10
                      </div>
                    </div>
                  </div>
                </div>

                {/* 1) Context & Multi-touch S/R */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1">
                    <div className="text-slate-400">1. Ativo · Temporalidade</div>
                    <div className="font-semibold text-white">
                      {fr.context.asset} · {fr.context.timeframe}
                    </div>
                    <div className="text-slate-400">
                      Preço: <span className="text-slate-200 font-mono-tabular">{fr.context.currentPriceLabel}</span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1">
                    <div className="text-slate-400">Faixa Visível · Volume</div>
                    <div className="font-medium text-slate-200 font-mono-tabular">
                      {fr.context.visibleRangeLabel}
                    </div>
                    <div className="text-slate-400">
                      Volume: <span className="text-slate-200">{fr.context.volumeLabel}</span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1">
                    <div className="text-slate-400">Tendência · Estrutura</div>
                    <div className="font-semibold text-white uppercase">
                      {fr.context.primaryTrend}
                    </div>
                    <div className="text-slate-400">{fr.context.structureLabel}</div>
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1">
                    <div className="text-slate-400">Ponto p/ Inverter Tendência</div>
                    <div className="text-slate-200 leading-snug">
                      {fr.context.trendInvalidationLabel}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1.5">
                    <div className="font-semibold text-emerald-300">
                      Suportes (&ge; 2 reações visíveis)
                    </div>
                    {fr.context.supportLevels.length > 0 ? (
                      fr.context.supportLevels.map((lv, idx) => (
                        <div key={idx} className="text-slate-300 flex justify-between gap-2">
                          <span className="font-mono-tabular">{lv.label}</span>
                          <span className="text-slate-500 whitespace-nowrap">{lv.touches} toques ({lv.strength})</span>
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-500">NÃO VISÍVEL (nenhum suporte com &ge; 2 toques na janela)</div>
                    )}
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 space-y-1.5">
                    <div className="font-semibold text-rose-300">
                      Resistências (&ge; 2 reações visíveis)
                    </div>
                    {fr.context.resistanceLevels.length > 0 ? (
                      fr.context.resistanceLevels.map((lv, idx) => (
                        <div key={idx} className="text-slate-300 flex justify-between gap-2">
                          <span className="font-mono-tabular">{lv.label}</span>
                          <span className="text-slate-500 whitespace-nowrap">{lv.touches} toques ({lv.strength})</span>
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-500">NÃO VISÍVEL (nenhuma resistência com &ge; 2 toques na janela)</div>
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3 text-xs text-slate-300">
                  <span className="text-slate-400">Indicadores visíveis: </span>
                  <strong className="text-slate-100">{fr.context.indicatorsVisibleLabel}</strong>
                </div>

                {/* 2) Homma candle-by-candle classification */}
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-white">
                    2. Leitura Original de Munehisa Homma (Ignição · Rejeição · Indecisão)
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{fr.hommaSummary}</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    {fr.hommaCandles.slice(-4).map((hc) => (
                      <div
                        key={hc.index}
                        className="rounded-lg bg-[#080B14] border border-slate-800 p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold text-slate-200">{hc.relativeLabel}</span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              hc.category === 'IGNIÇÃO'
                                ? hc.direction === 'alta'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-rose-500/20 text-rose-300'
                                : hc.category === 'REJEIÇÃO'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-slate-700 text-slate-300'
                            }`}
                          >
                            {hc.category}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">
                          Corpo {hc.bodyPct}% · Sup {hc.upperWickPct}% · Inf {hc.lowerWickPct}%
                        </div>
                        <p className="text-[11px] text-slate-300 leading-snug">{hc.story}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3 & 4) Classic 3-candle patterns + Sanpatsu/Sanban */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-2">
                    <h3 className="text-sm font-semibold text-white">
                      3. Padrões Clássicos de 3 Velas
                    </h3>
                    {fr.threeCandlePatterns.map((p) => (
                      <div key={p.name} className="border-t border-slate-800/70 pt-2 first:border-0 first:pt-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-200">{p.name}</span>
                          <span
                            className={`text-[10px] font-bold uppercase ${
                              p.status === 'completo' && p.contextValid
                                ? 'text-emerald-400'
                                : p.status === 'incompleto'
                                  ? 'text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {p.status === 'completo'
                              ? p.contextValid
                                ? 'Completo (Válido)'
                                : 'Completo (Fora de Contexto)'
                              : p.status === 'incompleto'
                                ? 'Incompleto'
                                : 'Ausente'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{p.detail}</p>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5 space-y-2">
                    <h3 className="text-sm font-semibold text-white">
                      4. Três Métodos (Sanpatsu / Sanban)
                    </h3>
                    {[fr.threeMethods.bullish, fr.threeMethods.bearish].map((m) => (
                      <div key={m.name} className="border-t border-slate-800/70 pt-2 first:border-0 first:pt-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-200">{m.name}</span>
                          <span
                            className={`text-[10px] font-bold uppercase ${
                              m.status === 'completo'
                                ? 'text-emerald-400'
                                : m.status === 'em_formacao'
                                  ? 'text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {m.status === 'completo'
                              ? 'Confirmado'
                              : m.status === 'em_formacao'
                                ? 'Em Formação'
                                : 'Ausente'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{m.detail}</p>
                      </div>
                    ))}

                    <div className="border-t border-slate-800 pt-2.5 mt-2.5 space-y-1">
                      <div className="font-semibold text-white">5. Balanço de Confluência</div>
                      <div className="flex flex-wrap gap-3 font-mono-tabular">
                        <span className="text-emerald-400">Alta: {fr.confluence.bullishCount}</span>
                        <span className="text-rose-400">Baixa: {fr.confluence.bearishCount}</span>
                        <span className="text-amber-400">Contradizendo: {fr.confluence.contradictingCount}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{fr.confluence.summary}</p>
                    </div>
                  </div>
                </div>

                {/* 6) Common Traps */}
                <div className="rounded-xl bg-[#080B14] border border-amber-500/30 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>6. Armadilhas Comuns Detectadas ({fr.traps.length})</span>
                  </div>
                  {fr.traps.length === 0 ? (
                    <p className="text-slate-400">
                      Nenhuma armadilha clássica imediata detectada nas últimas velas — mantenha disciplina de confluência.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {fr.traps.map((t, idx) => (
                        <div key={idx} className="border-l-2 border-amber-500/60 pl-2.5 py-0.5">
                          <div className="font-semibold text-amber-200">{t.title}</div>
                          <div className="text-[11px] text-slate-400">{t.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 7 & 8) Scenarios + Final Confidence Explanation */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-xl bg-[#080B14] border border-emerald-500/30 p-3 space-y-1">
                    <div className="font-semibold text-emerald-300">7A. Cenário Alcista</div>
                    <div><span className="text-slate-400">Gatilho:</span> <span className="text-slate-200">{fr.scenarios.bullish.trigger}</span></div>
                    <div><span className="text-slate-400">Invalidação (Stop):</span> <span className="text-slate-200">{fr.scenarios.bullish.invalidation}</span></div>
                    <div><span className="text-slate-400">Alvo:</span> <span className="text-slate-200">{fr.scenarios.bullish.target}</span></div>
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-rose-500/30 p-3 space-y-1">
                    <div className="font-semibold text-rose-300">7B. Cenário Baixista</div>
                    <div><span className="text-slate-400">Gatilho:</span> <span className="text-slate-200">{fr.scenarios.bearish.trigger}</span></div>
                    <div><span className="text-slate-400">Invalidação (Stop):</span> <span className="text-slate-200">{fr.scenarios.bearish.invalidation}</span></div>
                    <div><span className="text-slate-400">Alvo:</span> <span className="text-slate-200">{fr.scenarios.bearish.target}</span></div>
                  </div>
                  <div className="rounded-xl bg-[#080B14] border border-slate-700 p-3 space-y-1.5">
                    <div className="font-semibold text-white">8. Veredito &amp; Motivo da Nota</div>
                    <div
                      className={`font-bold uppercase ${
                        fr.scenarios.conclusion === 'OPERAR_CALL'
                          ? 'text-emerald-400'
                          : fr.scenarios.conclusion === 'OPERAR_PUT'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {fr.scenarios.conclusionLabel}
                    </div>
                    <p className="text-[11px] text-slate-300 leading-snug">{fr.confidence.justification}</p>
                    {fr.confidence.weaknesses.length > 0 && (
                      <div className="text-[11px] text-slate-400">
                        Ressalvas: {fr.confidence.weaknesses.join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 1B: FREE ZERO-API EXECUTION */}
      {activeSubTab === 'execution' && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-white font-semibold text-lg">
                  <Zap className="w-5 h-5 text-emerald-400" />
                  <span>Execução Automática Opcional — 100% Grátis Sem API</span>
                </div>
                <p className="text-xs text-slate-400 max-w-3xl leading-relaxed">
                  Por padrão o LOXUS VISION opera apenas como analisador. Se quiser que ele também execute ordens automaticamente de graça e sem nenhuma API paga, escolha um canal abaixo, baixe a extensão gratuita ou o script Python local, e habilite a execução.
                </p>
              </div>

              <button
                type="button"
                onClick={async () => {
                  const next = { ...execDraft, enabled: !execDraft.enabled };
                  setExecDraft(next);
                  setSavingExec(true);
                  try {
                    await onUpdateExecutionConfig(next);
                    setExecFeedback(
                      next.enabled
                        ? 'Auto-operação gratuita HABILITADA dentro dos limites de risco.'
                        : 'Auto-operação desativada. LOXUS VISION voltou para Somente Análise.'
                    );
                  } finally {
                    setSavingExec(false);
                  }
                }}
                disabled={savingExec}
                className={`px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
                  execDraft.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {execDraft.enabled
                    ? 'AUTO-OPERAÇÃO ATIVA (Clique p/ Desligar)'
                    : 'DESLIGADA (Somente Análise) — Clique p/ Ativar'}
                </span>
              </button>
            </div>

            {visionSession?.executionStats?.pausedReason && (
              <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 px-4 py-3 text-xs text-amber-200 flex items-center justify-between gap-3">
                <span>{visionSession.executionStats.pausedReason}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await onUpdateExecutionConfig({ ...execDraft, resetCounters: true, enabled: true });
                    setExecFeedback('Contadores reiniciados e auto-operação reativada.');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/40 text-amber-100 font-semibold cursor-pointer whitespace-nowrap"
                >
                  Reiniciar Sessão
                </button>
              </div>
            )}

            {/* Channel Selection */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => patchExecDraft({ channel: 'free_local_bridge' })}
                className={`text-left rounded-xl p-4 border transition-colors cursor-pointer ${
                  execDraft.channel === 'free_local_bridge'
                    ? 'bg-blue-950/35 border-blue-500/60 text-white'
                    : 'bg-[#080B14] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    Ponte Local Grátis Sem API (Todas as Corretoras)
                  </span>
                  <span className="text-[11px] font-mono-tabular text-emerald-400">R$ 0,00</span>
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Clica direto no botão CALL/COMPRA ou PUT/VENDA na aba da Stockity, Quotex, IQ Option, Pocket Option, Binance, Exness ou MetaTrader 4/5 usando nossa extensão Chrome/Edge grátis ou script Python local.
                </p>
              </button>

              <button
                type="button"
                onClick={() => patchExecDraft({ channel: 'deriv_free_ws' })}
                className={`text-left rounded-xl p-4 border transition-colors cursor-pointer ${
                  execDraft.channel === 'deriv_free_ws'
                    ? 'bg-blue-950/35 border-blue-500/60 text-white'
                    : 'bg-[#080B14] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    Deriv Nativo Grátis (WebSocket Oficial)
                  </span>
                  <span className="text-[11px] font-mono-tabular text-emerald-400">R$ 0,00</span>
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Não precisa baixar extensão: se sua conta Deriv estiver conectada na aba Corretora, envia ordens nativas gratuitas para R_100, R_75, 1HZ100V, EUR/USD, BTC/USD e ETH/USD respeitando seu risco configurado.
                </p>
              </button>
            </div>

            {/* Live Status Metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
                <span className="text-slate-400">Status da Ponte Grátis</span>
                <div
                  className={`text-sm font-bold mt-1 ${
                    visionSession?.executionStats?.bridgeConnected
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }`}
                >
                  {execDraft.channel === 'deriv_free_ws'
                    ? 'Canal Deriv WebSocket'
                    : visionSession?.executionStats?.bridgeConnected
                      ? 'Conectada ao Vivo'
                      : 'Aguardando Extensão / Script'}
                </div>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
                <span className="text-slate-400">Ordens na Sessão</span>
                <div className="text-sm font-bold font-mono-tabular text-white mt-1">
                  {visionSession?.executionStats?.tradesDispatchedToday ?? 0} /{' '}
                  {execDraft.maxTradesPerSession === 0 ? '∞' : execDraft.maxTradesPerSession}
                </div>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
                <span className="text-slate-400">Losses Consecutivos</span>
                <div className="text-sm font-bold font-mono-tabular text-white mt-1">
                  {visionSession?.executionStats?.consecutiveLosses ?? 0} /{' '}
                  {execDraft.maxConsecutiveLosses === 0 ? '∞' : execDraft.maxConsecutiveLosses}
                </div>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-slate-800 p-3.5">
                <span className="text-slate-400">Cooldown Próxima Ordem</span>
                <div className="text-sm font-bold font-mono-tabular text-blue-300 mt-1">
                  {(visionSession?.executionStats?.cooldownRemainingSeconds ?? 0) > 0
                    ? `${visionSession?.executionStats?.cooldownRemainingSeconds}s`
                    : 'Pronto'}
                </div>
              </div>
            </div>

            {/* Live Auto-Execution Diagnostic Banner */}
            <div
              className={`rounded-xl px-4 py-3 text-xs border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                !execDraft.enabled
                  ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                  : execDraft.channel === 'free_local_bridge' &&
                      !visionSession?.executionStats?.bridgeConnected
                    ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                    : visionSession?.executionStats?.lastAutoTradeStatus === 'dispatched'
                      ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                      : 'bg-[#080B14] border-slate-700/80 text-slate-200'
              }`}
            >
              <div className="space-y-0.5">
                <span className="font-semibold text-[11px] uppercase tracking-wider text-slate-400 block">
                  Diagnóstico em Tempo Real da Auto-Execução
                </span>
                <p className="font-medium leading-relaxed">
                  {!execDraft.enabled
                    ? 'Auto-execução DESLIGADA — clique no botão "DESLIGADA — Clique p/ Ativar" acima para o robô operar automaticamente.'
                    : captureStatus !== 'reading' &&
                        !(execDraft.channel === 'free_local_bridge' && visionSession?.executionStats?.bridgeConnected)
                      ? 'Leitura de candles está PARADA — volte na aba "Leitura ao Vivo" e clique em "Iniciar Leitura Contínua", "Feed de Mercado" ou toque em "Ler" na Extensão.'
                      : execDraft.channel === 'free_local_bridge' &&
                          !visionSession?.executionStats?.bridgeConnected
                        ? 'Auto-execução ligada, mas nenhuma Extensão Chrome/Edge ou Script Python está conectado ao vivo neste token. Instale/conecte a ponte abaixo ou troque para Deriv WS se tiver conta Deriv.'
                        : visionSession?.executionStats?.lastAutoTradeReason ||
                          'Analisando candles ao vivo em busca de confluência de 3, 4 ou 5 clusters.'}
                </p>
              </div>
              {signalSnapshot && (
                <div className="text-[11px] font-mono-tabular whitespace-nowrap shrink-0 text-slate-300 bg-slate-900/80 px-2.5 py-1.5 rounded-lg border border-slate-800">
                  Sinal atual: <strong className="text-white">{signalSnapshot.signal}</strong> ({signalSnapshot.confidenceScore}%)
                </div>
              )}
            </div>

            {/* Risk & Filter Settings */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs pt-2 border-t border-slate-800/80">
              <label className="space-y-1.5">
                <span className="text-slate-300 font-medium">Exigência de Sinal</span>
                <select
                  value={execDraft.minConfirmation}
                  onChange={(e) =>
                    patchExecDraft({
                      minConfirmation: e.target.value as 'forte' | 'moderada',
                    })
                  }
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
                >
                  <option value="moderada">MODERADA ou FORTE (3, 4 ou 5 clusters — Recomendado)</option>
                  <option value="forte">Somente FORTE (4 ou 5 clusters)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-slate-300 font-medium">Confiança Mínima (% · até 100%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={execDraft.minConfidencePct ?? 75}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    patchExecDraft({
                      minConfidencePct: Number.isFinite(parsed)
                        ? Math.max(0, Math.min(100, Math.round(parsed)))
                        : 0,
                    });
                  }}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-slate-300 font-medium">Cooldown entre Ordens (s)</span>
                <input
                  type="number"
                  min={0}
                  max={900}
                  value={execDraft.cooldownSeconds}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    patchExecDraft({
                      cooldownSeconds: Number.isFinite(parsed)
                        ? Math.max(0, Math.min(900, Math.round(parsed)))
                        : 0,
                    });
                  }}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-slate-300 font-medium">Limite de Ordens (Sessão · 0 = sem limite)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={execDraft.maxTradesPerSession}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    patchExecDraft({
                      maxTradesPerSession: Number.isFinite(parsed)
                        ? Math.max(0, Math.min(100, Math.round(parsed)))
                        : 0,
                    });
                  }}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-slate-300 font-medium">Stop após Losses Seguidos (0 = sem stop)</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={execDraft.maxConsecutiveLosses}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    patchExecDraft({
                      maxConsecutiveLosses: Number.isFinite(parsed)
                        ? Math.max(0, Math.min(10, Math.round(parsed)))
                        : 0,
                    });
                  }}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </label>
            </div>

            {execDraft.channel === 'free_local_bridge' && (
              <div className="space-y-4 pt-3 border-t border-slate-800/80">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Posição dos Botões CALL & PUT + Ferramentas Gratuitas Sem API
                    </h3>
                    <p className="text-xs text-slate-400">
                      Se usar a Extensão Chrome/Edge/Mises, clique em &quot;Mapear CALL&quot; e &quot;Mapear PUT&quot; direto na corretora — ou, se ela tiver abas separadas, use primeiro &quot;Mapear Aba CALL&quot; e &quot;Mapear Aba PUT&quot; e depois os botões internos. Para Desktop (Python), ajuste as porcentagens abaixo.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await onTestBridgeClick('CALL');
                        setExecFeedback('Teste CALL enviado para a ponte local (válido por 20s).');
                      }}
                      className="px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <MousePointerClick className="w-3.5 h-3.5" />
                      <span>Testar Clique CALL</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await onTestBridgeClick('PUT');
                        setExecFeedback('Teste PUT enviado para a ponte local (válido por 20s).');
                      }}
                      className="px-3 py-2 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <MousePointerClick className="w-3.5 h-3.5" />
                      <span>Testar Clique PUT</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>CALL Posição X (%)</span>
                      <span className="font-mono-tabular">{Math.round(execDraft.callClickX * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.99}
                      step={0.01}
                      value={execDraft.callClickX}
                      onChange={(e) =>
                        patchExecDraft({ callClickX: Number(e.target.value) })
                      }
                      className="w-full accent-emerald-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>CALL Posição Y (%)</span>
                      <span className="font-mono-tabular">{Math.round(execDraft.callClickY * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.99}
                      step={0.01}
                      value={execDraft.callClickY}
                      onChange={(e) =>
                        patchExecDraft({ callClickY: Number(e.target.value) })
                      }
                      className="w-full accent-emerald-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>PUT Posição X (%)</span>
                      <span className="font-mono-tabular">{Math.round(execDraft.putClickX * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.99}
                      step={0.01}
                      value={execDraft.putClickX}
                      onChange={(e) =>
                        patchExecDraft({ putClickX: Number(e.target.value) })
                      }
                      className="w-full accent-rose-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>PUT Posição Y (%)</span>
                      <span className="font-mono-tabular">{Math.round(execDraft.putClickY * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.99}
                      step={0.01}
                      value={execDraft.putClickY}
                      onChange={(e) =>
                        patchExecDraft({ putClickY: Number(e.target.value) })
                      }
                      className="w-full accent-rose-500"
                    />
                  </label>
                </div>

                {/* Bridge Token & Downloads */}
                <div className="rounded-xl bg-[#080B14] border border-slate-800 p-4 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-slate-300">
                      <KeyRound className="w-4 h-4 text-blue-400 shrink-0" />
                      <span>
                        <strong>Token Privado da Ponte Grátis:</strong> já vai preenchido nos downloads abaixo.
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="px-2.5 py-1.5 rounded bg-[#0F1629] border border-slate-700 text-xs font-mono-tabular text-blue-300">
                        {bridgeToken
                          ? showToken
                            ? bridgeToken
                            : `${bridgeToken.slice(0, 6)}••••••••••••${bridgeToken.slice(-4)}`
                          : 'Carregando...'}
                      </code>
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                      >
                        {showToken ? 'Ocultar' : 'Mostrar'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const tok = bridgeToken || (await onLoadBridgeToken());
                          await navigator.clipboard.writeText(tok);
                          setCopiedToken(true);
                          window.setTimeout(() => setCopiedToken(false), 2000);
                        }}
                        className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedToken ? 'Copiado!' : 'Copiar'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onRotateBridgeToken();
                          setExecFeedback('Novo Token da Ponte gerado! Baixe ou atualize na extensão/script.');
                        }}
                        className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                      >
                        Gerar Novo
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4 space-y-2.5">
                      <div className="text-sm font-semibold text-white">
                        1. Extensão Grátis Chrome / Edge (Para Corretoras no Navegador)
                      </div>
                      <ol className="text-xs text-slate-400 leading-relaxed list-decimal list-inside space-y-1">
                        <li>
                          <strong className="text-slate-200">No Celular (Mises / Kiwi Browser):</strong> não precisa extrair o ZIP! Em <code className="text-slate-200">mises://extensions</code>, ative o <strong className="text-slate-200">Modo do desenvolvedor</strong> e toque em <strong className="text-slate-200">+ (from .zip/.crx/.user.js)</strong> selecionando diretamente o arquivo <code className="text-slate-200">loxus-vision-extensao-gratis.zip</code> (evita o erro <code className="text-slate-200">ERR_FILE_NOT_FOUND</code> de permissão de pasta do Android).
                        </li>
                        <li>
                          <strong className="text-slate-200">No PC (Chrome / Edge):</strong> extraia o ZIP para uma pasta fixa que você não vá apagar, abra <code className="text-slate-200">chrome://extensions</code>, ative o <strong className="text-slate-200">Modo do desenvolvedor</strong>, clique em <strong className="text-slate-200">Carregar sem compactação</strong> e selecione a pasta extraída.
                        </li>
                        <li>
                          <strong className="text-slate-200">Como usar:</strong> abra a aba da corretora e toque no ícone da extensão. Se CALL e PUT ficarem em <strong className="text-slate-200">abas separadas</strong>, clique primeiro em <strong className="text-slate-200">Mapear Aba CALL</strong> (e toque na aba CALL), depois em <strong className="text-slate-200">Mapear Aba PUT</strong> (e toque na aba PUT). Em seguida, entre em cada aba e use <strong className="text-slate-200">Mapear CALL</strong> e <strong className="text-slate-200">Mapear PUT</strong> nos botões internos, ajuste o atraso se precisar e toque em <strong className="text-slate-200">Salvar</strong>. Em corretoras em tela inteira/Canvas (ex.: <strong className="text-slate-200">IQ Option</strong>), a mira circular salva o ponto exato do botão em vez do centro da tela. Na <strong className="text-slate-200">v1.4</strong>, use o botão <strong className="text-slate-200">Explorar</strong> (no painel flutuante ou na extensão) ou ative <strong className="text-slate-200">Auto-Explorar</strong> para arrastar o gráfico lateralmente, ler candles anteriores e voltar ao tempo real (mexer no mouse ou pressionar <code className="text-slate-200">ESC</code> interrompe na hora).
                        </li>
                      </ol>
                      <button
                        type="button"
                        onClick={async () => {
                          const tok = bridgeToken || (await onLoadBridgeToken());
                          downloadFreeChromeExtensionZip({
                            serverUrl: window.location.origin,
                            bridgeToken: tok,
                          });
                          setExecFeedback('Extensão Chrome/Edge (.zip) baixada com seu token pré-configurado!');
                        }}
                        className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Baixar Extensão Grátis (.zip)</span>
                      </button>
                    </div>

                    <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4 space-y-2.5">
                      <div className="text-sm font-semibold text-white">
                        2. Script Desktop Python Grátis (MT4/MT5 & Apps no PC)
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Ideal para MetaTrader 4/5, Stockity Desktop ou TradingView Desktop fora do navegador. Instale grátis <code>pip install pyautogui</code> e execute o arquivo baixado.
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          const tok = bridgeToken || (await onLoadBridgeToken());
                          downloadFreePythonClickerScript({
                            serverUrl: window.location.origin,
                            bridgeToken: tok,
                          });
                          setExecFeedback('Script Python gratuito baixado com seu token pré-configurado!');
                        }}
                        className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Baixar Clicker Python Grátis (.py)</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                disabled={savingExec}
                onClick={async () => {
                  if (execSaveTimerRef.current !== null) {
                    window.clearTimeout(execSaveTimerRef.current);
                    execSaveTimerRef.current = null;
                  }
                  setSavingExec(true);
                  try {
                    await onUpdateExecutionConfig(execDraft);
                    lastServerExecJsonRef.current = JSON.stringify(execDraft);
                    execDirtyRef.current = false;
                    setExecDirty(false);
                    setExecFeedback('Configurações de execução gratuita salvas.');
                  } finally {
                    setSavingExec(false);
                  }
                }}
                className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {savingExec ? 'Salvando...' : 'Salvar Parâmetros de Execução'}
              </button>
              {execDirty && !savingExec && (
                <span className="text-xs text-amber-300">Salvando alteração...</span>
              )}
              {execFeedback && <span className="text-xs text-emerald-400">{execFeedback}</span>}
            </div>
          </div>

          {/* Execution Audit Table */}
          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 overflow-x-auto">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">
                Registro de Ordens Executadas pelo LOXUS VISION (Sessão Atual)
              </h3>
              {onClearExecutionLogs &&
                visionSession?.executionLogs &&
                visionSession.executionLogs.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    {confirmClearExecLogs ? (
                      <>
                        <button
                          type="button"
                          disabled={clearingExecLogs}
                          onClick={async () => {
                            setClearingExecLogs(true);
                            try {
                              await onClearExecutionLogs();
                              setConfirmClearExecLogs(false);
                            } finally {
                              setClearingExecLogs(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          {clearingExecLogs ? 'Limpando...' : 'Confirmar Limpeza'}
                        </button>
                        <button
                          type="button"
                          disabled={clearingExecLogs}
                          onClick={() => setConfirmClearExecLogs(false)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearExecLogs(true)}
                        className="px-3 py-1.5 rounded-lg bg-[#080B14] hover:bg-rose-950/50 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Limpar Histórico</span>
                      </button>
                    )}
                  </div>
                )}
            </div>
            {!visionSession?.executionLogs || visionSession.executionLogs.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhuma ordem disparada ainda nesta sessão. Teste o clique acima ou ative a auto-operação quando estiver pronto.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3">Horário</th>
                    <th className="py-2 pr-3">Ativo / Canal</th>
                    <th className="py-2 pr-3">Ordem</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Detalhes</th>
                    <th className="py-2">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {visionSession.executionLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleTimeString('pt-BR')}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-200 whitespace-nowrap">
                        {log.asset} · {log.channel === 'deriv_free_ws' ? 'Deriv Grátis' : 'Ponte Grátis'}
                      </td>
                      <td
                        className={`py-2.5 pr-3 font-bold whitespace-nowrap ${
                          log.direction === 'CALL'
                            ? 'text-emerald-400'
                            : log.direction === 'PUT'
                              ? 'text-rose-400'
                              : 'text-slate-300'
                        }`}
                      >
                        {log.direction === 'CTRL'
                          ? 'CONTROLE'
                          : `${log.direction} (${log.confidenceScore}%)`}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-slate-300">
                        {log.status === 'executed'
                          ? 'Executada'
                          : log.status === 'deriv_confirmed'
                            ? 'Deriv Confirmada'
                            : log.status === 'queued_bridge'
                              ? 'Aguardando Ponte'
                              : log.status === 'blocked_risk'
                                ? 'Bloqueada (Risco)'
                                : log.status === 'expired'
                                  ? 'Expirada (8s)'
                                  : 'Falhou'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400 max-w-xs truncate">{log.detail}</td>
                      <td className="py-2.5 whitespace-nowrap">
                        {log.outcome === 'win' ? (
                          <span className="text-emerald-400 font-semibold">Vitória</span>
                        ) : log.outcome === 'loss' ? (
                          <span className="text-rose-400 font-semibold">Derrota</span>
                        ) : !log.isTest &&
                          (log.status === 'executed' || log.status === 'queued_bridge') ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onRecordExecutionOutcome(log.id, 'win')}
                              className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/30 cursor-pointer"
                            >
                              Win
                            </button>
                            <button
                              type="button"
                              onClick={() => onRecordExecutionOutcome(log.id, 'loss')}
                              className="px-2 py-1 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 border border-rose-500/30 cursor-pointer"
                            >
                              Loss
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CALIBRATION */}
      {activeSubTab === 'calibration' && (
        <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Sliders className="w-5 h-5 text-blue-400" />
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Calibração Visual Multi-Corretora & Filtro de Seletividade
                </h2>
                <p className="text-xs text-slate-400">
                  Ajuste o ROI e as cores para qualquer corretora e qualquer mercado, ou use um preset pronto abaixo.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applyBrokerPreset('universal_screen', false)}
                className="px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-blue-500/40 text-xs font-medium text-blue-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>Preset Universal</span>
              </button>
              <button
                type="button"
                onClick={() => applyBrokerPreset('tradingview_screen', false)}
                className="px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-cyan-500/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>TradingView</span>
              </button>
              <button
                type="button"
                onClick={() => applyBrokerPreset('exness_mt_screen', false)}
                className="px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-amber-500/40 text-xs font-medium text-amber-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>Exness / MT5</span>
              </button>
              <button
                type="button"
                onClick={() => applyBrokerPreset('quotex_iq_screen', false)}
                className="px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-violet-500/40 text-xs font-medium text-violet-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>Quotex / IQ</span>
              </button>
              <button
                type="button"
                onClick={() => applyBrokerPreset('universal_screen', true)}
                className="px-3 py-2 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-emerald-500/40 text-xs font-medium text-emerald-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span>Mobile Portrait</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Nome do Perfil</span>
              <input
                type="text"
                value={draftCal.name}
                onChange={(e) => setDraftCal({ ...draftCal, name: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Ativo Monitorado (Qualquer Mercado)</span>
              <input
                type="text"
                list="loxus-vision-assets"
                value={draftCal.asset}
                placeholder="Ex: EUR/USD, XAU/USD, BTC/USD, NAS100, AAPL..."
                onChange={(e) => setDraftCal({ ...draftCal, asset: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
              />
              <datalist id="loxus-vision-assets">
                {supportedAssets.map((a) => (
                  <option key={a} value={a} />
                ))}
                <option value="AAPL" />
                <option value="NVDA" />
                <option value="TSLA" />
                <option value="SPY" />
              </datalist>
            </label>

            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Timeframe dos Candles</span>
              <select
                value={draftCal.timeframe}
                onChange={(e) =>
                  setDraftCal({ ...draftCal, timeframe: e.target.value as '1m' | '5m' | '15m' })
                }
                className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
              >
                <option value="1m">1 minuto (M1)</option>
                <option value="5m">5 minutos (M5)</option>
                <option value="15m">15 minutos (M15)</option>
              </select>
            </label>
          </div>

          {/* ROI Coordinates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            {[
              { key: 'roiX' as const, label: 'Início X (Esquerda)', min: 0, max: 0.9 },
              { key: 'roiY' as const, label: 'Início Y (Topo)', min: 0, max: 0.9 },
              { key: 'roiW' as const, label: 'Largura do ROI', min: 0.1, max: 1 },
              { key: 'roiH' as const, label: 'Altura do ROI', min: 0.1, max: 1 },
            ].map((field) => (
              <label key={field.key} className="space-y-1.5">
                <div className="flex justify-between text-slate-300">
                  <span>{field.label}</span>
                  <span className="font-mono-tabular">{Math.round(draftCal[field.key] * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={field.min}
                  max={field.max}
                  step={0.01}
                  value={draftCal[field.key]}
                  onChange={(e) =>
                    setDraftCal({ ...draftCal, [field.key]: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500"
                />
              </label>
            ))}
          </div>

          {/* Colors & Tolerance */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Cor Candle de Alta (Verde)</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draftCal.bullishHex}
                  onChange={(e) => setDraftCal({ ...draftCal, bullishHex: e.target.value })}
                  className="h-9 w-12 rounded bg-[#080B14] border border-slate-700 cursor-pointer"
                />
                <input
                  type="text"
                  value={draftCal.bullishHex}
                  onChange={(e) => setDraftCal({ ...draftCal, bullishHex: e.target.value })}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </div>
            </label>

            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Cor Candle de Baixa (Vermelho)</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draftCal.bearishHex}
                  onChange={(e) => setDraftCal({ ...draftCal, bearishHex: e.target.value })}
                  className="h-9 w-12 rounded bg-[#080B14] border border-slate-700 cursor-pointer"
                />
                <input
                  type="text"
                  value={draftCal.bearishHex}
                  onChange={(e) => setDraftCal({ ...draftCal, bearishHex: e.target.value })}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#080B14] border border-slate-700 text-white font-mono-tabular"
                />
              </div>
            </label>

            <label className="space-y-1.5">
              <div className="flex justify-between text-slate-300">
                <span>Tolerância de Cor (OpenCV)</span>
                <span className="font-mono-tabular">{draftCal.colorTolerance}</span>
              </div>
              <input
                type="range"
                min={0}
                max={120}
                value={draftCal.colorTolerance}
                onChange={(e) => {
                  calDirtyRef.current = true;
                  setDraftCal({ ...draftCal, colorTolerance: Number(e.target.value) });
                }}
                className="w-full accent-blue-500 mt-2"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-slate-300 font-medium">Intervalo de Leitura</span>
              <select
                value={draftCal.captureIntervalMs}
                onChange={(e) => {
                  calDirtyRef.current = true;
                  setDraftCal({ ...draftCal, captureIntervalMs: Number(e.target.value) });
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
              >
                <option value={0}>0 segundos (Contínuo / Sem espera)</option>
                <option value={400}>0.4 segundos (Ultra Rápido)</option>
                <option value={800}>0.8 segundos (Rápido)</option>
                <option value={1500}>1.5 segundos</option>
                <option value={2500}>2.5 segundos</option>
                <option value={5000}>5 segundos</option>
                <option value={10000}>10 segundos</option>
              </select>
            </label>
          </div>

          <label className="flex items-start gap-3 p-4 rounded-xl bg-[#080B14] border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={draftCal.strictMode}
              onChange={(e) => setDraftCal({ ...draftCal, strictMode: e.target.checked })}
              className="mt-1 accent-blue-500"
            />
            <div className="text-xs space-y-1">
              <div className="font-semibold text-white">
                Modo Ultra-Seletivo (Exigir Confirmação Forte em 4+ Clusters Independentes)
              </div>
              <p className="text-slate-400 leading-relaxed">
                Bloqueia entradas fracas, moderadas, candles de indecisão (Doji) e baixa liquidez. Isso melhora a seletividade dos sinais, embora nenhum filtro elimine completamente perdas ou garanta lucro em mercados financeiros.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-4 rounded-xl bg-[#080B14] border border-emerald-500/30 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(draftCal.sniperMode)}
              onChange={(e) => setDraftCal({ ...draftCal, sniperMode: e.target.checked })}
              className="mt-1 accent-emerald-500"
            />
            <div className="text-xs space-y-1">
              <div className="font-semibold text-emerald-300">
                Filtro Sniper Extremo (Zero Conflitos · Meta 90%–100% em Validação)
              </div>
              <p className="text-slate-400 leading-relaxed">
                Libera operações somente quando múltiplos clusters convergem sem nenhum conflito, sem armadilha forense crítica, com ADX mínimo, pavio contrário controlado, volatilidade moderada e setup estruturado ativo. Pode reduzir drasticamente o número de sinais para priorizar precisão.
              </p>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={handleSaveCal}
              disabled={savingCal}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {savingCal ? 'Salvando...' : 'Salvar Calibração na Nuvem'}
            </button>
            {calSavedMsg && <span className="text-xs text-emerald-400">{calSavedMsg}</span>}
          </div>
        </div>
      )}

      {/* TAB 3: PRECISION VALIDATION 90-100%, WALK-FORWARD & SELF-IMPROVEMENT */}
      {activeSubTab === 'backtest' && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-blue-400" />
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Validação de Precisão (Meta 90%–100%), Walk-Forward &amp; Autoaperfeiçoamento
                </h2>
                <p className="text-xs text-slate-400">
                  Testa o próprio motor do LOXUS VISION em dados reais fora da amostra (OOS) com limite inferior Wilson 95%. Sem WIN simulado e sem esconder LOSS.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-400">Ativo Principal</span>
                <select
                  value={btAsset}
                  onChange={(e) => setBtAsset(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
                >
                  {supportedAssets.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-400">Timeframe</span>
                <select
                  value={btTimeframe}
                  onChange={(e) => setBtTimeframe(e.target.value as '1m' | '5m' | '15m')}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
                >
                  <option value="1m">1 minuto</option>
                  <option value="5m">5 minutos</option>
                  <option value="15m">15 minutos</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-400">Expiração (Candles)</span>
                <select
                  value={btExpCandles}
                  onChange={(e) => setBtExpCandles(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
                >
                  <option value={1}>1 candle</option>
                  <option value={2}>2 candles</option>
                  <option value={3}>3 candles</option>
                  <option value={5}>5 candles</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-400">Rigidez do Filtro</span>
                <select
                  value={btSniper ? 'sniper' : btStrict ? 'strict' : 'moderate'}
                  onChange={(e) => {
                    const v = e.target.value;
                    setBtSniper(v === 'sniper');
                    setBtStrict(v !== 'moderate');
                  }}
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080B14] border border-slate-700 text-white"
                >
                  <option value="sniper">Filtro Sniper (Zero Conflitos)</option>
                  <option value="strict">Ultra-Seletivo (4+ Clusters)</option>
                  <option value="moderate">Moderado (3+ Clusters)</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={btMultiMarket}
                  onChange={(e) => setBtMultiMarket(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>Validar em múltiplos mercados (ativo + R_100/R_50/R_75)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={btUseAdaptive}
                  onChange={(e) => setBtUseAdaptive(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Usar parâmetros adaptativos ativos</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleRunBt}
                disabled={btLoading}
                className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {btLoading ? 'Validando mercados...' : 'Executar Validação Real (OOS + Walk-Forward)'}
              </button>
              {onRunSelfImprove && (
                <button
                  type="button"
                  onClick={handleRunSelfImprove}
                  disabled={selfOptLoading}
                  className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {selfOptLoading ? 'Testando melhorias (OOS)...' : 'Autoaperfeiçoar (Testar em OOS)'}
                </button>
              )}
            </div>

            {btError && <p className="text-xs text-rose-400">{btError}</p>}
            {selfOptMsg && (
              <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2">
                {selfOptMsg}
              </p>
            )}
          </div>

          {/* Self-Improvement & DEMO Learning Panel */}
          {visionSession?.selfImprovement && (() => {
            const si = visionSession.selfImprovement;
            return (
              <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Sistema de Autoaperfeiçoamento Interno (LOXUS VISION)
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">{si.statusNote}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onRollbackSelfImprove && si.previousParams && (
                      <button
                        type="button"
                        onClick={() => void onRollbackSelfImprove()}
                        className="px-3 py-1.5 rounded-lg bg-amber-950/50 hover:bg-amber-900/60 border border-amber-500/40 text-amber-200 text-xs font-semibold cursor-pointer"
                      >
                        Reverter Último Ajuste
                      </button>
                    )}
                    {onResetSelfImprove && (
                      <button
                        type="button"
                        onClick={() => void onResetSelfImprove()}
                        className="px-3 py-1.5 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Restaurar Padrão Sniper
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-3">
                    <span className="text-slate-400">Ops DEMO/Reais</span>
                    <div className="font-mono-tabular text-lg font-bold text-white mt-0.5">
                      {si.demoTradesCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-3">
                    <span className="text-slate-400">WIN / LOSS</span>
                    <div className="font-mono-tabular text-lg font-bold mt-0.5">
                      <span className="text-emerald-400">{si.demoWins}</span>
                      <span className="text-slate-500"> / </span>
                      <span className="text-rose-400">{si.demoLosses}</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-3">
                    <span className="text-slate-400">Taxa Real Sessão</span>
                    <div className="font-mono-tabular text-lg font-bold text-blue-300 mt-0.5">
                      {si.demoWinRatePct !== null ? `${si.demoWinRatePct}%` : 'Aguardando'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-3">
                    <span className="text-slate-400">ADX Mín. / Pavio Máx.</span>
                    <div className="font-mono-tabular text-sm font-bold text-white mt-1">
                      ≥{si.activeParams.minAdx} · ≤{si.activeParams.maxOpposingWickPct}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080B14] border border-slate-800 p-3">
                    <span className="text-slate-400">Clusters / BB Máx.</span>
                    <div className="font-mono-tabular text-sm font-bold text-white mt-1">
                      {si.activeParams.minClustersAgreed}/5 · {si.activeParams.maxBbZ}σ
                    </div>
                  </div>
                </div>

                {(si.disabledStrategies.length > 0 ||
                  si.activeParams.disabledPatterns.length > 0 ||
                  si.losingPatternsDetected.length > 0) && (
                  <div className="rounded-xl bg-rose-950/20 border border-rose-500/30 p-3 text-xs text-rose-200 space-y-1">
                    {si.disabledStrategies.length > 0 && (
                      <div>
                        <strong>Estratégias desativadas por baixo desempenho:</strong>{' '}
                        {si.disabledStrategies.join(', ')}
                      </div>
                    )}
                    {si.activeParams.disabledPatterns.length > 0 && (
                      <div>
                        <strong>Padrões bloqueados automaticamente:</strong>{' '}
                        {si.activeParams.disabledPatterns.join(', ')}
                      </div>
                    )}
                    {si.losingPatternsDetected.length > 0 &&
                      si.activeParams.disabledPatterns.length === 0 && (
                        <div>
                          <strong>Padrões associados a LOSS:</strong>{' '}
                          {si.losingPatternsDetected.join(', ')}
                        </div>
                      )}
                  </div>
                )}

                {si.evolutionHistory.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-200">
                      Histórico de Evolução
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {si.evolutionHistory.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-lg bg-[#080B14] border border-slate-800 px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                        >
                          <div>
                            <span
                              className={`font-semibold mr-2 ${
                                ev.action === 'promoted'
                                  ? 'text-emerald-400'
                                  : ev.action === 'param_adjusted'
                                    ? 'text-blue-300'
                                    : ev.action === 'rolled_back' || ev.action === 'disabled_config'
                                      ? 'text-amber-300'
                                      : 'text-slate-300'
                              }`}
                            >
                              {ev.action === 'promoted'
                                ? '[PROMOVIDO]'
                                : ev.action === 'rolled_back'
                                  ? '[ROLLBACK]'
                                  : ev.action === 'disabled_config'
                                    ? '[DESATIVADO]'
                                    : ev.action === 'param_adjusted'
                                      ? ev.reason.toLowerCase().includes('restaurad')
                                        ? '[RESTAURADO]'
                                        : '[AUTO-AJUSTE]'
                                      : '[MANTIDO]'}
                            </span>
                            <span className="text-slate-300">{ev.reason}</span>
                          </div>
                          <span className="text-[11px] text-slate-500 font-mono-tabular whitespace-nowrap">
                            {new Date(ev.timestamp).toLocaleString('pt-BR')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {btReport && (
            <div className="space-y-5">
              <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4 text-xs text-slate-300 space-y-1.5">
                <div>
                  <strong>Fonte:</strong> {btReport.dataSource} ·{' '}
                  <strong>Candles:</strong> {btReport.totalCandles} ·{' '}
                  <span>{btReport.statusMessage}</span>
                </div>
                {btReport.comparisonVsPrevious && (
                  <div className="text-blue-300">{btReport.comparisonVsPrevious.note}</div>
                )}
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
                  <span className="text-xs text-slate-400">Total de Operações</span>
                  <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                    {btReport.totalSignals}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {btReport.wins} WIN / {btReport.losses} LOSS
                  </div>
                </div>
                <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
                  <span className="text-xs text-slate-400">Taxa Real Geral</span>
                  <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                    {btReport.winRatePct !== null ? `${btReport.winRatePct}%` : 'Insuficiente'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
                  <span className="text-xs text-slate-400">Out-of-Sample (30%)</span>
                  <div className="font-mono-tabular text-2xl font-bold text-blue-300 mt-1">
                    {btReport.outOfSampleMetrics.winRatePct !== null
                      ? `${btReport.outOfSampleMetrics.winRatePct}%`
                      : 'Insuficiente'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {btReport.outOfSampleMetrics.wins}V / {btReport.outOfSampleMetrics.losses}D
                  </div>
                </div>
                <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
                  <span className="text-xs text-slate-400">Wilson 95% (Inf. OOS)</span>
                  <div className="font-mono-tabular text-2xl font-bold text-slate-200 mt-1">
                    {btReport.wilsonLower95Pct ?? 0}%
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {btReport.target90Status === 'validated_90_plus'
                      ? 'Meta 90%+ validada'
                      : btReport.target90Status === 'promising_needs_sample'
                        ? 'Promissor (amostra curta)'
                        : btReport.target90Status === 'below_target'
                          ? 'Abaixo da meta 90%'
                          : 'Aguardando mais ops'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
                  <span className="text-xs text-slate-400">Retorno Líquido (ref. 85%)</span>
                  <div
                    className={`font-mono-tabular text-2xl font-bold mt-1 ${
                      (btReport.estimatedNetReturnUnits ?? 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {btReport.estimatedNetReturnUnits !== null
                      ? `${btReport.estimatedNetReturnUnits >= 0 ? '+' : ''}${btReport.estimatedNetReturnUnits}u`
                      : '—'}
                  </div>
                </div>
              </div>

              {/* Breakdowns: Strategy, Market, Period */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                {[
                  { title: 'Desempenho por Estratégia', rows: btReport.breakdownByStrategy || [] },
                  { title: 'Desempenho por Mercado', rows: btReport.breakdownByAsset || [] },
                  { title: 'Desempenho por Período', rows: btReport.breakdownByPeriod || [] },
                ].map((blk) => (
                  <div
                    key={blk.title}
                    className="rounded-2xl bg-[#0F1629] border border-slate-800 p-4 space-y-2.5"
                  >
                    <h3 className="text-sm font-semibold text-white">{blk.title}</h3>
                    {blk.rows.length === 0 ? (
                      <p className="text-slate-500">Sem operações nesta quebra.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {blk.rows.map((r) => (
                          <div
                            key={r.key}
                            className="flex items-center justify-between gap-2 rounded-lg bg-[#080B14] border border-slate-800 px-3 py-2"
                          >
                            <span className="text-slate-200 truncate">{r.label}</span>
                            <span className="font-mono-tabular text-slate-300 whitespace-nowrap">
                              {r.wins}V/{r.losses}D ·{' '}
                              <strong
                                className={
                                  (r.winRatePct ?? 0) >= 90
                                    ? 'text-emerald-400'
                                    : (r.winRatePct ?? 0) >= 60
                                      ? 'text-blue-300'
                                      : 'text-rose-400'
                                }
                              >
                                {r.winRatePct !== null ? `${r.winRatePct}%` : '—'}
                              </strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Loss Diagnostics */}
              {btReport.lossDiagnostics && btReport.lossDiagnostics.length > 0 && (
                <div className="rounded-2xl bg-[#0F1629] border border-rose-500/30 p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-rose-200">
                    Diagnóstico dos Motivos de LOSS (Base Real Testada)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {btReport.lossDiagnostics.map((d) => (
                      <div
                        key={d.reason}
                        className="rounded-lg bg-[#080B14] border border-slate-800 p-3 space-y-1"
                      >
                        <div className="flex justify-between font-semibold text-white">
                          <span>{d.reason}</span>
                          <span className="text-rose-400 font-mono-tabular">
                            {d.count}x ({d.lossSharePct}%)
                          </span>
                        </div>
                        <p className="text-slate-400">{d.recommendation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Walk-Forward Folds */}
              <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">
                  Validação Walk-Forward (Janelas Deslizantes)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {btReport.walkForwardFolds.map((f) => (
                    <div
                      key={f.foldIndex}
                      className="rounded-lg bg-[#080B14] border border-slate-800 p-3.5 space-y-1"
                    >
                      <div className="font-semibold text-slate-200">Janela #{f.foldIndex}</div>
                      <div className="text-slate-400">
                        Treino: {f.trainSize} candles · Teste: {f.testSize} candles
                      </div>
                      <div className="font-mono-tabular text-white">
                        {f.signalsEmitted} sinais ({f.wins}V / {f.losses}D) ·{' '}
                        {f.winRatePct !== null ? `${f.winRatePct}%` : 'Dados insuficientes'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SIGNAL HISTORY & OUTCOMES */}
      {activeSubTab === 'history' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
              <span className="text-xs text-slate-400">Sinais Registrados</span>
              <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                {historyStats.totalSignals}
              </div>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
              <span className="text-xs text-slate-400">Resultados Confirmados</span>
              <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                {historyStats.finalizedCount}
              </div>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
              <span className="text-xs text-slate-400">Vitórias / Derrotas</span>
              <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                <span className="text-emerald-400">{historyStats.wins}</span> /{' '}
                <span className="text-rose-400">{historyStats.losses}</span>
              </div>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-slate-800 p-4">
              <span className="text-xs text-slate-400">Taxa de Acerto Observada</span>
              <div className="font-mono-tabular text-2xl font-bold text-blue-300 mt-1">
                {historyStats.winRate !== null ? `${historyStats.winRate}%` : 'Aguardando'}
              </div>
            </div>
          </div>

          {historyStats.finalizedCount > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {[
                { title: 'Desempenho por Ativo', rows: historyStats.byAsset },
                { title: 'Desempenho por Timeframe', rows: historyStats.byTimeframe },
                { title: 'Desempenho por Expiração', rows: historyStats.byExpiration },
              ].map((blk) => (
                <div
                  key={blk.title}
                  className="rounded-xl bg-[#0F1629] border border-slate-800 p-4 space-y-2"
                >
                  <div className="font-semibold text-white">{blk.title}</div>
                  {blk.rows.map((r) => (
                    <div
                      key={r.label}
                      className="flex items-center justify-between text-slate-300 font-mono-tabular"
                    >
                      <span>{r.label}</span>
                      <span>
                        {r.wins}V/{r.losses}D ({r.winRatePct}%)
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 overflow-x-auto">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <h3 className="text-sm font-semibold text-white">
                Histórico Persistido de Sinais (Firestore)
              </h3>
              {onClearSignalHistory && signalHistory.length > 0 && (
                <div className="flex items-center gap-2 shrink-0">
                  {confirmClearSignals ? (
                    <>
                      <button
                        type="button"
                        disabled={clearingSignals}
                        onClick={async () => {
                          setClearingSignals(true);
                          try {
                            await onClearSignalHistory();
                            setConfirmClearSignals(false);
                          } finally {
                            setClearingSignals(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        {clearingSignals ? 'Limpando...' : 'Confirmar Limpeza'}
                      </button>
                      <button
                        type="button"
                        disabled={clearingSignals}
                        onClick={() => setConfirmClearSignals(false)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#080B14] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearSignals(true)}
                      className="px-3 py-1.5 rounded-lg bg-[#080B14] hover:bg-rose-950/50 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Limpar Histórico</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            {signalHistory.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhum sinal de entrada forte emitido ainda. Os sinais CALL/PUT gerados pelo LOXUS VISION serão gravados automaticamente aqui.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3">Horário</th>
                    <th className="py-2 pr-3">Ativo</th>
                    <th className="py-2 pr-3">TF / Exp</th>
                    <th className="py-2 pr-3">Sinal</th>
                    <th className="py-2 pr-3">Clusters</th>
                    <th className="py-2">Resultado Observado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {signalHistory.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                        {new Date(item.detectedAt).toLocaleString('pt-BR')}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-white whitespace-nowrap">
                        {item.asset}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-300 whitespace-nowrap">
                        {item.timeframe} · {item.suggestedExpirationMinutes}m
                      </td>
                      <td
                        className={`py-2.5 pr-3 font-bold whitespace-nowrap ${
                          item.signal === 'CALL'
                            ? 'text-emerald-400'
                            : item.signal === 'PUT'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {item.signal}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-300">
                        {item.independentClusters}/5 ({item.confidenceScore}%)
                      </td>
                      <td className="py-2.5">
                        {item.observedOutcome === 'pending' ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onMarkOutcome(item.id, 'win')}
                              className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-500/30 flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Vitória</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onMarkOutcome(item.id, 'loss')}
                              className="px-2 py-1 rounded bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/30 flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Derrota</span>
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`font-semibold uppercase ${
                              item.observedOutcome === 'win'
                                ? 'text-emerald-400'
                                : item.observedOutcome === 'loss'
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {item.observedOutcome === 'win'
                              ? 'Vitória'
                              : item.observedOutcome === 'loss'
                                ? 'Derrota'
                                : 'Ignorado'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: MULTIPLATFORM CLIENTS */}
      {activeSubTab === 'clients' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Monitor className="w-5 h-5 text-blue-400" />
              <span>Windows (.NET 8 + WGC)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Aplicativo desktop nativo em C# WPF com Windows Graphics Capture (`GraphicsCapturePicker`), compatível com qualquer corretora ou plataforma de gráficos e painel flutuante TopMost conectado em tempo real ao servidor LOXUS AI.
            </p>
            <div className="text-xs font-mono-tabular text-blue-300 bg-[#080B14] border border-slate-800 rounded-lg p-3">
              /clients/windows/LoxusVision.Windows
            </div>
          </div>

          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Smartphone className="w-5 h-5 text-emerald-400" />
              <span>Android (Kotlin + MediaProjection)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Aplicativo Android com solicitação explícita de captura de tela via `MediaProjectionManager` para leitura contínua de qualquer corretora, serviço em primeiro plano (`foregroundServiceType=&quot;mediaProjection&quot;`) e painel sincronizado com a mesma conta Firebase.
            </p>
            <div className="text-xs font-mono-tabular text-emerald-300 bg-[#080B14] border border-slate-800 rounded-lg p-3">
              /clients/android/LoxusVisionAndroid
            </div>
          </div>

          <div className="rounded-2xl bg-[#0F1629] border border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Activity className="w-5 h-5 text-violet-400" />
              <span>Microserviço Python + OpenCV</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Backend FastAPI com `cv2` e `numpy` para segmentação morfológica HSV de candles, suporte/resistência e análise de 18 fatores. Ativável via variável `PYTHON_VISION_URL` no backend principal.
            </p>
            <div className="text-xs font-mono-tabular text-violet-300 bg-[#080B14] border border-slate-800 rounded-lg p-3">
              /vision-backend/main.py
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
