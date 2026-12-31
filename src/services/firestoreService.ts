import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BrokerConnectionState,
  RiseFallOperationRecord,
  SystemLogEntry,
  TradeOperation,
  TradingConfig,
  VisionAnalysisSnapshot,
  VisionCalibration,
  VisionSignalRecord,
} from '../types/loxus';

export function buildDefaultTradingConfig(userId: string): TradingConfig {
  return {
    userId,
    entryMode: 'fixed',
    entryAmount: 10,
    maxEntryLimit: 20,
    expirationMinutes: 1,
    selectedAsset: 'R_100',
    timeframe: '1m',
    selectedAiModelId: '',
    selectedAiModelName: 'Nenhum modelo selecionado',
    selectedAiProvider: 'BazaarLink',
    autoModeAuthorized: false,
    goalType: 'daily',
    goalAmount: 100,
    goalStatus: 'active',
    consecutiveLossLimit: 2,
    maxLossPerTrade: 20,
    maxDailyLoss: 60,
    maxConcurrentExposure: 1,
    autoPauseEnabled: true,
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: (user.email || 'usuario@loxus.ai').slice(0, 256),
        displayName: (user.displayName || user.email?.split('@')[0] || 'Operador LOXUS').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          email: (user.email || 'usuario@loxus.ai').slice(0, 256),
          displayName: (user.displayName || user.email?.split('@')[0] || 'Operador LOXUS').slice(0, 120),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadOrCreateTradingConfig(userId: string): Promise<TradingConfig> {
  const path = `users/${userId}/configs/default`;
  try {
    const ref = doc(db, 'users', userId, 'configs', 'default');
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const saved = snap.data() as TradingConfig;
      // The old selection belonged to another gateway and must not be reused.
      if (saved.selectedAiGateway !== 'bazaarlink') {
        return { ...saved, selectedAiModelId: '', selectedAiModelName: 'Nenhum modelo selecionado', selectedAiProvider: 'BazaarLink', selectedAiGateway: 'bazaarlink' };
      }
      return saved;
    }
    const defaults = buildDefaultTradingConfig(userId);
    await setDoc(ref, {
      ...defaults,
      updatedAt: serverTimestamp(),
    });
    return defaults;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveTradingConfig(userId: string, config: TradingConfig): Promise<void> {
  const path = `users/${userId}/configs/default`;
  const clampedEntry = Math.min(Math.max(1, config.entryAmount), Math.max(1, config.maxEntryLimit));
  const payload: Record<string, unknown> = {
    userId,
    entryMode: config.entryMode,
    entryAmount: clampedEntry,
    maxEntryLimit: Math.max(1, Math.min(100000, config.maxEntryLimit)),
    expirationMinutes: Math.max(1, Math.min(60, config.expirationMinutes)),
    selectedAsset: config.selectedAsset.slice(0, 24),
    timeframe: config.timeframe,
    selectedAiModelId: config.selectedAiModelId.slice(0, 160),
    selectedAiModelName: config.selectedAiModelName.slice(0, 160),
    selectedAiProvider: config.selectedAiProvider.slice(0, 100),
    selectedAiGateway: 'bazaarlink',
    autoModeAuthorized: Boolean(config.autoModeAuthorized),
    goalType: config.goalType,
    goalAmount: Math.max(1, Math.min(1000000, config.goalAmount)),
    goalStatus: config.goalStatus,
    consecutiveLossLimit: Math.max(1, Math.min(20, config.consecutiveLossLimit)),
    maxLossPerTrade: Math.max(1, Math.min(100000, config.maxLossPerTrade)),
    maxDailyLoss: Math.max(1, Math.min(1000000, config.maxDailyLoss)),
    maxConcurrentExposure: Math.max(1, Math.min(10, config.maxConcurrentExposure)),
    autoPauseEnabled: Boolean(config.autoPauseEnabled),
    updatedAt: serverTimestamp(),
  };
  if (config.goalAchievedAt) {
    payload.goalAchievedAt = config.goalAchievedAt.slice(0, 64);
  }

  try {
    await setDoc(doc(db, 'users', userId, 'configs', 'default'), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveBrokerConnectionSnapshot(
  userId: string,
  connection: BrokerConnectionState
): Promise<void> {
  const docId = connection.brokerId === 'deriv' ? 'deriv' : 'polarium';
  const brokerName = docId === 'deriv' ? 'Deriv' : 'Polarium Broker';
  const path = `users/${userId}/brokerConnections/${docId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'brokerConnections', docId), {
      userId,
      brokerName,
      status: connection.status,
      environment: connection.environment,
      maskedAccountId: connection.maskedAccountId.slice(0, 64),
      authorizedBalance: Math.max(0, connection.authorizedBalance),
      statusMessage: connection.statusMessage.slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveOperationRecord(
  userId: string,
  operation: TradeOperation
): Promise<void> {
  const safeId = operation.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/operations/${safeId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'operations', safeId), {
      userId,
      idempotencyKey: operation.idempotencyKey.slice(0, 128),
      asset: operation.asset.slice(0, 24),
      direction: operation.direction,
      amount: Math.max(0.01, operation.amount),
      expirationMinutes: operation.expirationMinutes,
      decisionReason: operation.decisionReason.slice(0, 400),
      result: operation.result,
      pnl: operation.pnl,
      orderStatus: operation.orderStatus,
      brokerOrderId: operation.brokerOrderId.slice(0, 128),
      aiModelUsed: operation.aiModelUsed.slice(0, 160),
      executedAt: operation.executedAt.slice(0, 64),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSettledOperation(
  userId: string,
  operation: TradeOperation
): Promise<void> {
  const safeId = operation.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/operations/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'operations', safeId), {
      result: operation.result,
      pnl: operation.pnl,
      orderStatus: operation.orderStatus,
      brokerOrderId: operation.brokerOrderId.slice(0, 128),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadOperationsHistory(userId: string): Promise<TradeOperation[]> {
  const path = `users/${userId}/operations`;
  try {
    const q = query(
      collection(db, 'users', userId, 'operations'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(150)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<TradeOperation, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function clearOperationsHistory(userId: string): Promise<void> {
  const path = `users/${userId}/operations`;
  try {
    while (true) {
      const q = query(
        collection(db, 'users', userId, 'operations'),
        where('userId', '==', userId),
        limit(400)
      );
      const snap = await getDocs(q);
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 400) break;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function appendSystemLog(
  userId: string,
  level: 'info' | 'warning' | 'error' | 'risk',
  category: string,
  message: string
): Promise<void> {
  const logId = `log_${Date.now()}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  const path = `users/${userId}/logs/${logId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'logs', logId), {
      userId,
      level,
      category: category.slice(0, 64),
      message: message.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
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

export async function loadOrCreateVisionCalibration(userId: string): Promise<VisionCalibration> {
  const path = `users/${userId}/visionCalibrations/default`;
  try {
    const ref = doc(db, 'users', userId, 'visionCalibrations', 'default');
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as Omit<VisionCalibration, 'id'>;
      return {
        id: snap.id,
        ...data,
        sniperMode: typeof data.sniperMode === 'boolean' ? data.sniperMode : false,
      };
    }
    const defaults = buildDefaultVisionCalibration(userId);
    const { id: _id, ...rest } = defaults;
    await setDoc(ref, {
      ...rest,
      updatedAt: serverTimestamp(),
    });
    return defaults;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveVisionCalibration(
  userId: string,
  cal: VisionCalibration
): Promise<void> {
  const safeId = (cal.id || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/visionCalibrations/${safeId}`;
  const roiX = Math.max(0, Math.min(0.95, Number(cal.roiX) || 0));
  const roiY = Math.max(0, Math.min(0.95, Number(cal.roiY) || 0));
  const roiW = Math.max(0.05, Math.min(1 - roiX, Number(cal.roiW) || 0.5));
  const roiH = Math.max(0.05, Math.min(1 - roiY, Number(cal.roiH) || 0.5));
  const safeColorTol = Number.isFinite(Number(cal.colorTolerance))
    ? Math.max(0, Math.min(120, Math.round(Number(cal.colorTolerance))))
    : 62;
  const safeIntervalMs = Number.isFinite(Number(cal.captureIntervalMs))
    ? Math.max(0, Math.min(30000, Math.round(Number(cal.captureIntervalMs))))
    : 400;
  try {
    await setDoc(
      doc(db, 'users', userId, 'visionCalibrations', safeId),
      {
        userId,
        name: (cal.name || 'Calibração LOXUS VISION').slice(0, 80),
        platformSource: cal.platformSource,
        asset: (cal.asset || 'EUR/USD').slice(0, 32),
        timeframe: cal.timeframe,
        roiX,
        roiY,
        roiW,
        roiH,
        bullishHex: (cal.bullishHex || '#22C55E').slice(0, 12),
        bearishHex: (cal.bearishHex || '#EF4444').slice(0, 12),
        colorTolerance: safeColorTol,
        captureIntervalMs: safeIntervalMs,
        strictMode: Boolean(cal.strictMode),
        sniperMode: typeof cal.sniperMode === 'boolean' ? cal.sniperMode : false,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveVisionSignalRecord(
  userId: string,
  snapshot: VisionAnalysisSnapshot
): Promise<VisionSignalRecord> {
  const safeId = `vsig_${Date.now()}_${snapshot.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)}`;
  const path = `users/${userId}/visionSignals/${safeId}`;
  const record: Omit<VisionSignalRecord, 'id'> = {
    userId,
    asset: snapshot.asset.slice(0, 32),
    timeframe: snapshot.timeframe,
    platformSource: snapshot.platformSource,
    signal: snapshot.signal,
    confirmationLevel: snapshot.confirmationLevel,
    entryTiming: snapshot.entryTiming,
    suggestedExpirationMinutes: Math.max(1, Math.min(60, snapshot.suggestedExpirationMinutes || 1)),
    trend: snapshot.trend,
    confidenceScore: Math.max(0, Math.min(100, Math.round(snapshot.confidenceScore))),
    independentClusters: Math.max(0, Math.min(6, snapshot.independentClustersAgreed)),
    patternsSummary: (snapshot.patternsIdentified.join(', ') || 'Sem padrão clássico').slice(0, 240),
    explanation: snapshot.explanation.slice(0, 600),
    observedOutcome: 'pending',
    detectedAt: snapshot.detectedAt.slice(0, 64),
  };
  try {
    await setDoc(doc(db, 'users', userId, 'visionSignals', safeId), {
      ...record,
      createdAt: serverTimestamp(),
    });
    return { id: safeId, ...record };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVisionSignalOutcome(
  userId: string,
  signalId: string,
  outcome: 'win' | 'loss' | 'skipped'
): Promise<void> {
  const safeId = signalId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/visionSignals/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'visionSignals', safeId), {
      observedOutcome: outcome,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadVisionSignalsHistory(userId: string): Promise<VisionSignalRecord[]> {
  const path = `users/${userId}/visionSignals`;
  try {
    const q = query(
      collection(db, 'users', userId, 'visionSignals'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(120)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<VisionSignalRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function clearVisionSignalsHistory(userId: string): Promise<void> {
  const path = `users/${userId}/visionSignals`;
  try {
    while (true) {
      const q = query(
        collection(db, 'users', userId, 'visionSignals'),
        where('userId', '==', userId),
        limit(400)
      );
      const snap = await getDocs(q);
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 400) break;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadSystemLogs(userId: string): Promise<SystemLogEntry[]> {
  const path = `users/${userId}/logs`;
  try {
    const q = query(
      collection(db, 'users', userId, 'logs'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Omit<SystemLogEntry, 'id'> & {
        createdAt?: { toDate?: () => Date };
      };
      return {
        id: d.id,
        ...data,
        timestampIso: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRiseFallOperationRecord(
  userId: string,
  operation: RiseFallOperationRecord
): Promise<void> {
  const safeId = operation.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/riseFallOperations/${safeId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'riseFallOperations', safeId), {
      userId,
      idempotencyKey: operation.idempotencyKey.slice(0, 128),
      asset: operation.asset.slice(0, 24),
      contractType: operation.contractType,
      direction: operation.direction,
      allowEquals: Boolean(operation.allowEquals),
      duration: Math.max(1, Number(operation.duration || 1)),
      durationUnit: operation.durationUnit,
      stake: Math.max(0.01, Number(operation.stake || 0.35)),
      payout: Math.max(0, Number(operation.payout || 0)),
      entrySpot: Number(operation.entrySpot || 0),
      exitSpot: Number(operation.exitSpot || 0),
      result: operation.result,
      pnl: Number(operation.pnl || 0),
      orderStatus: operation.orderStatus,
      brokerOrderId: operation.brokerOrderId.slice(0, 128),
      mode: operation.mode,
      confidence: Math.max(0, Math.min(100, Number(operation.confidence || 0))),
      indicatorsSummary: operation.indicatorsSummary.slice(0, 240),
      decisionReason: operation.decisionReason.slice(0, 500),
      executedAt: operation.executedAt.slice(0, 64),
      settledAt: (operation.settledAt || '').slice(0, 64),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSettledRiseFallOperation(
  userId: string,
  operation: RiseFallOperationRecord
): Promise<void> {
  const safeId = operation.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `users/${userId}/riseFallOperations/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'riseFallOperations', safeId), {
      entrySpot: Number(operation.entrySpot || 0),
      exitSpot: Number(operation.exitSpot || 0),
      result: operation.result,
      pnl: Number(operation.pnl || 0),
      orderStatus: operation.orderStatus,
      settledAt: (operation.settledAt || new Date().toISOString()).slice(0, 64),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadRiseFallOperations(userId: string): Promise<RiseFallOperationRecord[]> {
  const path = `users/${userId}/riseFallOperations`;
  try {
    const q = query(
      collection(db, 'users', userId, 'riseFallOperations'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(150)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<RiseFallOperationRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveOperatorPatternRecord(
  userId: string,
  pattern: import('../types/loxus').OperatorPatternRecord
): Promise<void> {
  const safeId = pattern.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/operatorPatterns/${safeId}`;
  try {
    const ticks = pattern.last100Ticks.slice(-100).map((n) => Number(n));
    const vec = pattern.featureVector.slice(0, 10).map((n) => Number(n.toFixed(4)));
    while (vec.length < 10) vec.push(0);
    await setDoc(doc(db, 'users', userId, 'operatorPatterns', safeId), {
      userId,
      symbol: pattern.symbol.slice(0, 24),
      direction: pattern.direction,
      source: pattern.source,
      entryEpoch: Math.max(1, Number(pattern.entryEpoch || Math.floor(Date.now() / 1000))),
      entryTimeIso: pattern.entryTimeIso.slice(0, 64),
      utcHour: Math.max(0, Math.min(23, Number(pattern.utcHour || 0))),
      last100Ticks: ticks.length > 0 ? ticks : [0],
      candleSummary: pattern.candleSummary.slice(0, 240),
      priorTrend: pattern.priorTrend,
      volatilityPct: Math.max(0, Number(pattern.volatilityPct || 0)),
      momentumScore: Number(pattern.momentumScore || 0),
      marketContext: pattern.marketContext.slice(0, 240),
      featureVector: vec,
      result: pattern.result,
      pnl: Number(pattern.pnl || 0),
      settledAt: (pattern.settledAt || '').slice(0, 64),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOperatorPatternOutcome(
  userId: string,
  patternId: string,
  result: 'win' | 'loss',
  pnl: number,
  settledAt: string
): Promise<void> {
  const safeId = patternId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/operatorPatterns/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'operatorPatterns', safeId), {
      result,
      pnl: Number(pnl || 0),
      settledAt: settledAt.slice(0, 64),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadOperatorPatterns(
  userId: string
): Promise<import('../types/loxus').OperatorPatternRecord[]> {
  const path = `users/${userId}/operatorPatterns`;
  try {
    const q = query(
      collection(db, 'users', userId, 'operatorPatterns'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<import('../types/loxus').OperatorPatternRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveStrategyHunterRunSummary(
  userId: string,
  run: import('../types/loxus').StrategyHunterRunSummary
): Promise<void> {
  const safeId = run.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/strategyHunterRuns/${safeId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'strategyHunterRuns', safeId), {
      userId,
      optimizedAt: run.optimizedAt.slice(0, 64),
      combinationsTested: Math.max(1, Number(run.combinationsTested || 1)),
      indicesCovered: Math.max(1, Math.min(20, Number(run.indicesCovered || 10))),
      selectedStrategyId: (run.selectedStrategyId || 'none').slice(0, 128),
      selectedStrategyName: (run.selectedStrategyName || 'Sem seleção').slice(0, 180),
      bestIndex: (run.bestIndex || 'R_100').slice(0, 24),
      validatedWinRatePct: Math.max(0, Math.min(100, Number(run.validatedWinRatePct || 0))),
      totalTestTrades: Math.max(0, Number(run.totalTestTrades || 0)),
      totalTestWins: Math.max(0, Number(run.totalTestWins || 0)),
      totalTestLosses: Math.max(0, Number(run.totalTestLosses || 0)),
      totalNetPnlUnits: Number(run.totalNetPnlUnits || 0),
      topRankingSummary: (run.topRankingSummary || '').slice(0, 360),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadStrategyHunterRuns(
  userId: string
): Promise<import('../types/loxus').StrategyHunterRunSummary[]> {
  const path = `users/${userId}/strategyHunterRuns`;
  try {
    const q = query(
      collection(db, 'users', userId, 'strategyHunterRuns'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<import('../types/loxus').StrategyHunterRunSummary, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePhantomStrategyRecord(
  userId: string,
  strategy: import('../types/loxus').PhantomStrategyRecord
): Promise<void> {
  const safeId = strategy.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/phantomStrategies/${safeId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'phantomStrategies', safeId), {
      userId,
      strategyKey: strategy.strategyKey.slice(0, 128),
      name: strategy.name.slice(0, 160),
      version: Math.max(1, Number(strategy.version || 1)),
      parentStrategyId: (strategy.parentStrategyId || '').slice(0, 128),
      method: strategy.method,
      status: strategy.status,
      rejectionReason: (strategy.rejectionReason || '').slice(0, 400),
      winRatePct: Math.max(0, Math.min(100, Number(strategy.winRatePct || 0))),
      totalTrades: Math.max(0, Number(strategy.totalTrades || 0)),
      wins: Math.max(0, Number(strategy.wins || 0)),
      losses: Math.max(0, Number(strategy.losses || 0)),
      netPnl: Number(strategy.netPnl || 0),
      expectancy: Number(strategy.expectancy || 0),
      maxDrawdownPct: Math.max(0, Number(strategy.maxDrawdownPct || 0)),
      minSampleRequired: Math.max(1, Number(strategy.minSampleRequired || 12)),
      rulesSummary: (strategy.rulesSummary || '').slice(0, 400),
      indicatorsUsed: (strategy.indicatorsUsed || '').slice(0, 240),
      timeframe: strategy.timeframe,
      recommendedPairs: (strategy.recommendedPairs || '').slice(0, 180),
      genome: strategy.genome,
      backtestMetrics: strategy.backtestMetrics,
      demoMetrics: strategy.demoMetrics,
      realMetrics: strategy.realMetrics,
      createdIso: (strategy.createdIso || new Date().toISOString()).slice(0, 64),
      updatedIso: (strategy.updatedIso || new Date().toISOString()).slice(0, 64),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePhantomStrategyRecord(
  userId: string,
  strategy: import('../types/loxus').PhantomStrategyRecord
): Promise<void> {
  const safeId = strategy.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/phantomStrategies/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'phantomStrategies', safeId), {
      status: strategy.status,
      rejectionReason: (strategy.rejectionReason || '').slice(0, 400),
      winRatePct: Math.max(0, Math.min(100, Number(strategy.winRatePct || 0))),
      totalTrades: Math.max(0, Number(strategy.totalTrades || 0)),
      wins: Math.max(0, Number(strategy.wins || 0)),
      losses: Math.max(0, Number(strategy.losses || 0)),
      netPnl: Number(strategy.netPnl || 0),
      expectancy: Number(strategy.expectancy || 0),
      maxDrawdownPct: Math.max(0, Number(strategy.maxDrawdownPct || 0)),
      demoMetrics: strategy.demoMetrics,
      realMetrics: strategy.realMetrics,
      updatedIso: (strategy.updatedIso || new Date().toISOString()).slice(0, 64),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadPhantomStrategies(
  userId: string
): Promise<import('../types/loxus').PhantomStrategyRecord[]> {
  const path = `users/${userId}/phantomStrategies`;
  try {
    const q = query(
      collection(db, 'users', userId, 'phantomStrategies'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(120)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<import('../types/loxus').PhantomStrategyRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePhantomOperationRecord(
  userId: string,
  op: import('../types/loxus').PhantomOperationRecord
): Promise<void> {
  const safeId = op.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/phantomOperations/${safeId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'phantomOperations', safeId), {
      userId,
      idempotencyKey: op.idempotencyKey.slice(0, 128),
      strategyId: op.strategyId.slice(0, 128),
      strategyName: op.strategyName.slice(0, 160),
      strategyVersion: Math.max(1, Number(op.strategyVersion || 1)),
      accountMode: op.accountMode,
      stage: op.stage,
      pair: op.pair.slice(0, 24),
      timeframe: op.timeframe,
      direction: op.direction,
      contractType: op.contractType.slice(0, 32),
      stake: Math.max(0.01, Number(op.stake || 0.35)),
      payout: Math.max(0, Number(op.payout || 0)),
      entryPrice: Number(op.entryPrice || 0),
      exitPrice: Number(op.exitPrice || 0),
      result: op.result,
      pnl: Number(op.pnl || 0),
      orderStatus: op.orderStatus,
      brokerOrderId: op.brokerOrderId.slice(0, 128),
      decisionReason: op.decisionReason.slice(0, 400),
      executedAt: op.executedAt.slice(0, 64),
      settledAt: (op.settledAt || '').slice(0, 64),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSettledPhantomOperation(
  userId: string,
  op: import('../types/loxus').PhantomOperationRecord
): Promise<void> {
  const safeId = op.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${userId}/phantomOperations/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'phantomOperations', safeId), {
      entryPrice: Number(op.entryPrice || 0),
      exitPrice: Number(op.exitPrice || 0),
      result: op.result,
      pnl: Number(op.pnl || 0),
      orderStatus: op.orderStatus,
      settledAt: (op.settledAt || new Date().toISOString()).slice(0, 64),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadPhantomOperations(
  userId: string
): Promise<import('../types/loxus').PhantomOperationRecord[]> {
  const path = `users/${userId}/phantomOperations`;
  try {
    const q = query(
      collection(db, 'users', userId, 'phantomOperations'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<import('../types/loxus').PhantomOperationRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
