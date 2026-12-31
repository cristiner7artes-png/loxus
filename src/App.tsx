import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  BarChart3,
  Bot,
  Cpu,
  Eye,
  FlaskConical,
  Globe,
  History,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  ShieldCheck,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import { AgentLoxusSidebar } from './components/AgentLoxusSidebar';
import { AuthScreen } from './components/AuthScreen';
import { ConnectBrokerView } from './components/ConnectBrokerView';
import { DashboardView } from './components/DashboardView';
import { DerivRiseFallView } from './components/DerivRiseFallView';
import { ExnessTradingView } from './components/ExnessTradingView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoalsEntriesView } from './components/GoalsEntriesView';
import { LoxusPhantomView } from './components/LoxusPhantomView';
import { LoxusVisionView, VisionSubTab } from './components/LoxusVisionView';
import { OperationsHistoryView } from './components/OperationsHistoryView';
import { PerformanceGoalView } from './components/PerformanceGoalView';
import { RiskManagementView } from './components/RiskManagementView';
import { XkiroModelsView } from './components/XkiroModelsView';
import { VisionFloatingPanel } from './components/VisionFloatingPanel';
import { useVisionCapture } from './hooks/useVisionCapture';
import { auth } from './lib/firebase';
import {
  appendSystemLog,
  buildDefaultTradingConfig,
  buildDefaultVisionCalibration,
  clearOperationsHistory,
  clearVisionSignalsHistory,
  ensureUserProfile,
  loadOperationsHistory,
  loadOperatorPatterns,
  loadOrCreateTradingConfig,
  loadOrCreateVisionCalibration,
  loadPhantomOperations,
  loadPhantomStrategies,
  loadRiseFallOperations,
  loadStrategyHunterRuns,
  loadSystemLogs,
  loadVisionSignalsHistory,
  saveBrokerConnectionSnapshot,
  saveOperationRecord,
  saveOperatorPatternRecord,
  savePhantomOperationRecord,
  savePhantomStrategyRecord,
  saveRiseFallOperationRecord,
  saveStrategyHunterRunSummary,
  saveTradingConfig,
  saveVisionCalibration,
  saveVisionSignalRecord,
  updateOperatorPatternOutcome,
  updatePhantomStrategyRecord,
  updateSettledOperation,
  updateSettledPhantomOperation,
  updateSettledRiseFallOperation,
  updateVisionSignalOutcome,
} from './services/firestoreService';
import {
  BrokerConnectionState,
  BrokerId,
  BrokerStatusBundle,
  Candle,
  DerivOpenContract,
  DerivProposalQuote,
  DerivTickPoint,
  EngineSnapshot,
  OperatorPatternRecord,
  PerfectPatternState,
  PerformanceModuleId,
  PhantomLabMethod,
  PhantomOperationRecord,
  PhantomRiskConfig,
  PhantomSessionState,
  PhantomStrategyRecord,
  RiseFallAdaptiveStat,
  RiseFallAnalysisSnapshot,
  RiseFallChartMarker,
  RiseFallDurationUnit,
  RiseFallMode,
  RiseFallOperationRecord,
  RiseFallSessionState,
  RiseFallStrategyMode,
  StrategyHunterRunSummary,
  StrategyHunterState,
  SystemLogEntry,
  TradeOperation,
  TradingConfig,
  XkiroModel,
  VisionAnalysisSnapshot,
  VisionBacktestReport,
  VisionCalibration,
  VisionCvExtractionResult,
  VisionExecutionConfig,
  VisionSessionState,
  VisionSignalRecord,
} from './types/loxus';

type NavTab =
  | 'dashboard'
  | 'risefall'
  | 'phantom'
  | 'exness'
  | 'vision'
  | 'performance'
  | 'broker'
  | 'models'
  | 'goals'
  | 'risk'
  | 'history';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Painel Principal', icon: LayoutDashboard },
  { id: 'risefall', label: 'Deriv Rise/Fall', icon: TrendingUp },
  { id: 'phantom', label: 'LOXUS PHANTOM', icon: FlaskConical },
  { id: 'exness', label: 'Exness Multi-Market', icon: Globe },
  { id: 'vision', label: 'LOXUS VISION', icon: Eye },
  { id: 'performance', label: 'Validação 90%–100%', icon: BarChart3 },
  { id: 'broker', label: 'Conectar Corretora', icon: Link2 },
  { id: 'models', label: 'Modelos de IA', icon: Cpu },
  { id: 'goals', label: 'Metas e Entradas', icon: Target },
  { id: 'risk', label: 'Gerenciamento de Risco', icon: ShieldCheck },
  { id: 'history', label: 'Histórico', icon: History },
];

const INITIAL_DERIV_CONNECTION: BrokerConnectionState = {
  userId: '',
  brokerId: 'deriv',
  brokerName: 'Deriv',
  status: 'disconnected',
  environment: 'unavailable',
  maskedAccountId: 'Não vinculada',
  authorizedBalance: 0,
  currency: 'USD',
  statusMessage:
    'API oficial da Deriv pronta. Conecte sua conta utilizando um Token de API com permissões Read e Trade.',
  officialApiAvailable: true,
  executionEnabled: false,
  oauthAvailable: false,
  documentationSummary:
    'Conexão oficial via api.derivws.com (Options API + WebSocket em tempo real) sem solicitação de senha.',
};

const INITIAL_POLARIUM_CONNECTION: BrokerConnectionState = {
  userId: '',
  brokerId: 'polarium',
  brokerName: 'Polarium Broker',
  status: 'pending_official_api',
  environment: 'unavailable',
  maskedAccountId: 'Não vinculada',
  authorizedBalance: 0,
  currency: 'BRL',
  statusMessage:
    'A Polarium Broker não publica API REST/OAuth aberta para terceiros. A execução real permanece desativada.',
  officialApiAvailable: false,
  executionEnabled: false,
  documentationSummary:
    'Verificação técnica concluída: sem portal OAuth público disponível.',
};

const INITIAL_BUNDLE: BrokerStatusBundle = {
  activeBroker: 'deriv',
  deriv: INITIAL_DERIV_CONNECTION,
  polarium: INITIAL_POLARIUM_CONNECTION,
};

const INITIAL_SNAPSHOT: EngineSnapshot = {
  status: 'stopped',
  pauseReason: null,
  goalAchieved: false,
  goalAchievedAt: null,
  marketSourceName: 'Carregando fonte de mercado...',
  marketSourceLive: false,
  marketLastUpdate: null,
  lastAnalysis: null,
  preflightChecks: [],
  canExecuteRealOrders: false,
  consecutiveLosses: 0,
  openOrdersCount: 0,
};

function LoxusPlatform() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [agentSidebarOpen, setAgentSidebarOpen] = useState(false);

  const [config, setConfig] = useState<TradingConfig>(() => buildDefaultTradingConfig(''));
  const [brokerBundle, setBrokerBundle] = useState<BrokerStatusBundle>(INITIAL_BUNDLE);
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(INITIAL_SNAPSHOT);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [operations, setOperations] = useState<TradeOperation[]>([]);
  const [logs, setLogs] = useState<SystemLogEntry[]>([]);
  const [supportedAssets, setSupportedAssets] = useState<string[]>([
    'EUR/USD',
    'GBP/USD',
    'USD/JPY',
    'XAU/USD',
    'BTC/USD',
    'ETH/USD',
    'SOL/USD',
    'NAS100',
    'US30',
    'SPX500',
    'R_100',
    'R_75',
    '1HZ100V',
  ]);

  const [xkiroModels, setXkiroModels] = useState<XkiroModel[]>([]);
  const [xkiroConfigured, setXkiroConfigured] = useState(false);
  const [xkiroError, setXkiroError] = useState<string | null>(null);
  const [xkiroLoading, setXkiroLoading] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const [visionSubTab, setVisionSubTab] = useState<VisionSubTab>('live');
  const [visionFloatingOpen, setVisionFloatingOpen] = useState(false);
  const [visionCalibration, setVisionCalibration] = useState<VisionCalibration>(() =>
    buildDefaultVisionCalibration('')
  );
  const [visionSignals, setVisionSignals] = useState<VisionSignalRecord[]>([]);
  const [visionBridgeToken, setVisionBridgeToken] = useState<string | null>(null);

  const [riseFallState, setRiseFallState] = useState<RiseFallSessionState | null>(null);
  const [riseFallOps, setRiseFallOps] = useState<RiseFallOperationRecord[]>([]);
  const [operatorPatterns, setOperatorPatterns] = useState<OperatorPatternRecord[]>([]);
  const [optimizingPatterns, setOptimizingPatterns] = useState(false);
  const [runningHunter, setRunningHunter] = useState(false);
  const [riseFallLoading, setRiseFallLoading] = useState(false);
  const [riseFallExecutingDir, setRiseFallExecutingDir] = useState<'RISE' | 'FALL' | null>(null);
  const [riseFallError, setRiseFallError] = useState<string | null>(null);

  const [phantomState, setPhantomState] = useState<PhantomSessionState | null>(null);
  const [phantomLoading, setPhantomLoading] = useState(false);
  const [phantomError, setPhantomError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const activeConnection =
    brokerBundle.activeBroker === 'deriv' ? brokerBundle.deriv : brokerBundle.polarium;

  const apiFetch = useCallback(
    async <T,>(url: string, options?: RequestInit): Promise<T> => {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error('Usuário não autenticado.');
      const token = await currentUser.getIdToken();
      const res = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(options?.headers || {}),
        },
      });
      const json = (await res.json()) as T & { error?: string };
      if (!res.ok) {
        throw new Error(json?.error || `Erro HTTP ${res.status}`);
      }
      return json;
    },
    []
  );

  const handlePersistVisionSignal = useCallback(async (sigSnap: VisionAnalysisSnapshot) => {
    const uid = userRef.current?.uid;
    if (!uid) return;
    try {
      const saved = await saveVisionSignalRecord(uid, sigSnap);
      setVisionSignals((prev) => [saved, ...prev]);
    } catch {
      // ignore background persistence race
    }
  }, []);

  const visionCapture = useVisionCapture({
    calibration: visionCalibration,
    apiFetch,
    onSignalPersisted: handlePersistVisionSignal,
  });

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshXkiroModels = useCallback(async () => {
    setXkiroLoading(true);
    try {
      const data = await apiFetch<{
        configured: boolean;
        models: XkiroModel[];
        error: string | null;
      }>('/api/ai/models');
      setXkiroConfigured(data.configured);
      setXkiroModels(data.models);
      setXkiroError(data.error);
    } catch (err) {
      setXkiroError(err instanceof Error ? err.message : 'Erro ao consultar BazaarLink.');
    } finally {
      setXkiroLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;

    async function bootstrap() {
      if (!user) return;
      await ensureUserProfile(user);
      const [
        loadedConfig,
        loadedOps,
        loadedLogs,
        loadedVisionCal,
        loadedVisionSignals,
        loadedRiseFallOps,
        loadedOperatorPatterns,
        loadedHunterRuns,
        loadedPhantomStrategies,
        loadedPhantomOps,
      ] = await Promise.all([
        loadOrCreateTradingConfig(user.uid),
        loadOperationsHistory(user.uid),
        loadSystemLogs(user.uid),
        loadOrCreateVisionCalibration(user.uid),
        loadVisionSignalsHistory(user.uid),
        loadRiseFallOperations(user.uid),
        loadOperatorPatterns(user.uid),
        loadStrategyHunterRuns(user.uid),
        loadPhantomStrategies(user.uid),
        loadPhantomOperations(user.uid),
      ]);

      if (!active) return;
      setConfig(loadedConfig);
      setOperations(loadedOps);
      setLogs(loadedLogs);
      setVisionCalibration(loadedVisionCal);
      setVisionSignals(loadedVisionSignals);
      setRiseFallOps(loadedRiseFallOps);
      setOperatorPatterns(loadedOperatorPatterns);

      try {
        const assetsRes = await fetch('/api/market/assets');
        if (assetsRes.ok) {
          const assetsJson = (await assetsRes.json()) as { assets: string[] };
          if (assetsJson.assets?.length) setSupportedAssets(assetsJson.assets);
        }
      } catch {
        // keep defaults
      }

      const bundle = await apiFetch<BrokerStatusBundle>('/api/broker/status');
      if (active) {
        setBrokerBundle(bundle);
        const conn = bundle.activeBroker === 'deriv' ? bundle.deriv : bundle.polarium;
        await saveBrokerConnectionSnapshot(user.uid, conn);
      }

      await apiFetch('/api/engine/sync', {
        method: 'POST',
        body: JSON.stringify({ config: loadedConfig, operations: loadedOps }),
      });

      const cycle = await apiFetch<{
        snapshot: EngineSnapshot;
        candles: { candles: Candle[] };
      }>('/api/engine/analyze', {
        method: 'POST',
        body: JSON.stringify({
          asset: loadedConfig.selectedAsset,
          timeframe: loadedConfig.timeframe,
        }),
      });
      if (active) {
        setSnapshot(cycle.snapshot);
        setCandles(cycle.candles.candles || []);
      }

      try {
        const visionStateRes = await apiFetch<{ session: VisionSessionState }>('/api/vision/state');
        if (active && visionStateRes.session) {
          visionCapture.setVisionSession(visionStateRes.session);
        }
      } catch {
        // optional background vision bootstrap
      }

      void refreshXkiroModels();

      setRiseFallLoading(true);
      try {
        await Promise.all([
          apiFetch('/api/deriv/risefall/sync-history', {
            method: 'POST',
            body: JSON.stringify({ operations: loadedRiseFallOps }),
          }),
          apiFetch('/api/deriv/risefall/patterns/sync', {
            method: 'POST',
            body: JSON.stringify({ patterns: loadedOperatorPatterns }),
          }),
          apiFetch('/api/deriv/risefall/hunter/sync', {
            method: 'POST',
            body: JSON.stringify({ runs: loadedHunterRuns }),
          }),
        ]);
        const rfRes = await apiFetch<{ state: RiseFallSessionState }>('/api/deriv/risefall/bootstrap');
        if (active) setRiseFallState(rfRes.state);
      } catch {
        // non-blocking initial load
      } finally {
        if (active) setRiseFallLoading(false);
      }

      setPhantomLoading(true);
      try {
        const phRes = await apiFetch<{ state: PhantomSessionState }>('/api/deriv/phantom/sync', {
          method: 'POST',
          body: JSON.stringify({
            strategies: loadedPhantomStrategies,
            operations: loadedPhantomOps,
          }),
        });
        if (active && phRes.state) setPhantomState(phRes.state);
      } catch {
        // non-blocking initial phantom sync
      } finally {
        if (active) setPhantomLoading(false);
      }

      setPhantomLoading(true);
      try {
        const phRes = await apiFetch<{ state: PhantomSessionState }>('/api/deriv/phantom/sync', {
          method: 'POST',
          body: JSON.stringify({
            strategies: loadedPhantomStrategies,
            operations: loadedPhantomOps,
          }),
        });
        if (active && phRes.state) setPhantomState(phRes.state);
      } catch {
        // non-blocking initial phantom sync
      } finally {
        if (active) setPhantomLoading(false);
      }

      let reconnectTimer: number | null = null;
      let pingTimer: number | null = null;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

      const handleWsMessage = async (event: MessageEvent) => {
        try {
          const msg = JSON.parse(event.data) as {
            event: string;
            payload: {
              snapshot?: EngineSnapshot;
              candles?: Candle[];
              connection?: BrokerConnectionState;
              operation?: TradeOperation | RiseFallOperationRecord;
              mirroredOperation?: TradeOperation;
              session?: VisionSessionState;
              cvResult?: VisionCvExtractionResult;
              signalSnapshot?: VisionAnalysisSnapshot;
              symbol?: string;
              tick?: DerivTickPoint;
              candle?: Candle | null;
              feedLive?: boolean;
              wsConnected?: boolean;
              analysis?: RiseFallAnalysisSnapshot | null;
              markers?: RiseFallChartMarker[];
              rise?: DerivProposalQuote | null;
              fall?: DerivProposalQuote | null;
              error?: string | null;
              openContracts?: DerivOpenContract[];
              mode?: RiseFallMode;
              strategyMode?: RiseFallStrategyMode;
              autoAuthorized?: boolean;
              autoRunning?: boolean;
              autoSelectAsset?: boolean;
              duration?: number;
              durationUnit?: RiseFallDurationUnit;
              stake?: number;
              allowEquals?: boolean;
              minConfidence?: number;
              recoveryEnabled?: boolean;
              recoveryDepth?: number;
              recoveryMaxDepth?: number;
              nextStakeSuggested?: number;
              sessionLosses?: number;
              maxSessionLosses?: number;
              circuitBreakerTripped?: boolean;
              statusMessage?: string;
              quotes?: {
                rise: DerivProposalQuote | null;
                fall: DerivProposalQuote | null;
                error: string | null;
              };
              adaptiveStats?: RiseFallAdaptiveStat[];
              signalLogs?: RiseFallSessionState['signalLogs'];
              perfectPattern?: PerfectPatternState;
              strategyHunter?: StrategyHunterState;
              runSummary?: StrategyHunterRunSummary | null;
              pattern?: OperatorPatternRecord;
              patternId?: string;
              result?: 'win' | 'loss';
              pnl?: number;
              settledAt?: string;
              state?: PhantomSessionState;
              newStrategies?: PhantomStrategyRecord[];
              strategy?: PhantomStrategyRecord | null;
              price?: number;
              epoch?: number;
            };
          };

          if (
            msg.event === 'vision:update' ||
            msg.event === 'vision:status' ||
            msg.event === 'vision:auto_order'
          ) {
            visionCapture.applyRemoteUpdate(msg.payload);
          }

          if (msg.event === 'risefall:tick' && msg.payload?.tick) {
            const tick = msg.payload.tick;
            const liveCandle = msg.payload.candle;
            setRiseFallState((prev) => {
              if (!prev || prev.symbol !== tick.symbol) return prev;
              const nextTicks = [...prev.ticks, tick];
              if (nextTicks.length > 180) nextTicks.splice(0, nextTicks.length - 180);
              let nextCandles = prev.candles;
              if (liveCandle) {
                const lastC = prev.candles[prev.candles.length - 1];
                if (lastC && lastC.time === liveCandle.time) {
                  nextCandles = [...prev.candles.slice(0, -1), liveCandle];
                } else if (!lastC || liveCandle.time > lastC.time) {
                  nextCandles = [...prev.candles, liveCandle];
                  if (nextCandles.length > 90) nextCandles = nextCandles.slice(-90);
                }
              }
              return {
                ...prev,
                ticks: nextTicks,
                candles: nextCandles,
                lastTickEpoch: tick.epoch,
                feedLive: true,
                wsConnected: true,
              };
            });
          }

          if (msg.event === 'risefall:analysis' && msg.payload) {
            setRiseFallState((prev) =>
              prev
                ? {
                    ...prev,
                    symbol: msg.payload.symbol ?? prev.symbol,
                    strategyMode: msg.payload.strategyMode ?? prev.strategyMode,
                    analysis: msg.payload.analysis ?? prev.analysis,
                    markers: msg.payload.markers ?? prev.markers,
                    feedLive: msg.payload.feedLive ?? prev.feedLive,
                    wsConnected: msg.payload.wsConnected ?? prev.wsConnected,
                    signalLogs: msg.payload.signalLogs ?? prev.signalLogs,
                    perfectPattern: msg.payload.perfectPattern ?? prev.perfectPattern,
                    strategyHunter: msg.payload.strategyHunter ?? prev.strategyHunter,
                  }
                : prev
            );
          }

          if (msg.event === 'risefall:quotes' && msg.payload) {
            setRiseFallState((prev) =>
              prev
                ? {
                    ...prev,
                    quotes: {
                      rise: msg.payload.rise ?? null,
                      fall: msg.payload.fall ?? null,
                      error: msg.payload.error ?? null,
                    },
                  }
                : prev
            );
          }

          if (msg.event === 'risefall:balance' && msg.payload?.connection) {
            setBrokerBundle((prev) => ({ ...prev, deriv: msg.payload.connection! }));
          }

          if (msg.event === 'risefall:contract' && msg.payload?.openContracts) {
            setRiseFallState((prev) =>
              prev ? { ...prev, openContracts: msg.payload.openContracts! } : prev
            );
          }

          if (msg.event === 'risefall:status' && msg.payload) {
            setRiseFallState((prev) =>
              prev
                ? {
                    ...prev,
                    symbol: msg.payload.symbol ?? prev.symbol,
                    mode: msg.payload.mode ?? prev.mode,
                    strategyMode: msg.payload.strategyMode ?? prev.strategyMode,
                    autoAuthorized: msg.payload.autoAuthorized ?? prev.autoAuthorized,
                    autoRunning: msg.payload.autoRunning ?? prev.autoRunning,
                    autoSelectAsset: msg.payload.autoSelectAsset ?? prev.autoSelectAsset,
                    duration: msg.payload.duration ?? prev.duration,
                    durationUnit: msg.payload.durationUnit ?? prev.durationUnit,
                    stake: msg.payload.stake ?? prev.stake,
                    allowEquals: msg.payload.allowEquals ?? prev.allowEquals,
                    minConfidence: msg.payload.minConfidence ?? prev.minConfidence,
                    recoveryEnabled: msg.payload.recoveryEnabled ?? prev.recoveryEnabled,
                    recoveryDepth: msg.payload.recoveryDepth ?? prev.recoveryDepth,
                    recoveryMaxDepth: msg.payload.recoveryMaxDepth ?? prev.recoveryMaxDepth,
                    nextStakeSuggested: msg.payload.nextStakeSuggested ?? prev.nextStakeSuggested,
                    sessionLosses: msg.payload.sessionLosses ?? prev.sessionLosses,
                    maxSessionLosses: msg.payload.maxSessionLosses ?? prev.maxSessionLosses,
                    circuitBreakerTripped: msg.payload.circuitBreakerTripped ?? prev.circuitBreakerTripped,
                    wsConnected: msg.payload.wsConnected ?? prev.wsConnected,
                    feedLive: msg.payload.feedLive ?? prev.feedLive,
                    statusMessage: msg.payload.statusMessage ?? prev.statusMessage,
                    analysis: msg.payload.analysis ?? prev.analysis,
                    quotes: msg.payload.quotes ?? prev.quotes,
                    openContracts: msg.payload.openContracts ?? prev.openContracts,
                    markers: msg.payload.markers ?? prev.markers,
                    adaptiveStats: msg.payload.adaptiveStats ?? prev.adaptiveStats,
                    signalLogs: msg.payload.signalLogs ?? prev.signalLogs,
                    perfectPattern: msg.payload.perfectPattern ?? prev.perfectPattern,
                    strategyHunter: msg.payload.strategyHunter ?? prev.strategyHunter,
                  }
                : prev
            );
          }

          if (msg.event === 'risefall:hunter_run' && msg.payload) {
            if (msg.payload.strategyHunter) {
              setRiseFallState((prev) =>
                prev ? { ...prev, strategyHunter: msg.payload.strategyHunter! } : prev
              );
            }
            const uid = userRef.current?.uid;
            if (uid && msg.payload.runSummary) {
              await saveStrategyHunterRunSummary(uid, msg.payload.runSummary);
            }
          }

          if (msg.event === 'risefall:hunter_updated' && msg.payload?.strategyHunter) {
            setRiseFallState((prev) =>
              prev ? { ...prev, strategyHunter: msg.payload.strategyHunter! } : prev
            );
          }

          if (msg.event === 'risefall:pattern_captured' && msg.payload?.pattern) {
            const captured = msg.payload.pattern;
            setOperatorPatterns((prev) =>
              [captured, ...prev.filter((p) => p.id !== captured.id)].slice(0, 200)
            );
            const uid = userRef.current?.uid;
            if (uid) {
              await saveOperatorPatternRecord(uid, captured);
            }
          }

          if (msg.event === 'risefall:pattern_settled' && msg.payload?.patternId) {
            const { patternId, result, pnl, settledAt, perfectPattern } = msg.payload;
            if (result) {
              setOperatorPatterns((prev) =>
                prev.map((p) =>
                  p.id === patternId
                    ? { ...p, result, pnl: pnl ?? 0, settledAt: settledAt || '' }
                    : p
                )
              );
            }
            if (perfectPattern) {
              setRiseFallState((prev) => (prev ? { ...prev, perfectPattern } : prev));
            }
            const uid = userRef.current?.uid;
            if (uid && result) {
              await updateOperatorPatternOutcome(
                uid,
                patternId,
                result,
                pnl ?? 0,
                settledAt || new Date().toISOString()
              );
            }
          }

          if (msg.event === 'risefall:operation_confirmed' && msg.payload?.operation) {
            const rfOp = msg.payload.operation as RiseFallOperationRecord;
            const mirrored = msg.payload.mirroredOperation;
            setRiseFallOps((prev) =>
              prev.some((x) => x.id === rfOp.id) ? prev : [rfOp, ...prev]
            );
            if (mirrored) {
              setOperations((prev) =>
                prev.some((x) => x.id === mirrored.id) ? prev : [mirrored, ...prev]
              );
            }
            if (msg.payload.connection) {
              setBrokerBundle((prev) => ({ ...prev, deriv: msg.payload.connection! }));
            }
            setRiseFallState((prev) =>
              prev
                ? {
                    ...prev,
                    openContracts: msg.payload.openContracts ?? prev.openContracts,
                    markers: msg.payload.markers ?? prev.markers,
                  }
                : prev
            );
            const uid = userRef.current?.uid;
            if (uid) {
              await saveRiseFallOperationRecord(uid, rfOp);
              if (mirrored) await saveOperationRecord(uid, mirrored);
              await appendSystemLog(
                uid,
                'info',
                'Deriv Rise/Fall',
                `${rfOp.direction} (${rfOp.contractType}) ${rfOp.asset} · ${rfOp.duration}${rfOp.durationUnit} · Contrato ${rfOp.brokerOrderId}`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'phantom:state' && msg.payload?.state) {
            setPhantomState(msg.payload.state);
          }

          if (msg.event === 'phantom:tick' && msg.payload?.symbol) {
            const pSymbol = msg.payload.symbol;
            const pCandle = msg.payload.candle;
            const pPrice = msg.payload.price;
            setPhantomState((prev) => {
              if (!prev || prev.selectedPair !== pSymbol) return prev;
              let nextCandles = prev.candles;
              if (pCandle) {
                const lastC = prev.candles[prev.candles.length - 1];
                if (lastC && lastC.time === pCandle.time) {
                  nextCandles = [...prev.candles.slice(0, -1), pCandle];
                } else if (!lastC || pCandle.time > lastC.time) {
                  nextCandles = [...prev.candles, pCandle].slice(-120);
                }
              }
              return {
                ...prev,
                wsConnected: msg.payload.wsConnected ?? prev.wsConnected,
                feedLive: msg.payload.feedLive ?? prev.feedLive,
                candles: nextCandles,
                pairs: prev.pairs.map((p) =>
                  p.symbol === pSymbol && typeof pPrice === 'number'
                    ? { ...p, price: pPrice }
                    : p
                ),
              };
            });
          }

          if (msg.event === 'phantom:lab_completed' && msg.payload) {
            if (msg.payload.state) setPhantomState(msg.payload.state);
            const uid = userRef.current?.uid;
            if (uid && Array.isArray(msg.payload.newStrategies)) {
              for (const strat of msg.payload.newStrategies) {
                void savePhantomStrategyRecord(uid, strat).catch(() => undefined);
              }
            }
          }

          if (msg.event === 'phantom:operation_confirmed' && msg.payload?.operation) {
            const phOp = msg.payload.operation as unknown as PhantomOperationRecord;
            const uid = userRef.current?.uid;
            if (uid) {
              await savePhantomOperationRecord(uid, phOp).catch(() => undefined);
              await appendSystemLog(
                uid,
                'info',
                'LOXUS PHANTOM',
                `${phOp.direction} ${phOp.pair} (${phOp.strategyName} v${phOp.strategyVersion}) · Contrato ${phOp.brokerOrderId}`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'phantom:operation_settled' && msg.payload?.operation) {
            const phSettled = msg.payload.operation as unknown as PhantomOperationRecord;
            const updatedStrat = msg.payload.strategy;
            const uid = userRef.current?.uid;
            if (uid) {
              await updateSettledPhantomOperation(uid, phSettled).catch(() => undefined);
              if (updatedStrat) {
                await updatePhantomStrategyRecord(uid, updatedStrat).catch(() => undefined);
              }
              await appendSystemLog(
                uid,
                phSettled.result === 'loss' ? 'risk' : 'info',
                'Liquidação PHANTOM',
                `${phSettled.pair} (${phSettled.strategyName} v${phSettled.strategyVersion}): ${
                  phSettled.result === 'win' ? 'Vitória' : 'Derrota'
                } (${phSettled.pnl >= 0 ? '+' : ''}${phSettled.pnl.toFixed(2)})`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'risefall:operation_settled' && msg.payload?.operation) {
            const rfSettled = msg.payload.operation as RiseFallOperationRecord;
            const mirrored = msg.payload.mirroredOperation;
            setRiseFallOps((prev) =>
              prev.map((item) => (item.id === rfSettled.id ? rfSettled : item))
            );
            if (mirrored) {
              setOperations((prev) =>
                prev.map((item) => (item.id === mirrored.id ? mirrored : item))
              );
            }
            if (msg.payload.snapshot) setSnapshot(msg.payload.snapshot);
            if (msg.payload.connection) {
              setBrokerBundle((prev) => ({ ...prev, deriv: msg.payload.connection! }));
            }
            setRiseFallState((prev) =>
              prev
                ? {
                    ...prev,
                    openContracts: msg.payload.openContracts ?? prev.openContracts,
                    markers: msg.payload.markers ?? prev.markers,
                    adaptiveStats: msg.payload.adaptiveStats ?? prev.adaptiveStats,
                    perfectPattern: msg.payload.perfectPattern ?? prev.perfectPattern,
                    strategyHunter: msg.payload.strategyHunter ?? prev.strategyHunter,
                  }
                : prev
            );
            const uid = userRef.current?.uid;
            if (uid) {
              await updateSettledRiseFallOperation(uid, rfSettled);
              if (mirrored) await updateSettledOperation(uid, mirrored);
              if (msg.payload.connection) {
                await saveBrokerConnectionSnapshot(uid, msg.payload.connection);
              }
              await appendSystemLog(
                uid,
                rfSettled.result === 'loss' ? 'risk' : 'info',
                'Liquidação Rise/Fall',
                `${rfSettled.asset} (${rfSettled.direction}) finalizado: ${
                  rfSettled.result === 'win' ? 'Vitória' : 'Derrota'
                } (${rfSettled.pnl >= 0 ? '+' : ''}${rfSettled.pnl.toFixed(2)})`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'phantom:state' && msg.payload?.state) {
            setPhantomState(msg.payload.state);
          }

          if (msg.event === 'phantom:tick' && msg.payload?.symbol) {
            const pSymbol = msg.payload.symbol;
            const pCandle = msg.payload.candle;
            const pPrice = msg.payload.price;
            setPhantomState((prev) => {
              if (!prev || prev.selectedPair !== pSymbol) return prev;
              let nextCandles = prev.candles;
              if (pCandle) {
                const lastC = prev.candles[prev.candles.length - 1];
                if (lastC && lastC.time === pCandle.time) {
                  nextCandles = [...prev.candles.slice(0, -1), pCandle];
                } else if (!lastC || pCandle.time > lastC.time) {
                  nextCandles = [...prev.candles, pCandle].slice(-120);
                }
              }
              return {
                ...prev,
                wsConnected: msg.payload.wsConnected ?? prev.wsConnected,
                feedLive: msg.payload.feedLive ?? prev.feedLive,
                candles: nextCandles,
                pairs: prev.pairs.map((p) =>
                  p.symbol === pSymbol && typeof pPrice === 'number'
                    ? { ...p, price: pPrice }
                    : p
                ),
              };
            });
          }

          if (msg.event === 'phantom:lab_completed' && msg.payload) {
            if (msg.payload.state) setPhantomState(msg.payload.state);
            const uid = userRef.current?.uid;
            if (uid && Array.isArray(msg.payload.newStrategies)) {
              for (const strat of msg.payload.newStrategies) {
                void savePhantomStrategyRecord(uid, strat).catch(() => undefined);
              }
            }
          }

          if (msg.event === 'phantom:operation_confirmed' && msg.payload?.operation) {
            const phOp = msg.payload.operation as unknown as PhantomOperationRecord;
            const uid = userRef.current?.uid;
            if (uid) {
              await savePhantomOperationRecord(uid, phOp).catch(() => undefined);
              await appendSystemLog(
                uid,
                'info',
                'LOXUS PHANTOM',
                `${phOp.direction} ${phOp.pair} (${phOp.strategyName} v${phOp.strategyVersion}) · Contrato ${phOp.brokerOrderId}`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'phantom:operation_settled' && msg.payload?.operation) {
            const phSettled = msg.payload.operation as unknown as PhantomOperationRecord;
            const updatedStrat = msg.payload.strategy;
            const uid = userRef.current?.uid;
            if (uid) {
              await updateSettledPhantomOperation(uid, phSettled).catch(() => undefined);
              if (updatedStrat) {
                await updatePhantomStrategyRecord(uid, updatedStrat).catch(() => undefined);
              }
              await appendSystemLog(
                uid,
                phSettled.result === 'loss' ? 'risk' : 'info',
                'Liquidação PHANTOM',
                `${phSettled.pair} (${phSettled.strategyName} v${phSettled.strategyVersion}): ${
                  phSettled.result === 'win' ? 'Vitória' : 'Derrota'
                } (${phSettled.pnl >= 0 ? '+' : ''}${phSettled.pnl.toFixed(2)})`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'engine:update' && msg.payload) {
            if (msg.payload.snapshot) setSnapshot(msg.payload.snapshot);
            if (msg.payload.candles) setCandles(msg.payload.candles);
            if (msg.payload.connection) {
              const updatedConn = msg.payload.connection;
              setBrokerBundle((prev) =>
                updatedConn.brokerId === 'deriv'
                  ? { ...prev, deriv: updatedConn }
                  : { ...prev, polarium: updatedConn }
              );
            }
          }

          if (msg.event === 'operation:confirmed' && msg.payload?.operation) {
            const op = msg.payload.operation as TradeOperation;
            setOperations((prev) =>
              prev.some((existing) => existing.id === op.id) ? prev : [op, ...prev]
            );
            if (msg.payload.connection) {
              const updatedConn = msg.payload.connection;
              setBrokerBundle((prev) =>
                updatedConn.brokerId === 'deriv'
                  ? { ...prev, deriv: updatedConn }
                  : { ...prev, polarium: updatedConn }
              );
            }
            const uid = userRef.current?.uid;
            if (uid) {
              await saveOperationRecord(uid, op);
              await appendSystemLog(
                uid,
                'info',
                'Ordem Confirmada',
                `${op.direction} ${op.asset} · Contrato ${op.brokerOrderId}`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }

          if (msg.event === 'operation:settled' && msg.payload?.operation) {
            const settledOp = msg.payload.operation as TradeOperation;
            setOperations((prev) =>
              prev.map((item) => (item.id === settledOp.id ? settledOp : item))
            );
            if (msg.payload.snapshot) setSnapshot(msg.payload.snapshot);
            if (msg.payload.connection) {
              const updatedConn = msg.payload.connection;
              setBrokerBundle((prev) =>
                updatedConn.brokerId === 'deriv'
                  ? { ...prev, deriv: updatedConn }
                  : { ...prev, polarium: updatedConn }
              );
            }
            const uid = userRef.current?.uid;
            if (uid) {
              await updateSettledOperation(uid, settledOp);
              if (msg.payload.connection) {
                await saveBrokerConnectionSnapshot(uid, msg.payload.connection);
              }
              await appendSystemLog(
                uid,
                settledOp.result === 'loss' ? 'risk' : 'info',
                'Liquidação Deriv',
                `${settledOp.asset} (${settledOp.direction}) finalizado: ${
                  settledOp.result === 'win' ? 'Vitória' : 'Derrota'
                } (${settledOp.pnl >= 0 ? '+' : ''}${settledOp.pnl.toFixed(2)})`
              );
              setLogs(await loadSystemLogs(uid));
            }
          }
        } catch {
          // ignore malformed ws payload
        }
      };

      const connectWs = async () => {
        if (!active || !userRef.current) return;
        try {
          const freshToken = await userRef.current.getIdToken();
          if (!active) return;
          const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
          wsRef.current = ws;

          ws.onopen = () => {
            ws.send(JSON.stringify({ type: 'auth', token: freshToken }));
            if (pingTimer !== null) window.clearInterval(pingTimer);
            pingTimer = window.setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ping' }));
              }
            }, 25000);
          };

          ws.onmessage = handleWsMessage;

          ws.onerror = () => {
            try {
              ws.close();
            } catch {
              // ignore
            }
          };

          ws.onclose = () => {
            if (pingTimer !== null) {
              window.clearInterval(pingTimer);
              pingTimer = null;
            }
            if (!active) return;
            if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
            reconnectTimer = window.setTimeout(() => {
              void connectWs();
            }, 5000);
          };
        } catch {
          if (active) {
            reconnectTimer = window.setTimeout(() => {
              void connectWs();
            }, 5000);
          }
        }
      };

      await connectWs();

      return () => {
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        if (pingTimer !== null) window.clearInterval(pingTimer);
      };
    }

    let wsCleanup: (() => void) | undefined;
    void bootstrap().then((cleanup) => {
      if (typeof cleanup === 'function') wsCleanup = cleanup;
    });

    return () => {
      active = false;
      wsCleanup?.();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [authReady, user, apiFetch, refreshXkiroModels]);

  const handleSaveConfig = async (nextConfig: TradingConfig) => {
    if (!user) return;
    await saveTradingConfig(user.uid, nextConfig);
    setConfig(nextConfig);
    await apiFetch('/api/engine/sync', {
      method: 'POST',
      body: JSON.stringify({ config: nextConfig }),
    });
    const cycle = await apiFetch<{
      snapshot: EngineSnapshot;
      candles: { candles: Candle[] };
    }>('/api/engine/analyze', {
      method: 'POST',
      body: JSON.stringify({
        asset: nextConfig.selectedAsset,
        timeframe: nextConfig.timeframe,
      }),
    });
    setSnapshot(cycle.snapshot);
    setCandles(cycle.candles.candles || []);
    await appendSystemLog(user.uid, 'info', 'Configuração', 'Parâmetros de estratégia e risco atualizados.');
    setLogs(await loadSystemLogs(user.uid));
  };

  const handleAnalyzeNow = async () => {
    setAnalyzing(true);
    setActionError(null);
    try {
      const cycle = await apiFetch<{
        snapshot: EngineSnapshot;
        candles: { candles: Candle[] };
      }>('/api/engine/analyze', {
        method: 'POST',
        body: JSON.stringify({
          asset: config.selectedAsset,
          timeframe: config.timeframe,
        }),
      });
      setSnapshot(cycle.snapshot);
      setCandles(cycle.candles.candles || []);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao analisar mercado.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleStartEngine = async () => {
    setActionError(null);
    try {
      const res = await apiFetch<{ started: boolean; snapshot: EngineSnapshot }>(
        '/api/engine/start',
        { method: 'POST' }
      );
      if (res.snapshot) setSnapshot(res.snapshot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pré-requisitos pendentes para iniciar.';
      setActionError(msg);
      if (user) {
        await appendSystemLog(user.uid, 'warning', 'Automação', msg);
        setLogs(await loadSystemLogs(user.uid));
      }
      await handleAnalyzeNow();
    }
  };

  const handlePauseEngine = async () => {
    const res = await apiFetch<{ status: EngineSnapshot['status']; pauseReason: string }>(
      '/api/engine/pause',
      { method: 'POST' }
    );
    setSnapshot((prev) => ({ ...prev, status: res.status, pauseReason: res.pauseReason }));
  };

  const handleStopEngine = async () => {
    const res = await apiFetch<{ status: EngineSnapshot['status'] }>('/api/engine/stop', {
      method: 'POST',
    });
    setSnapshot((prev) => ({ ...prev, status: res.status, pauseReason: null }));
  };

  const handleResetSession = async () => {
    if (!user) return;
    await apiFetch('/api/engine/reset-session', { method: 'POST' });
    const nextCfg: TradingConfig = {
      ...config,
      goalStatus: 'active',
      autoModeAuthorized: false,
    };
    await handleSaveConfig(nextCfg);
    setSnapshot((prev) => ({
      ...prev,
      goalAchieved: false,
      goalAchievedAt: null,
      pauseReason: null,
      status: 'stopped',
    }));
  };

  const handleSelectBroker = async (broker: BrokerId) => {
    const bundle = await apiFetch<BrokerStatusBundle>('/api/broker/select', {
      method: 'POST',
      body: JSON.stringify({ broker }),
    });
    setBrokerBundle(bundle);
    if (user) {
      const conn = bundle.activeBroker === 'deriv' ? bundle.deriv : bundle.polarium;
      await saveBrokerConnectionSnapshot(user.uid, conn);
    }
    await handleAnalyzeNow();
  };

  const handleConnectDerivToken = async (
    token: string,
    environment: 'demo' | 'real',
    appId?: string
  ) => {
    const res = await apiFetch<{
      connected: boolean;
      connection: BrokerConnectionState;
      bundle: BrokerStatusBundle;
    }>('/api/broker/deriv/connect-token', {
      method: 'POST',
      body: JSON.stringify({ token, environment, appId }),
    });
    setBrokerBundle(res.bundle);
    if (user) {
      await saveBrokerConnectionSnapshot(user.uid, res.connection);
      await appendSystemLog(
        user.uid,
        'info',
        'Corretora',
        `Conta Deriv (${res.connection.environment === 'real' ? 'Real' : 'Demo'}) conectada via API oficial.`
      );
      setLogs(await loadSystemLogs(user.uid));
    }
    await handleAnalyzeNow();
    try {
      const rfRes = await apiFetch<{ state: RiseFallSessionState }>('/api/deriv/risefall/bootstrap');
      setRiseFallState(rfRes.state);
      const qRes = await apiFetch<{
        quotes: { rise: DerivProposalQuote | null; fall: DerivProposalQuote | null; error: string | null };
      }>('/api/deriv/risefall/quote', { method: 'POST' });
      setRiseFallState((prev) => (prev ? { ...prev, quotes: qRes.quotes } : prev));
    } catch {
      // ignore if background bootstrap busy
    }
  };

  const handleConnectDerivOAuth = async () => {
    const res = await apiFetch<{ authorizeUrl: string }>('/api/broker/deriv/oauth-url', {
      method: 'POST',
    });
    if (res.authorizeUrl) {
      window.location.assign(res.authorizeUrl);
    }
  };

  const handleRefreshDerivBalance = async () => {
    const res = await apiFetch<{
      connection: BrokerConnectionState;
      bundle: BrokerStatusBundle;
    }>('/api/broker/deriv/refresh-balance', { method: 'POST' });
    setBrokerBundle(res.bundle);
    if (user) {
      await saveBrokerConnectionSnapshot(user.uid, res.connection);
    }
  };

  const handleDisconnectDeriv = async () => {
    const res = await apiFetch<{
      connection: BrokerConnectionState;
      bundle: BrokerStatusBundle;
    }>('/api/broker/deriv/disconnect', { method: 'POST' });
    setBrokerBundle(res.bundle);
    if (user) {
      await saveBrokerConnectionSnapshot(user.uid, res.connection);
      await appendSystemLog(user.uid, 'warning', 'Corretora', 'Conta Deriv desconectada.');
      setLogs(await loadSystemLogs(user.uid));
    }
    setRiseFallState((prev) =>
      prev
        ? {
            ...prev,
            autoRunning: false,
            quotes: { rise: null, fall: null, error: 'Conta Deriv desconectada.' },
          }
        : prev
    );
    await handleAnalyzeNow();
  };

  const riseFallSettingsSeqRef = useRef(0);

  const handleRiseFallUpdateSettings = async (patch: {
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
  }) => {
    const seq = ++riseFallSettingsSeqRef.current;
    setRiseFallError(null);

    // Immediate optimistic UI update so buttons, tabs, and switches respond with 0ms delay
    setRiseFallState((prev) => {
      if (!prev) return prev;
      const nextMode = patch.mode ?? prev.mode;
      const nextStrategyMode = patch.strategyMode ?? prev.strategyMode;
      const nextSniperScore =
        typeof patch.sniperScoreMin === 'number'
          ? patch.sniperScoreMin
          : prev.perfectPattern.sniperScoreMin;
      const nextSniperIndices = patch.sniperIndices ?? prev.perfectPattern.sniperIndices;
      const nextAutoRunning =
        (patch.mode && patch.mode !== 'auto') || patch.autoAuthorized === false
          ? false
          : prev.autoRunning;

      return {
        ...prev,
        symbol: patch.symbol ?? prev.symbol,
        mode: nextMode,
        strategyMode: nextStrategyMode,
        autoAuthorized: patch.autoAuthorized ?? prev.autoAuthorized,
        autoRunning: nextAutoRunning,
        autoSelectAsset: patch.autoSelectAsset ?? prev.autoSelectAsset,
        duration: patch.duration ?? prev.duration,
        durationUnit: patch.durationUnit ?? prev.durationUnit,
        stake: patch.stake ?? prev.stake,
        allowEquals: patch.allowEquals ?? prev.allowEquals,
        minConfidence: patch.minConfidence ?? prev.minConfidence,
        recoveryEnabled: patch.recoveryEnabled ?? prev.recoveryEnabled,
        circuitBreakerTripped: patch.resetCircuitBreaker ? false : prev.circuitBreakerTripped,
        sessionLosses: patch.resetCircuitBreaker ? 0 : prev.sessionLosses,
        perfectPattern: {
          ...prev.perfectPattern,
          strategyMode: nextStrategyMode,
          sniperScoreMin: nextSniperScore,
          sniperIndices: nextSniperIndices,
        },
        strategyHunter: {
          ...prev.strategyHunter,
          enabled: nextStrategyMode === 'strategy_hunter',
        },
      };
    });

    try {
      const res = await apiFetch<{ state: RiseFallSessionState }>('/api/deriv/risefall/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      if (seq === riseFallSettingsSeqRef.current) {
        setRiseFallState(res.state);
      }
    } catch (err) {
      if (seq === riseFallSettingsSeqRef.current) {
        setRiseFallError(err instanceof Error ? err.message : 'Erro ao atualizar parâmetros.');
      }
    }
  };

  const handleOptimizePerfectPatterns = async (params?: {
    sniperIndices?: string[];
    sniperScoreMin?: number;
  }) => {
    setOptimizingPatterns(true);
    setRiseFallError(null);
    try {
      const res = await apiFetch<{ perfectPattern: PerfectPatternState; state: RiseFallSessionState }>(
        '/api/deriv/risefall/patterns/optimize',
        {
          method: 'POST',
          body: JSON.stringify(params || {}),
        }
      );
      setRiseFallState(res.state);
    } catch (err) {
      setRiseFallError(
        err instanceof Error ? err.message : 'Erro ao executar validação Out-of-Sample dos padrões.'
      );
    } finally {
      setOptimizingPatterns(false);
    }
  };

  const handleRunStrategyHunter = async (params?: {
    payoutAssumptionPct?: number;
    minSampleThreshold?: number;
    targetWinRatePct?: number;
  }) => {
    setRunningHunter(true);
    setRiseFallError(null);
    try {
      const res = await apiFetch<{
        strategyHunter: StrategyHunterState;
        latestRun: StrategyHunterRunSummary | null;
        state: RiseFallSessionState;
      }>('/api/deriv/risefall/hunter/run', {
        method: 'POST',
        body: JSON.stringify({ targetWinRatePct: 100, ...(params || {}) }),
      });
      setRiseFallState(res.state);
      if (user && res.latestRun) {
        await saveStrategyHunterRunSummary(user.uid, res.latestRun);
      }
    } catch (err) {
      setRiseFallError(
        err instanceof Error ? err.message : 'Erro ao executar descoberta automática Strategy Hunter.'
      );
    } finally {
      setRunningHunter(false);
    }
  };

  const handleRiseFallRefreshQuote = async () => {
    setRiseFallError(null);
    try {
      const res = await apiFetch<{
        quotes: { rise: DerivProposalQuote | null; fall: DerivProposalQuote | null; error: string | null };
      }>('/api/deriv/risefall/quote', { method: 'POST' });
      setRiseFallState((prev) => (prev ? { ...prev, quotes: res.quotes } : prev));
    } catch (err) {
      setRiseFallError(err instanceof Error ? err.message : 'Erro ao atualizar cotação Deriv.');
    }
  };

  const handleRiseFallManualBuy = async (direction: 'RISE' | 'FALL') => {
    setRiseFallExecutingDir(direction);
    setRiseFallError(null);
    try {
      await apiFetch('/api/deriv/risefall/buy', {
        method: 'POST',
        body: JSON.stringify({ direction }),
      });
    } catch (err) {
      setRiseFallError(err instanceof Error ? err.message : 'Ordem Rise/Fall recusada.');
    } finally {
      setRiseFallExecutingDir(null);
    }
  };

  const handleRiseFallSellContract = async (contractId: string) => {
    setRiseFallError(null);
    try {
      await apiFetch('/api/deriv/risefall/sell', {
        method: 'POST',
        body: JSON.stringify({ contractId }),
      });
    } catch (err) {
      setRiseFallError(
        err instanceof Error ? err.message : 'Não foi possível encerrar este contrato antecipadamente.'
      );
    }
  };

  const handleRiseFallStartAuto = async () => {
    setRiseFallError(null);
    try {
      const res = await apiFetch<{ started: boolean; state: RiseFallSessionState }>(
        '/api/deriv/risefall/auto/start',
        { method: 'POST' }
      );
      setRiseFallState(res.state);
    } catch (err) {
      setRiseFallError(
        err instanceof Error ? err.message : 'Não foi possível iniciar a automação Rise/Fall.'
      );
    }
  };

  const handleRiseFallStopAuto = async () => {
    setRiseFallError(null);
    try {
      const res = await apiFetch<{ stopped: boolean; state: RiseFallSessionState }>(
        '/api/deriv/risefall/auto/stop',
        { method: 'POST' }
      );
      setRiseFallState(res.state);
    } catch (err) {
      setRiseFallError(err instanceof Error ? err.message : 'Erro ao interromper automação.');
    }
  };

  const handleConnectPolarium = async () => {
    const res = await apiFetch<{
      connected: boolean;
      authorizeUrl?: string;
      connection: BrokerConnectionState;
    }>('/api/broker/polarium/connect', { method: 'POST' });
    setBrokerBundle((prev) => ({ ...prev, activeBroker: 'polarium', polarium: res.connection }));
    if (user) {
      await saveBrokerConnectionSnapshot(user.uid, res.connection);
    }
  };

  const handleDisconnectPolarium = async () => {
    const res = await apiFetch<{ connection: BrokerConnectionState }>(
      '/api/broker/polarium/disconnect',
      { method: 'POST' }
    );
    setBrokerBundle((prev) => ({ ...prev, polarium: res.connection }));
    if (user) {
      await saveBrokerConnectionSnapshot(user.uid, res.connection);
    }
    await handleAnalyzeNow();
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#080B14] text-slate-200 flex items-center justify-center">
        <p className="text-sm text-slate-400">Inicializando ambiente seguro da LOXUS AI...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const confirmedNetPnl = operations
    .filter((o) => o.orderStatus === 'settled')
    .reduce((acc, o) => acc + o.pnl, 0);

  const currentTabTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Painel Principal';

  return (
    <div className="min-h-screen bg-[#080B14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-[260px] shrink-0 flex-col justify-between bg-[#0B1020] border-r border-slate-800/80 p-5">
        <div className="space-y-8">
          <div className="px-2">
            <span className="font-display text-xl font-bold tracking-tight text-white">
              LOXUS AI
            </span>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[42px] px-3 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-gradient-to-r from-blue-600/20 to-violet-600/20 text-white border border-blue-500/30'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/40'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-400' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-800/80 space-y-3">
          <div className="px-2 space-y-0.5">
            <p className="text-xs font-medium text-white truncate">
              {user.displayName || 'Operador'}
            </p>
            <p className="text-xs text-slate-400 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="w-full min-h-[38px] px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/60 flex items-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair da conta</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0B1020] border-r border-slate-800 p-5 flex flex-col justify-between z-10">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <span className="font-display text-xl font-bold text-white">LOXUS AI</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 text-slate-400 hover:text-white"
                  aria-label="Fechar menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 ${
                        isActive
                          ? 'bg-blue-600/20 text-white border border-blue-500/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg text-xs font-medium text-slate-300 bg-slate-900 flex items-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>Sair da conta</span>
            </button>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-16 px-4 sm:px-8 border-b border-slate-800/80 bg-[#080B14] flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-slate-800"
              aria-label="Abrir navegação"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-400 truncate">
              LOXUS AI <span className="mx-1.5 text-slate-600">/</span>{' '}
              <span className="text-white">{currentTabTitle}</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setAgentSidebarOpen((v) => !v)}
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                agentSidebarOpen
                  ? 'bg-sky-600/25 border-sky-500/60 text-sky-100'
                  : 'bg-slate-900 hover:bg-slate-800 border-sky-500/35 text-sky-300'
              }`}
            >
              <Bot className="w-3.5 h-3.5 text-sky-400" />
              <span>Agente LOXUS</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('broker')}
              className="hidden sm:inline-flex px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {activeConnection.status === 'connected'
                ? `${activeConnection.brokerName} Conectada`
                : 'Conectar Corretora'}
            </button>
          </div>
        </header>

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-8 overflow-y-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              config={config}
              connection={activeConnection}
              snapshot={snapshot}
              candles={candles}
              operations={operations}
              supportedAssets={supportedAssets}
              actionError={actionError}
              analyzing={analyzing}
              onChangeAsset={async (asset) => {
                await handleSaveConfig({ ...config, selectedAsset: asset });
              }}
              onChangeTimeframe={async (tf) => {
                await handleSaveConfig({ ...config, timeframe: tf });
              }}
              onAnalyzeNow={handleAnalyzeNow}
              onStartEngine={handleStartEngine}
              onPauseEngine={handlePauseEngine}
              onStopEngine={handleStopEngine}
              onResetSession={handleResetSession}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'risefall' && (
            <DerivRiseFallView
              connection={brokerBundle.deriv}
              config={config}
              state={riseFallState}
              operations={riseFallOps}
              operatorPatterns={operatorPatterns}
              optimizingPatterns={optimizingPatterns}
              runningHunter={runningHunter}
              loading={riseFallLoading}
              executingDirection={riseFallExecutingDir}
              error={riseFallError}
              onUpdateSettings={handleRiseFallUpdateSettings}
              onOptimizePatterns={handleOptimizePerfectPatterns}
              onRunStrategyHunter={handleRunStrategyHunter}
              onRefreshQuote={handleRiseFallRefreshQuote}
              onManualBuy={handleRiseFallManualBuy}
              onSellContract={handleRiseFallSellContract}
              onStartAuto={handleRiseFallStartAuto}
              onStopAuto={handleRiseFallStopAuto}
              onNavigateBroker={() => setActiveTab('broker')}
            />
          )}

          {activeTab === 'phantom' && (
            <LoxusPhantomView
              connection={brokerBundle.deriv}
              state={phantomState}
              loading={phantomLoading}
              error={phantomError}
              onSelectLabMethod={async (method: PhantomLabMethod) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/settings',
                  { method: 'POST', body: JSON.stringify({ labMethod: method }) }
                );
                setPhantomState(res.state);
              }}
              onRunLab={async (method: PhantomLabMethod) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/lab/run',
                  { method: 'POST', body: JSON.stringify({ method }) }
                );
                setPhantomState(res.state);
              }}
              onSelectStrategy={async (strategyId: string) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/settings',
                  { method: 'POST', body: JSON.stringify({ selectedStrategyId: strategyId }) }
                );
                setPhantomState(res.state);
              }}
              onSelectPair={async (pair: string) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/settings',
                  { method: 'POST', body: JSON.stringify({ selectedPair: pair }) }
                );
                setPhantomState(res.state);
              }}
              onStartDemoValidation={async (strategyId: string) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/demo/validate',
                  { method: 'POST', body: JSON.stringify({ strategyId }) }
                );
                setPhantomState(res.state);
              }}
              onEvolveStrategy={async (strategyId: string) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/strategy/evolve',
                  { method: 'POST', body: JSON.stringify({ strategyId, trigger: 'manual_evolve' }) }
                );
                setPhantomState(res.state);
              }}
              onUpdateRiskConfig={async (patch: Partial<PhantomRiskConfig>) => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/settings',
                  { method: 'POST', body: JSON.stringify({ riskConfig: patch }) }
                );
                setPhantomState(res.state);
              }}
              onStartContinuous={async () => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/auto/start',
                  { method: 'POST' }
                );
                setPhantomState(res.state);
              }}
              onPauseContinuous={async () => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/auto/pause',
                  { method: 'POST' }
                );
                setPhantomState(res.state);
              }}
              onResumeContinuous={async () => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/auto/resume',
                  { method: 'POST' }
                );
                setPhantomState(res.state);
              }}
              onStopContinuous={async () => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/auto/stop',
                  { method: 'POST' }
                );
                setPhantomState(res.state);
              }}
              onEmergencyStop={async () => {
                setPhantomError(null);
                const res = await apiFetch<{ state: PhantomSessionState }>(
                  '/api/deriv/phantom/emergency-stop',
                  { method: 'POST' }
                );
                setPhantomState(res.state);
              }}
              onNavigateBroker={() => setActiveTab('broker')}
            />
          )}

          {activeTab === 'exness' && (
            <ExnessTradingView />
          )}

          {activeTab === 'vision' && (
            <LoxusVisionView
              activeSubTab={visionSubTab}
              onChangeSubTab={setVisionSubTab}
              calibration={visionCalibration}
              captureStatus={visionCapture.status}
              stream={visionCapture.stream}
              cvResult={visionCapture.cvResult}
              signalSnapshot={visionCapture.signalSnapshot}
              visionSession={visionCapture.visionSession}
              bridgeToken={visionBridgeToken}
              captureError={visionCapture.captureError}
              captureNotice={visionCapture.captureNotice}
              captureMode={visionCapture.captureMode}
              printPreviewUrl={visionCapture.printPreviewUrl}
              screenCaptureSupported={visionCapture.screenCaptureSupported}
              processingFrame={visionCapture.processingFrame}
              signalHistory={visionSignals}
              floatingOpen={visionFloatingOpen}
              supportedAssets={supportedAssets}
              onToggleFloating={() => setVisionFloatingOpen((prev) => !prev)}
              onSaveCalibration={async (cal) => {
                await saveVisionCalibration(user.uid, cal);
                setVisionCalibration(cal);
                const res = await apiFetch<{ session: VisionSessionState }>('/api/vision/session', {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'calibrate',
                    clientDevice: visionCapture.screenCaptureSupported ? 'web' : 'android',
                    calibration: cal,
                  }),
                });
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onStartReading={visionCapture.startReading}
              onStartFeedFallback={visionCapture.startFeedReading}
              onPauseReading={visionCapture.pauseReading}
              onResumeReading={visionCapture.resumeReading}
              onStopReading={visionCapture.stopReading}
              onCaptureNow={visionCapture.captureAndAnalyzeOnce}
              onAnalyzeImageFile={visionCapture.analyzeImageFile}
              onRunBacktest={async (params) => {
                const res = await apiFetch<{ report: VisionBacktestReport }>(
                  '/api/vision/backtest',
                  {
                    method: 'POST',
                    body: JSON.stringify(params),
                  }
                );
                return res.report;
              }}
              onRunScanner={async () => {
                const res = await apiFetch<{
                  report: {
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
                  };
                }>('/api/vision/scanner');
                return res.report;
              }}
              onRunBarrierAudit={async (symbol) => {
                const res = await apiFetch<{
                  summary: {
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
                  };
                }>('/api/vision/intocabilidade/audit', {
                  method: 'POST',
                  body: JSON.stringify({ symbol }),
                });
                return res.summary;
              }}
              onMarkOutcome={async (signalId, outcome) => {
                await updateVisionSignalOutcome(user.uid, signalId, outcome);
                setVisionSignals((prev) =>
                  prev.map((s) => (s.id === signalId ? { ...s, observedOutcome: outcome } : s))
                );
              }}
              onLoadBridgeToken={async () => {
                const res = await apiFetch<{ bridgeToken: string }>('/api/vision/execution/token');
                setVisionBridgeToken(res.bridgeToken);
                return res.bridgeToken;
              }}
              onRotateBridgeToken={async () => {
                const res = await apiFetch<{ bridgeToken: string }>(
                  '/api/vision/execution/token/rotate',
                  { method: 'POST' }
                );
                setVisionBridgeToken(res.bridgeToken);
                return res.bridgeToken;
              }}
              onUpdateExecutionConfig={async (patch: Partial<VisionExecutionConfig> & { resetCounters?: boolean }) => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/execution/config',
                  {
                    method: 'POST',
                    body: JSON.stringify(patch),
                  }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onTestBridgeClick={async (direction: 'CALL' | 'PUT') => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/execution/test',
                  {
                    method: 'POST',
                    body: JSON.stringify({ direction }),
                  }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onRecordExecutionOutcome={async (logId: string, outcome: 'win' | 'loss') => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/execution/outcome',
                  {
                    method: 'POST',
                    body: JSON.stringify({ logId, outcome }),
                  }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onRunSelfImprove={async (params) => {
                const res = await apiFetch<{
                  session: VisionSessionState;
                  optimization: { promoted: boolean; summary: string };
                }>('/api/vision/self-improve', {
                  method: 'POST',
                  body: JSON.stringify(params),
                });
                if (res.session) visionCapture.setVisionSession(res.session);
                return res.optimization;
              }}
              onRollbackSelfImprove={async () => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/self-improve/rollback',
                  { method: 'POST' }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onResetSelfImprove={async () => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/self-improve/reset',
                  { method: 'POST' }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onClearExecutionLogs={async () => {
                const res = await apiFetch<{ session: VisionSessionState }>(
                  '/api/vision/execution/logs/clear',
                  { method: 'POST' }
                );
                if (res.session) visionCapture.setVisionSession(res.session);
              }}
              onClearSignalHistory={async () => {
                await clearVisionSignalsHistory(user.uid);
                setVisionSignals([]);
              }}
            />
          )}

          {activeTab === 'broker' && (
            <ConnectBrokerView
              bundle={brokerBundle}
              onSelectBroker={handleSelectBroker}
              onConnectDerivToken={handleConnectDerivToken}
              onConnectDerivOAuth={handleConnectDerivOAuth}
              onRefreshDerivBalance={handleRefreshDerivBalance}
              onDisconnectDeriv={handleDisconnectDeriv}
              onConnectPolarium={handleConnectPolarium}
              onDisconnectPolarium={handleDisconnectPolarium}
            />
          )}

          {activeTab === 'models' && (
            <XkiroModelsView
              models={xkiroModels}
              configured={xkiroConfigured}
              error={xkiroError}
              loading={xkiroLoading}
              config={config}
              onRefresh={refreshXkiroModels}
              onSelectModel={async (model: XkiroModel) => {
                await handleSaveConfig({
                  ...config,
                  selectedAiModelId: model.id,
                  selectedAiModelName: model.name,
                  selectedAiProvider: model.provider,
                  selectedAiGateway: 'bazaarlink',
                });
              }}
            />
          )}

          {activeTab === 'goals' && (
            <GoalsEntriesView
              config={config}
              confirmedNetPnl={confirmedNetPnl}
              currency={activeConnection.currency}
              onSaveConfig={handleSaveConfig}
            />
          )}

          {activeTab === 'risk' && (
            <RiskManagementView
              config={config}
              snapshot={snapshot}
              logs={logs}
              currency={activeConnection.currency}
              onSaveConfig={handleSaveConfig}
              onAuthorizeResume={handleResetSession}
            />
          )}

          {activeTab === 'history' && (
            <OperationsHistoryView
              operations={operations}
              currency={activeConnection.currency}
              onClearHistory={async () => {
                await clearOperationsHistory(user.uid);
                await apiFetch('/api/operations/clear', { method: 'POST' });
                setOperations([]);
              }}
            />
          )}

          {activeTab === 'performance' && (
            <PerformanceGoalView
              apiFetch={apiFetch}
              onNavigateModule={(modId: PerformanceModuleId) => {
                const map: Record<PerformanceModuleId, NavTab> = {
                  risefall: 'risefall',
                  phantom: 'phantom',
                  vision: 'vision',
                  terminal: 'dashboard',
                  exness: 'exness',
                };
                setActiveTab(map[modId]);
              }}
            />
          )}
        </main>
      </div>

      <VisionFloatingPanel
        open={visionFloatingOpen}
        status={visionCapture.status}
        calibration={visionCalibration}
        snapshot={visionCapture.signalSnapshot}
        streamActive={Boolean(visionCapture.stream)}
        executionConfig={visionCapture.visionSession?.executionConfig}
        executionStats={visionCapture.visionSession?.executionStats}
        onClose={() => setVisionFloatingOpen(false)}
        onStartReading={() => void visionCapture.startReading()}
        onPauseReading={() => void visionCapture.pauseReading()}
        onResumeReading={() => void visionCapture.resumeReading()}
        onStopReading={() => void visionCapture.stopReading()}
        onOpenSettings={() => {
          setActiveTab('vision');
          setVisionSubTab('execution');
        }}
        onOpenHistory={() => {
          setActiveTab('vision');
          setVisionSubTab('history');
        }}
      />

      <AgentLoxusSidebar
        open={agentSidebarOpen}
        onClose={() => setAgentSidebarOpen(false)}
        apiFetch={apiFetch}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LoxusPlatform />
    </ErrorBoundary>
  );
}
