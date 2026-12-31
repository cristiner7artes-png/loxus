import crypto from 'node:crypto';
import type {
  AiAnalysisResult,
  BrokerConnectionState,
  BrokerId,
  BrokerStatusBundle,
  EngineSnapshot,
  EngineStatus,
  PreflightCheck,
  Timeframe,
  TradeOperation,
  TradingConfig,
} from '../../src/types/loxus.ts';
import {
  executeDerivOrder,
  getDerivIntegrationState,
  watchDerivContractSettlement,
} from './derivAdapter.ts';
import { fetchRealMarketCandles, type MarketFeedResult } from './marketDataService.ts';
import {
  getPolariumIntegrationMetadata,
  requestPolariumOrderExecution,
} from './polariumAdapter.ts';
import { computeSessionMetrics, evaluateRiskLimits } from './riskManager.ts';
import { analyzeCandles } from './technicalAnalysis.ts';
import { evaluateWithXkiroModel, isXkiroConfigured } from './xkiroService.ts';

export interface UserRuntimeSession {
  userId: string;
  activeBroker: BrokerId;
  status: EngineStatus;
  pauseReason: string | null;
  goalAchieved: boolean;
  goalAchievedAt: string | null;
  lastAnalysis: AiAnalysisResult | null;
  lastMarketMeta: {
    sourceName: string;
    live: boolean;
    lastUpdate: string | null;
  };
  config: TradingConfig;
  connection: BrokerConnectionState;
  operations: TradeOperation[];
  timer?: NodeJS.Timeout;
  subscribers: Set<(event: string, payload: unknown) => void>;
}

const sessions = new Map<string, UserRuntimeSession>();
const executingUsers = new Set<string>();

function formatMoneyLabel(amount: number, currency = 'BRL'): string {
  const code = (currency || 'BRL').toUpperCase();
  if (code === 'BRL') return `R$ ${amount.toFixed(2)}`;
  if (code === 'USD') return `US$ ${amount.toFixed(2)}`;
  if (code === 'EUR') return `€ ${amount.toFixed(2)}`;
  return `${amount.toFixed(2)} ${code}`;
}

export function defaultConfig(userId: string): TradingConfig {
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

export function syncSessionConnection(session: UserRuntimeSession): BrokerConnectionState {
  if (session.activeBroker === 'deriv') {
    session.connection = getDerivIntegrationState(session.userId);
  } else {
    session.connection = getPolariumIntegrationMetadata(
      session.userId,
      session.connection.brokerId === 'polarium' && session.connection.status === 'connected'
    );
  }
  return session.connection;
}

export function getOrCreateSession(userId: string): UserRuntimeSession {
  const existing = sessions.get(userId);
  if (existing) {
    syncSessionConnection(existing);
    return existing;
  }

  const session: UserRuntimeSession = {
    userId,
    activeBroker: 'deriv',
    status: 'stopped',
    pauseReason: null,
    goalAchieved: false,
    goalAchievedAt: null,
    lastAnalysis: null,
    lastMarketMeta: {
      sourceName: 'Aguardando leitura de mercado...',
      live: false,
      lastUpdate: null,
    },
    config: defaultConfig(userId),
    connection: getDerivIntegrationState(userId),
    operations: [],
    subscribers: new Set(),
  };
  sessions.set(userId, session);
  return session;
}

export function getBrokerStatusBundle(userId: string): BrokerStatusBundle {
  const session = getOrCreateSession(userId);
  return {
    activeBroker: session.activeBroker,
    deriv: getDerivIntegrationState(userId),
    polarium: getPolariumIntegrationMetadata(userId, false),
  };
}

export function setActiveBroker(userId: string, brokerId: BrokerId): BrokerStatusBundle {
  const session = getOrCreateSession(userId);
  if (session.activeBroker !== brokerId) {
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = undefined;
    }
    session.status = 'stopped';
    session.pauseReason = null;
    session.activeBroker = brokerId;
    syncSessionConnection(session);
  }
  return getBrokerStatusBundle(userId);
}

export function broadcastToUser(userId: string, event: string, payload: unknown) {
  const session = sessions.get(userId);
  if (!session) return;
  for (const send of session.subscribers) {
    try {
      send(event, payload);
    } catch {
      // ignore closed socket
    }
  }
}

export function buildPreflightChecks(
  session: UserRuntimeSession,
  marketLive: boolean
): PreflightCheck[] {
  const connection = syncSessionConnection(session);
  const { config } = session;
  const metrics = computeSessionMetrics(session.operations);
  const currency = connection.currency || 'BRL';
  const xkiroConfigured = isXkiroConfigured();
  const modelReady = xkiroConfigured && config.selectedAiGateway === 'bazaarlink' && Boolean(config.selectedAiModelId);

  return [
    {
      key: 'broker_connected',
      label: `Conta conectada (${connection.brokerName})`,
      passed: connection.status === 'connected',
      detail:
        connection.status === 'connected'
          ? `Conectada (${connection.maskedAccountId})`
          : session.activeBroker === 'deriv'
            ? 'Conecte sua conta da Deriv na aba Conectar corretora'
            : 'API oficial da Polarium indisponível ou conta não conectada',
    },
    {
      key: 'valid_auth',
      label: 'Autorização válida do usuário',
      passed: config.autoModeAuthorized && connection.status === 'connected',
      detail: config.autoModeAuthorized
        ? 'Modo automático autorizado pelo titular'
        : 'Autorização automática pendente na aba Metas e Entradas',
    },
    {
      key: 'available_balance',
      label: 'Saldo disponível',
      passed: connection.authorizedBalance >= config.entryAmount && connection.authorizedBalance > 0,
      detail:
        connection.authorizedBalance > 0
          ? `${formatMoneyLabel(connection.authorizedBalance, currency)} disponível`
          : 'Sem saldo autorizado pela corretora',
    },
    {
      key: 'entry_configured',
      label: 'Valor de entrada configurado',
      passed: config.entryAmount >= 1 && config.entryAmount <= config.maxEntryLimit,
      detail: `${formatMoneyLabel(config.entryAmount, currency)} (máx. ${formatMoneyLabel(config.maxEntryLimit, currency)})`,
    },
    {
      key: 'goal_configured',
      label: 'Meta configurada',
      passed: config.goalAmount > 0 && !session.goalAchieved,
      detail: session.goalAchieved
        ? 'Meta já atingida — configure uma nova sessão'
        : `Meta: ${formatMoneyLabel(config.goalAmount, currency)}`,
    },
    {
      key: 'risk_configured',
      label: 'Limites de risco configurados',
      passed:
        config.consecutiveLossLimit >= 1 &&
        metrics.consecutiveLosses < config.consecutiveLossLimit &&
        metrics.dailyLoss < config.maxDailyLoss,
      detail: `Limite de ${config.consecutiveLossLimit} losses seguidos (atual: ${metrics.consecutiveLosses})`,
    },
    {
      key: 'data_source',
      label: 'Fonte de dados disponível',
      passed: marketLive,
      detail: marketLive ? 'Candles reais em tempo real ativos' : 'Feed de mercado indisponível',
    },
    {
      key: 'execution_service',
      label: 'Serviço de execução operacional',
      passed: connection.officialApiAvailable && connection.executionEnabled && modelReady,
      detail: !connection.officialApiAvailable
        ? 'Execução desativada: aguardando API oficial da corretora'
        : !connection.executionEnabled
          ? `Conecte sua conta na ${connection.brokerName} com permissão de operação`
          : !modelReady
            ? 'Configure a chave BazaarLink e selecione um modelo na aba Modelos de IA'
            : `Operacional (${connection.brokerName} + BazaarLink)`,
    },
  ];
}

export function buildSnapshotFromSession(session: UserRuntimeSession): EngineSnapshot {
  const metrics = computeSessionMetrics(session.operations);
  const preflightChecks = buildPreflightChecks(session, session.lastMarketMeta.live);
  return {
    status: session.status,
    pauseReason: session.pauseReason,
    goalAchieved: session.goalAchieved,
    goalAchievedAt: session.goalAchievedAt,
    marketSourceName: session.lastMarketMeta.sourceName,
    marketSourceLive: session.lastMarketMeta.live,
    marketLastUpdate: session.lastMarketMeta.lastUpdate,
    lastAnalysis: session.lastAnalysis,
    preflightChecks,
    canExecuteRealOrders: preflightChecks.every((c) => c.passed),
    consecutiveLosses: metrics.consecutiveLosses,
    openOrdersCount: metrics.openOrdersCount,
  };
}

function stopEngineTimer(session: UserRuntimeSession) {
  if (session.timer) {
    clearInterval(session.timer);
    session.timer = undefined;
  }
}

export async function runSingleAnalysisCycle(
  userId: string,
  assetOverride?: string,
  timeframeOverride?: Timeframe
): Promise<{
  snapshot: EngineSnapshot;
  candles: MarketFeedResult;
  blockedOrderLog?: string;
}> {
  const session = getOrCreateSession(userId);
  syncSessionConnection(session);
  const asset = assetOverride || session.config.selectedAsset || 'R_100';
  const timeframe = timeframeOverride || session.config.timeframe || '1m';

  const market = await fetchRealMarketCandles(
    asset,
    timeframe,
    session.activeBroker === 'deriv'
  );
  session.lastMarketMeta = {
    sourceName: market.sourceName,
    live: market.live,
    lastUpdate: market.lastUpdate,
  };

  const metrics = computeSessionMetrics(session.operations);

  if (session.config.goalAmount > 0 && metrics.confirmedNetPnl >= session.config.goalAmount) {
    session.goalAchieved = true;
    if (!session.goalAchievedAt) {
      session.goalAchievedAt = new Date().toISOString();
    }
    session.status = 'paused';
    session.pauseReason = 'SUA META JÁ FOI BATIDA!';
    stopEngineTimer(session);
  }

  let analysis: AiAnalysisResult | null = session.lastAnalysis;
  let blockedOrderLog: string | undefined;

  if (market.live && market.candles.length >= 25) {
    const latestCandle = market.candles[market.candles.length - 1];
    const candleAgeSeconds = Math.floor(Date.now() / 1000) - latestCandle.time;
    const tfSeconds = timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : 900;
    const isFresh = candleAgeSeconds <= tfSeconds * 4;

    const quant = analyzeCandles(market.candles, { timeframe, asset });

    const HIGH_PRECISION_MIN_CONFIDENCE = 90;

    if (!isFresh) {
      analysis = {
        id: crypto.randomUUID(),
        asset,
        timeframe,
        decision: 'NO_TRADE',
        confidence: 0,
        reason: 'Dados de mercado desatualizados. Aguardando atualização em tempo real.',
        modelId: session.config.selectedAiModelId || 'quant-engine',
        modelSource: 'quantitative_only',
        timestamp: new Date().toISOString(),
        candleTime: latestCandle.time,
        price: latestCandle.close,
        indicators: quant.indicators,
      };
    } else if (isXkiroConfigured() && session.config.selectedAiModelId &&
      (quant.quantDecision === 'NO_TRADE' || quant.quantConfidence < HIGH_PRECISION_MIN_CONFIDENCE)) {
      // An AI response cannot override the quantitative safety gate. Avoid spending
      // the limited model quota on signals that can never become an order.
      analysis = {
        id: crypto.randomUUID(), asset, timeframe, decision: 'NO_TRADE',
        confidence: quant.quantConfidence,
        reason: `Aguardando confirmação técnica antes de consultar a IA. ${quant.quantReason}`,
        modelId: session.config.selectedAiModelId, modelSource: 'quantitative_only',
        timestamp: new Date().toISOString(), candleTime: latestCandle.time,
        price: latestCandle.close, indicators: quant.indicators,
      };
    } else if (isXkiroConfigured() && session.config.selectedAiModelId) {
      const llm = await evaluateWithXkiroModel({
        modelId: session.config.selectedAiModelId,
        asset,
        timeframe,
        indicators: quant.indicators,
        recentCandles: market.candles,
        quantDecision: quant.quantDecision,
        quantConfidence: quant.quantConfidence,
      });

      const meetsHighPrecision =
        llm.ok &&
        llm.decision !== 'NO_TRADE' &&
        llm.decision === quant.quantDecision &&
        llm.confidence >= HIGH_PRECISION_MIN_CONFIDENCE &&
        quant.quantConfidence >= HIGH_PRECISION_MIN_CONFIDENCE;

      const finalDecision = meetsHighPrecision ? llm.decision : 'NO_TRADE';
      const combinedConfidence = llm.ok
        ? Math.min(llm.confidence, quant.quantConfidence)
        : quant.quantConfidence;

      analysis = {
        id: crypto.randomUUID(),
        asset,
        timeframe,
        decision: finalDecision,
        confidence: combinedConfidence,
        reason: llm.ok
          ? meetsHighPrecision
            ? llm.reason
            : `Filtro ultra-seletivo (>= ${HIGH_PRECISION_MIN_CONFIDENCE}%): entrada bloqueada (IA ${llm.confidence}% · Quant ${quant.quantConfidence}%). ${llm.reason}`
          : `${llm.reason} (Leitura técnica: ${quant.quantReason})`,
        modelId: session.config.selectedAiModelId,
        modelSource: llm.ok ? 'xkiro' : 'unavailable',
        timestamp: new Date().toISOString(),
        candleTime: latestCandle.time,
        price: latestCandle.close,
        indicators: quant.indicators,
      };
    } else {
      const meetsHighPrecision =
        quant.quantDecision !== 'NO_TRADE' &&
        quant.quantConfidence >= HIGH_PRECISION_MIN_CONFIDENCE;

      analysis = {
        id: crypto.randomUUID(),
        asset,
        timeframe,
        decision: meetsHighPrecision ? quant.quantDecision : 'NO_TRADE',
        confidence: quant.quantConfidence,
        reason:
          meetsHighPrecision || quant.quantDecision === 'NO_TRADE'
            ? quant.quantReason
            : `Filtro ultra-seletivo (>= ${HIGH_PRECISION_MIN_CONFIDENCE}%): confluência em ${quant.quantConfidence}%, aguardando alinhamento máximo. ${quant.quantReason}`,
        modelId: session.config.selectedAiModelId || 'analise-quantitativa-loxus',
        modelSource: 'quantitative_only',
        timestamp: new Date().toISOString(),
        candleTime: latestCandle.time,
        price: latestCandle.close,
        indicators: quant.indicators,
      };
    }

    session.lastAnalysis = analysis;

    const preflight = buildPreflightChecks(session, market.live);
    const allPassed = preflight.every((p) => p.passed);

    if (
      session.status === 'running' &&
      analysis.decision !== 'NO_TRADE' &&
      allPassed &&
      !executingUsers.has(userId)
    ) {
      const idempotencyKey = `op_${asset.replace(/[^a-zA-Z0-9]/g, '')}_${analysis.candleTime}`;
      const risk = evaluateRiskLimits({
        config: session.config,
        operations: session.operations,
        authorizedBalance: session.connection.authorizedBalance,
        idempotencyKey,
      });

      if (!risk.allowed) {
        if (risk.mustPause) {
          session.status = 'paused';
          session.pauseReason = risk.reason;
          session.goalAchieved = risk.goalAchieved;
          if (risk.goalAchieved && !session.goalAchievedAt) {
            session.goalAchievedAt = new Date().toISOString();
          }
          stopEngineTimer(session);
        }
        blockedOrderLog = risk.reason || 'Bloqueado pelo gerenciamento de risco.';
      } else if (session.activeBroker === 'deriv') {
        executingUsers.add(userId);
        try {
          const brokerResponse = await executeDerivOrder({
            userId,
            asset,
            direction: analysis.decision,
            amount: session.config.entryAmount,
            expirationMinutes: session.config.expirationMinutes,
            idempotencyKey,
          });

          if (!brokerResponse.executed) {
            blockedOrderLog = brokerResponse.reason;
            if (brokerResponse.orderStatus === 'blocked') {
              session.status = 'paused';
              session.pauseReason = brokerResponse.reason;
              stopEngineTimer(session);
            }
          } else {
            const newOp: TradeOperation = {
              id: `op_${Date.now()}_${brokerResponse.brokerOrderId}`,
              userId,
              idempotencyKey,
              asset,
              direction: analysis.decision,
              amount: brokerResponse.buyPrice ?? session.config.entryAmount,
              expirationMinutes: session.config.expirationMinutes,
              decisionReason: analysis.reason.slice(0, 390),
              result: 'pending',
              pnl: 0,
              orderStatus: 'confirmed',
              brokerOrderId: brokerResponse.brokerOrderId,
              aiModelUsed: analysis.modelId,
              executedAt: new Date().toISOString(),
            };

            session.operations = [newOp, ...session.operations];
            syncSessionConnection(session);

            broadcastToUser(userId, 'operation:confirmed', {
              operation: newOp,
              connection: session.connection,
            });

            watchDerivContractSettlement({
              userId,
              contractId: brokerResponse.brokerOrderId,
              expirationMinutes: session.config.expirationMinutes,
              onSettled: (settlement) => {
                const target = session.operations.find(
                  (o) => o.brokerOrderId === settlement.contractId
                );
                if (!target) return;

                target.result = settlement.result;
                target.pnl = settlement.pnl;
                target.orderStatus = 'settled';

                syncSessionConnection(session);
                const updatedMetrics = computeSessionMetrics(session.operations);

                if (
                  session.config.goalAmount > 0 &&
                  updatedMetrics.confirmedNetPnl >= session.config.goalAmount
                ) {
                  session.goalAchieved = true;
                  session.goalAchievedAt = new Date().toISOString();
                  session.status = 'paused';
                  session.pauseReason = 'SUA META JÁ FOI BATIDA!';
                  stopEngineTimer(session);
                } else if (
                  session.config.autoPauseEnabled &&
                  updatedMetrics.consecutiveLosses >= session.config.consecutiveLossLimit
                ) {
                  session.status = 'paused';
                  session.pauseReason = `Pausa automática de segurança: limite de ${session.config.consecutiveLossLimit} derrotas consecutivas atingido.`;
                  stopEngineTimer(session);
                } else if (updatedMetrics.dailyLoss >= session.config.maxDailyLoss) {
                  session.status = 'paused';
                  session.pauseReason = `Limite máximo de prejuízo diário atingido.`;
                  stopEngineTimer(session);
                }

                const settledSnapshot = buildSnapshotFromSession(session);
                broadcastToUser(userId, 'operation:settled', {
                  operation: { ...target },
                  connection: session.connection,
                  snapshot: settledSnapshot,
                });
                broadcastToUser(userId, 'engine:update', {
                  snapshot: settledSnapshot,
                  connection: session.connection,
                });
              },
            });
          }
        } finally {
          executingUsers.delete(userId);
        }
      } else {
        const brokerResponse = await requestPolariumOrderExecution(
          {
            userId,
            asset,
            direction: analysis.decision,
            amount: session.config.entryAmount,
            expirationMinutes: session.config.expirationMinutes,
            idempotencyKey,
          },
          session.connection
        );

        if (!brokerResponse.executed) {
          session.status = 'paused';
          session.pauseReason = brokerResponse.reason;
          stopEngineTimer(session);
          blockedOrderLog = brokerResponse.reason;
        }
      }
    }
  }

  const snapshot = buildSnapshotFromSession(session);
  broadcastToUser(userId, 'engine:update', {
    snapshot,
    candles: market.candles,
    connection: session.connection,
  });
  return { snapshot, candles: market, blockedOrderLog };
}
