import type { TradeOperation, TradingConfig } from '../../src/types/loxus.ts';

export interface RiskEvaluation {
  allowed: boolean;
  reason: string | null;
  mustPause: boolean;
  goalAchieved: boolean;
  confirmedNetPnl: number;
  dailyLossTotal: number;
  consecutiveLosses: number;
  openOrdersCount: number;
}

export function computeSessionMetrics(operations: TradeOperation[]) {
  const settled = operations.filter((op) => op.orderStatus === 'settled');
  const nowMs = Date.now();
  const openOrders = operations.filter((op) => {
    if (op.orderStatus !== 'confirmed' || op.result !== 'pending') return false;
    const executedMs = Date.parse(op.executedAt);
    if (!Number.isFinite(executedMs)) return true;
    const maxPendingMs = Math.max(5, (op.expirationMinutes || 1) + 4) * 60_000;
    return nowMs - executedMs <= maxPendingMs;
  });

  const todayPrefix = new Date().toISOString().slice(0, 10);
  let totalWins = 0;
  let totalLosses = 0;
  let confirmedNetPnl = 0;
  let dailyProfit = 0;
  let dailyLoss = 0;

  for (const op of settled) {
    const safePnl = Number.isFinite(Number(op.pnl)) ? Number(op.pnl) : 0;
    if (op.result === 'win') totalWins += 1;
    if (op.result === 'loss') totalLosses += 1;
    confirmedNetPnl += safePnl;

    if (typeof op.executedAt === 'string' && op.executedAt.startsWith(todayPrefix)) {
      if (safePnl > 0) dailyProfit += safePnl;
      if (safePnl < 0) dailyLoss += Math.abs(safePnl);
    }
  }

  const sortedSettled = [...settled].sort((a, b) => b.executedAt.localeCompare(a.executedAt));
  let consecutiveLosses = 0;
  for (const op of sortedSettled) {
    if (op.result === 'loss') consecutiveLosses += 1;
    else if (op.result === 'win') break;
  }

  return {
    totalOperations: settled.length,
    totalWins,
    totalLosses,
    confirmedNetPnl,
    dailyProfit,
    dailyLoss,
    consecutiveLosses,
    openOrdersCount: openOrders.length,
  };
}

export function evaluateRiskLimits(params: {
  config: TradingConfig;
  operations: TradeOperation[];
  authorizedBalance: number;
  idempotencyKey: string;
}): RiskEvaluation {
  const { config, operations, authorizedBalance, idempotencyKey } = params;
  const metrics = computeSessionMetrics(operations);

  if (config.goalAmount > 0 && metrics.confirmedNetPnl >= config.goalAmount) {
    return {
      allowed: false,
      reason: 'SUA META JÁ FOI BATIDA! Novas entradas interrompidas automaticamente.',
      mustPause: true,
      goalAchieved: true,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (metrics.consecutiveLosses >= config.consecutiveLossLimit) {
    return {
      allowed: false,
      reason: `Pausa automática de segurança: limite de ${config.consecutiveLossLimit} derrotas consecutivas atingido.`,
      mustPause: true,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (config.entryAmount <= 0 || config.entryAmount > config.maxEntryLimit) {
    return {
      allowed: false,
      reason: `Valor de entrada (R$ ${config.entryAmount.toFixed(2)}) excede o limite máximo autorizado (R$ ${config.maxEntryLimit.toFixed(2)}).`,
      mustPause: true,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (config.entryAmount > config.maxLossPerTrade) {
    return {
      allowed: false,
      reason: `Valor de entrada excede o limite máximo de prejuízo por operação (R$ ${config.maxLossPerTrade.toFixed(2)}).`,
      mustPause: true,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (metrics.dailyLoss >= config.maxDailyLoss) {
    return {
      allowed: false,
      reason: `Limite máximo de prejuízo diário (R$ ${config.maxDailyLoss.toFixed(2)}) atingido.`,
      mustPause: true,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (metrics.openOrdersCount >= config.maxConcurrentExposure) {
    return {
      allowed: false,
      reason: `Limite de exposição simultânea (${config.maxConcurrentExposure} operações abertas) atingido.`,
      mustPause: false,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  const duplicate = operations.some((op) => op.idempotencyKey === idempotencyKey);
  if (duplicate) {
    return {
      allowed: false,
      reason: 'Proteção contra ordem duplicada: chave de idempotência já registrada.',
      mustPause: false,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  if (authorizedBalance < config.entryAmount) {
    return {
      allowed: false,
      reason: 'Saldo autorizado insuficiente na corretora para o valor de entrada configurado.',
      mustPause: true,
      goalAchieved: false,
      confirmedNetPnl: metrics.confirmedNetPnl,
      dailyLossTotal: metrics.dailyLoss,
      consecutiveLosses: metrics.consecutiveLosses,
      openOrdersCount: metrics.openOrdersCount,
    };
  }

  return {
    allowed: true,
    reason: null,
    mustPause: false,
    goalAchieved: false,
    confirmedNetPnl: metrics.confirmedNetPnl,
    dailyLossTotal: metrics.dailyLoss,
    consecutiveLosses: metrics.consecutiveLosses,
    openOrdersCount: metrics.openOrdersCount,
  };
}
