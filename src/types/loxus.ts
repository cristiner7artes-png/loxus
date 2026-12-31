export type Timeframe = '1m' | '5m' | '15m';
export type GoalType = 'daily' | 'weekly' | 'monthly' | 'custom';
export type GoalStatus = 'active' | 'achieved' | 'paused';
export type TradeDirection = 'CALL' | 'PUT';
export type AiDecision = 'CALL' | 'PUT' | 'NO_TRADE';
export type EngineStatus = 'stopped' | 'running' | 'paused';
export type BrokerId = 'deriv' | 'polarium';
export type BrokerConnectionStatus = 'disconnected' | 'pending_official_api' | 'connected' | 'error';
export type BrokerEnvironment = 'unavailable' | 'demo' | 'real';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TechnicalIndicators {
  ema9: number | null;
  ema21: number | null;
  rsi14: number | null;
  atr14: number | null;
  supportLevel: number | null;
  resistanceLevel: number | null;
  trend: 'alta' | 'baixa' | 'lateral';
  volatilityLevel: 'baixa' | 'moderada' | 'alta';
  priceBehavior: string;
}

export interface AiAnalysisResult {
  id: string;
  asset: string;
  timeframe: Timeframe;
  decision: AiDecision;
  confidence: number;
  reason: string;
  modelId: string;
  modelSource: 'xkiro' | 'quantitative_only' | 'unavailable';
  timestamp: string;
  candleTime: number;
  price: number;
  indicators: TechnicalIndicators;
}

export interface XkiroModel {
  id: string;
  name: string;
  provider: string;
  available: boolean;
  pricingType: 'free' | 'paid' | 'unknown';
  contextLength?: number;
  description?: string;
}

export interface TradingConfig {
  userId: string;
  entryMode: 'fixed' | 'custom';
  entryAmount: number;
  maxEntryLimit: number;
  expirationMinutes: number;
  selectedAsset: string;
  timeframe: Timeframe;
  selectedAiModelId: string;
  selectedAiModelName: string;
  selectedAiProvider: string;
  selectedAiGateway?: 'bazaarlink';
  autoModeAuthorized: boolean;
  goalType: GoalType;
  goalAmount: number;
  goalStatus: GoalStatus;
  goalAchievedAt?: string;
  consecutiveLossLimit: number;
  maxLossPerTrade: number;
  maxDailyLoss: number;
  maxConcurrentExposure: number;
  autoPauseEnabled: boolean;
  updatedAt?: unknown;
}

export interface BrokerConnectionState {
  userId: string;
  brokerId?: BrokerId;
  brokerName: string;
  status: BrokerConnectionStatus;
  environment: BrokerEnvironment;
  maskedAccountId: string;
  authorizedBalance: number;
  currency?: string;
  statusMessage: string;
  officialApiAvailable: boolean;
  executionEnabled: boolean;
  oauthAvailable?: boolean;
  documentationSummary: string;
  updatedAt?: unknown;
}

export interface BrokerStatusBundle {
  activeBroker: BrokerId;
  deriv: BrokerConnectionState;
  polarium: BrokerConnectionState;
}

export interface TradeOperation {
  id: string;
  userId: string;
  idempotencyKey: string;
  asset: string;
  direction: TradeDirection;
  amount: number;
  expirationMinutes: number;
  decisionReason: string;
  result: 'pending' | 'win' | 'loss' | 'rejected' | 'cancelled';
  pnl: number;
  orderStatus: 'confirmed' | 'settled' | 'rejected' | 'blocked';
  brokerOrderId: string;
  aiModelUsed: string;
  executedAt: string;
  createdAt?: unknown;
}

export interface SystemLogEntry {
  id: string;
  userId: string;
  level: 'info' | 'warning' | 'error' | 'risk';
  category: string;
  message: string;
  createdAt?: unknown;
  timestampIso?: string;
}

export interface PreflightCheck {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface EngineSnapshot {
  status: EngineStatus;
  pauseReason: string | null;
  goalAchieved: boolean;
  goalAchievedAt: string | null;
  marketSourceName: string;
  marketSourceLive: boolean;
  marketLastUpdate: string | null;
  lastAnalysis: AiAnalysisResult | null;
  preflightChecks: PreflightCheck[];
  canExecuteRealOrders: boolean;
  consecutiveLosses: number;
  openOrdersCount: number;
}

export type VisionPlatformSource =
  | 'universal_screen'
  | 'stockity_screen'
  | 'tradingview_screen'
  | 'exness_mt_screen'
  | 'quotex_iq_screen'
  | 'puma_screen'
  | 'generic_screen'
  | 'deriv_feed';
export type VisionCaptureStatus = 'idle' | 'reading' | 'paused' | 'unavailable';
export type VisionSignalType = 'CALL' | 'PUT' | 'NO_ENTRY';
export type VisionConfirmationLevel = 'fraca' | 'moderada' | 'forte';
export type VisionEntryTiming =
  | 'aguardar_fechamento'
  | 'entrada_potencial'
  | 'indisponivel'
  | 'sem_oportunidade';

export interface VisionCalibration {
  id: string;
  userId: string;
  name: string;
  platformSource: VisionPlatformSource;
  asset: string;
  timeframe: Timeframe;
  roiX: number;
  roiY: number;
  roiW: number;
  roiH: number;
  bullishHex: string;
  bearishHex: string;
  colorTolerance: number;
  captureIntervalMs: number;
  strictMode: boolean;
  sniperMode?: boolean;
  updatedAt?: unknown;
}

export interface VisionDetectedCandle {
  index: number;
  color: 'bullish' | 'bearish';
  open: number;
  high: number;
  low: number;
  close: number;
  bodyTopPx: number;
  bodyBottomPx: number;
  wickTopPx: number;
  wickBottomPx: number;
  centerX: number;
  widthPx: number;
}

export interface VisionCvExtractionResult {
  readingAvailable: boolean;
  engineUsed: 'node-pngjs-cv' | 'python-opencv' | 'authorized-feed';
  reason: string;
  frameWidth: number;
  frameHeight: number;
  roiPixels: { x: number; y: number; w: number; h: number };
  candles: VisionDetectedCandle[];
  normalizedSeries: Candle[];
  supportLevelsPx: number[];
  resistanceLevelsPx: number[];
  sequencesDetected: string[];
  visibleOverlaysDetected?: string[];
  orientationDetected?: 'landscape' | 'portrait';
  qualityScore: number;
  bullishCount: number;
  bearishCount: number;
}

export type VisionClusterId =
  | 'trend'
  | 'momentum'
  | 'volatility_bands'
  | 'structure_sr'
  | 'price_action';

export interface VisionFactorEvaluation {
  id: number;
  name: string;
  cluster: VisionClusterId;
  bias: 'CALL' | 'PUT' | 'NEUTRAL';
  strength: number;
  detail: string;
}

export interface VisionEvidenceCluster {
  cluster: VisionClusterId;
  label: string;
  bias: 'CALL' | 'PUT' | 'NEUTRAL';
  independentWeight: number;
  note: string;
}

export interface VisionForensicLevel {
  label: string;
  touches: number;
  strength: 'forte' | 'moderada';
}

export interface VisionHommaCandle {
  index: number;
  relativeLabel: string;
  direction: 'alta' | 'baixa' | 'neutro';
  category: 'INDECISÃO' | 'REJEIÇÃO' | 'IGNIÇÃO';
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  story: string;
}

export interface VisionThreeCandleCheck {
  name: string;
  status: 'completo' | 'incompleto' | 'ausente';
  contextValid: boolean;
  detail: string;
}

export interface VisionSanpatsuCheck {
  name: string;
  detected: boolean;
  status: 'completo' | 'em_formacao' | 'ausente';
  detail: string;
}

export interface VisionForensicTrap {
  type:
    | 'lugar_errado'
    | 'incompleto'
    | 'falso_rompimento'
    | 'contra_estrutura'
    | 'indecisao_confundida';
  title: string;
  severity: 'alta' | 'media';
  detail: string;
}

export interface VisionForensicScenario {
  trigger: string;
  invalidation: string;
  target: string;
}

export interface VisionForensicReport {
  context: {
    asset: string;
    timeframe: string;
    currentPriceLabel: string;
    visibleRangeLabel: string;
    volumeLabel: string;
    indicatorsVisibleLabel: string;
    primaryTrend: 'alta' | 'baixa' | 'lateral';
    trendInvalidationLabel: string;
    structure: 'topos_e_fundos_ascendentes' | 'topos_e_fundos_descendentes' | 'range';
    structureLabel: string;
    supportLevels: VisionForensicLevel[];
    resistanceLevels: VisionForensicLevel[];
    priceScaleCalibrated: boolean;
  };
  hommaCandles: VisionHommaCandle[];
  hommaSummary: string;
  threeCandlePatterns: VisionThreeCandleCheck[];
  threeMethods: {
    bullish: VisionSanpatsuCheck;
    bearish: VisionSanpatsuCheck;
  };
  confluence: {
    bullishCount: number;
    bearishCount: number;
    contradictingCount: number;
    summary: string;
  };
  traps: VisionForensicTrap[];
  scenarios: {
    bullish: VisionForensicScenario;
    bearish: VisionForensicScenario;
    conclusion: 'OPERAR_CALL' | 'OPERAR_PUT' | 'NAO_OPERAR';
    conclusionLabel: string;
  };
  confidence: {
    score0to10: number;
    strengths: string[];
    weaknesses: string[];
    justification: string;
  };
}

export type VisionStrategyId =
  | 'trend_pullback'
  | 'breakout_retest'
  | 'sr_rejection'
  | 'engulf_confluence'
  | 'liquidity_sweep'
  | 'sanpatsu_continuation'
  | 'none';

export interface VisionInstitutionalFootprint {
  detected: boolean;
  bias: 'CALL' | 'PUT' | 'NEUTRAL';
  displacementAtrRatio: number;
  liquiditySweep: boolean;
  rejectionAbsorption: boolean;
  summary: string;
  dataAvailabilityNote: string;
}

export interface VisionAdaptiveParams {
  minClustersAgreed: number;
  minAdx: number;
  maxOpposingWickPct: number;
  maxBbZ: number;
  requireCleanClose: boolean;
  requireInstitutionalOrSr: boolean;
  sniperMode: boolean;
  disabledStrategies: VisionStrategyId[];
  disabledPatterns: string[];
  disabledAssets: string[];
  minConfidencePct: number;
}

export interface VisionBreakdownRow {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  wilsonLower95Pct: number;
}

export interface VisionLossDiagnostic {
  reason: string;
  count: number;
  lossSharePct: number;
  recommendation: string;
}

export interface VisionEvolutionRecord {
  id: string;
  timestamp: string;
  action: 'promoted' | 'rolled_back' | 'kept_baseline' | 'disabled_config' | 'param_adjusted';
  reason: string;
  beforeWinRatePct: number | null;
  afterWinRatePct: number | null;
  beforeTrades: number;
  afterTrades: number;
  oosWinRatePct: number | null;
  paramsSnapshot: VisionAdaptiveParams;
  lossPatternsFound: string[];
}

export interface VisionSelfImprovementState {
  activeParams: VisionAdaptiveParams;
  previousParams: VisionAdaptiveParams | null;
  baselineOosWinRatePct: number | null;
  lastOptimizedAt: string | null;
  demoTradesCount: number;
  demoWins: number;
  demoLosses: number;
  demoWinRatePct: number | null;
  wilsonLower95Pct: number;
  lossDiagnostics: VisionLossDiagnostic[];
  losingPatternsDetected: string[];
  disabledStrategies: VisionStrategyId[];
  evolutionHistory: VisionEvolutionRecord[];
  statusNote: string;
}

export interface VisionExpertProofCheck {
  id: string;
  school: string;
  label: string;
  passed: boolean;
  lossMechanismBlocked: string;
  detail: string;
}

export interface VisionExpertProofReport {
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  checks: VisionExpertProofCheck[];
  failedChecks: string[];
  schoolsSummary: Array<{
    school: string;
    passed: number;
    total: number;
    ok: boolean;
  }>;
  summary: string;
}

export interface VisionAnalysisSnapshot {
  id: string;
  asset: string;
  timeframe: Timeframe;
  platformSource: VisionPlatformSource;
  readingAvailable: boolean;
  readingMessage: string;
  signal: VisionSignalType;
  confirmationLevel: VisionConfirmationLevel;
  entryTiming: VisionEntryTiming;
  entryTimingMessage: string;
  suggestedExpirationMinutes: number;
  trend: 'alta' | 'baixa' | 'lateral';
  secondaryTrend: 'alta' | 'baixa' | 'lateral';
  confidenceScore: number;
  independentClustersAgreed: number;
  totalClustersEvaluated: number;
  patternsIdentified: string[];
  indicatorsSummary: {
    ema9: number | null;
    ema21: number | null;
    ema50: number | null;
    rsi14: number | null;
    macdHist: number | null;
    bbUpper: number | null;
    bbMiddle: number | null;
    bbLower: number | null;
    atr14: number | null;
    buyingStrength: number;
    sellingStrength: number;
    volatilityLabel: 'baixa' | 'moderada' | 'alta';
    adx14?: number | null;
    bbZ?: number;
    opposingWickPct?: number;
    efficiencyRatio?: number | null;
    choppinessIndex?: number | null;
    autocorr1?: number | null;
    varianceRatio?: number | null;
    stochK?: number | null;
    stochD?: number | null;
    htfBias?: 'CALL' | 'PUT' | 'NEUTRAL';
    regimeLabel?: 'tendencial' | 'transicao' | 'lateral' | 'reversao_media';
  };
  factors18: VisionFactorEvaluation[];
  evidenceClusters: VisionEvidenceCluster[];
  explanation: string;
  detectedAt: string;
  candlesAnalyzed: number;
  forensicReport?: VisionForensicReport;
  expertProof?: VisionExpertProofReport;
  strategyId?: VisionStrategyId;
  strategyLabel?: string;
  sniperModeActive?: boolean;
  sniperApproved?: boolean;
  confirmationsPassed?: string[];
  conflictsDetected?: string[];
  institutionalFootprint?: VisionInstitutionalFootprint;
  adaptiveAdjustmentsApplied?: string[];
  contextAssessment?: string;
}

export interface VisionSignalRecord {
  id: string;
  userId: string;
  asset: string;
  timeframe: Timeframe;
  platformSource: VisionPlatformSource;
  signal: VisionSignalType;
  confirmationLevel: VisionConfirmationLevel;
  entryTiming: VisionEntryTiming;
  suggestedExpirationMinutes: number;
  trend: 'alta' | 'baixa' | 'lateral';
  confidenceScore: number;
  independentClusters: number;
  patternsSummary: string;
  explanation: string;
  observedOutcome: 'pending' | 'win' | 'loss' | 'skipped';
  detectedAt: string;
  createdAt?: unknown;
}

export type VisionExecutionChannel = 'free_local_bridge' | 'deriv_free_ws';

export interface VisionExecutionConfig {
  enabled: boolean;
  channel: VisionExecutionChannel;
  minConfirmation: 'forte' | 'moderada';
  minConfidencePct?: number;
  cooldownSeconds: number;
  maxTradesPerSession: number;
  maxConsecutiveLosses: number;
  callClickX: number;
  callClickY: number;
  putClickX: number;
  putClickY: number;
  callSelector: string;
  putSelector: string;
  stakeLabel: string;
}

export interface VisionBridgeCommand {
  id: string;
  action?: 'CLICK' | 'EXPLORE_CHART' | 'CLOSE_POPUPS' | 'SET_CONTINUOUS';
  sweeps?: number;
  continuousEnabled?: boolean;
  direction: 'CALL' | 'PUT';
  asset: string;
  timeframe: Timeframe;
  confidenceScore: number;
  confirmationLevel: VisionConfirmationLevel;
  expirationMinutes: number;
  isTest: boolean;
  callClickX: number;
  callClickY: number;
  putClickX: number;
  putClickY: number;
  callSelector: string;
  putSelector: string;
  createdAt: string;
  expiresAt: string;
}

export interface VisionExecutionLogEntry {
  id: string;
  timestamp: string;
  direction: 'CALL' | 'PUT' | 'CTRL';
  asset: string;
  channel: VisionExecutionChannel;
  confidenceScore: number;
  status:
    | 'queued_bridge'
    | 'executed'
    | 'deriv_confirmed'
    | 'blocked_risk'
    | 'failed'
    | 'expired';
  outcome?: 'pending' | 'win' | 'loss';
  detail: string;
  isTest?: boolean;
  strategyId?: VisionStrategyId;
  patterns?: string[];
  marketRegime?: string;
  adx14?: number | null;
  rsi14?: number | null;
  bbZ?: number;
  opposingWickPct?: number;
  institutionalBias?: 'CALL' | 'PUT' | 'NEUTRAL';
  conflictsCount?: number;
  lossReason?: string;
}

export interface VisionSessionState {
  status: VisionCaptureStatus;
  platformSource: VisionPlatformSource;
  clientDevice: 'web' | 'windows' | 'android';
  calibration: VisionCalibration;
  lastCvResult: VisionCvExtractionResult | null;
  lastSignal: VisionAnalysisSnapshot | null;
  lastUpdatedAt: string | null;
  executionConfig?: VisionExecutionConfig;
  executionStats?: {
    tradesDispatchedToday: number;
    consecutiveLosses: number;
    cooldownRemainingSeconds: number;
    bridgeConnected: boolean;
    bridgeLastSeenAt: string | null;
    pausedReason: string | null;
    lastAutoTradeStatus?:
      | 'none'
      | 'dispatched'
      | 'cooldown'
      | 'disabled'
      | 'paused'
      | 'blocked_confirmation'
      | 'blocked_risk'
      | 'pending_cmd';
    lastAutoTradeReason?: string | null;
  };
  executionLogs?: VisionExecutionLogEntry[];
  pendingBridgeCommand?: VisionBridgeCommand | null;
  selfImprovement?: VisionSelfImprovementState;
}

export interface VisionWalkForwardFold {
  foldIndex: number;
  trainSize: number;
  testSize: number;
  signalsEmitted: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
}

export interface VisionBacktestReport {
  asset: string;
  timeframe: Timeframe;
  expirationCandles: number;
  strictMode: boolean;
  dataSource: string;
  totalCandles: number;
  sufficientData: boolean;
  statusMessage: string;
  totalSignals: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  estimatedNetReturnUnits: number | null;
  inSampleMetrics: {
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
  };
  outOfSampleMetrics: {
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
  };
  walkForwardFolds: VisionWalkForwardFold[];
  breakdownBySignal: Array<{
    signal: 'CALL' | 'PUT';
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
  }>;
  sniperMode?: boolean;
  wilsonLower95Pct?: number;
  target90Status?:
    | 'validated_90_plus'
    | 'promising_needs_sample'
    | 'below_target'
    | 'insufficient_data';
  breakdownByStrategy?: VisionBreakdownRow[];
  breakdownByAsset?: VisionBreakdownRow[];
  breakdownByPeriod?: VisionBreakdownRow[];
  lossDiagnostics?: VisionLossDiagnostic[];
  comparisonVsPrevious?: {
    previousWinRatePct: number | null;
    deltaPct: number | null;
    improved: boolean;
    note: string;
  };
  demoValidationSummary?: {
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
    wilsonLower95Pct: number;
  };
}

export type RiseFallContractType = 'CALL' | 'PUT' | 'CALLE' | 'PUTE';
export type RiseFallDurationUnit = 't' | 's' | 'm';
export type RiseFallMode = 'analysis' | 'manual' | 'auto';
export type RiseFallAiStage =
  | 'analyzing'
  | 'opportunity_detected'
  | 'waiting_execution'
  | 'executed'
  | 'settled'
  | 'disconnected';

export interface DerivActiveSymbol {
  symbol: string;
  displayName: string;
  market: string;
  marketDisplayName: string;
  submarketDisplayName: string;
  pip: number;
  isTradingSuspended: boolean;
}

export interface DerivDurationLimit {
  min: number;
  max: number;
}

export interface DerivContractSpec {
  symbol: string;
  available: boolean;
  supportsCallPut: boolean;
  supportsAllowEquals: boolean;
  allowedUnits: RiseFallDurationUnit[];
  unitLimits: Partial<Record<RiseFallDurationUnit, DerivDurationLimit>>;
  payoutCurrency: string;
  note: string;
}

export interface DerivTickPoint {
  epoch: number;
  quote: number;
  symbol: string;
}

export interface DerivProposalQuote {
  id: string;
  symbol: string;
  contractType: RiseFallContractType;
  direction: 'RISE' | 'FALL';
  allowEquals: boolean;
  stake: number;
  askPrice: number;
  payout: number;
  payoutPct: number;
  spot: number;
  spotTime: number;
  duration: number;
  durationUnit: RiseFallDurationUnit;
  currency: string;
  longcode: string;
  fetchedAt: string;
}

export interface DerivOpenContract {
  contractId: string;
  symbol: string;
  contractType: RiseFallContractType;
  direction: 'RISE' | 'FALL';
  allowEquals: boolean;
  duration: number;
  durationUnit: RiseFallDurationUnit;
  buyPrice: number;
  payout: number;
  entrySpot: number | null;
  currentSpot: number | null;
  profit: number;
  profitPct: number;
  tickCount: number;
  currentTick: number;
  dateStart: number;
  dateExpiry: number;
  isSold: boolean;
  isValidToSell: boolean;
  status: 'open' | 'won' | 'lost' | 'sold';
  longcode: string;
}

export interface RiseFallSignalFactor {
  name: string;
  bias: 'RISE' | 'FALL' | 'NEUTRAL';
  valueLabel: string;
  detail: string;
}

export interface RiseFallSignalLogEntry {
  id: string;
  timestamp: string;
  symbol: string;
  decision: 'RISE' | 'FALL' | 'NO_ENTRY';
  score0to10: number;
  minScore: number;
  approvedFilters: string[];
  vetoedFilters: string[];
  discardReason: string | null;
  adx14: number | null;
  atrRatio: number | null;
  payoutPctEst: number | null;
}

export interface RiseFallBotConfig {
  strategy: {
    scoreMin: number;
    minConfluencePct: number;
    cooldownSeconds: number;
    entryOnClosedCandleOnly: boolean;
    tickVetoMaxAdverseAtr: number;
    allowCounterTrend: boolean;
  };
  lateralityFilter: {
    enabled: boolean;
    adxPeriod: number;
    minAdx14: number;
    atrShortPeriod: number;
    atrLongPeriod: number;
    minAtrShortLongRatio: number;
    minBbBandwidthPct: number;
  };
  volatilityAndPayoutFilter: {
    atrPeriod: number;
    minAtrPct: number;
    maxAtrPct: number;
    minPayoutPct: number;
  };
  timeFilterUtc: {
    enabled: boolean;
    blockHourRolloverMinutesBefore: number;
    blockHourRolloverMinutesAfter: number;
    blockedUtcWindows: Array<{ start: string; end: string; reason: string }>;
    sessionOpenBlockWindows: Array<{ start: string; end: string; reason: string }>;
  };
  recovery: {
    enabled: boolean;
    maxDepth: number;
    multiplier: number;
    resetAfterMaxDepth: boolean;
  };
  circuitBreaker: {
    enabled: boolean;
    maxSessionLosses: number;
    maxConsecutiveLosses: number;
  };
  logging: {
    maxSignalLogs: number;
  };
}

export interface RiseFallAnalysisSnapshot {
  id: string;
  symbol: string;
  decision: 'RISE' | 'FALL' | 'NO_ENTRY';
  contractType: RiseFallContractType;
  recommendedDuration: number;
  recommendedUnit: RiseFallDurationUnit;
  confidence: number;
  score0to10: number;
  minScore: number;
  trend: 'alta' | 'baixa' | 'lateral';
  volatilityLevel: 'baixa' | 'moderada' | 'alta';
  aiStage: RiseFallAiStage;
  price: number;
  lastTickEpoch: number;
  indicatorsSummary: {
    ema9: number | null;
    ema21: number | null;
    ema50: number | null;
    rsi14: number | null;
    macdHist: number | null;
    bbUpper: number | null;
    bbMiddle: number | null;
    bbLower: number | null;
    bbBandwidthPct: number | null;
    atr14: number | null;
    adx14: number | null;
    atrRatio: number | null;
    supportLevel: number | null;
    resistanceLevel: number | null;
    tickMomentum: number;
    buyingPressure: number;
    sellingPressure: number;
    regime: 'tendencia' | 'reversao' | 'consolidacao';
  };
  indicatorsUsed: string[];
  approvedFilters: string[];
  vetoedFilters: string[];
  discardReason: string | null;
  factors: RiseFallSignalFactor[];
  explanation: string;
  detectedAt: string;
}

export interface RiseFallChartMarker {
  id: string;
  epoch: number;
  price: number;
  stage: 'signal' | 'pending' | 'executed' | 'settled';
  direction: 'RISE' | 'FALL';
  result?: 'win' | 'loss';
  label: string;
}

export interface RiseFallOperationRecord {
  id: string;
  userId: string;
  idempotencyKey: string;
  asset: string;
  contractType: RiseFallContractType;
  direction: 'RISE' | 'FALL';
  allowEquals: boolean;
  duration: number;
  durationUnit: RiseFallDurationUnit;
  stake: number;
  payout: number;
  entrySpot: number;
  exitSpot: number;
  result: 'pending' | 'win' | 'loss' | 'rejected' | 'cancelled';
  pnl: number;
  orderStatus: 'confirmed' | 'settled' | 'rejected' | 'blocked';
  brokerOrderId: string;
  mode: RiseFallMode;
  confidence: number;
  indicatorsSummary: string;
  decisionReason: string;
  executedAt: string;
  settledAt: string;
  createdAt?: unknown;
}

export interface RiseFallAdaptiveStat {
  key: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnl: number;
}

export type RiseFallStrategyMode =
  | 'standard'
  | 'human_pattern'
  | 'sniper_extreme'
  | 'strategy_hunter';

export interface OperatorPatternRecord {
  id: string;
  userId: string;
  symbol: string;
  direction: 'RISE' | 'FALL';
  source: 'human' | 'sniper' | 'auto';
  entryEpoch: number;
  entryTimeIso: string;
  utcHour: number;
  last100Ticks: number[];
  candleSummary: string;
  priorTrend: 'alta' | 'baixa' | 'lateral';
  volatilityPct: number;
  momentumScore: number;
  marketContext: string;
  featureVector: number[];
  result: 'pending' | 'win' | 'loss';
  pnl: number;
  settledAt: string;
  createdAt?: unknown;
}

export interface IndexPatternModel {
  symbol: string;
  sampleCount: number;
  winCount: number;
  lossCount: number;
  winCentroid: number[];
  lossCentroid: number[];
  minWinSimilarity: number;
  maxLossSimilarity: number;
  minScore: number;
  minAdx14: number;
  trainAccuracy: number;
  trainCount: number;
  validationAccuracy: number;
  validationCount: number;
  testAccuracy: number;
  testCount: number;
  testLosses: number;
  isPerfect: boolean;
  lastValidatedAt: string;
}

export interface PerfectPatternBucketStat {
  key: string;
  total: number;
  wins: number;
  losses: number;
  accuracyPct: number;
}

export interface ContinuousLearningEvent {
  id: string;
  timestamp: string;
  symbol: string;
  predictedDirection: 'RISE' | 'FALL';
  actualResult: 'win' | 'loss';
  matchedPrediction: boolean;
  modelUpdated: boolean;
  note: string;
}

export interface PerfectPatternState {
  strategyMode: RiseFallStrategyMode;
  sniperScoreMin: number;
  sniperIndices: string[];
  totalRecordedPatterns: number;
  humanPatternsCount: number;
  winPatternsCount: number;
  lossPatternsCount: number;
  classification: 'PERFECT' | 'OTIMIZADO_SUB_100' | 'AMOSTRA_INSUFICIENTE';
  trainAccuracyPct: number;
  trainCount: number;
  validationAccuracyPct: number;
  validationCount: number;
  testAccuracyPct: number;
  testCount: number;
  testLosses: number;
  byIndex: PerfectPatternBucketStat[];
  byDirection: PerfectPatternBucketStat[];
  byHourUtc: PerfectPatternBucketStat[];
  modelsByIndex: IndexPatternModel[];
  lastMatchSummary: {
    symbol: string;
    direction: 'RISE' | 'FALL' | 'NO_ENTRY';
    winSimilarity: number;
    lossSimilarity: number;
    patternConfirmed: boolean;
    reason: string;
  } | null;
  learningEvents: ContinuousLearningEvent[];
  lastValidatedAt: string | null;
}

export interface RiseFallSessionState {
  symbol: string;
  mode: RiseFallMode;
  strategyMode: RiseFallStrategyMode;
  autoAuthorized: boolean;
  autoRunning: boolean;
  autoSelectAsset: boolean;
  duration: number;
  durationUnit: RiseFallDurationUnit;
  stake: number;
  allowEquals: boolean;
  minConfidence: number;
  recoveryEnabled: boolean;
  recoveryDepth: number;
  recoveryMaxDepth: number;
  nextStakeSuggested: number;
  sessionLosses: number;
  maxSessionLosses: number;
  circuitBreakerTripped: boolean;
  wsConnected: boolean;
  feedLive: boolean;
  lastTickEpoch: number | null;
  statusMessage: string;
  activeSymbols: DerivActiveSymbol[];
  contractSpec: DerivContractSpec;
  ticks: DerivTickPoint[];
  candles: Candle[];
  quotes: {
    rise: DerivProposalQuote | null;
    fall: DerivProposalQuote | null;
    error: string | null;
  };
  analysis: RiseFallAnalysisSnapshot | null;
  openContracts: DerivOpenContract[];
  markers: RiseFallChartMarker[];
  adaptiveStats: RiseFallAdaptiveStat[];
  signalLogs: RiseFallSignalLogEntry[];
  perfectPattern: PerfectPatternState;
  strategyHunter: StrategyHunterState;
}

export type StrategyHunterArchetype =
  | 'ema_trend_rsi_macd'
  | 'bollinger_breakout'
  | 'false_breakout_reversal'
  | 'rsi_exhaustion_candle'
  | 'tick_sequence_momentum'
  | 'sr_bounce_ema'
  | 'double_ema_adx_tick'
  | 'volatility_squeeze_expansion';

export interface StrategyHunterGenome {
  id: string;
  name: string;
  archetype: StrategyHunterArchetype;
  emaFast: number;
  emaMid: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiMode: 'trend_band' | 'reversal_extreme' | 'momentum_cross';
  macdPreset: 'fast_5_13_4' | 'mid_8_21_5' | 'std_12_26_9';
  minAdx: number;
  bbMode: 'off' | 'breakout' | 'mean_reversion';
  paFilter:
    | 'none'
    | 'breakout'
    | 'false_breakout'
    | 'candle_rejection'
    | 'tick_streak_3'
    | 'tick_exhaustion'
    | 'sr_clear';
  atrFilter: 'any' | 'moderate' | 'expanding';
  strictConfluence?: boolean;
}

export interface StrategyHunterBacktestMetrics {
  strategyId: string;
  strategyName: string;
  archetype: StrategyHunterArchetype;
  status: 'active' | 'evaluating' | 'discarded';
  statusReason: string;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUnits: number;
  maxConsecutiveLosses: number;
  maxDrawdownUnits: number;
  trainTrades: number;
  trainWinRatePct: number;
  validationTrades: number;
  validationWinRatePct: number;
  testTrades: number;
  testWins: number;
  testLosses: number;
  testWinRatePct: number;
  testNetPnlUnits: number;
  periodConsistencyPct: number;
  compositeScore: number;
  bestSymbol: string;
  byIndex: PerfectPatternBucketStat[];
  byDirection: PerfectPatternBucketStat[];
  byHourUtc: PerfectPatternBucketStat[];
  genome: StrategyHunterGenome;
}

export interface StrategyHunterIndexAssignment {
  symbol: string;
  strategyId: string;
  strategyName: string;
  validatedWinRatePct: number;
  testTrades: number;
  testWins: number;
  testLosses: number;
  netPnlUnits: number;
  maxConsecutiveLosses: number;
  maxDrawdownUnits: number;
  status: 'active' | 'evaluating' | 'insufficient';
  genome: StrategyHunterGenome;
}

export interface StrategyHunterRunSummary {
  id: string;
  userId: string;
  optimizedAt: string;
  combinationsTested: number;
  indicesCovered: number;
  selectedStrategyId: string;
  selectedStrategyName: string;
  bestIndex: string;
  validatedWinRatePct: number;
  totalTestTrades: number;
  totalTestWins: number;
  totalTestLosses: number;
  totalNetPnlUnits: number;
  topRankingSummary: string;
  createdAt?: unknown;
}

export interface StrategyHunterContinuousEvent {
  id: string;
  timestamp: string;
  symbol: string;
  strategyId: string;
  strategyName: string;
  predictedDirection: 'RISE' | 'FALL';
  actualResult: 'win' | 'loss';
  pnl: number;
  reEvaluated: boolean;
  strategyReplaced: boolean;
  note: string;
}

export interface StrategyHunterState {
  enabled: boolean;
  runningDiscovery: boolean;
  lastOptimizedAt: string | null;
  combinationsTested: number;
  ticksAnalyzedTotal: number;
  payoutAssumptionPct: number;
  minSampleThreshold: number;
  targetWinRatePct: number;
  target100Achieved: boolean;
  selectedStrategy: StrategyHunterBacktestMetrics | null;
  bestIndex: string | null;
  ranking: StrategyHunterBacktestMetrics[];
  evaluatingStrategies: StrategyHunterBacktestMetrics[];
  discardedStrategies: StrategyHunterBacktestMetrics[];
  activeByIndex: StrategyHunterIndexAssignment[];
  lastSniperCandidate: {
    symbol: string;
    strategyId: string;
    strategyName: string;
    direction: 'RISE' | 'FALL' | 'NO_ENTRY';
    confidencePct: number;
    reason: string;
  } | null;
  testHistory: StrategyHunterRunSummary[];
  learningEvents: StrategyHunterContinuousEvent[];
}

export type ExnessAssetClass = 'forex' | 'metals' | 'crypto' | 'indices' | 'energies';

export interface ExnessMarketSpec {
  symbol: string;
  name: string;
  assetClass: ExnessAssetClass;
  pipSize: number;
  minLot: number;
  maxLot: number;
  leverage: number;
  available: boolean;
}

export type ExnessProviderMode = 'disconnected' | 'metaapi' | 'mt5_bridge';

export interface ExnessMarketQuote {
  symbol: string;
  assetClass: ExnessAssetClass;
  price: number | null;
  changePct: number | null;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidencePct: number;
  trend: 'alta' | 'baixa' | 'lateral';
  rsi14: number | null;
  reason: string;
  sourceName: string;
  live: boolean;
  updatedAt: string;
}

export interface ExnessOperation {
  id: string;
  ticketId: string;
  symbol: string;
  assetClass: ExnessAssetClass;
  type: 'BUY' | 'SELL';
  lotSize: number;
  openPrice: number;
  closePrice?: number;
  sl: number;
  tp: number;
  pnl: number;
  result: 'open' | 'win' | 'loss' | 'cancelled';
  confidencePct: number;
  strategyName: string;
  executedAt: string;
  settledAt?: string;
}

export interface ExnessChatMessage {
  id: string;
  sender: 'user' | 'loxus';
  text: string;
  timestamp: string;
  actionTaken?: string;
  modelId?: string;
}

export interface ExnessGoalTarget {
  id: string;
  startBalance: number;
  targetBalance: number;
  currentBalance: number;
  progressPct: number;
  riskMode: 'aggressive' | 'moderate' | 'safe';
  active: boolean;
  tradesExecuted: number;
  description: string;
}

export interface ExnessRuntimeState {
  connected: boolean;
  providerMode: ExnessProviderMode;
  hasCredentials: boolean;
  accountId: string;
  server: string;
  accountType: 'demo' | 'live';
  balance: number;
  equity: number;
  currency: string;
  targetWinRatePct: number;
  cooldownSeconds: number;
  baseLotSize: number;
  customGoal: ExnessGoalTarget | null;
  recoveryEnabled: boolean;
  maxSimultaneousMarkets: number;
  autoRunning: boolean;
  selectedAssetClasses: ExnessAssetClass[];
  activeSymbols: string[];
  marketQuotes: ExnessMarketQuote[];
  openPositions: ExnessOperation[];
  history: ExnessOperation[];
  chatMessages: ExnessChatMessage[];
  aiConfigured: boolean;
  aiModelId: string | null;
  aiModelError: string | null;
  statusMessage: string;
  lastError: string | null;
  lastOptimizedAt: string | null;
}

export type PhantomLabMethod = 'search' | 'create';
export type PhantomStrategyStatus = 'aprovada' | 'reprovada' | 'validando_demo' | 'suspensa';
export type PhantomContinuousStatus = 'idle' | 'running' | 'paused' | 'stopped' | 'emergency_stopped';

export type PhantomPaRule =
  | 'ema_pullback'
  | 'break_retest'
  | 'engulf_trend'
  | 'sr_rejection'
  | 'squeeze_impulse'
  | 'triple_confluence'
  | 'bb_rsi_rev'
  | 'false_breakout'
  | 'exhaustion_snap';

export interface PhantomStrategyGenome {
  emaFast: number;
  emaMid: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiBuyMax: number;
  rsiSellMin: number;
  adxMin: number;
  atrMinPct: number;
  atrMaxPct: number;
  bbPeriod: number;
  bbMult: number;
  bbFilter: 'off' | 'trend_band' | 'pullback' | 'breakout';
  macdPreset: 'fast' | 'std';
  paRule: PhantomPaRule;
  timeframe: Timeframe;
  horizonCandles: number;
  strictBodyPct?: number;
  maxOppWickPct?: number;
  requireEmaSlope?: boolean;
  targetPairs?: string[];
  contractMode?: 'multiplier' | 'binary_close';
  multiplier?: number;
  takeProfitPct?: number;
  stopLossPct?: number;
  maxHoldCandles?: number;
  rsiExtremePeriod?: number;
}

export interface PhantomStageMetrics {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  expectancy: number;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  passed: boolean;
  summary: string;
}

export interface PhantomStrategyRecord {
  id: string;
  userId: string;
  strategyKey: string;
  name: string;
  version: number;
  parentStrategyId: string;
  method: PhantomLabMethod;
  status: PhantomStrategyStatus;
  rejectionReason: string;
  winRatePct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  netPnl: number;
  expectancy: number;
  maxDrawdownPct: number;
  minSampleRequired: number;
  rulesSummary: string;
  indicatorsUsed: string;
  timeframe: Timeframe;
  recommendedPairs: string;
  genome: PhantomStrategyGenome;
  backtestMetrics: PhantomStageMetrics;
  demoMetrics: PhantomStageMetrics;
  realMetrics: PhantomStageMetrics;
  createdIso: string;
  updatedIso: string;
  createdAt?: unknown;
}

export interface PhantomOperationRecord {
  id: string;
  userId: string;
  idempotencyKey: string;
  strategyId: string;
  strategyName: string;
  strategyVersion: number;
  accountMode: 'demo' | 'real';
  stage: 'demo_validation' | 'continuous_demo' | 'continuous_real';
  pair: string;
  timeframe: Timeframe;
  direction: 'BUY' | 'SELL';
  contractType: string;
  stake: number;
  payout: number;
  entryPrice: number;
  exitPrice: number;
  result: 'pending' | 'win' | 'loss' | 'rejected' | 'cancelled';
  pnl: number;
  orderStatus: 'confirmed' | 'settled' | 'rejected' | 'blocked';
  brokerOrderId: string;
  decisionReason: string;
  executedAt: string;
  settledAt: string;
  createdAt?: unknown;
}

export interface PhantomRiskConfig {
  riskPerTradeUsd: number;
  dailyLossLimitUsd: number;
  maxDrawdownPct: number;
  maxConcurrentOps: number;
  maxExposureUsd: number;
  consecutiveLossLimit: number;
  monitoringWindowTrades: number;
  minBacktestSample: number;
  minDemoSample: number;
  timeframe: Timeframe;
  durationMinutes: number;
  accountMode: 'demo' | 'real';
  realAccountAuthorized: boolean;
  automationAuthorized: boolean;
}

export interface PhantomAdaptiveEvent {
  id: string;
  timestamp: string;
  strategyId: string;
  strategyName: string;
  fromVersion: number;
  toVersion: number;
  trigger: 'loss_analysis' | 'win_rate_drop' | 'regime_change' | 'manual_evolve';
  diagnosis: string;
  actionTaken: string;
}

export interface PhantomPairQuote {
  symbol: string;
  displayName: string;
  pip: number;
  price: number | null;
  changePct: number | null;
  trend: 'alta' | 'baixa' | 'lateral';
  adx14: number | null;
  rsi14: number | null;
  atrPct: number | null;
  volatilityLabel: 'baixa' | 'moderada' | 'alta';
  contractSupport: 'CALL_PUT' | 'MULT' | 'NONE';
  signal: 'BUY' | 'SELL' | 'NO_ENTRY';
  signalReason: string;
  candlesCount: number;
  lastEpoch: number | null;
}

export interface PhantomSessionState {
  labMethod: PhantomLabMethod | null;
  labRunning: boolean;
  labStatusMessage: string;
  labLastRunAt: string | null;
  demoValidationRunning: boolean;
  demoValidationStrategyId: string | null;
  continuousStatus: PhantomContinuousStatus;
  continuousStatusMessage: string;
  selectedStrategyId: string | null;
  selectedPair: string;
  wsConnected: boolean;
  feedLive: boolean;
  derivAccountConnected: boolean;
  derivAccountMode: 'demo' | 'real' | 'unavailable';
  derivBalance: number;
  derivCurrency: string;
  dailyPnlUsd: number;
  peakBalanceUsd: number;
  currentDrawdownPct: number;
  consecutiveLosses: number;
  openContractsCount: number;
  riskConfig: PhantomRiskConfig;
  pairs: PhantomPairQuote[];
  candles: Candle[];
  strategies: PhantomStrategyRecord[];
  openOperations: PhantomOperationRecord[];
  operations: PhantomOperationRecord[];
  adaptiveEvents: PhantomAdaptiveEvent[];
}

export type PerformanceModuleId =
  | 'risefall'
  | 'phantom'
  | 'vision'
  | 'terminal'
  | 'exness';

export type PerformanceValidationStatus =
  | 'validated_90_plus'
  | 'promising_needs_sample'
  | 'improving'
  | 'below_target'
  | 'insufficient_data';

export interface PerformanceModuleMetrics {
  moduleId: PerformanceModuleId;
  moduleName: string;
  targetMinPct: number;
  targetMaxPct: number;
  configuredFilterPct: number;
  breakEvenPct: number;
  wins: number;
  losses: number;
  totalTrades: number;
  minSampleRequired: number;
  winRatePct: number;
  wilsonLower95Pct: number;
  pValueVsBreakEven: number;
  statisticallyValidated: boolean;
  status: PerformanceValidationStatus;
  statusLabel: string;
  netPnl: number;
  gapToTargetPct: number;
  failureDiagnosis: string[];
  recommendedActions: string[];
  dataSourceNote: string;
}

export interface PerformanceCycleRecord {
  id: string;
  moduleId: PerformanceModuleId;
  moduleName: string;
  timestamp: string;
  beforeWinRatePct: number;
  afterWinRatePct: number;
  wilsonLower95Pct: number;
  sampleSize: number;
  statisticallyApproved: boolean;
  diagnosis: string;
  actionTaken: string;
}

export interface PerformanceOverviewResponse {
  targetMinPct: number;
  targetMaxPct: number;
  minSampleRequired: number;
  autoCycleEnabled: boolean;
  autoCycleIntervalMinutes: number;
  lastGlobalCycleAt: string | null;
  modules: PerformanceModuleMetrics[];
  cycleHistory: PerformanceCycleRecord[];
  overallSummary: {
    validatedCount: number;
    totalModules: number;
    averageConfiguredFilterPct: number;
    totalClosedTrades: number;
    note: string;
  };
}

export type AgentLoxusActionType =
  | 'CALL'
  | 'PUT'
  | 'EXPLORE_CHART'
  | 'CLOSE_POPUPS'
  | 'START_CONTINUOUS'
  | 'STOP_CONTINUOUS'
  | 'START_CAPTURE'
  | 'PAUSE_CAPTURE';

export interface AgentLoxusPendingAction {
  id: string;
  type: AgentLoxusActionType;
  label: string;
  coordinatesLabel: string;
  status: 'awaiting_confirmation' | 'confirmed' | 'cancelled' | 'executed' | 'failed';
  detail?: string;
}

export interface AgentLoxusMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  createdAt: string;
  imagePreviewUrl?: string;
  usedLiveFrame?: boolean;
  pendingAction?: AgentLoxusPendingAction;
}

export interface AgentLoxusStatusResponse {
  mode: 'standby';
  aiConfigured: boolean;
  model: string;
  asset: string;
  timeframe: string;
  visionStatus: VisionCaptureStatus;
  bridgeConnected: boolean;
  hasLastFrame: boolean;
  lastFrameAt: string | null;
  lastSignal: {
    signal: string;
    confidenceScore: number;
    entryTimingMessage?: string;
  } | null;
  coordinates: {
    callPct: string;
    putPct: string;
    callSelector: string;
    putSelector: string;
  };
}
