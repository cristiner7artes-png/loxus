import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  Timeframe,
  TradeOperation,
  VisionAdaptiveParams,
  VisionAnalysisSnapshot,
  VisionBridgeCommand,
  VisionCalibration,
  VisionCaptureStatus,
  VisionCvExtractionResult,
  VisionEvolutionRecord,
  VisionExecutionConfig,
  VisionExecutionLogEntry,
  VisionPlatformSource,
  VisionSelfImprovementState,
  VisionSessionState,
  VisionStrategyId,
} from '../../src/types/loxus.ts';
import {
  executeDerivOrder,
  getStoredDerivCredential,
  mapAssetToDerivSymbol,
  watchDerivContractSettlement,
} from './derivAdapter.ts';
import {
  broadcastToUser,
  buildSnapshotFromSession,
  getOrCreateSession,
  syncSessionConnection,
} from './executionEngine.ts';
import {
  fetchRealMarketCandles,
  isOtcOrBrokerCompositeAsset,
  normalizeUniversalAssetSymbol,
} from './marketDataService.ts';
import { computeSessionMetrics, evaluateRiskLimits } from './riskManager.ts';
import {
  analyzeVisionCandles,
  buildUnavailableVisionSnapshot,
  createDefaultVisionAdaptiveParams,
  VISION_STRATEGY_LABELS,
} from './visionAnalysisEngine.ts';
import {
  buildVisionLossDiagnostics,
  calcWilsonLower95Pct,
  diagnoseVisionLossReason,
  runVisionSelfImprovementSearch,
  type VisionOptimizationResult,
} from './visionBacktestEngine.ts';
import { extractCandlesFromPngFrame } from './visionCvEngine.ts';

interface VisionExecutionRuntime {
  bridgeToken: string;
  config: VisionExecutionConfig;
  tradesDispatchedToday: number;
  consecutiveLosses: number;
  lastDispatchedAtMs: number;
  lastDispatchedKey: string;
  lastDispatchedFrameHash: string;
  lastLossAtMs: number;
  lossLimitResetAtMs: number;
  bridgeLastSeenAtMs: number;
  pausedReason: string | null;
  pendingCommand: VisionBridgeCommand | null;
  pendingCommandServerExpiresAtMs: number;
  clientClockOffsetMs: number;
  logs: VisionExecutionLogEntry[];
  derivInFlight: boolean;
  lastAutoTradeStatus:
    | 'none'
    | 'dispatched'
    | 'cooldown'
    | 'disabled'
    | 'paused'
    | 'blocked_confirmation'
    | 'blocked_risk'
    | 'pending_cmd';
  lastAutoTradeReason: string | null;
  selfImprovement: VisionSelfImprovementState;
  tradesSincePromotion: number;
  winsSincePromotion: number;
  learningOutcomes: PersistedVisionOutcome[];
  autoOptimizeInFlight: boolean;
  lastAutoOptimizeAtMs: number;
  pendingOutcomeTrackers: PendingVisionOutcomeTracker[];
  outcomeCheckInFlight: boolean;
}

interface PersistedVisionOutcome {
  id: string;
  timestamp: string;
  asset: string;
  direction: 'CALL' | 'PUT';
  outcome: 'win' | 'loss';
  strategyId?: VisionStrategyId;
  patterns?: string[];
  lossReason?: string;
}

interface PersistedVisionLearningRecord {
  selfImprovement: VisionSelfImprovementState;
  tradesSincePromotion: number;
  winsSincePromotion: number;
  learningOutcomes: PersistedVisionOutcome[];
}

interface PendingVisionOutcomeTracker {
  logId: string;
  asset: string;
  timeframe: Timeframe;
  direction: 'CALL' | 'PUT';
  entryPrice: number | null;
  entryPriceSource: string;
  entryTimeMs: number;
  expiresAtMs: number;
  awaitingEntryFetch: boolean;
}

const visionSessions = new Map<string, VisionSessionState>();
const visionExecutionRuntimes = new Map<string, VisionExecutionRuntime>();
const lastCapturedFramesByUser = new Map<string, { dataUrl: string; capturedAt: string }>();

export function getLastVisionFrameImage(
  userId: string
): { dataUrl: string; capturedAt: string } | null {
  return lastCapturedFramesByUser.get(userId) ?? null;
}

const VISION_DATA_DIR = path.resolve(process.cwd(), '.loxus_data');
try {
  fs.mkdirSync(VISION_DATA_DIR, { recursive: true, mode: 0o700 });
} catch {
  // fallback handled on individual file writes
}
const BRIDGE_SECRET_PATH = path.join(VISION_DATA_DIR, 'loxus_vision_bridge_secret_v1.key');
const BRIDGE_ROTATIONS_PATH = path.join(VISION_DATA_DIR, 'loxus_vision_bridge_rotations_v1.json');
const VISION_LEARNING_PATH = path.join(VISION_DATA_DIR, 'loxus_vision_learning_v1.json');
const VISION_EXEC_CONFIG_PATH = path.join(VISION_DATA_DIR, 'loxus_vision_exec_v1.json');
let cachedBridgeSecret: string | null = null;
let cachedBridgeRotations: Record<string, number> | null = null;
let cachedLearningStore: Record<string, PersistedVisionLearningRecord> | null = null;
let cachedExecConfigStore: Record<string, VisionExecutionConfig> | null = null;

function loadExecConfigStore(): Record<string, VisionExecutionConfig> {
  if (cachedExecConfigStore) return cachedExecConfigStore;
  try {
    const raw = fs.readFileSync(VISION_EXEC_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      cachedExecConfigStore = parsed as Record<string, VisionExecutionConfig>;
      return cachedExecConfigStore;
    }
  } catch {
    // initialize fresh store
  }
  cachedExecConfigStore = {};
  return cachedExecConfigStore;
}

function saveExecConfigState(userId: string, config: VisionExecutionConfig) {
  try {
    const store = loadExecConfigStore();
    store[userId] = { ...config };
    const tmpPath = `${VISION_EXEC_CONFIG_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store), { mode: 0o600 });
    fs.renameSync(tmpPath, VISION_EXEC_CONFIG_PATH);
  } catch {
    // non-fatal if filesystem is read-only
  }
}

function loadLearningStore(): Record<string, PersistedVisionLearningRecord> {
  if (cachedLearningStore) return cachedLearningStore;
  try {
    const raw = fs.readFileSync(VISION_LEARNING_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      cachedLearningStore = parsed as Record<string, PersistedVisionLearningRecord>;
      return cachedLearningStore;
    }
  } catch {
    // initialize fresh store
  }
  cachedLearningStore = {};
  return cachedLearningStore;
}

function saveLearningState(userId: string, rt: VisionExecutionRuntime) {
  try {
    const store = loadLearningStore();
    store[userId] = {
      selfImprovement: {
        ...rt.selfImprovement,
        activeParams: {
          ...rt.selfImprovement.activeParams,
          disabledStrategies: [...rt.selfImprovement.activeParams.disabledStrategies],
          disabledPatterns: [...rt.selfImprovement.activeParams.disabledPatterns],
          disabledAssets: [...rt.selfImprovement.activeParams.disabledAssets],
        },
        previousParams: rt.selfImprovement.previousParams
          ? {
              ...rt.selfImprovement.previousParams,
              disabledStrategies: [...rt.selfImprovement.previousParams.disabledStrategies],
              disabledPatterns: [...rt.selfImprovement.previousParams.disabledPatterns],
              disabledAssets: [...rt.selfImprovement.previousParams.disabledAssets],
            }
          : null,
        disabledStrategies: [...rt.selfImprovement.disabledStrategies],
        lossDiagnostics: [...rt.selfImprovement.lossDiagnostics],
        losingPatternsDetected: [...rt.selfImprovement.losingPatternsDetected],
        evolutionHistory: [...rt.selfImprovement.evolutionHistory],
      },
      tradesSincePromotion: rt.tradesSincePromotion,
      winsSincePromotion: rt.winsSincePromotion,
      learningOutcomes: rt.learningOutcomes.slice(0, 500),
    };
    const tmpPath = `${VISION_LEARNING_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store), { mode: 0o600 });
    fs.renameSync(tmpPath, VISION_LEARNING_PATH);
  } catch {
    // non-fatal if filesystem is read-only
  }
}

function getBridgeSecret(): string {
  if (cachedBridgeSecret) return cachedBridgeSecret;
  const envSecret = process.env.LOXUS_BRIDGE_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    cachedBridgeSecret = envSecret;
    return cachedBridgeSecret;
  }
  try {
    const existing = fs.readFileSync(BRIDGE_SECRET_PATH, 'utf8').trim();
    if (existing.length >= 32) {
      cachedBridgeSecret = existing;
      return existing;
    }
  } catch {
    // create below
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(BRIDGE_SECRET_PATH, fresh, { mode: 0o600 });
  } catch {
    // fallback to in-memory
  }
  cachedBridgeSecret = fresh;
  return fresh;
}

function loadBridgeRotations(): Record<string, number> {
  if (cachedBridgeRotations) return cachedBridgeRotations;
  try {
    const raw = fs.readFileSync(BRIDGE_ROTATIONS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      cachedBridgeRotations = parsed as Record<string, number>;
      return cachedBridgeRotations;
    }
  } catch {
    // initialize empty
  }
  cachedBridgeRotations = {};
  return cachedBridgeRotations;
}

function getUserBridgeRotation(userId: string): number {
  const rots = loadBridgeRotations();
  return typeof rots[userId] === 'number' && rots[userId] >= 1 ? rots[userId] : 1;
}

function bumpUserBridgeRotation(userId: string): number {
  const rots = loadBridgeRotations();
  const next = getUserBridgeRotation(userId) + 1;
  rots[userId] = next;
  try {
    fs.writeFileSync(BRIDGE_ROTATIONS_PATH, JSON.stringify(rots), { mode: 0o600 });
  } catch {
    // non-fatal
  }
  return next;
}

function issueSignedBridgeToken(userId: string, rot = getUserBridgeRotation(userId)): string {
  const uidB64 = Buffer.from(userId, 'utf8').toString('base64url');
  const payload = `${uidB64}.${rot}`;
  const sig = crypto.createHmac('sha256', getBridgeSecret()).update(payload).digest('hex').slice(0, 24);
  return `lv1.${payload}.${sig}`;
}

export function buildDefaultVisionExecutionConfig(): VisionExecutionConfig {
  return {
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
}

function createDefaultSelfImprovementState(): VisionSelfImprovementState {
  const activeParams = createDefaultVisionAdaptiveParams();
  return {
    activeParams,
    previousParams: null,
    baselineOosWinRatePct: null,
    lastOptimizedAt: null,
    demoTradesCount: 0,
    demoWins: 0,
    demoLosses: 0,
    demoWinRatePct: null,
    wilsonLower95Pct: 0,
    lossDiagnostics: [],
    losingPatternsDetected: [],
    disabledStrategies: [],
    evolutionHistory: [],
    statusNote:
      'Aguardando operações finalizadas (DEMO/Real) ou teste de validação fora da amostra (OOS) para ajustar parâmetros.',
  };
}

function getOrCreateExecutionRuntime(userId: string): VisionExecutionRuntime {
  const existing = visionExecutionRuntimes.get(userId);
  if (existing) return existing;

  const saved = loadLearningStore()[userId];
  const defaultSi = createDefaultSelfImprovementState();
  const hydratedSi: VisionSelfImprovementState =
    saved?.selfImprovement && saved.selfImprovement.activeParams
      ? {
          ...defaultSi,
          ...saved.selfImprovement,
          activeParams: {
            ...defaultSi.activeParams,
            ...saved.selfImprovement.activeParams,
            minClustersAgreed: 3,
            disabledStrategies: Array.isArray(saved.selfImprovement.activeParams.disabledStrategies)
              ? [...saved.selfImprovement.activeParams.disabledStrategies]
              : [],
            disabledPatterns: Array.isArray(saved.selfImprovement.activeParams.disabledPatterns)
              ? [...saved.selfImprovement.activeParams.disabledPatterns]
              : [],
            disabledAssets: Array.isArray(saved.selfImprovement.activeParams.disabledAssets)
              ? [...saved.selfImprovement.activeParams.disabledAssets]
              : [],
          },
          previousParams: saved.selfImprovement.previousParams
            ? {
                ...defaultSi.activeParams,
                ...saved.selfImprovement.previousParams,
                disabledStrategies: Array.isArray(
                  saved.selfImprovement.previousParams.disabledStrategies
                )
                  ? [...saved.selfImprovement.previousParams.disabledStrategies]
                  : [],
                disabledPatterns: Array.isArray(
                  saved.selfImprovement.previousParams.disabledPatterns
                )
                  ? [...saved.selfImprovement.previousParams.disabledPatterns]
                  : [],
                disabledAssets: Array.isArray(saved.selfImprovement.previousParams.disabledAssets)
                  ? [...saved.selfImprovement.previousParams.disabledAssets]
                  : [],
              }
            : null,
          disabledStrategies: Array.isArray(saved.selfImprovement.disabledStrategies)
            ? [...saved.selfImprovement.disabledStrategies]
            : [],
          lossDiagnostics: Array.isArray(saved.selfImprovement.lossDiagnostics)
            ? [...saved.selfImprovement.lossDiagnostics]
            : [],
          losingPatternsDetected: Array.isArray(saved.selfImprovement.losingPatternsDetected)
            ? [...saved.selfImprovement.losingPatternsDetected]
            : [],
          evolutionHistory: Array.isArray(saved.selfImprovement.evolutionHistory)
            ? [...saved.selfImprovement.evolutionHistory]
            : [],
        }
      : defaultSi;

  const savedExec = loadExecConfigStore()[userId];
  const defaultExec = buildDefaultVisionExecutionConfig();
  const hydratedExec: VisionExecutionConfig =
    savedExec && typeof savedExec === 'object'
      ? {
          ...defaultExec,
          ...savedExec,
          minConfirmation:
            savedExec.minConfirmation === 'forte' ? 'forte' : 'moderada',
          minConfidencePct:
            typeof savedExec.minConfidencePct === 'number' &&
            Number.isFinite(savedExec.minConfidencePct)
              ? Math.max(0, Math.min(100, Math.round(savedExec.minConfidencePct)))
              : defaultExec.minConfidencePct,
        }
      : defaultExec;

  const created: VisionExecutionRuntime = {
    bridgeToken: issueSignedBridgeToken(userId),
    config: hydratedExec,
    tradesDispatchedToday: 0,
    consecutiveLosses: 0,
    lastDispatchedAtMs: 0,
    lastDispatchedKey: '',
    lastDispatchedFrameHash: '',
    lastLossAtMs: 0,
    lossLimitResetAtMs: 0,
    bridgeLastSeenAtMs: 0,
    pausedReason: null,
    pendingCommand: null,
    pendingCommandServerExpiresAtMs: 0,
    clientClockOffsetMs: 0,
    logs: [],
    derivInFlight: false,
    lastAutoTradeStatus: 'none',
    lastAutoTradeReason: null,
    selfImprovement: hydratedSi,
    tradesSincePromotion:
      typeof saved?.tradesSincePromotion === 'number' ? saved.tradesSincePromotion : 0,
    winsSincePromotion:
      typeof saved?.winsSincePromotion === 'number' ? saved.winsSincePromotion : 0,
    learningOutcomes: Array.isArray(saved?.learningOutcomes) ? [...saved.learningOutcomes] : [],
    autoOptimizeInFlight: false,
    lastAutoOptimizeAtMs: 0,
    pendingOutcomeTrackers: [],
    outcomeCheckInFlight: false,
  };
  visionExecutionRuntimes.set(userId, created);
  return created;
}

function appendEvolutionRecord(rt: VisionExecutionRuntime, rec: VisionEvolutionRecord) {
  rt.selfImprovement.evolutionHistory = [rec, ...rt.selfImprovement.evolutionHistory].slice(0, 30);
}

function recalcConsecutiveLosses(rt: VisionExecutionRuntime) {
  let streak = 0;
  for (const l of rt.logs) {
    if (
      l.isTest ||
      l.direction === 'CTRL' ||
      l.status === 'blocked_risk' ||
      l.status === 'failed' ||
      l.status === 'expired'
    ) {
      continue;
    }
    if (l.outcome === 'loss') streak += 1;
    else if (l.outcome === 'win') break;
  }
  rt.consecutiveLosses = streak;
}

function countSessionLosses(rt: VisionExecutionRuntime): number {
  const since = rt.lossLimitResetAtMs || 0;
  let total = 0;
  for (const l of rt.logs) {
    if (
      l.isTest ||
      l.direction === 'CTRL' ||
      l.status === 'blocked_risk' ||
      l.status === 'failed' ||
      l.status === 'expired'
    ) {
      continue;
    }
    if (l.outcome === 'loss') {
      const ts = Date.parse(l.timestamp);
      if (!Number.isFinite(ts) || ts >= since) total += 1;
    }
  }
  return total;
}

function applyLossLimitPauseIfReached(rt: VisionExecutionRuntime, userId: string): boolean {
  recalcConsecutiveLosses(rt);
  const limit = rt.config.maxConsecutiveLosses;
  if (limit <= 0) return false;
  const totalLosses = countSessionLosses(rt);
  if (rt.consecutiveLosses >= limit || totalLosses >= limit) {
    rt.config.enabled = false;
    rt.pausedReason =
      rt.consecutiveLosses >= limit
        ? `Auto-execução pausada por proteção: ${rt.consecutiveLosses} derrotas consecutivas.`
        : `Auto-execução pausada por proteção: teto de ${totalLosses} losses na sessão atingido.`;
    saveExecConfigState(userId, rt.config);
    return true;
  }
  return false;
}

function formatPriceBrief(price: number): string {
  return price < 10 ? price.toFixed(5) : price.toFixed(2);
}

export async function checkPendingVisionOutcomes(userId: string): Promise<boolean> {
  const rt = getOrCreateExecutionRuntime(userId);
  if (rt.outcomeCheckInFlight || rt.pendingOutcomeTrackers.length === 0) return false;
  const now = Date.now();
  const due = rt.pendingOutcomeTrackers.filter(
    (t) => !t.awaitingEntryFetch && now >= t.expiresAtMs
  );
  if (due.length === 0) return false;

  rt.outcomeCheckInFlight = true;
  let changed = false;
  try {
    for (const tracker of due) {
      const log = rt.logs.find((l) => l.id === tracker.logId);
      // Drop tracker if trade failed, expired, or was already settled manually/automatically
      if (
        !log ||
        log.outcome !== 'pending' ||
        log.status === 'failed' ||
        log.status === 'expired' ||
        log.status === 'blocked_risk'
      ) {
        rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
          (t) => t.logId !== tracker.logId
        );
        continue;
      }

      if (log.status !== 'executed') {
        // Wait up to 15s grace for bridge click ACK; otherwise drop
        if (now > tracker.expiresAtMs + 15000) {
          rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
            (t) => t.logId !== tracker.logId
          );
        }
        continue;
      }

      if (tracker.entryPrice === null || !Number.isFinite(tracker.entryPrice)) {
        log.detail =
          'Ativo visual/OTC sem preço real externo — confirme WIN/LOSS pelo resultado exibido na corretora.';
        rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
          (t) => t.logId !== tracker.logId
        );
        changed = true;
        continue;
      }

      try {
        const market = await fetchRealMarketCandles(tracker.asset, tracker.timeframe, true);
        const exitPrice =
          market.live && market.candles.length > 0
            ? market.candles[market.candles.length - 1].close
            : null;
        if (exitPrice === null || !Number.isFinite(exitPrice)) {
          if (now > tracker.expiresAtMs + 60000) {
            log.detail =
              'Não foi possível obter cotação real na expiração — confirme WIN/LOSS manualmente.';
            rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
              (t) => t.logId !== tracker.logId
            );
            changed = true;
          }
          continue;
        }

        rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
          (t) => t.logId !== tracker.logId
        );

        if (exitPrice === tracker.entryPrice) {
          log.detail = `Empate técnico na expiração (${formatPriceBrief(tracker.entryPrice)} → ${formatPriceBrief(exitPrice)}) — confirme manualmente se houve reembolso.`;
          changed = true;
          continue;
        }

        const outcome: 'win' | 'loss' =
          tracker.direction === 'CALL'
            ? exitPrice > tracker.entryPrice
              ? 'win'
              : 'loss'
            : exitPrice < tracker.entryPrice
              ? 'win'
              : 'loss';

        log.outcome = outcome;
        log.detail = `${outcome === 'win' ? 'WIN' : 'LOSS'} reconhecido automaticamente (${tracker.direction}: ${formatPriceBrief(tracker.entryPrice)} → ${formatPriceBrief(exitPrice)} · ${market.sourceName}).`;
        if (outcome === 'loss') {
          rt.lastLossAtMs = Date.now();
        }
        recordVisionOutcomeForLearning(rt, log, outcome, userId);
        applyLossLimitPauseIfReached(rt, userId);
        changed = true;
      } catch {
        // retry on next cycle within 60s window
        if (now > tracker.expiresAtMs + 60000) {
          rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
            (t) => t.logId !== tracker.logId
          );
        }
      }
    }
  } finally {
    rt.outcomeCheckInFlight = false;
  }

  if (changed) {
    const session = getOrCreateVisionSession(userId);
    syncExecutionIntoSession(userId, session);
    broadcastToUser(userId, 'vision:status', { session });
  }
  return changed;
}

function cloneAdaptiveParams(p: VisionAdaptiveParams): VisionAdaptiveParams {
  return {
    ...p,
    disabledStrategies: [...p.disabledStrategies],
    disabledPatterns: [...p.disabledPatterns],
    disabledAssets: [...p.disabledAssets],
  };
}

function triggerPostLossAutoOptimization(userId: string, lossLog: VisionExecutionLogEntry) {
  const rt = getOrCreateExecutionRuntime(userId);
  const now = Date.now();
  if (rt.autoOptimizeInFlight) return;
  if (rt.lastAutoOptimizeAtMs > 0 && now - rt.lastAutoOptimizeAtMs < 10_000) return;

  const session = getOrCreateVisionSession(userId);
  rt.autoOptimizeInFlight = true;
  rt.lastAutoOptimizeAtMs = now;

  void runVisionAutoOptimization({
    userId,
    asset: lossLog.asset || session.calibration.asset,
    timeframe: session.calibration.timeframe,
    recentLossContext: {
      lossReason: lossLog.lossReason,
      opposingWickPct: lossLog.opposingWickPct,
      adx14: lossLog.adx14,
      bbZ: lossLog.bbZ,
      strategyId: lossLog.strategyId,
      patterns: lossLog.patterns,
    },
  })
    .catch(() => {
      // keep Stage A real adjustment safely if live candle feed is temporarily unreachable
    })
    .finally(() => {
      rt.autoOptimizeInFlight = false;
    });
}

export function recordVisionOutcomeForLearning(
  rt: VisionExecutionRuntime,
  log: VisionExecutionLogEntry,
  outcome: 'win' | 'loss',
  userId?: string
) {
  if (
    log.isTest ||
    log.direction === 'CTRL' ||
    log.status === 'blocked_risk' ||
    log.status === 'failed' ||
    log.status === 'expired'
  ) {
    return;
  }

  const existingRecord = rt.learningOutcomes.find((o) => o.id === log.id);
  if (existingRecord && existingRecord.outcome === outcome) {
    // Already learned this exact settled outcome — avoid double-adjusting
    return;
  }

  if (outcome === 'loss') {
    log.lossReason = diagnoseVisionLossReason({
      opposingWickPct: log.opposingWickPct,
      adx14: log.adx14,
      bbZ: log.bbZ,
      volatilityLabel: log.marketRegime,
      rsi14: log.rsi14,
      signal: log.direction,
      conflictsCount: log.conflictsCount,
      strategyId: log.strategyId,
    });
  } else {
    log.lossReason = undefined;
  }

  const outcomeEntry: PersistedVisionOutcome = {
    id: log.id,
    timestamp: log.timestamp,
    asset: log.asset,
    direction: log.direction,
    outcome,
    strategyId: log.strategyId,
    patterns: log.patterns ? [...log.patterns] : [],
    lossReason: log.lossReason,
  };
  if (existingRecord) {
    Object.assign(existingRecord, outcomeEntry);
  } else {
    rt.learningOutcomes = [outcomeEntry, ...rt.learningOutcomes].slice(0, 500);
  }

  // Merge finalized runtime outcomes with persisted outcomes cleanly by id
  const finalized = rt.learningOutcomes;
  const wins = finalized.filter((l) => l.outcome === 'win').length;
  const losses = finalized.length - wins;
  const winRatePct =
    finalized.length > 0 ? Number(((wins / finalized.length) * 100).toFixed(1)) : null;

  rt.selfImprovement.demoTradesCount = finalized.length;
  rt.selfImprovement.demoWins = wins;
  rt.selfImprovement.demoLosses = losses;
  rt.selfImprovement.demoWinRatePct = winRatePct;
  rt.selfImprovement.wilsonLower95Pct = calcWilsonLower95Pct(wins, finalized.length);

  const lossReasons = finalized
    .filter((l) => l.outcome === 'loss' && l.lossReason)
    .map((l) => l.lossReason!);
  rt.selfImprovement.lossDiagnostics = buildVisionLossDiagnostics(lossReasons);

  // Evaluate rollback guard against trades executed AFTER the previous promotion
  let didRollback = false;
  if (rt.selfImprovement.previousParams) {
    rt.tradesSincePromotion += 1;
    if (outcome === 'win') rt.winsSincePromotion += 1;
    if (rt.tradesSincePromotion >= 4 && rt.winsSincePromotion / rt.tradesSincePromotion < 0.5) {
      const rollbackRate = Number(
        ((rt.winsSincePromotion / rt.tradesSincePromotion) * 100).toFixed(1)
      );
      const prev = cloneAdaptiveParams(rt.selfImprovement.previousParams);
      rt.selfImprovement.activeParams = prev;
      rt.selfImprovement.disabledStrategies = [...prev.disabledStrategies];
      rt.selfImprovement.previousParams = null;
      rt.tradesSincePromotion = 0;
      rt.winsSincePromotion = 0;
      didRollback = true;
      const reason = `Rollback automático: ajuste anterior caiu para ${rollbackRate}% nas últimas 4 ops. Restaurada configuração anterior.`;
      rt.selfImprovement.statusNote = reason;
      appendEvolutionRecord(rt, {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        action: 'rolled_back',
        reason,
        beforeWinRatePct: rt.selfImprovement.baselineOosWinRatePct,
        afterWinRatePct: rollbackRate,
        beforeTrades: 4,
        afterTrades: 4,
        oosWinRatePct: rollbackRate,
        paramsSnapshot: cloneAdaptiveParams(rt.selfImprovement.activeParams),
        lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
      });
    }
  }

  // Detect losing patterns & strategies from real finalized outcomes
  const patMap = new Map<string, { wins: number; total: number }>();
  const stratMap = new Map<VisionStrategyId, { wins: number; total: number }>();
  for (const l of finalized) {
    if (l.strategyId && l.strategyId !== 'none') {
      const s = stratMap.get(l.strategyId) || { wins: 0, total: 0 };
      s.total += 1;
      if (l.outcome === 'win') s.wins += 1;
      stratMap.set(l.strategyId, s);
    }
    for (const p of l.patterns || []) {
      const cur = patMap.get(p) || { wins: 0, total: 0 };
      cur.total += 1;
      if (l.outcome === 'win') cur.wins += 1;
      patMap.set(p, cur);
    }
  }
  rt.selfImprovement.losingPatternsDetected = Array.from(patMap.entries())
    .filter(([, v]) => v.total >= 3 && v.wins / v.total < 0.55)
    .map(([p]) => p);

  let snapshotTaken = false;
  const ensureRollbackSnapshot = () => {
    if (!snapshotTaken) {
      rt.selfImprovement.previousParams = cloneAdaptiveParams(rt.selfImprovement.activeParams);
      snapshotTaken = true;
    }
  };

  // Real pattern pruning: actually block patterns with >= 3 real trades and < 55% win rate
  for (const badPattern of rt.selfImprovement.losingPatternsDetected) {
    if (!rt.selfImprovement.activeParams.disabledPatterns.includes(badPattern)) {
      const pst = patMap.get(badPattern)!;
      const rate = Number(((pst.wins / pst.total) * 100).toFixed(1));
      ensureRollbackSnapshot();
      rt.selfImprovement.activeParams.disabledPatterns = [
        ...rt.selfImprovement.activeParams.disabledPatterns,
        badPattern,
      ];
      const reason = `Padrão "${badPattern}" bloqueado automaticamente após ${pst.wins}W/${pst.total - pst.wins}L (${rate}% < 55%).`;
      rt.selfImprovement.statusNote = reason;
      appendEvolutionRecord(rt, {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        action: 'disabled_config',
        reason,
        beforeWinRatePct: winRatePct,
        afterWinRatePct: null,
        beforeTrades: pst.total,
        afterTrades: 0,
        oosWinRatePct: null,
        paramsSnapshot: cloneAdaptiveParams(rt.selfImprovement.activeParams),
        lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
      });
    }
  }

  // Real strategy pruning: auto-disable strategies with >= 4 real trades and < 60% win rate
  for (const [stratId, st] of stratMap.entries()) {
    const rate = Number(((st.wins / st.total) * 100).toFixed(1));
    if (
      st.total >= 4 &&
      rate < 60 &&
      !rt.selfImprovement.activeParams.disabledStrategies.includes(stratId)
    ) {
      ensureRollbackSnapshot();
      rt.selfImprovement.activeParams.disabledStrategies = [
        ...rt.selfImprovement.activeParams.disabledStrategies,
        stratId,
      ];
      rt.selfImprovement.disabledStrategies = [
        ...rt.selfImprovement.activeParams.disabledStrategies,
      ];
      const label = VISION_STRATEGY_LABELS[stratId] || stratId;
      const reason = `Estratégia "${label}" desativada automaticamente após ${st.wins}W/${st.total - st.wins}L (${rate}% < 60%).`;
      rt.selfImprovement.statusNote = reason;
      appendEvolutionRecord(rt, {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        action: 'disabled_config',
        reason,
        beforeWinRatePct: winRatePct,
        afterWinRatePct: null,
        beforeTrades: st.total,
        afterTrades: 0,
        oosWinRatePct: null,
        paramsSnapshot: cloneAdaptiveParams(rt.selfImprovement.activeParams),
        lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
      });
    }
  }

  // Stage A — Immediate, measurable parameter tightening on EVERY real LOSS
  if (outcome === 'loss' && !didRollback) {
    const p = rt.selfImprovement.activeParams;
    const changes: string[] = [];

    if (
      typeof log.opposingWickPct === 'number' &&
      Number.isFinite(log.opposingWickPct) &&
      log.opposingWickPct >= 24 &&
      p.maxOpposingWickPct > 22
    ) {
      const next = Math.max(
        22,
        Math.min(p.maxOpposingWickPct - 2, Math.floor(log.opposingWickPct) - 2)
      );
      if (next < p.maxOpposingWickPct) {
        ensureRollbackSnapshot();
        changes.push(`Pavio máx. ${p.maxOpposingWickPct}% → ${next}%`);
        p.maxOpposingWickPct = next;
      }
    }

    if (
      typeof log.adx14 === 'number' &&
      Number.isFinite(log.adx14) &&
      log.adx14 < 28 &&
      p.minAdx < 28
    ) {
      const next = Math.min(28, Math.max(p.minAdx + 2, Math.ceil(log.adx14) + 1));
      if (next > p.minAdx) {
        ensureRollbackSnapshot();
        changes.push(`ADX mín. ${p.minAdx} → ${next}`);
        p.minAdx = next;
      }
    }

    if (
      typeof log.bbZ === 'number' &&
      Number.isFinite(log.bbZ) &&
      Math.abs(log.bbZ) >= 1.25 &&
      p.maxBbZ > 1.35
    ) {
      const next = Number(
        Math.max(1.35, Math.min(p.maxBbZ - 0.1, Math.abs(log.bbZ) - 0.1)).toFixed(2)
      );
      if (next < p.maxBbZ) {
        ensureRollbackSnapshot();
        changes.push(`BB Z máx. ${p.maxBbZ}σ → ${next}σ`);
        p.maxBbZ = next;
      }
    }

    // Tighten professional thresholds honestly without silently flipping user's Sniper toggle
    if (p.minAdx < 22) {
      ensureRollbackSnapshot();
      changes.push(`ADX mín. ${p.minAdx} → 22`);
      p.minAdx = 22;
    }

    if (!p.requireCleanClose) {
      ensureRollbackSnapshot();
      p.requireCleanClose = true;
      changes.push('Fechamento limpo exigido');
    }

    // If no single-indicator threshold caught this loss (or losses keep repeating), escalate precision without locking out 3-4 clusters
    const recentLosses = finalized.slice(0, 3).filter((l) => l.outcome === 'loss').length;
    if (changes.length === 0 || recentLosses >= 2) {
      if (!p.requireInstitutionalOrSr) {
        ensureRollbackSnapshot();
        changes.push('Exigir S/R ou pegada institucional aparente');
        p.requireInstitutionalOrSr = true;
      } else if (p.maxOpposingWickPct > 24) {
        ensureRollbackSnapshot();
        const nextWick = Math.max(24, p.maxOpposingWickPct - 4);
        changes.push(`Pavio máx. ${p.maxOpposingWickPct}% → ${nextWick}%`);
        p.maxOpposingWickPct = nextWick;
      }
    }

    if (changes.length > 0) {
      rt.tradesSincePromotion = 0;
      rt.winsSincePromotion = 0;
      rt.selfImprovement.lastOptimizedAt = new Date().toISOString();
      const reason = `Auto-ajuste real após LOSS (${log.lossReason || 'análise forense'}): ${changes.join(' · ')}.`;
      rt.selfImprovement.statusNote = reason;
      appendEvolutionRecord(rt, {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: rt.selfImprovement.lastOptimizedAt,
        action: 'param_adjusted',
        reason,
        beforeWinRatePct: winRatePct,
        afterWinRatePct: null,
        beforeTrades: finalized.length,
        afterTrades: 0,
        oosWinRatePct: null,
        paramsSnapshot: cloneAdaptiveParams(p),
        lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
      });
    } else if (!snapshotTaken) {
      const reason = `LOSS diagnosticado (${log.lossReason || 'ruído de mercado'}). Filtros já estão no rigor máximo seguro — mantendo proteção e revalidando fora da amostra.`;
      rt.selfImprovement.statusNote = reason;
      appendEvolutionRecord(rt, {
        id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        action: 'kept_baseline',
        reason,
        beforeWinRatePct: winRatePct,
        afterWinRatePct: winRatePct,
        beforeTrades: finalized.length,
        afterTrades: finalized.length,
        oosWinRatePct: rt.selfImprovement.baselineOosWinRatePct,
        paramsSnapshot: cloneAdaptiveParams(p),
        lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
      });
    }
  }

  if (userId) {
    saveLearningState(userId, rt);
    // Stage B — Trigger non-blocking real out-of-sample candle optimization after EVERY real LOSS
    if (outcome === 'loss') {
      triggerPostLossAutoOptimization(userId, log);
    }
  }
}

export function getVisionDemoValidationSummary(userId: string) {
  const rt = getOrCreateExecutionRuntime(userId);
  return {
    trades: rt.selfImprovement.demoTradesCount,
    wins: rt.selfImprovement.demoWins,
    losses: rt.selfImprovement.demoLosses,
    winRatePct: rt.selfImprovement.demoWinRatePct,
    wilsonLower95Pct: rt.selfImprovement.wilsonLower95Pct,
  };
}

export async function runVisionAutoOptimization(params: {
  userId: string;
  asset: string;
  timeframe: Timeframe;
  expirationCandles?: number;
  extraAssets?: string[];
  recentLossContext?: {
    lossReason?: string;
    opposingWickPct?: number;
    adx14?: number | null;
    bbZ?: number;
    strategyId?: VisionStrategyId;
    patterns?: string[];
  };
}): Promise<{ session: VisionSessionState; optimization: VisionOptimizationResult }> {
  const rt = getOrCreateExecutionRuntime(params.userId);
  const assetsToFetch = Array.from(
    new Set([params.asset, ...(params.extraAssets || ['R_100', 'R_50', 'R_75'])].slice(0, 4))
  );
  const marketResults = await Promise.all(
    assetsToFetch.map(async (a) => {
      try {
        const res = await fetchRealMarketCandles(a, params.timeframe, true);
        return { asset: a, candles: res.candles };
      } catch {
        return { asset: a, candles: [] };
      }
    })
  );

  const optimization = runVisionSelfImprovementSearch({
    markets: marketResults,
    timeframe: params.timeframe,
    expirationCandles: params.expirationCandles,
    currentParams: rt.selfImprovement.activeParams,
    recentLossContext: params.recentLossContext,
  });

  rt.selfImprovement.lastOptimizedAt = optimization.evolutionRecord.timestamp;
  rt.selfImprovement.lossDiagnostics =
    optimization.lossDiagnostics.length > 0
      ? optimization.lossDiagnostics
      : rt.selfImprovement.lossDiagnostics;
  rt.selfImprovement.losingPatternsDetected = Array.from(
    new Set([...rt.selfImprovement.losingPatternsDetected, ...optimization.losingPatternsFound])
  );
  rt.selfImprovement.baselineOosWinRatePct = optimization.baselineOos.winRatePct;
  rt.selfImprovement.statusNote = optimization.summary;

  if (optimization.promoted) {
    rt.selfImprovement.previousParams = cloneAdaptiveParams(rt.selfImprovement.activeParams);
    rt.selfImprovement.activeParams = cloneAdaptiveParams(optimization.recommendedParams);
    rt.selfImprovement.disabledStrategies = [
      ...optimization.recommendedParams.disabledStrategies,
    ];
    rt.tradesSincePromotion = 0;
    rt.winsSincePromotion = 0;
  }

  appendEvolutionRecord(rt, optimization.evolutionRecord);
  saveLearningState(params.userId, rt);

  const session = getOrCreateVisionSession(params.userId);
  broadcastToUser(params.userId, 'vision:status', { session });
  return { session, optimization };
}

export function rollbackVisionOptimization(userId: string): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  if (rt.selfImprovement.previousParams) {
    const prev = cloneAdaptiveParams(rt.selfImprovement.previousParams);
    const oldWinRate = rt.selfImprovement.demoWinRatePct;
    rt.selfImprovement.activeParams = prev;
    rt.selfImprovement.disabledStrategies = [...prev.disabledStrategies];
    rt.selfImprovement.previousParams = null;
    rt.tradesSincePromotion = 0;
    rt.winsSincePromotion = 0;
    const reason = 'Rollback manual: parâmetros restaurados para a configuração anterior.';
    rt.selfImprovement.statusNote = reason;
    appendEvolutionRecord(rt, {
      id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      action: 'rolled_back',
      reason,
      beforeWinRatePct: oldWinRate,
      afterWinRatePct: rt.selfImprovement.baselineOosWinRatePct,
      beforeTrades: rt.selfImprovement.demoTradesCount,
      afterTrades: rt.selfImprovement.demoTradesCount,
      oosWinRatePct: rt.selfImprovement.baselineOosWinRatePct,
      paramsSnapshot: cloneAdaptiveParams(rt.selfImprovement.activeParams),
      lossPatternsFound: [...rt.selfImprovement.losingPatternsDetected],
    });
    saveLearningState(userId, rt);
  }
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return session;
}

export function resetVisionAdaptiveParams(userId: string): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  const defaults: VisionAdaptiveParams = createDefaultVisionAdaptiveParams();
  rt.selfImprovement.previousParams = cloneAdaptiveParams(rt.selfImprovement.activeParams);
  rt.selfImprovement.activeParams = defaults;
  rt.selfImprovement.disabledStrategies = [];
  rt.tradesSincePromotion = 0;
  rt.winsSincePromotion = 0;
  const reason =
    'Parâmetros adaptativos restaurados para o padrão Sniper (histórico real de WIN/LOSS preservado).';
  rt.selfImprovement.statusNote = reason;
  appendEvolutionRecord(rt, {
    id: `vevo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    action: 'param_adjusted',
    reason,
    beforeWinRatePct: rt.selfImprovement.demoWinRatePct,
    afterWinRatePct: null,
    beforeTrades: rt.selfImprovement.demoTradesCount,
    afterTrades: 0,
    oosWinRatePct: null,
    paramsSnapshot: cloneAdaptiveParams(defaults),
    lossPatternsFound: [],
  });
  saveLearningState(userId, rt);
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return session;
}

function appendExecutionLog(runtime: VisionExecutionRuntime, entry: VisionExecutionLogEntry) {
  runtime.logs = [entry, ...runtime.logs].slice(0, 40);
}

function releaseActiveBridgeCommand(
  rt: VisionExecutionRuntime,
  cmd: VisionBridgeCommand,
  nextStatus: 'expired' | 'failed',
  detail: string
) {
  const matchLog = rt.logs.find((l) => l.id === cmd.id);
  const wasQueued = Boolean(matchLog && matchLog.status === 'queued_bridge');
  if (matchLog && wasQueued) {
    matchLog.status = nextStatus;
    matchLog.detail = detail.slice(0, 240);
  }
  if (!cmd.isTest && wasQueued) {
    rt.tradesDispatchedToday = Math.max(0, rt.tradesDispatchedToday - 1);
    rt.lastDispatchedKey = '';
    rt.lastDispatchedAtMs = 0;
    rt.lastDispatchedFrameHash = '';
    rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter((t) => t.logId !== cmd.id);
  }
}

function syncExecutionIntoSession(userId: string, session: VisionSessionState): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  const serverExpMs =
    rt.pendingCommandServerExpiresAtMs > 0
      ? rt.pendingCommandServerExpiresAtMs
      : rt.pendingCommand
        ? Date.parse(rt.pendingCommand.expiresAt)
        : 0;
  if (rt.pendingCommand && serverExpMs > 0 && Date.now() > serverExpMs) {
    const expiredCmd = rt.pendingCommand;
    rt.pendingCommand = null;
    rt.pendingCommandServerExpiresAtMs = 0;
    releaseActiveBridgeCommand(
      rt,
      expiredCmd,
      'expired',
      'Comando expirado após 5s — entrada tardia bloqueada por segurança.'
    );
  }

  const now = Date.now();
  const elapsedSec = rt.lastDispatchedAtMs > 0 ? (now - rt.lastDispatchedAtMs) / 1000 : rt.config.cooldownSeconds;
  const cooldownRemainingSeconds =
    rt.config.cooldownSeconds <= 0
      ? 0
      : Math.max(0, Math.ceil(rt.config.cooldownSeconds - elapsedSec));
  const bridgeConnected =
    rt.bridgeLastSeenAtMs > 0 && now - rt.bridgeLastSeenAtMs <= 12000;

  session.executionConfig = { ...rt.config };
  session.executionStats = {
    tradesDispatchedToday: rt.tradesDispatchedToday,
    consecutiveLosses: rt.consecutiveLosses,
    cooldownRemainingSeconds,
    bridgeConnected,
    bridgeLastSeenAt:
      rt.bridgeLastSeenAtMs > 0 ? new Date(rt.bridgeLastSeenAtMs).toISOString() : null,
    pausedReason: rt.pausedReason,
    lastAutoTradeStatus: rt.lastAutoTradeStatus,
    lastAutoTradeReason: rt.lastAutoTradeReason,
  };
  session.executionLogs = [...rt.logs];
  session.pendingBridgeCommand = rt.pendingCommand ? { ...rt.pendingCommand } : null;
  session.selfImprovement = {
    ...rt.selfImprovement,
    activeParams: {
      ...rt.selfImprovement.activeParams,
      disabledStrategies: [...rt.selfImprovement.activeParams.disabledStrategies],
      disabledPatterns: [...rt.selfImprovement.activeParams.disabledPatterns],
      disabledAssets: [...rt.selfImprovement.activeParams.disabledAssets],
    },
    disabledStrategies: [...rt.selfImprovement.disabledStrategies],
    lossDiagnostics: [...rt.selfImprovement.lossDiagnostics],
    losingPatternsDetected: [...rt.selfImprovement.losingPatternsDetected],
    evolutionHistory: [...rt.selfImprovement.evolutionHistory],
  };
  return session;
}

export function getVisionBridgeToken(userId: string): string {
  return getOrCreateExecutionRuntime(userId).bridgeToken;
}

export function rotateVisionBridgeToken(userId: string): string {
  const rt = getOrCreateExecutionRuntime(userId);
  const nextRot = bumpUserBridgeRotation(userId);
  rt.bridgeToken = issueSignedBridgeToken(userId, nextRot);
  rt.bridgeLastSeenAtMs = 0;
  rt.pendingCommand = null;
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return rt.bridgeToken;
}

export function resolveUserIdByVisionBridgeToken(candidateToken: string): string | null {
  const clean = candidateToken.trim();
  if (!clean || clean.length < 16 || clean.length > 256) return null;
  const candidateBuf = Buffer.from(clean, 'utf8');

  for (const [uid, rt] of visionExecutionRuntimes.entries()) {
    const tokenBuf = Buffer.from(rt.bridgeToken, 'utf8');
    if (tokenBuf.length === candidateBuf.length && crypto.timingSafeEqual(tokenBuf, candidateBuf)) {
      return uid;
    }
  }

  if (clean.startsWith('lv1.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      const [, uidB64, rotStr, sigHex] = parts;
      const rot = Number(rotStr);
      if (uidB64 && Number.isInteger(rot) && rot >= 1 && /^[0-9a-f]{24}$/i.test(sigHex)) {
        try {
          const userId = Buffer.from(uidB64, 'base64url').toString('utf8');
          if (userId && rot >= getUserBridgeRotation(userId)) {
            const payload = `${uidB64}.${rot}`;
            const expectedSig = crypto
              .createHmac('sha256', getBridgeSecret())
              .update(payload)
              .digest('hex')
              .slice(0, 24);
            const a = Buffer.from(sigHex.toLowerCase(), 'utf8');
            const b = Buffer.from(expectedSig.toLowerCase(), 'utf8');
            if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
              const rt = getOrCreateExecutionRuntime(userId);
              rt.bridgeToken = clean;
              return userId;
            }
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function buildDefaultVisionCalibration(userId: string): VisionCalibration {
  return {
    id: 'default',
    userId,
    name: 'Universal Multi-Mercado — Auto-Detect',
    platformSource: 'universal_screen',
    asset: 'EUR/USD',
    timeframe: '1m',
    roiX: 0.05,
    roiY: 0.14,
    roiW: 0.73,
    roiH: 0.72,
    bullishHex: '#0FAF59',
    bearishHex: '#F6465D',
    colorTolerance: 62,
    captureIntervalMs: 200,
    strictMode: true,
    sniperMode: false,
  };
}

export function getOrCreateVisionSession(userId: string): VisionSessionState {
  const existing = visionSessions.get(userId);
  if (existing) {
    return syncExecutionIntoSession(userId, existing);
  }

  const session: VisionSessionState = {
    status: 'idle',
    platformSource: 'universal_screen',
    clientDevice: 'web',
    calibration: buildDefaultVisionCalibration(userId),
    lastCvResult: null,
    lastSignal: null,
    lastUpdatedAt: null,
  };
  visionSessions.set(userId, session);
  return syncExecutionIntoSession(userId, session);
}

export function sanitizeCalibration(
  userId: string,
  incoming?: Partial<VisionCalibration>,
  fallback?: VisionCalibration
): VisionCalibration {
  const base = fallback || buildDefaultVisionCalibration(userId);
  const roiX =
    typeof incoming?.roiX === 'number' && Number.isFinite(incoming.roiX)
      ? Math.max(0, Math.min(0.95, incoming.roiX))
      : base.roiX;
  const roiY =
    typeof incoming?.roiY === 'number' && Number.isFinite(incoming.roiY)
      ? Math.max(0, Math.min(0.95, incoming.roiY))
      : base.roiY;
  const roiW =
    typeof incoming?.roiW === 'number' && Number.isFinite(incoming.roiW)
      ? Math.max(0.05, Math.min(1 - roiX, incoming.roiW))
      : Math.min(1 - roiX, base.roiW);
  const roiH =
    typeof incoming?.roiH === 'number' && Number.isFinite(incoming.roiH)
      ? Math.max(0.05, Math.min(1 - roiY, incoming.roiH))
      : Math.min(1 - roiY, base.roiH);

  const tf: Timeframe =
    incoming?.timeframe === '5m' || incoming?.timeframe === '15m'
      ? incoming.timeframe
      : incoming?.timeframe === '1m'
        ? '1m'
        : base.timeframe;

  const validSources: VisionPlatformSource[] = [
    'universal_screen',
    'stockity_screen',
    'tradingview_screen',
    'exness_mt_screen',
    'quotex_iq_screen',
    'puma_screen',
    'generic_screen',
    'deriv_feed',
  ];
  const platformSource: VisionPlatformSource =
    incoming?.platformSource && validSources.includes(incoming.platformSource)
      ? incoming.platformSource
      : base.platformSource;

  return {
    id: typeof incoming?.id === 'string' && incoming.id ? incoming.id.slice(0, 64) : base.id,
    userId,
    name:
      typeof incoming?.name === 'string' && incoming.name.trim()
        ? incoming.name.trim().slice(0, 80)
        : base.name,
    platformSource,
    asset:
      typeof incoming?.asset === 'string' && incoming.asset.trim()
        ? incoming.asset.trim().slice(0, 32)
        : base.asset,
    timeframe: tf,
    roiX,
    roiY,
    roiW,
    roiH,
    bullishHex:
      typeof incoming?.bullishHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(incoming.bullishHex.trim())
        ? incoming.bullishHex.trim()
        : base.bullishHex,
    bearishHex:
      typeof incoming?.bearishHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(incoming.bearishHex.trim())
        ? incoming.bearishHex.trim()
        : base.bearishHex,
    colorTolerance:
      typeof incoming?.colorTolerance === 'number' && Number.isFinite(incoming.colorTolerance)
        ? Math.max(0, Math.min(120, Math.round(incoming.colorTolerance)))
        : base.colorTolerance,
    captureIntervalMs:
      typeof incoming?.captureIntervalMs === 'number' && Number.isFinite(incoming.captureIntervalMs)
        ? Math.max(0, Math.min(30000, Math.round(incoming.captureIntervalMs)))
        : base.captureIntervalMs,
    strictMode:
      typeof incoming?.strictMode === 'boolean' ? incoming.strictMode : base.strictMode,
    sniperMode:
      typeof incoming?.sniperMode === 'boolean'
        ? incoming.sniperMode
        : typeof base.sniperMode === 'boolean'
          ? base.sniperMode
          : false,
  };
}

export function updateVisionExecutionConfig(
  userId: string,
  patch: Partial<VisionExecutionConfig> & { resetCounters?: boolean }
): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  const clampCoord = (val: unknown, fallback: number) =>
    typeof val === 'number' && Number.isFinite(val)
      ? Number(Math.max(0.01, Math.min(0.99, val)).toFixed(3))
      : fallback;

  const prevEnabled = rt.config.enabled;
  rt.config = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : rt.config.enabled,
    channel:
      patch.channel === 'deriv_free_ws' || patch.channel === 'free_local_bridge'
        ? patch.channel
        : rt.config.channel,
    minConfirmation:
      patch.minConfirmation === 'moderada' || patch.minConfirmation === 'forte'
        ? patch.minConfirmation
        : rt.config.minConfirmation,
    minConfidencePct:
      typeof patch.minConfidencePct === 'number' && Number.isFinite(patch.minConfidencePct)
        ? Math.max(0, Math.min(100, Math.round(patch.minConfidencePct)))
        : (rt.config.minConfidencePct ?? 75),
    cooldownSeconds:
      typeof patch.cooldownSeconds === 'number' && Number.isFinite(patch.cooldownSeconds)
        ? Math.max(0, Math.min(900, Math.round(patch.cooldownSeconds)))
        : rt.config.cooldownSeconds,
    maxTradesPerSession:
      typeof patch.maxTradesPerSession === 'number' && Number.isFinite(patch.maxTradesPerSession)
        ? Math.max(0, Math.min(100, Math.round(patch.maxTradesPerSession)))
        : rt.config.maxTradesPerSession,
    maxConsecutiveLosses:
      typeof patch.maxConsecutiveLosses === 'number' && Number.isFinite(patch.maxConsecutiveLosses)
        ? Math.max(0, Math.min(10, Math.round(patch.maxConsecutiveLosses)))
        : rt.config.maxConsecutiveLosses,
    callClickX: clampCoord(patch.callClickX, rt.config.callClickX),
    callClickY: clampCoord(patch.callClickY, rt.config.callClickY),
    putClickX: clampCoord(patch.putClickX, rt.config.putClickX),
    putClickY: clampCoord(patch.putClickY, rt.config.putClickY),
    callSelector:
      typeof patch.callSelector === 'string'
        ? patch.callSelector.trim().slice(0, 160)
        : rt.config.callSelector,
    putSelector:
      typeof patch.putSelector === 'string'
        ? patch.putSelector.trim().slice(0, 160)
        : rt.config.putSelector,
    stakeLabel:
      typeof patch.stakeLabel === 'string'
        ? patch.stakeLabel.trim().slice(0, 60)
        : rt.config.stakeLabel,
  };

  if (patch.resetCounters || patch.enabled === true) {
    if (patch.resetCounters) {
      rt.tradesDispatchedToday = 0;
      rt.consecutiveLosses = 0;
      rt.lastDispatchedKey = '';
      rt.lossLimitResetAtMs = Date.now();
    } else if (patch.enabled === true && !prevEnabled) {
      rt.lossLimitResetAtMs = Date.now();
    }
    rt.pausedReason = null;
  }

  if (!rt.config.enabled && rt.pendingCommand) {
    const cancelledCmd = rt.pendingCommand;
    rt.pendingCommand = null;
    releaseActiveBridgeCommand(
      rt,
      cancelledCmd,
      'expired',
      'Comando cancelado porque a auto-execução foi pausada antes do clique.'
    );
  }

  saveExecConfigState(userId, rt.config);
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return session;
}

export function clearVisionExecutionLogs(userId: string): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  rt.logs = [];
  rt.pendingOutcomeTrackers = [];
  rt.lastDispatchedKey = '';
  rt.lastDispatchedFrameHash = '';
  rt.lastAutoTradeStatus = rt.config.enabled ? 'none' : 'disabled';
  rt.lastAutoTradeReason = 'Histórico de operações limpo pelo operador.';
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return session;
}

export function queueTestVisionBridgeCommand(
  userId: string,
  direction: 'CALL' | 'PUT'
): { command: VisionBridgeCommand; session: VisionSessionState } {
  const rt = getOrCreateExecutionRuntime(userId);
  const session = getOrCreateVisionSession(userId);
  const now = Date.now();
  const cmdId = `vtest_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const command: VisionBridgeCommand = {
    id: cmdId,
    direction,
    asset: session.calibration.asset,
    timeframe: session.calibration.timeframe,
    confidenceScore: 100,
    confirmationLevel: 'forte',
    expirationMinutes: 1,
    isTest: true,
    callClickX: rt.config.callClickX,
    callClickY: rt.config.callClickY,
    putClickX: rt.config.putClickX,
    putClickY: rt.config.putClickY,
    callSelector: rt.config.callSelector,
    putSelector: rt.config.putSelector,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 20000).toISOString(),
  };

  if (rt.pendingCommand && !rt.pendingCommand.isTest) {
    releaseActiveBridgeCommand(
      rt,
      rt.pendingCommand,
      'expired',
      'Ordem anterior substituída por teste manual de clique na ponte.'
    );
  }
  rt.pendingCommand = command;
  rt.pendingCommandServerExpiresAtMs = now + 20000;
  appendExecutionLog(rt, {
    id: cmdId,
    timestamp: command.createdAt,
    direction,
    asset: command.asset,
    channel: 'free_local_bridge',
    confidenceScore: 100,
    status: 'queued_bridge',
    detail: `Teste manual de clique (${direction}) enfileirado para extensão/script local.`,
    isTest: true,
  });

  syncExecutionIntoSession(userId, session);
  broadcastToUser(userId, 'vision:auto_order', { command, session });
  broadcastToUser(userId, 'vision:status', { session });
  return { command, session };
}

export function queueExploreVisionBridgeCommand(
  userId: string,
  sweeps = 2
): { command: VisionBridgeCommand; session: VisionSessionState } {
  const rt = getOrCreateExecutionRuntime(userId);
  const session = getOrCreateVisionSession(userId);
  const now = Date.now();
  const cmdId = `vexp_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const clampedSweeps = Math.max(1, Math.min(3, Math.round(sweeps || 2)));
  const command: VisionBridgeCommand = {
    id: cmdId,
    action: 'EXPLORE_CHART',
    sweeps: clampedSweeps,
    direction: 'CALL',
    asset: session.calibration.asset,
    timeframe: session.calibration.timeframe,
    confidenceScore: 100,
    confirmationLevel: 'forte',
    expirationMinutes: 1,
    isTest: true,
    callClickX: rt.config.callClickX,
    callClickY: rt.config.callClickY,
    putClickX: rt.config.putClickX,
    putClickY: rt.config.putClickY,
    callSelector: rt.config.callSelector,
    putSelector: rt.config.putSelector,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 20000).toISOString(),
  };

  if (rt.pendingCommand && !rt.pendingCommand.isTest) {
    releaseActiveBridgeCommand(
      rt,
      rt.pendingCommand,
      'expired',
      'Ordem anterior substituída por comando de exploração rápida.'
    );
  }
  rt.pendingCommand = command;
  rt.pendingCommandServerExpiresAtMs = now + 20000;
  appendExecutionLog(rt, {
    id: cmdId,
    timestamp: command.createdAt,
    direction: 'CTRL',
    asset: command.asset,
    channel: 'free_local_bridge',
    confidenceScore: 0,
    status: 'queued_bridge',
    detail: `Exploração rápida (${clampedSweeps} varreduras) enfileirada pelo Agente LOXUS.`,
    isTest: true,
  });

  syncExecutionIntoSession(userId, session);
  broadcastToUser(userId, 'vision:auto_order', { command, session });
  broadcastToUser(userId, 'vision:status', { session });
  return { command, session };
}

export function queueBridgeControlActionCommand(params: {
  userId: string;
  action: 'CLOSE_POPUPS' | 'SET_CONTINUOUS';
  detail: string;
  continuousEnabled?: boolean;
}): { command: VisionBridgeCommand; session: VisionSessionState } {
  const rt = getOrCreateExecutionRuntime(params.userId);
  const session = getOrCreateVisionSession(params.userId);
  const now = Date.now();
  const cmdId = `vctl_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const command: VisionBridgeCommand = {
    id: cmdId,
    action: params.action,
    continuousEnabled:
      typeof params.continuousEnabled === 'boolean' ? params.continuousEnabled : undefined,
    direction: 'CALL',
    asset: session.calibration.asset,
    timeframe: session.calibration.timeframe,
    confidenceScore: 100,
    confirmationLevel: 'forte',
    expirationMinutes: 1,
    isTest: true,
    callClickX: rt.config.callClickX,
    callClickY: rt.config.callClickY,
    putClickX: rt.config.putClickX,
    putClickY: rt.config.putClickY,
    callSelector: rt.config.callSelector,
    putSelector: rt.config.putSelector,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 20000).toISOString(),
  };

  if (rt.pendingCommand && !rt.pendingCommand.isTest) {
    releaseActiveBridgeCommand(
      rt,
      rt.pendingCommand,
      'expired',
      'Ordem anterior substituída por comando de controle da ponte.'
    );
  }
  rt.pendingCommand = command;
  rt.pendingCommandServerExpiresAtMs = now + 20000;
  appendExecutionLog(rt, {
    id: cmdId,
    timestamp: command.createdAt,
    direction: 'CTRL',
    asset: command.asset,
    channel: 'free_local_bridge',
    confidenceScore: 0,
    status: 'queued_bridge',
    detail: params.detail.slice(0, 240),
    isTest: true,
  });

  syncExecutionIntoSession(params.userId, session);
  broadcastToUser(params.userId, 'vision:auto_order', { command, session });
  broadcastToUser(params.userId, 'vision:status', { session });
  return { command, session };
}

export function recordVisionClientClock(userId: string, clientNowMs?: unknown) {
  if (typeof clientNowMs !== 'number' || !Number.isFinite(clientNowMs) || clientNowMs <= 1_500_000_000_000) {
    return;
  }
  const rt = getOrCreateExecutionRuntime(userId);
  const rawOffset = clientNowMs - Date.now();
  // Accept realistic drift/skew up to 366 days so mismatched PC clocks still align cleanly
  if (Math.abs(rawOffset) <= 366 * 86_400_000) {
    rt.clientClockOffsetMs = rawOffset;
  }
}

export function touchVisionBridgePresence(userId: string) {
  const rt = getOrCreateExecutionRuntime(userId);
  const wasConnected = rt.bridgeLastSeenAtMs > 0 && Date.now() - rt.bridgeLastSeenAtMs <= 12000;
  rt.bridgeLastSeenAtMs = Date.now();
  if (!wasConnected) {
    const session = getOrCreateVisionSession(userId);
    broadcastToUser(userId, 'vision:status', { session });
  }
}

export function pollPendingVisionBridgeCommand(userId: string): {
  command: VisionBridgeCommand | null;
  enabled: boolean;
  pausedReason: string | null;
  captureActive: boolean;
  captureIntervalMs: number;
  asset: string;
  timeframe: Timeframe;
  lastSignal: VisionAnalysisSnapshot | null;
  serverTime: string;
} {
  const rt = getOrCreateExecutionRuntime(userId);
  const wasConnected = rt.bridgeLastSeenAtMs > 0 && Date.now() - rt.bridgeLastSeenAtMs <= 12000;
  rt.bridgeLastSeenAtMs = Date.now();
  const session = getOrCreateVisionSession(userId);
  if (!wasConnected) {
    broadcastToUser(userId, 'vision:status', { session });
  }
  const serverExpMs =
    rt.pendingCommandServerExpiresAtMs > 0
      ? rt.pendingCommandServerExpiresAtMs
      : rt.pendingCommand
        ? Date.parse(rt.pendingCommand.expiresAt)
        : 0;
  if (rt.pendingCommand && serverExpMs > 0 && Date.now() > serverExpMs) {
    const expiredCmd = rt.pendingCommand;
    rt.pendingCommand = null;
    rt.pendingCommandServerExpiresAtMs = 0;
    releaseActiveBridgeCommand(
      rt,
      expiredCmd,
      'expired',
      'Comando expirado no servidor após 5s — entrada tardia bloqueada por segurança.'
    );
  }
  if (rt.pendingOutcomeTrackers.length > 0) {
    void checkPendingVisionOutcomes(userId);
  }

  return {
    command: rt.pendingCommand ? { ...rt.pendingCommand } : null,
    enabled: rt.config.enabled,
    pausedReason: rt.pausedReason,
    captureActive: session.status === 'reading' || session.status === 'unavailable',
    captureIntervalMs: Math.max(
      0,
      Number.isFinite(session.calibration.captureIntervalMs)
        ? session.calibration.captureIntervalMs
        : 200
    ),
    asset: session.calibration.asset,
    timeframe: session.calibration.timeframe,
    lastSignal: session.lastSignal ?? null,
    serverTime: new Date().toISOString(),
  };
}

export function acknowledgeVisionBridgeCommand(params: {
  userId: string;
  commandId: string;
  status: 'executed' | 'failed';
  detail?: string;
  outcome?: 'win' | 'loss';
}): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(params.userId);
  rt.bridgeLastSeenAtMs = Date.now();

  if (rt.pendingCommand && rt.pendingCommand.id === params.commandId) {
    rt.pendingCommand = null;
    rt.pendingCommandServerExpiresAtMs = 0;
  }

  const log = rt.logs.find((l) => l.id === params.commandId);
  if (log) {
    const wasQueued = log.status === 'queued_bridge';
    log.status = params.status === 'executed' ? 'executed' : 'failed';
    if (params.status === 'failed' && !log.isTest && wasQueued) {
      // Refund trade counter, clear frame dedupe, and enforce a 2.5s retry pause to prevent rapid failure loops
      rt.tradesDispatchedToday = Math.max(0, rt.tradesDispatchedToday - 1);
      rt.lastDispatchedKey = '';
      rt.lastDispatchedFrameHash = '';
      const cooldownMs = Math.max(0, rt.config.cooldownSeconds || 0) * 1000;
      rt.lastDispatchedAtMs =
        cooldownMs >= 2500 ? Date.now() - (cooldownMs - 2500) : Date.now();
      if (params.detail && /expirado antes do clique/i.test(params.detail)) {
        // Older bridge reported client-clock expiry immediately: advance estimated skew cushion automatically
        rt.clientClockOffsetMs = Math.max(rt.clientClockOffsetMs, 0) + 60_000;
      }
      rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
        (t) => t.logId !== params.commandId
      );
    }
    if (params.detail) {
      log.detail = params.detail.slice(0, 240);
    } else if (params.status === 'executed') {
      log.detail = log.isTest
        ? 'Teste de clique confirmado pela ponte local gratuita.'
        : 'Clique executado na corretora via ponte local gratuita (sem API).';
    }

    if (params.outcome === 'win' || params.outcome === 'loss') {
      log.outcome = params.outcome;
      rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter(
        (t) => t.logId !== params.commandId
      );
      if (params.outcome === 'loss') {
        rt.lastLossAtMs = Date.now();
      }
      recordVisionOutcomeForLearning(rt, log, params.outcome, params.userId);
      applyLossLimitPauseIfReached(rt, params.userId);
    }
  }

  const session = getOrCreateVisionSession(params.userId);
  broadcastToUser(params.userId, 'vision:status', { session });
  return session;
}

export function recordVisionManualOutcome(
  userId: string,
  logId: string,
  outcome: 'win' | 'loss'
): VisionSessionState {
  const rt = getOrCreateExecutionRuntime(userId);
  const log = rt.logs.find((l) => l.id === logId);
  if (log) {
    log.outcome = outcome;
    rt.pendingOutcomeTrackers = rt.pendingOutcomeTrackers.filter((t) => t.logId !== logId);
    if (outcome === 'loss') {
      rt.lastLossAtMs = Date.now();
    }
    recordVisionOutcomeForLearning(rt, log, outcome, userId);
    applyLossLimitPauseIfReached(rt, userId);
  }
  const session = getOrCreateVisionSession(userId);
  broadcastToUser(userId, 'vision:status', { session });
  return session;
}

export function updateVisionSessionControl(params: {
  userId: string;
  action?: 'start' | 'pause' | 'resume' | 'stop' | 'calibrate';
  clientDevice?: 'web' | 'windows' | 'android';
  calibration?: Partial<VisionCalibration>;
}): VisionSessionState {
  const session = getOrCreateVisionSession(params.userId);
  const rt = getOrCreateExecutionRuntime(params.userId);
  if (params.calibration) {
    session.calibration = sanitizeCalibration(
      params.userId,
      params.calibration,
      session.calibration
    );
    session.platformSource = session.calibration.platformSource;
  }
  if (
    params.clientDevice === 'web' ||
    params.clientDevice === 'windows' ||
    params.clientDevice === 'android'
  ) {
    session.clientDevice = params.clientDevice;
  }

  let nextStatus: VisionCaptureStatus = session.status;
  if (params.action === 'start' || params.action === 'resume') nextStatus = 'reading';
  else if (params.action === 'pause') {
    nextStatus = 'paused';
    if (rt.pendingCommand) {
      const cancelledCmd = rt.pendingCommand;
      rt.pendingCommand = null;
      rt.pendingCommandServerExpiresAtMs = 0;
      releaseActiveBridgeCommand(
        rt,
        cancelledCmd,
        'expired',
        'Comando cancelado porque a leitura foi pausada antes do clique.'
      );
    }
  } else if (params.action === 'stop') {
    nextStatus = 'idle';
    if (rt.pendingCommand) {
      const cancelledCmd = rt.pendingCommand;
      rt.pendingCommand = null;
      rt.pendingCommandServerExpiresAtMs = 0;
      releaseActiveBridgeCommand(
        rt,
        cancelledCmd,
        'expired',
        'Comando cancelado porque a leitura foi encerrada antes do clique.'
      );
    }
  }

  session.status = nextStatus;
  session.lastUpdatedAt = new Date().toISOString();
  syncExecutionIntoSession(params.userId, session);

  broadcastToUser(params.userId, 'vision:status', {
    session,
  });
  return session;
}

async function maybeDispatchVisionAutoTrade(params: {
  userId: string;
  session: VisionSessionState;
  signalSnapshot: VisionAnalysisSnapshot;
}) {
  const { userId, session, signalSnapshot } = params;
  const rt = getOrCreateExecutionRuntime(userId);
  const cfg = rt.config;

  if (!cfg.enabled) {
    rt.lastAutoTradeStatus = 'disabled';
    rt.lastAutoTradeReason = 'Auto-execução desligada — ative na aba Operar Sem API.';
    return;
  }
  if (!signalSnapshot.readingAvailable) {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason =
      signalSnapshot.readingMessage || 'Leitura da tela indisponível no momento.';
    return;
  }
  if (signalSnapshot.signal !== 'CALL' && signalSnapshot.signal !== 'PUT') {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason =
      signalSnapshot.entryTimingMessage ||
      signalSnapshot.explanation ||
      'Sem entrada liberada pela análise atual.';
    return;
  }
  if (rt.pausedReason) {
    rt.lastAutoTradeStatus = 'paused';
    rt.lastAutoTradeReason = rt.pausedReason;
    return;
  }

  // Confirmation threshold gate
  if (cfg.minConfirmation === 'forte' && signalSnapshot.confirmationLevel !== 'forte') {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason = `Sinal ${signalSnapshot.confirmationLevel.toUpperCase()} — exigência configurada: FORTE.`;
    return;
  }
  if (
    cfg.minConfirmation === 'moderada' &&
    signalSnapshot.confirmationLevel !== 'forte' &&
    signalSnapshot.confirmationLevel !== 'moderada'
  ) {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason = 'Sinal FRACO — exigência configurada: MODERADA ou FORTE.';
    return;
  }

  const minConf =
    typeof cfg.minConfidencePct === 'number' && Number.isFinite(cfg.minConfidencePct)
      ? Math.max(0, Math.min(100, Math.round(cfg.minConfidencePct)))
      : 75;
  if (signalSnapshot.confidenceScore < minConf || signalSnapshot.confidenceScore > 100) {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason = `Confiança ${signalSnapshot.confidenceScore}% abaixo da faixa exigida (${minConf}%–100%).`;
    return;
  }

  const effectiveSniper = Boolean(signalSnapshot.sniperModeActive);
  const isValidatedShockFade = Boolean(
    signalSnapshot.patternsIdentified?.includes('Choque de Liquidez Isolado (90%+)')
  );
  if (effectiveSniper && signalSnapshot.strategyId === 'none') {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason = 'Filtro Sniper bloqueou: sem setup estruturado definido.';
    return;
  }
  if (
    effectiveSniper &&
    (signalSnapshot.sniperApproved !== true ||
      signalSnapshot.expertProof?.allPassed !== true ||
      (!isValidatedShockFade && signalSnapshot.independentClustersAgreed < 4) ||
      signalSnapshot.confidenceScore < Math.max(minConf, 80))
  ) {
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason =
      signalSnapshot.expertProof && !signalSnapshot.expertProof.allPassed
        ? `Prova Forense 24/24 bloqueou: ${signalSnapshot.expertProof.summary}`
        : !isValidatedShockFade && signalSnapshot.independentClustersAgreed < 4
          ? `Gate Forense bloqueou: exige ≥4/5 clusters (atual: ${signalSnapshot.independentClustersAgreed}/5).`
          : signalSnapshot.confidenceScore < Math.max(minConf, 80)
            ? `Gate Forense bloqueou: confiança ${signalSnapshot.confidenceScore}% < 80%.`
            : 'Gate Forense bloqueou: setup não aprovado em todas as 24 provas técnicas.';
    return;
  }

  if (effectiveSniper && rt.lastLossAtMs > 0 && Date.now() - rt.lastLossAtMs < 15_000) {
    const remLossSec = Math.ceil((15_000 - (Date.now() - rt.lastLossAtMs)) / 1000);
    rt.lastAutoTradeStatus = 'cooldown';
    rt.lastAutoTradeReason = `Pausa pós-loss do Gate Sniper (${remLossSec}s restantes) — estabilizando regime.`;
    return;
  }

  // Post-loss shield: after 1 loss, pause 60s (1 M1 candle) and require >=4/5 clusters before re-entering
  const postLossShieldActive = !effectiveSniper && rt.consecutiveLosses >= 1;
  if (postLossShieldActive) {
    if (rt.lastLossAtMs > 0 && Date.now() - rt.lastLossAtMs < 60_000) {
      const remSec = Math.ceil((60_000 - (Date.now() - rt.lastLossAtMs)) / 1000);
      rt.lastAutoTradeStatus = 'cooldown';
      rt.lastAutoTradeReason = `Escudo pós-loss (${remSec}s): aguardando próximo candle limpo após 1 perda.`;
      return;
    }
    if (!isValidatedShockFade && signalSnapshot.independentClustersAgreed < 4) {
      rt.lastAutoTradeStatus = 'blocked_confirmation';
      rt.lastAutoTradeReason = `Escudo pós-loss ativo: exige ≥4/5 clusters alinhados (atual: ${signalSnapshot.independentClustersAgreed}/5).`;
      return;
    }
  }

  if (
    !effectiveSniper &&
    signalSnapshot.conflictsDetected &&
    signalSnapshot.conflictsDetected.some((c) =>
      /desativada pelo autoaperfeiçoamento|bloqueado pelo autoaperfeiçoamento|bloqueado\)/i.test(
        c
      )
    )
  ) {
    const crit = signalSnapshot.conflictsDetected.find((c) =>
      /desativada pelo autoaperfeiçoamento|bloqueado pelo autoaperfeiçoamento|bloqueado\)/i.test(
        c
      )
    );
    rt.lastAutoTradeStatus = 'blocked_confirmation';
    rt.lastAutoTradeReason = `Bloqueio adaptativo: ${crit || 'padrão/ativo bloqueado.'}`;
    return;
  }

  // Visual reading quality safety gate (never fire real clicks on blurry/partial frames)
  const cvRes = session.lastCvResult;
  const minVisualQuality = effectiveSniper ? 72 : 45;
  const minVisualCandles = effectiveSniper ? 20 : 8;
  if (cvRes && cvRes.engineUsed !== 'authorized-feed') {
    if (cvRes.qualityScore < minVisualQuality) {
      rt.lastAutoTradeStatus = 'blocked_confirmation';
      rt.lastAutoTradeReason = `Qualidade visual baixa (${cvRes.qualityScore}/100 < ${minVisualQuality}) — entrada segurada por segurança.`;
      return;
    }
    if (cvRes.candles.length < minVisualCandles) {
      rt.lastAutoTradeStatus = 'blocked_confirmation';
      rt.lastAutoTradeReason = `Poucos candles visíveis (${cvRes.candles.length}/${minVisualCandles}) — diminua o zoom do gráfico antes de operar.`;
      return;
    }
  }

  if (cfg.maxTradesPerSession > 0 && rt.tradesDispatchedToday >= cfg.maxTradesPerSession) {
    rt.config.enabled = false;
    rt.pausedReason = `Limite de ${cfg.maxTradesPerSession} ordens na sessão atingido.`;
    saveExecConfigState(userId, rt.config);
    rt.lastAutoTradeStatus = 'blocked_risk';
    rt.lastAutoTradeReason = rt.pausedReason;
    appendExecutionLog(rt, {
      id: `vlog_${Date.now()}`,
      timestamp: new Date().toISOString(),
      direction: signalSnapshot.signal,
      asset: signalSnapshot.asset,
      channel: cfg.channel,
      confidenceScore: signalSnapshot.confidenceScore,
      status: 'blocked_risk',
      detail: rt.pausedReason,
    });
    return;
  }

  if (applyLossLimitPauseIfReached(rt, userId)) {
    rt.lastAutoTradeStatus = 'blocked_risk';
    rt.lastAutoTradeReason = rt.pausedReason || 'Teto máximo de losses atingido.';
    return;
  }

  const now = Date.now();

  // Prevent stacking overlapping trades before the open trade expires (ALL modes)
  {
    const openTracker = rt.pendingOutcomeTrackers.find((t) => now < t.expiresAtMs);
    const expWindowMs = Math.max(45_000, (signalSnapshot.suggestedExpirationMinutes || 1) * 60_000);
    const openLog = rt.logs.find((l) => {
      if (l.isTest || l.direction === 'CTRL' || l.outcome !== 'pending') return false;
      if (l.status !== 'executed' && l.status !== 'deriv_confirmed' && l.status !== 'queued_bridge') return false;
      const ts = Date.parse(l.timestamp);
      return Number.isFinite(ts) && now - ts < expWindowMs;
    });
    if (openTracker || openLog) {
      const remWaitSec = openTracker
        ? Math.max(1, Math.ceil((openTracker.expiresAtMs - now) / 1000))
        : Math.max(1, Math.ceil((expWindowMs - (now - Date.parse(openLog!.timestamp))) / 1000));
      rt.lastAutoTradeStatus = 'cooldown';
      rt.lastAutoTradeReason = `Aguardando liquidação da ordem aberta (${remWaitSec}s) — evita perdas empilhadas.`;
      return;
    }
  }

  // Strict 1-order-per-candle idempotency lock across ALL modes (prevents spam-clicking on tick updates)
  const tfSec =
    signalSnapshot.timeframe === '15m' ? 900 : signalSnapshot.timeframe === '5m' ? 300 : 60;
  const effectiveCooldownSec = Math.max(tfSec, Math.max(0, cfg.cooldownSeconds));
  const cooldownMs = isValidatedShockFade ? 0 : effectiveCooldownSec * 1000;
  const barBucket = Math.floor(now / (tfSec * 1000));
  const dedupeKey = `${signalSnapshot.asset}_${signalSnapshot.timeframe}_bar_${barBucket}`;
  if (rt.lastDispatchedKey === dedupeKey) {
    rt.lastAutoTradeStatus = 'cooldown';
    rt.lastAutoTradeReason = `Ordem já disparada neste candle (${signalSnapshot.timeframe}) — aguardando próxima vela.`;
    return;
  }
  if (cooldownMs > 0 && rt.lastDispatchedAtMs > 0 && now - rt.lastDispatchedAtMs < cooldownMs) {
    const remSec = Math.max(1, Math.ceil((cooldownMs - (now - rt.lastDispatchedAtMs)) / 1000));
    rt.lastAutoTradeStatus = 'cooldown';
    rt.lastAutoTradeReason = `Aguardando ${remSec}s (mínimo 1 ordem por vela) para evitar entradas duplicadas.`;
    return;
  }

  // Static-frame duplicate safety guard (protects against double-firing on frozen screens even with cooldown=0)
  const seriesTail = (cvRes?.normalizedSeries || [])
    .slice(-6)
    .map((c) => `${c.open.toFixed(5)}:${c.high.toFixed(5)}:${c.low.toFixed(5)}:${c.close.toFixed(5)}`)
    .join('|');
  const frameHash = crypto
    .createHash('sha1')
    .update(`${signalSnapshot.asset}:${signalSnapshot.timeframe}:${signalSnapshot.signal}:${seriesTail}`)
    .digest('hex')
    .slice(0, 16);
  if (seriesTail && rt.lastDispatchedFrameHash === frameHash) {
    rt.lastAutoTradeStatus = 'cooldown';
    rt.lastAutoTradeReason = 'Mesma formação de candles já operada — aguardando novo candle.';
    return;
  }

  // Channel A: Free Local Bridge (Zero API — Chrome/Edge Extension or Python Desktop Clicker)
  if (cfg.channel === 'free_local_bridge') {
    if (rt.pendingCommand) {
      rt.lastAutoTradeStatus = 'pending_cmd';
      rt.lastAutoTradeReason = 'Aguardando confirmação do clique anterior na ponte.';
      return;
    }

    rt.lastDispatchedAtMs = now;
    rt.lastDispatchedKey = dedupeKey;
    rt.lastDispatchedFrameHash = frameHash;
    rt.tradesDispatchedToday += 1;

    const cmdId = `vcmd_${now}_${crypto.randomBytes(4).toString('hex')}`;
    const command: VisionBridgeCommand = {
      id: cmdId,
      direction: signalSnapshot.signal,
      asset: signalSnapshot.asset,
      timeframe: signalSnapshot.timeframe,
      confidenceScore: signalSnapshot.confidenceScore,
      confirmationLevel: signalSnapshot.confirmationLevel,
      expirationMinutes: signalSnapshot.suggestedExpirationMinutes || 1,
      isTest: false,
      callClickX: cfg.callClickX,
      callClickY: cfg.callClickY,
      putClickX: cfg.putClickX,
      putClickY: cfg.putClickY,
      callSelector: cfg.callSelector,
      putSelector: cfg.putSelector,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(Math.max(now, now + rt.clientClockOffsetMs) + 30000).toISOString(),
    };

    rt.pendingCommand = command;
    rt.pendingCommandServerExpiresAtMs = now + 5000;
    rt.lastAutoTradeStatus = 'dispatched';
    rt.lastAutoTradeReason = `Ordem ${command.direction} (${command.confidenceScore}%) disparada agora.`;
    appendExecutionLog(rt, {
      id: cmdId,
      timestamp: command.createdAt,
      direction: command.direction,
      asset: command.asset,
      channel: 'free_local_bridge',
      confidenceScore: command.confidenceScore,
      status: 'queued_bridge',
      outcome: 'pending',
      detail: `Ordem ${command.direction} (${command.confidenceScore}%) enviada para a ponte local gratuita (${command.asset}).`,
      strategyId: signalSnapshot.strategyId,
      patterns: [...signalSnapshot.patternsIdentified],
      marketRegime: signalSnapshot.indicatorsSummary.volatilityLabel,
      adx14: signalSnapshot.indicatorsSummary.adx14 ?? null,
      rsi14: signalSnapshot.indicatorsSummary.rsi14,
      bbZ: signalSnapshot.indicatorsSummary.bbZ,
      opposingWickPct: signalSnapshot.indicatorsSummary.opposingWickPct,
      institutionalBias: signalSnapshot.institutionalFootprint?.bias,
      conflictsCount: signalSnapshot.conflictsDetected?.length ?? 0,
    });

    // Register automatic real-price WIN/LOSS tracker without adding any delay to the click!
    const isRealFeed = cvRes?.engineUsed === 'authorized-feed';
    const isOtcVisualOnly = !isRealFeed && isOtcOrBrokerCompositeAsset(command.asset);
    const feedLastClose =
      isRealFeed && cvRes?.normalizedSeries && cvRes.normalizedSeries.length > 0
        ? cvRes.normalizedSeries[cvRes.normalizedSeries.length - 1].close
        : null;
    const tracker: PendingVisionOutcomeTracker = {
      logId: cmdId,
      asset: command.asset,
      timeframe: command.timeframe,
      direction: command.direction,
      entryPrice: feedLastClose !== null && Number.isFinite(feedLastClose) ? feedLastClose : null,
      entryPriceSource: isRealFeed
        ? 'authorized-feed'
        : isOtcVisualOnly
          ? 'otc-visual-only'
          : 'screen-lookup',
      entryTimeMs: now,
      expiresAtMs: now + Math.max(1, command.expirationMinutes) * 60_000,
      awaitingEntryFetch: !isRealFeed && !isOtcVisualOnly,
    };
    rt.pendingOutcomeTrackers = [tracker, ...rt.pendingOutcomeTrackers].slice(0, 30);
    if (!isRealFeed && !isOtcVisualOnly) {
      // Non-blocking entry quote lookup for non-OTC assets (zero added click latency)
      void fetchRealMarketCandles(command.asset, command.timeframe, true)
        .then((mkt) => {
          if (mkt.live && mkt.candles.length > 0) {
            tracker.entryPrice = mkt.candles[mkt.candles.length - 1].close;
            tracker.entryPriceSource = mkt.sourceName;
          }
        })
        .catch(() => {})
        .finally(() => {
          tracker.awaitingEntryFetch = false;
        });
    }

    syncExecutionIntoSession(userId, session);
    broadcastToUser(userId, 'vision:auto_order', { command, session });
    return;
  }

  // Channel B: Deriv Free Native WebSocket Execution (Zero extra fees/APIs)
  if (cfg.channel === 'deriv_free_ws') {
    if (rt.derivInFlight) return;

    const derivSymbol = mapAssetToDerivSymbol(signalSnapshot.asset);
    const cred = getStoredDerivCredential(userId);
    if (!cred || !cred.scopes.includes('trade')) {
      rt.config.enabled = false;
      rt.pausedReason = 'Conecte sua conta Deriv (Token Read + Trade) na aba Corretora para operar pelo canal Deriv Grátis.';
      saveExecConfigState(userId, rt.config);
      rt.lastAutoTradeStatus = 'blocked_risk';
      rt.lastAutoTradeReason = rt.pausedReason;
      appendExecutionLog(rt, {
        id: `vlog_${now}`,
        timestamp: new Date(now).toISOString(),
        direction: signalSnapshot.signal,
        asset: signalSnapshot.asset,
        channel: 'deriv_free_ws',
        confidenceScore: signalSnapshot.confidenceScore,
        status: 'blocked_risk',
        detail: rt.pausedReason,
      });
      return;
    }

    if (!derivSymbol) {
      const unsupportedReason = `Ativo ${signalSnapshot.asset} não opera na Deriv WS; use o canal Ponte Grátis Sem API para Stockity/Quotex/Exness/MT5.`;
      rt.lastAutoTradeStatus = 'blocked_risk';
      rt.lastAutoTradeReason = unsupportedReason;
      appendExecutionLog(rt, {
        id: `vlog_${now}`,
        timestamp: new Date(now).toISOString(),
        direction: signalSnapshot.signal,
        asset: signalSnapshot.asset,
        channel: 'deriv_free_ws',
        confidenceScore: signalSnapshot.confidenceScore,
        status: 'blocked_risk',
        detail: unsupportedReason,
      });
      return;
    }

    const execSession = getOrCreateSession(userId);
    syncSessionConnection(execSession);
    const derivTfSec = signalSnapshot.timeframe === '1m' ? 60 : signalSnapshot.timeframe === '5m' ? 300 : 900;
    const derivBarBucket = Math.floor(now / (derivTfSec * 1000));
    const idempotencyKey = `vision_deriv_${derivSymbol}_${signalSnapshot.timeframe}_${signalSnapshot.signal}_${derivBarBucket}`;
    const risk = evaluateRiskLimits({
      config: execSession.config,
      operations: execSession.operations,
      authorizedBalance: cred.balance,
      idempotencyKey,
    });

    if (!risk.allowed) {
      const riskReason = risk.reason || 'Bloqueado pelos limites de risco configurados.';
      if (risk.mustPause) {
        rt.config.enabled = false;
        rt.pausedReason = riskReason;
        saveExecConfigState(userId, rt.config);
      }
      rt.lastAutoTradeStatus = 'blocked_risk';
      rt.lastAutoTradeReason = riskReason;
      appendExecutionLog(rt, {
        id: `vlog_${now}`,
        timestamp: new Date(now).toISOString(),
        direction: signalSnapshot.signal,
        asset: signalSnapshot.asset,
        channel: 'deriv_free_ws',
        confidenceScore: signalSnapshot.confidenceScore,
        status: 'blocked_risk',
        detail: riskReason,
      });
      return;
    }

    const prevDispatchedAtMs = rt.lastDispatchedAtMs;
    const prevDispatchedKey = rt.lastDispatchedKey;
    const prevDispatchedFrameHash = rt.lastDispatchedFrameHash;
    rt.derivInFlight = true;
    rt.lastDispatchedAtMs = now;
    rt.lastDispatchedKey = dedupeKey;
    rt.lastDispatchedFrameHash = frameHash;

    try {
      const expMinutes = Math.max(1, Math.min(15, signalSnapshot.suggestedExpirationMinutes || execSession.config.expirationMinutes || 1));
      const brokerRes = await executeDerivOrder({
        userId,
        asset: derivSymbol,
        direction: signalSnapshot.signal,
        amount: execSession.config.entryAmount,
        expirationMinutes: expMinutes,
        idempotencyKey,
      });

      if (!brokerRes.executed) {
        // Allow retry on next valid cycle after transient broker/network rejection
        rt.lastDispatchedAtMs = prevDispatchedAtMs;
        rt.lastDispatchedKey = prevDispatchedKey;
        rt.lastDispatchedFrameHash = prevDispatchedFrameHash;
        rt.lastAutoTradeStatus = 'blocked_risk';
        rt.lastAutoTradeReason = brokerRes.reason;
        appendExecutionLog(rt, {
          id: `vlog_${now}`,
          timestamp: new Date(now).toISOString(),
          direction: signalSnapshot.signal,
          asset: signalSnapshot.asset,
          channel: 'deriv_free_ws',
          confidenceScore: signalSnapshot.confidenceScore,
          status: 'failed',
          detail: brokerRes.reason,
        });
        return;
      }

      rt.tradesDispatchedToday += 1;
      rt.lastAutoTradeStatus = 'dispatched';
      rt.lastAutoTradeReason = `Ordem ${signalSnapshot.signal} (${signalSnapshot.confidenceScore}%) executada na Deriv WS (${signalSnapshot.asset}).`;
      const logId = `vdrv_${brokerRes.brokerOrderId}`;
      const newOp: TradeOperation = {
        id: `op_${Date.now()}_${brokerRes.brokerOrderId}`,
        userId,
        idempotencyKey,
        asset: signalSnapshot.asset,
        direction: signalSnapshot.signal,
        amount: brokerRes.buyPrice ?? execSession.config.entryAmount,
        expirationMinutes: expMinutes,
        decisionReason: `[LOXUS VISION ${signalSnapshot.confidenceScore}%] ${signalSnapshot.explanation}`.slice(0, 390),
        result: 'pending',
        pnl: 0,
        orderStatus: 'confirmed',
        brokerOrderId: brokerRes.brokerOrderId,
        aiModelUsed: 'loxus-vision-18-fatores',
        executedAt: new Date(now).toISOString(),
      };
      execSession.operations = [newOp, ...execSession.operations];
      syncSessionConnection(execSession);

      appendExecutionLog(rt, {
        id: logId,
        timestamp: newOp.executedAt,
        direction: signalSnapshot.signal,
        asset: signalSnapshot.asset,
        channel: 'deriv_free_ws',
        confidenceScore: signalSnapshot.confidenceScore,
        status: 'deriv_confirmed',
        outcome: 'pending',
        detail: brokerRes.reason,
        strategyId: signalSnapshot.strategyId,
        patterns: [...signalSnapshot.patternsIdentified],
        marketRegime: signalSnapshot.indicatorsSummary.volatilityLabel,
        adx14: signalSnapshot.indicatorsSummary.adx14 ?? null,
        rsi14: signalSnapshot.indicatorsSummary.rsi14,
        bbZ: signalSnapshot.indicatorsSummary.bbZ,
        opposingWickPct: signalSnapshot.indicatorsSummary.opposingWickPct,
        institutionalBias: signalSnapshot.institutionalFootprint?.bias,
        conflictsCount: signalSnapshot.conflictsDetected?.length ?? 0,
      });

      broadcastToUser(userId, 'operation:confirmed', {
        operation: newOp,
        connection: execSession.connection,
      });

      watchDerivContractSettlement({
        userId,
        contractId: brokerRes.brokerOrderId,
        expirationMinutes: expMinutes,
        onSettled: (settlement) => {
          const target = execSession.operations.find(
            (o) => o.brokerOrderId === settlement.contractId
          );
          if (target) {
            target.result = settlement.result;
            target.pnl = settlement.pnl;
            target.orderStatus = 'settled';
          }
          syncSessionConnection(execSession);
          const logTarget = rt.logs.find((l) => l.id === logId);
          if (logTarget && (settlement.result === 'win' || settlement.result === 'loss')) {
            logTarget.outcome = settlement.result;
            if (settlement.result === 'loss') {
              rt.lastLossAtMs = Date.now();
            }
            recordVisionOutcomeForLearning(rt, logTarget, settlement.result, userId);
          }
          applyLossLimitPauseIfReached(rt, userId);
          const updatedMetrics = computeSessionMetrics(execSession.operations);
          if (
            execSession.config.goalAmount > 0 &&
            updatedMetrics.confirmedNetPnl >= execSession.config.goalAmount
          ) {
            rt.config.enabled = false;
            rt.pausedReason = 'Meta atingida! Auto-execução encerrada com sucesso.';
            saveExecConfigState(userId, rt.config);
          }

          if (target) {
            broadcastToUser(userId, 'operation:settled', {
              operation: { ...target },
              connection: execSession.connection,
              snapshot: buildSnapshotFromSession(execSession),
            });
          }
          const refreshed = getOrCreateVisionSession(userId);
          broadcastToUser(userId, 'vision:status', { session: refreshed });
        },
      });
    } finally {
      rt.derivInFlight = false;
    }
  }
}

export function normalizeDetectedTimeframe(raw?: string | null): Timeframe | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/^(m1|1m|1\s*min|1\s*minuto|1\s*minute|60\s*s|60\s*seg|60)$/.test(s)) return '1m';
  if (/^(m5|5m|5\s*min|5\s*minutos|5\s*minutes|300\s*s|300\s*seg|300)$/.test(s)) return '5m';
  if (/^(m15|15m|15\s*min|15\s*minutos|15\s*minutes|900\s*s|900\s*seg|900)$/.test(s)) return '15m';
  return null;
}

export async function processVisionFrameCycle(params: {
  userId: string;
  mode: 'screen_png' | 'authorized_feed';
  imageBase64?: string;
  clientDevice?: 'web' | 'windows' | 'android';
  calibrationOverride?: Partial<VisionCalibration>;
  skipAutoTrade?: boolean;
  detectedAsset?: string;
  detectedTimeframe?: string;
  detectedPlatform?: string;
}): Promise<{
  session: VisionSessionState;
  cvResult: VisionCvExtractionResult;
  signalSnapshot: VisionAnalysisSnapshot;
}> {
  const session = getOrCreateVisionSession(params.userId);
  const rtSync = getOrCreateExecutionRuntime(params.userId);
  const prevAsset = session.calibration.asset;
  const prevTimeframe = session.calibration.timeframe;

  if (params.calibrationOverride) {
    session.calibration = sanitizeCalibration(
      params.userId,
      params.calibrationOverride,
      session.calibration
    );
    session.platformSource = session.calibration.platformSource;
  }

  // Auto-sync real detected market, M1/M5/M15 timeframe, and broker platform only from visual captures
  if (params.mode === 'screen_png') {
    const autoPatch: Partial<VisionCalibration> = {};
    if (typeof params.detectedAsset === 'string' && params.detectedAsset.trim().length >= 2) {
      autoPatch.asset = normalizeUniversalAssetSymbol(params.detectedAsset);
    }
    const parsedTf = normalizeDetectedTimeframe(params.detectedTimeframe);
    if (parsedTf) {
      autoPatch.timeframe = parsedTf;
    }
    if (
      params.detectedPlatform === 'stockity_screen' ||
      params.detectedPlatform === 'tradingview_screen' ||
      params.detectedPlatform === 'exness_mt_screen' ||
      params.detectedPlatform === 'quotex_iq_screen' ||
      params.detectedPlatform === 'puma_screen' ||
      params.detectedPlatform === 'universal_screen' ||
      params.detectedPlatform === 'deriv_feed'
    ) {
      autoPatch.platformSource = params.detectedPlatform;
    }
    if (Object.keys(autoPatch).length > 0) {
      session.calibration = sanitizeCalibration(params.userId, autoPatch, session.calibration);
      session.platformSource = session.calibration.platformSource;
    }
  }
  if (
    session.calibration.asset !== prevAsset ||
    session.calibration.timeframe !== prevTimeframe
  ) {
    // Switching market or timeframe must immediately clear previous candle hash deduplication
    rtSync.lastDispatchedFrameHash = '';
  }

  if (
    params.clientDevice === 'web' ||
    params.clientDevice === 'windows' ||
    params.clientDevice === 'android'
  ) {
    session.clientDevice = params.clientDevice;
  }

  const cal = session.calibration;
  const statusBeforeAwait = session.status;
  let cvResult: VisionCvExtractionResult;
  let signalSnapshot: VisionAnalysisSnapshot;

  if (params.mode === 'authorized_feed') {
    const market = await fetchRealMarketCandles(cal.asset, cal.timeframe, true);
    const tfSec = cal.timeframe === '1m' ? 60 : cal.timeframe === '5m' ? 300 : 900;
    const lastBar = market.candles.length > 0 ? market.candles[market.candles.length - 1] : null;
    const lastBarSec = lastBar
      ? lastBar.time > 1e12
        ? Math.floor(lastBar.time / 1000)
        : lastBar.time
      : 0;
    const candleAgeSec = lastBarSec > 1e9 ? Math.floor(Date.now() / 1000) - lastBarSec : 0;
    const isStaleFeed = lastBarSec > 1e9 && candleAgeSec > tfSec * 3;
    if (!market.live || market.candles.length < 15 || isStaleFeed) {
      cvResult = {
        readingAvailable: false,
        engineUsed: 'authorized-feed',
        reason: isStaleFeed
          ? `Feed desatualizado (${candleAgeSec}s sem novo candle em ${cal.asset} ${cal.timeframe}) — entrada bloqueada por segurança.`
          : `Leitura indisponível: feed de mercado em tempo real para ${cal.asset} não respondeu.`,
        frameWidth: 0,
        frameHeight: 0,
        roiPixels: { x: 0, y: 0, w: 0, h: 0 },
        candles: [],
        normalizedSeries: [],
        supportLevelsPx: [],
        resistanceLevelsPx: [],
        sequencesDetected: [],
        qualityScore: 0,
        bullishCount: 0,
        bearishCount: 0,
      };
      signalSnapshot = buildUnavailableVisionSnapshot({
        asset: cal.asset,
        timeframe: cal.timeframe,
        platformSource: cal.platformSource,
        reason: cvResult.reason,
      });
      const stoppedDuringAwait =
        (statusBeforeAwait === 'reading' || statusBeforeAwait === 'unavailable') &&
        (session.status === 'paused' || session.status === 'idle');
      if (!stoppedDuringAwait) {
        session.status = 'unavailable';
      }
    } else {
      const recent = market.candles.slice(-45);
      cvResult = {
        readingAvailable: true,
        engineUsed: 'authorized-feed',
        reason: `Leitura ativa via feed oficial (${market.sourceName}) · ${recent.length} candles sincronizados.`,
        frameWidth: 0,
        frameHeight: 0,
        roiPixels: { x: 0, y: 0, w: 0, h: 0 },
        candles: [],
        normalizedSeries: recent,
        supportLevelsPx: [],
        resistanceLevelsPx: [],
        sequencesDetected: [],
        qualityScore: 95,
        bullishCount: recent.filter((c) => c.close > c.open).length,
        bearishCount: recent.filter((c) => c.close < c.open).length,
      };
      const rt = getOrCreateExecutionRuntime(params.userId);
      signalSnapshot = analyzeVisionCandles({
        candles: recent,
        asset: cal.asset,
        timeframe: cal.timeframe,
        platformSource: cal.platformSource,
        strictMode: cal.strictMode,
        sniperMode: typeof cal.sniperMode === 'boolean' ? cal.sniperMode : rt.selfImprovement.activeParams.sniperMode,
        adaptiveParams: rt.selfImprovement.activeParams,
        priceScaleCalibrated: true,
        liveStats: {
          wins: rt.selfImprovement.demoWins,
          losses: rt.selfImprovement.demoLosses,
          consecutiveLosses: rt.consecutiveLosses,
        },
      });
      const stoppedDuringAwait =
        (statusBeforeAwait === 'reading' || statusBeforeAwait === 'unavailable') &&
        (session.status === 'paused' || session.status === 'idle');
      if (!stoppedDuringAwait) {
        session.status = 'reading';
      }
    }
  } else {
    if (params.imageBase64 && params.imageBase64.startsWith('data:image/')) {
      lastCapturedFramesByUser.set(params.userId, {
        dataUrl: params.imageBase64,
        capturedAt: new Date().toISOString(),
      });
    }
    cvResult = await extractCandlesFromPngFrame(params.imageBase64 || '', cal);
    if (!cvResult.readingAvailable) {
      signalSnapshot = buildUnavailableVisionSnapshot({
        asset: cal.asset,
        timeframe: cal.timeframe,
        platformSource: cal.platformSource,
        reason: cvResult.reason,
      });
      const stoppedDuringAwait =
        (statusBeforeAwait === 'reading' || statusBeforeAwait === 'unavailable') &&
        (session.status === 'paused' || session.status === 'idle');
      if (!stoppedDuringAwait) {
        session.status = 'unavailable';
      }
    } else {
      const rt = getOrCreateExecutionRuntime(params.userId);
      signalSnapshot = analyzeVisionCandles({
        candles: cvResult.normalizedSeries,
        asset: cal.asset,
        timeframe: cal.timeframe,
        platformSource: cal.platformSource,
        strictMode: cal.strictMode,
        sniperMode: typeof cal.sniperMode === 'boolean' ? cal.sniperMode : rt.selfImprovement.activeParams.sniperMode,
        adaptiveParams: rt.selfImprovement.activeParams,
        priceScaleCalibrated: false,
        visibleOverlaysDetected: cvResult.visibleOverlaysDetected,
        liveStats: {
          wins: rt.selfImprovement.demoWins,
          losses: rt.selfImprovement.demoLosses,
          consecutiveLosses: rt.consecutiveLosses,
        },
      });
      if (cvResult.candles.length < 14 && signalSnapshot.signal !== 'NO_ENTRY') {
        signalSnapshot.confidenceScore = Math.min(signalSnapshot.confidenceScore, 82);
        signalSnapshot.entryTimingMessage =
          `Poucos candles visíveis na tela (${cvResult.candles.length}/14) — diminua o zoom do gráfico para elevar a assertividade.`;
      }
      const stoppedDuringAwait =
        (statusBeforeAwait === 'reading' || statusBeforeAwait === 'unavailable') &&
        (session.status === 'paused' || session.status === 'idle');
      if (!stoppedDuringAwait) {
        session.status = 'reading';
      }
    }
  }

  session.lastCvResult = cvResult;
  session.lastSignal = signalSnapshot;
  session.lastUpdatedAt = new Date().toISOString();

  const stoppedWhileAnalyzing =
    (statusBeforeAwait === 'reading' || statusBeforeAwait === 'unavailable') &&
    (session.status === 'paused' || session.status === 'idle');

  if (!params.skipAutoTrade && !stoppedWhileAnalyzing) {
    await maybeDispatchVisionAutoTrade({
      userId: params.userId,
      session,
      signalSnapshot,
    });
  }

  // Run outcome verification in the background so external market HTTP lookups NEVER stall live entry dispatch
  void checkPendingVisionOutcomes(params.userId).catch(() => {});

  syncExecutionIntoSession(params.userId, session);

  broadcastToUser(params.userId, 'vision:update', {
    session,
    cvResult,
    signalSnapshot,
  });

  if (signalSnapshot.signal === 'CALL' || signalSnapshot.signal === 'PUT') {
    broadcastToUser(params.userId, 'vision:signal', {
      signalSnapshot,
    });
  }

  return { session, cvResult, signalSnapshot };
}

export const DEFAULT_VISION_SCANNER_ASSETS = [
  'BTC/USD',
  'ETH/USD',
  'SOL/USD',
  'XRP/USD',
  'BNB/USD',
  'ADA/USD',
  'DOGE/USD',
  'AVAX/USD',
  'LINK/USD',
  'LTC/USD',
  'EUR/USD',
  'GBP/USD',
  'USD/JPY',
  'AUD/USD',
  'USD/CAD',
  'USD/CHF',
];

export interface VisionScannerItem {
  asset: string;
  timeframe: Timeframe;
  sourceName: string;
  signal: VisionAnalysisSnapshot['signal'];
  confidenceScore: number;
  bbZ: number;
  absBbZ: number;
  distanceToShockPct: number;
  rsi14: number | null;
  candleAgeSec: number;
  explanation: string;
  strategyId?: VisionStrategyId;
  patternsIdentified: string[];
  snapshot: VisionAnalysisSnapshot;
}

export interface VisionScannerReport {
  scannedPairs: number;
  livePairs: number;
  stalePairs: number;
  unavailablePairs: number;
  elapsedMs: number;
  scannedAt: string;
  approvedSignals: VisionScannerItem[];
  closestSetups: VisionScannerItem[];
}

export async function scanVisionMultiMarkets(params?: {
  userId?: string;
  assets?: string[];
  timeframes?: Timeframe[];
}): Promise<VisionScannerReport> {
  const startedAt = Date.now();
  const assets = (params?.assets?.length ? params.assets : DEFAULT_VISION_SCANNER_ASSETS)
    .map((a) => normalizeUniversalAssetSymbol(a))
    .filter((a, i, arr) => a.length >= 3 && arr.indexOf(a) === i)
    .slice(0, 24);
  const timeframes: Timeframe[] = (
    params?.timeframes?.length ? params.timeframes : (['1m', '5m'] as Timeframe[])
  ).filter((tf): tf is Timeframe => tf === '1m' || tf === '5m' || tf === '15m');

  const rt = params?.userId ? getOrCreateExecutionRuntime(params.userId) : null;
  const adaptiveParams = rt ? rt.selfImprovement.activeParams : createDefaultVisionAdaptiveParams();
  const liveStats = rt
    ? {
        wins: rt.selfImprovement.demoWins,
        losses: rt.selfImprovement.demoLosses,
        consecutiveLosses: rt.consecutiveLosses,
      }
    : undefined;

  const jobs: Array<{ asset: string; timeframe: Timeframe }> = [];
  for (const asset of assets) {
    for (const timeframe of timeframes) {
      jobs.push({ asset, timeframe });
    }
  }

  let livePairs = 0;
  let stalePairs = 0;
  let unavailablePairs = 0;
  const items: VisionScannerItem[] = [];

  const batchSize = 8;
  for (let i = 0; i < jobs.length; i += batchSize) {
    const chunk = jobs.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      chunk.map(async ({ asset, timeframe }) => {
        const market = await fetchRealMarketCandles(asset, timeframe, false);
        if (!market.live || market.candles.length < 25) {
          return { status: 'unavailable' as const };
        }
        const tfSec = timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : 900;
        const lastBar = market.candles[market.candles.length - 1];
        const lastBarSec = lastBar.time > 1e12 ? Math.floor(lastBar.time / 1000) : lastBar.time;
        const candleAgeSec = lastBarSec > 1e9 ? Math.floor(Date.now() / 1000) - lastBarSec : 0;
        if (lastBarSec > 1e9 && candleAgeSec > tfSec * 3) {
          return { status: 'stale' as const };
        }
        const snapshot = analyzeVisionCandles({
          candles: market.candles,
          asset,
          timeframe,
          platformSource: 'deriv_feed',
          strictMode: true,
          sniperMode: true,
          adaptiveParams,
          priceScaleCalibrated: true,
          liveStats,
        });
        const bbZ = Number.isFinite(snapshot.indicatorsSummary.bbZ)
          ? Number(snapshot.indicatorsSummary.bbZ)
          : 0;
        const absBbZ = Math.abs(bbZ);
        return {
          status: 'live' as const,
          item: {
            asset,
            timeframe,
            sourceName: market.sourceName,
            signal: snapshot.signal,
            confidenceScore: snapshot.confidenceScore,
            bbZ: Number(bbZ.toFixed(2)),
            absBbZ: Number(absBbZ.toFixed(2)),
            distanceToShockPct: Number(Math.min(100, (absBbZ / 3.2) * 100).toFixed(1)),
            rsi14: snapshot.indicatorsSummary.rsi14,
            candleAgeSec,
            explanation: snapshot.explanation,
            strategyId: snapshot.strategyId,
            patternsIdentified: snapshot.patternsIdentified,
            snapshot,
          } satisfies VisionScannerItem,
        };
      })
    );

    for (const r of results) {
      if (r.status !== 'fulfilled') {
        unavailablePairs += 1;
      } else if (r.value.status === 'unavailable') {
        unavailablePairs += 1;
      } else if (r.value.status === 'stale') {
        stalePairs += 1;
      } else {
        livePairs += 1;
        items.push(r.value.item);
      }
    }
  }

  const approvedSignals = items
    .filter((it) => it.signal === 'CALL' || it.signal === 'PUT')
    .sort((a, b) => b.confidenceScore - a.confidenceScore || b.absBbZ - a.absBbZ);

  const closestSetups = items
    .filter((it) => it.signal === 'NO_ENTRY')
    .sort((a, b) => b.absBbZ - a.absBbZ || b.confidenceScore - a.confidenceScore)
    .slice(0, 8);

  return {
    scannedPairs: jobs.length,
    livePairs,
    stalePairs,
    unavailablePairs,
    elapsedMs: Date.now() - startedAt,
    scannedAt: new Date().toISOString(),
    approvedSignals,
    closestSetups,
  };
}

