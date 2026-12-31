import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  OperatorPatternRecord,
  PhantomLabMethod,
  PhantomOperationRecord,
  PhantomRiskConfig,
  PhantomStrategyRecord,
  RiseFallOperationRecord,
  RiseFallStrategyMode,
  StrategyHunterRunSummary,
  Timeframe,
  TradeOperation,
  TradingConfig,
  VisionCalibration,
  VisionExecutionConfig,
  PerformanceModuleId,
  AgentLoxusActionType,
} from './src/types/loxus.ts';
import {
  completeDerivOAuthCallback,
  connectDerivWithToken,
  createDerivOAuthUrl,
  disconnectDeriv,
  refreshDerivBalance,
} from './server/services/derivAdapter.ts';
import {
  buildRiseFallSessionState,
  cleanupRiseFallUserOnDisconnect,
  executeRiseFallTrade,
  fetchRiseFallQuotes,
  hydrateOperatorPatterns,
  hydrateRiseFallOperations,
  hydrateStrategyHunterRuns,
  runPerfectPatternOptimization,
  runStrategyHunterCycle,
  sellOpenDerivContract,
  startRiseFallAutomation,
  stopRiseFallAutomation,
  updateRiseFallSettings,
} from './server/services/derivRiseFallService.ts';
import {
  connectExnessBroker,
  disconnectExnessBroker,
  EXNESS_MARKETS,
  executeExnessTrade,
  getSyncedExnessState,
  isExnessBrokerGatewayConfigured,
  processExnessChatCommand,
  startExnessAutomation,
  stopExnessAutomation,
  updateExnessSettings,
} from './server/services/exnessBrokerService.ts';
import {
  buildPhantomSessionState,
  cleanupPhantomOnDisconnect,
  emergencyStopPhantom,
  evolvePhantomStrategyAction,
  hydratePhantomData,
  pausePhantomContinuous,
  resumePhantomContinuous,
  runPhantomLabAction,
  startPhantomContinuous,
  startPhantomDemoValidation,
  stopPhantomContinuous,
  updatePhantomSettings,
} from './server/services/derivPhantomService.ts';
import {
  getPerformanceOverview,
  runPerformanceImprovementCycle,
  setPerformanceAutoCycle,
} from './server/services/performanceQualityEngine.ts';
import {
  executeConfirmedAgentAction,
  getAgentLoxusStatus,
  runAgentLoxusChat,
} from './server/services/agentLoxusService.ts';
import {
  buildPreflightChecks,
  getBrokerStatusBundle,
  getOrCreateSession,
  runSingleAnalysisCycle,
  setActiveBroker,
} from './server/services/executionEngine.ts';
import { fetchRealMarketCandles, getSupportedAssets } from './server/services/marketDataService.ts';
import { getPolariumIntegrationMetadata } from './server/services/polariumAdapter.ts';
import { fetchXkiroModels, isXkiroConfigured } from './server/services/xkiroService.ts';
import { runVisionBacktest } from './server/services/visionBacktestEngine.ts';
import {
  acknowledgeVisionBridgeCommand,
  clearVisionExecutionLogs,
  getOrCreateVisionSession,
  getVisionBridgeToken,
  getVisionDemoValidationSummary,
  pollPendingVisionBridgeCommand,
  processVisionFrameCycle,
  queueTestVisionBridgeCommand,
  recordVisionClientClock,
  recordVisionManualOutcome,
  resetVisionAdaptiveParams,
  resolveUserIdByVisionBridgeToken,
  rollbackVisionOptimization,
  rotateVisionBridgeToken,
  runVisionAutoOptimization,
  scanVisionMultiMarkets,
  touchVisionBridgePresence,
  updateVisionExecutionConfig,
  updateVisionSessionControl,
} from './server/services/visionRuntime.ts';
import { runLiveDerivIntocabilidadeAudit } from './server/services/visionIntocabilidadeEngine.ts';

const PORT = Number(process.env.PORT || 3000);

function initFirebaseAdminTokenVerifier() {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json não encontrado.');
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
  if (!raw.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('projectId inválido em firebase-applet-config.json.');
  }
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId: raw.projectId });
  return getAuth(adminApp);
}

const adminAuth = initFirebaseAdminTokenVerifier();

interface AuthenticatedRequest extends Request {
  uid?: string;
  userEmail?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Token de autenticação ausente.' });
      return;
    }
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.uid || !decoded.email_verified) {
      res.status(403).json({ error: 'Conta sem verificação de e-mail válida.' });
      return;
    }
    req.uid = decoded.uid;
    req.userEmail = decoded.email;
    next();
  } catch {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }
}

function applyScopedBridgeCors(req: Request, res: Response) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  const isBrowserExt =
    /^chrome-extension:\/\/[a-p]{32}$/i.test(origin) ||
    /^moz-extension:\/\/[a-zA-Z0-9-]+$/i.test(origin);
  const isSameHost =
    Boolean(host) && (origin === `https://${host}` || origin === `http://${host}`);

  if (origin && (isBrowserExt || isSameHost)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-loxus-bridge-token'
    );
  }
}

async function requireBridgeOrFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const bridgeHeader = req.headers['x-loxus-bridge-token'];
  const bridgeToken = typeof bridgeHeader === 'string' ? bridgeHeader.trim() : '';
  if (bridgeToken) {
    const uid = resolveUserIdByVisionBridgeToken(bridgeToken);
    if (!uid) {
      res.status(401).json({ error: 'Token da ponte local inválido ou rotacionado.' });
      return;
    }
    req.uid = uid;
    next();
    return;
  }
  await requireFirebaseAuth(req, res, next);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const standardJson = express.json({ limit: '256kb' });
  const frameJson = express.json({ limit: '10mb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/vision/analyze-frame' ||
      req.path === '/api/vision/bridge/frame' ||
      req.path === '/api/agent-loxus/chat'
    ) {
      frameJson(req, res, next);
    } else {
      standardJson(req, res, next);
    }
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) =>
      req.path === '/vision/analyze-frame' ||
      req.path === '/vision/bridge/pending' ||
      req.path === '/vision/bridge/ack' ||
      req.path === '/vision/bridge/frame' ||
      req.path === '/vision/bridge/control' ||
      req.path === '/exness/state' ||
      req.path === '/deriv/risefall/settings' ||
      req.path === '/deriv/risefall/state' ||
      req.path === '/deriv/phantom/bootstrap' ||
      req.path === '/deriv/phantom/settings',
    message: { error: 'Limite de requisições excedido. Aguarde um momento.' },
  });

  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'LOXUS AI',
      exnessGatewayConfigured: isExnessBrokerGatewayConfigured(),
    });
  });

  app.get('/api/market/assets', (_req, res) => {
    res.json({ assets: getSupportedAssets() });
  });

  app.get('/api/market/candles', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    const asset = typeof req.query.asset === 'string' ? req.query.asset : 'R_100';
    const tf =
      req.query.timeframe === '5m' || req.query.timeframe === '15m' ? req.query.timeframe : '1m';
    const feed = await fetchRealMarketCandles(asset, tf, session.activeBroker === 'deriv');
    res.json(feed);
  });

  app.get('/api/ai/models', requireFirebaseAuth, async (_req: AuthenticatedRequest, res) => {
    const result = await fetchXkiroModels();
    res.json({
      configured: result.configured,
      models: result.models,
      error: result.error || null,
    });
  });

  app.get('/api/broker/status', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    res.json(getBrokerStatusBundle(req.uid!));
  });

  app.post('/api/broker/select', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const broker = (req.body as { broker?: string })?.broker;
    if (broker !== 'deriv' && broker !== 'polarium') {
      res.status(400).json({ error: 'Corretora inválida.' });
      return;
    }
    const bundle = setActiveBroker(req.uid!, broker);
    res.json(bundle);
  });

  app.post(
    '/api/broker/deriv/connect-token',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as { token?: unknown; environment?: unknown; appId?: unknown };
        const token = typeof body?.token === 'string' ? body.token : '';
        const preferredEnv = body?.environment === 'real' ? 'real' : 'demo';
        const appId = typeof body?.appId === 'string' ? body.appId : undefined;
        const connection = await connectDerivWithToken(req.uid!, token, preferredEnv, appId);
        const bundle = setActiveBroker(req.uid!, 'deriv');
        res.json({ connected: true, connection, bundle });
      } catch (err) {
        res.status(400).json({
          connected: false,
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível validar o Token de API na Deriv.',
        });
      }
    }
  );

  app.post('/api/broker/deriv/oauth-url', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const authorizeUrl = createDerivOAuthUrl(req.uid!);
      res.json({ authorizeUrl });
    } catch (err) {
      res.status(412).json({
        error: err instanceof Error ? err.message : 'OAuth da Deriv não configurado.',
      });
    }
  });

  app.get('/api/broker/deriv/callback', async (req, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const token1 = typeof req.query.token1 === 'string' ? req.query.token1 : '';
    if (!state || !token1) {
      res.status(400).send('Parâmetros OAuth inválidos da Deriv.');
      return;
    }
    try {
      await completeDerivOAuthCallback({ state, token1 });
      res.redirect('/?deriv_oauth=connected');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao validar OAuth da Deriv.';
      res.status(400).send(msg);
    }
  });

  app.post(
    '/api/broker/deriv/refresh-balance',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const connection = await refreshDerivBalance(req.uid!);
        res.json({ connection, bundle: getBrokerStatusBundle(req.uid!) });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Erro ao atualizar saldo da Deriv.',
        });
      }
    }
  );

  app.post('/api/broker/deriv/disconnect', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = undefined;
    }
    session.status = 'stopped';
    session.pauseReason = 'Corretora desconectada pelo usuário.';
    stopRiseFallAutomation(req.uid!, 'Conta Deriv desconectada pelo usuário.');
    cleanupRiseFallUserOnDisconnect(req.uid!);
    cleanupPhantomOnDisconnect(req.uid!);
    const connection = disconnectDeriv(req.uid!);
    session.connection = connection;
    res.json({ connection, bundle: getBrokerStatusBundle(req.uid!) });
  });

  app.get('/api/broker/polarium', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    res.json(getPolariumIntegrationMetadata(req.uid!, session.connection.brokerId === 'polarium' && session.connection.status === 'connected'));
  });

  app.post('/api/broker/polarium/connect', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    const meta = getPolariumIntegrationMetadata(req.uid!, false);
    if (!meta.officialApiAvailable) {
      session.activeBroker = 'polarium';
      session.connection = meta;
      res.status(409).json({
        connected: false,
        connection: meta,
        error:
          'A Polarium Broker não possui API oficial/OAuth aberta configurada. Utilize a Deriv para operar via API oficial ou aguarde credenciamento institucional da Polarium.',
      });
      return;
    }

    const baseUrl = process.env.POLARIUM_API_BASE_URL!.replace(/\/+$/, '');
    const clientId = process.env.POLARIUM_OAUTH_CLIENT_ID!;
    const redirectUri = `${process.env.APP_URL || ''}/api/broker/polarium/callback`;
    const authorizeUrl = `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
    res.json({ connected: false, authorizeUrl, connection: meta });
  });

  app.post(
    '/api/broker/polarium/disconnect',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const session = getOrCreateSession(req.uid!);
      if (session.timer) {
        clearInterval(session.timer);
        session.timer = undefined;
      }
      session.status = 'stopped';
      session.pauseReason = 'Corretora desconectada pelo usuário.';
      session.connection = getPolariumIntegrationMetadata(req.uid!, false);
      res.json({ connection: session.connection });
    }
  );

  app.post('/api/engine/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    const body = req.body as {
      config?: Partial<TradingConfig>;
      operations?: TradeOperation[];
    };

    if (body.config && typeof body.config === 'object') {
      const next = body.config;
      const mergedEntry =
        typeof next.entryAmount === 'number' && Number.isFinite(next.entryAmount)
          ? next.entryAmount
          : session.config.entryAmount;
      const mergedMax =
        typeof next.maxEntryLimit === 'number' && Number.isFinite(next.maxEntryLimit)
          ? next.maxEntryLimit
          : session.config.maxEntryLimit;
      if (mergedEntry <= 0 || mergedMax <= 0 || mergedEntry > mergedMax) {
        res.status(400).json({ error: 'Valor de entrada não pode exceder o limite máximo autorizado.' });
        return;
      }
      session.config = {
        ...session.config,
        ...next,
        userId: req.uid!,
      };
      if (session.config.selectedAiGateway !== 'bazaarlink') {
        session.config.selectedAiModelId = '';
        session.config.selectedAiModelName = 'Nenhum modelo selecionado';
        session.config.selectedAiProvider = 'BazaarLink';
      }
    }

    if (Array.isArray(body.operations)) {
      const incoming = body.operations.filter((op) => op && op.userId === req.uid);
      const merged = new Map<string, TradeOperation>();
      for (const op of incoming) merged.set(op.idempotencyKey, op);
      for (const op of session.operations) {
        const prev = merged.get(op.idempotencyKey);
        if (!prev || op.orderStatus === 'settled' || prev.orderStatus === 'confirmed') {
          merged.set(op.idempotencyKey, op);
        }
      }
      session.operations = Array.from(merged.values()).sort((a, b) =>
        b.executedAt.localeCompare(a.executedAt)
      );
    }

    res.json({ ok: true, config: session.config });
  });

  app.post('/api/operations/clear', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    session.operations = [];
    res.json({ ok: true });
  });

  app.post('/api/engine/analyze', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as { asset?: string; timeframe?: Timeframe };
    const result = await runSingleAnalysisCycle(req.uid!, body?.asset, body?.timeframe);
    res.json(result);
  });

  app.post('/api/engine/start', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    const market = await fetchRealMarketCandles(
      session.config.selectedAsset || 'R_100',
      session.config.timeframe || '1m',
      session.activeBroker === 'deriv'
    );
    const checks = buildPreflightChecks(session, market.live);
    const failed = checks.filter((c) => !c.passed);

    if (failed.length > 0) {
      session.status = 'stopped';
      session.pauseReason = failed.map((f) => `${f.label}: ${f.detail}`).join(' | ');
      res.status(412).json({
        started: false,
        status: session.status,
        checks,
        error:
          'Não foi possível iniciar a execução automática porque existem pré-requisitos obrigatórios pendentes.',
      });
      return;
    }

    session.status = 'running';
    session.pauseReason = null;
    if (session.timer) clearInterval(session.timer);
    session.timer = setInterval(() => {
      void runSingleAnalysisCycle(req.uid!);
    }, 15000);

    const cycle = await runSingleAnalysisCycle(req.uid!);
    res.json({ started: true, snapshot: cycle.snapshot });
  });

  app.post('/api/engine/pause', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = undefined;
    }
    session.status = 'paused';
    session.pauseReason = 'Automação pausada manualmente pelo usuário.';
    res.json({ status: session.status, pauseReason: session.pauseReason });
  });

  app.post('/api/engine/stop', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = undefined;
    }
    session.status = 'stopped';
    session.pauseReason = null;
    res.json({ status: session.status });
  });

  app.post('/api/engine/reset-session', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateSession(req.uid!);
    session.goalAchieved = false;
    session.goalAchievedAt = null;
    session.pauseReason = null;
    session.status = 'stopped';
    res.json({ ok: true });
  });

  app.get('/api/vision/state', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = getOrCreateVisionSession(req.uid!);
    res.json({ session });
  });

  app.post('/api/vision/session', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
        const body = req.body as {
          action?: 'start' | 'pause' | 'resume' | 'stop' | 'calibrate';
          clientDevice?: 'web' | 'windows' | 'android';
          calibration?: Partial<VisionCalibration>;
          clientNowMs?: number;
        };
        recordVisionClientClock(req.uid!, body?.clientNowMs);
        const session = updateVisionSessionControl({
          userId: req.uid!,
          action: body?.action,
          clientDevice: body?.clientDevice,
          calibration: body?.calibration,
        });
        res.json({ session });
      });

  app.post(
    '/api/vision/analyze-frame',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as {
          mode?: 'screen_png' | 'authorized_feed';
          imageBase64?: string;
          clientDevice?: 'web' | 'windows' | 'android';
          calibration?: Partial<VisionCalibration>;
          clientNowMs?: number;
        };
        recordVisionClientClock(req.uid!, body?.clientNowMs);
        const mode = body?.mode === 'authorized_feed' ? 'authorized_feed' : 'screen_png';
        if (mode === 'screen_png' && typeof body?.imageBase64 !== 'string') {
          res.status(400).json({ error: 'Imagem PNG base64 obrigatória para leitura visual.' });
          return;
        }
        const result = await processVisionFrameCycle({
          userId: req.uid!,
          mode,
          imageBase64: body?.imageBase64,
          clientDevice: body?.clientDevice,
          calibrationOverride: body?.calibration,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Erro ao processar quadro visual no LOXUS VISION.',
        });
      }
    }
  );

  app.post(
    '/api/vision/backtest',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as {
          asset?: string;
          timeframe?: Timeframe;
          expirationCandles?: number;
          strictMode?: boolean;
          sniperMode?: boolean;
          useAdaptiveParams?: boolean;
          multiMarket?: boolean;
          previousWinRatePct?: number | null;
        };
        const asset =
          typeof body?.asset === 'string' && body.asset.trim()
            ? body.asset.trim().slice(0, 32)
            : 'R_100';
        const tf: Timeframe =
          body?.timeframe === '5m' || body?.timeframe === '15m' ? body.timeframe : '1m';
        const market = await fetchRealMarketCandles(asset, tf, true);
        let extraMarkets: Array<{ asset: string; candles: typeof market.candles }> = [];
        if (body?.multiMarket) {
          const candidates = ['R_100', 'R_50', 'R_75'].filter((a) => a !== asset);
          const fetched = await Promise.all(
            candidates.slice(0, 2).map(async (sym) => {
              try {
                const m = await fetchRealMarketCandles(sym, tf, true);
                return { asset: sym, candles: m.candles };
              } catch {
                return { asset: sym, candles: [] };
              }
            })
          );
          extraMarkets = fetched.filter((m) => m.candles.length >= 45);
        }
        const session = getOrCreateVisionSession(req.uid!);
        const useAdaptive = body?.useAdaptiveParams !== false;
        const report = runVisionBacktest({
          candles: market.candles,
          asset,
          timeframe: tf,
          dataSource: market.sourceName,
          expirationCandles:
            typeof body?.expirationCandles === 'number' ? body.expirationCandles : 1,
          strictMode: typeof body?.strictMode === 'boolean' ? body.strictMode : true,
          sniperMode: typeof body?.sniperMode === 'boolean' ? body.sniperMode : false,
          adaptiveParams: useAdaptive ? session.selfImprovement?.activeParams : undefined,
          extraMarkets,
          previousWinRatePct:
            typeof body?.previousWinRatePct === 'number' ? body.previousWinRatePct : null,
          demoValidationSummary: getVisionDemoValidationSummary(req.uid!),
        });
        res.json({ report });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Erro ao executar backtest no LOXUS VISION.',
        });
      }
    }
  );

  app.get(
    '/api/vision/scanner',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const rawAssets = typeof req.query.assets === 'string' ? req.query.assets : '';
        const assets = rawAssets
          ? rawAssets
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        const rawTfs = typeof req.query.timeframes === 'string' ? req.query.timeframes : '';
        const timeframes = rawTfs
          ? (rawTfs
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s === '1m' || s === '5m' || s === '15m') as Timeframe[])
          : undefined;
        const report = await scanVisionMultiMarkets({
          userId: req.uid!,
          assets,
          timeframes,
        });
        res.json({ report });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Erro ao executar scanner multi-mercado no LOXUS VISION.',
        });
      }
    }
  );

  app.post(
    '/api/vision/intocabilidade/audit',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as { symbol?: string };
        const symbol = typeof body?.symbol === 'string' ? body.symbol.trim().toUpperCase() : 'R_100';
        const summary = await runLiveDerivIntocabilidadeAudit(symbol);
        res.json({ summary });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Erro ao auditar Barreira Deslocada ao vivo na Deriv.',
        });
      }
    }
  );

  app.post(
    '/api/vision/self-improve',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as {
          asset?: string;
          timeframe?: Timeframe;
          expirationCandles?: number;
        };
        const asset =
          typeof body?.asset === 'string' && body.asset.trim()
            ? body.asset.trim().slice(0, 32)
            : 'R_100';
        const tf: Timeframe =
          body?.timeframe === '5m' || body?.timeframe === '15m' ? body.timeframe : '1m';
        const result = await runVisionAutoOptimization({
          userId: req.uid!,
          asset,
          timeframe: tf,
          expirationCandles:
            typeof body?.expirationCandles === 'number' ? body.expirationCandles : 1,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Erro ao executar autoaperfeiçoamento do LOXUS VISION.',
        });
      }
    }
  );

  app.post(
    '/api/vision/self-improve/rollback',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const session = rollbackVisionOptimization(req.uid!);
      res.json({ session });
    }
  );

  app.post(
    '/api/vision/self-improve/reset',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const session = resetVisionAdaptiveParams(req.uid!);
      res.json({ session });
    }
  );

  app.get('/api/vision/execution/token', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const bridgeToken = getVisionBridgeToken(req.uid!);
    res.json({ bridgeToken });
  });

  app.post('/api/vision/execution/token/rotate', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const bridgeToken = rotateVisionBridgeToken(req.uid!);
    res.json({ bridgeToken });
  });

  app.post('/api/vision/execution/config', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Partial<VisionExecutionConfig> & { resetCounters?: boolean };
    const session = updateVisionExecutionConfig(req.uid!, body);
    res.json({ session });
  });

  app.post('/api/vision/execution/test', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const dir = (req.body as { direction?: string })?.direction === 'PUT' ? 'PUT' : 'CALL';
    const result = queueTestVisionBridgeCommand(req.uid!, dir);
    res.json(result);
  });

  app.post('/api/vision/execution/outcome', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as { logId?: string; outcome?: 'win' | 'loss' };
    if (!body?.logId || (body?.outcome !== 'win' && body?.outcome !== 'loss')) {
      res.status(400).json({ error: 'Informe logId e outcome (win ou loss).' });
      return;
    }
    const session = recordVisionManualOutcome(req.uid!, body.logId, body.outcome);
    res.json({ session });
  });

  app.post('/api/vision/execution/logs/clear', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const session = clearVisionExecutionLogs(req.uid!);
    res.json({ session });
  });

  app.options('/api/vision/bridge/*', (req, res) => {
    applyScopedBridgeCors(req, res);
    res.sendStatus(204);
  });

  app.get(
    '/api/vision/bridge/pending',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const payload = pollPendingVisionBridgeCommand(req.uid!);
      res.json(payload);
    }
  );

  app.post(
    '/api/vision/bridge/ack',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const body = req.body as {
        commandId?: string;
        status?: 'executed' | 'failed';
        detail?: string;
        outcome?: 'win' | 'loss';
      };
      if (!body?.commandId || (body?.status !== 'executed' && body?.status !== 'failed')) {
        res.status(400).json({ error: 'Informe commandId e status (executed ou failed).' });
        return;
      }
      const session = acknowledgeVisionBridgeCommand({
        userId: req.uid!,
        commandId: body.commandId,
        status: body.status,
        detail: typeof body.detail === 'string' ? body.detail : undefined,
        outcome: body.outcome === 'win' || body.outcome === 'loss' ? body.outcome : undefined,
      });
      res.json({ ok: true, session });
    }
  );

  app.post(
    '/api/vision/bridge/frame',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body as {
          imageBase64?: string;
          clientDevice?: 'web' | 'windows' | 'android';
          skipAutoTrade?: boolean;
          detectedAsset?: string;
          detectedTimeframe?: string;
          detectedPlatform?: string;
          clientNowMs?: number;
        };
        if (!body?.imageBase64 || typeof body.imageBase64 !== 'string') {
          res.status(400).json({ error: 'imageBase64 obrigatório.' });
          return;
        }
        recordVisionClientClock(req.uid!, body?.clientNowMs);
        touchVisionBridgePresence(req.uid!);
        const result = await processVisionFrameCycle({
          userId: req.uid!,
          mode: 'screen_png',
          imageBase64: body.imageBase64,
          skipAutoTrade: Boolean(body.skipAutoTrade),
          detectedAsset: typeof body.detectedAsset === 'string' ? body.detectedAsset.slice(0, 40) : undefined,
          detectedTimeframe: typeof body.detectedTimeframe === 'string' ? body.detectedTimeframe.slice(0, 20) : undefined,
          detectedPlatform: typeof body.detectedPlatform === 'string' ? body.detectedPlatform.slice(0, 32) : undefined,
          clientDevice:
            body.clientDevice === 'windows' || body.clientDevice === 'android'
              ? body.clientDevice
              : 'android',
        });
        const pending = pollPendingVisionBridgeCommand(req.uid!);
        res.json({
          ok: true,
          readingAvailable: result.cvResult.readingAvailable,
          signal: result.signalSnapshot.signal,
          confidenceScore: result.signalSnapshot.confidenceScore,
          confirmationLevel: result.signalSnapshot.confirmationLevel,
          asset: result.signalSnapshot.asset,
          timeframe: result.signalSnapshot.timeframe,
          bullishCount: result.cvResult.bullishCount,
          bearishCount: result.cvResult.bearishCount,
          entryTimingMessage: result.signalSnapshot.entryTimingMessage,
          autoTradeStatus: result.session.executionStats?.lastAutoTradeStatus ?? 'none',
          autoTradeReason: result.session.executionStats?.lastAutoTradeReason ?? null,
          pendingCommand: pending.command ?? null,
          serverTime: pending.serverTime,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Erro ao processar quadro da extensão.',
        });
      }
    }
  );

  app.post(
    '/api/vision/bridge/control',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        action?: 'start' | 'pause' | 'stop';
        clientDevice?: 'web' | 'windows' | 'android';
      };
      const action = body.action === 'pause' || body.action === 'stop' ? body.action : 'start';
      touchVisionBridgePresence(req.uid!);
      const session = updateVisionSessionControl({
        userId: req.uid!,
        action,
        clientDevice:
          body.clientDevice === 'windows' || body.clientDevice === 'android'
            ? body.clientDevice
            : 'android',
      });
      res.json({
        ok: true,
        captureActive: session.status === 'reading' || session.status === 'unavailable',
        status: session.status,
      });
    }
  );

  // Agente LOXUS — Sidebar Statistical Analyst & Confirmation-Gated Bridge Chat
  app.options('/api/agent-loxus/*', (req, res) => {
    applyScopedBridgeCors(req, res);
    res.sendStatus(204);
  });

  app.get(
    '/api/agent-loxus/status',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      res.json(getAgentLoxusStatus(req.uid!));
    }
  );

  app.post(
    '/api/agent-loxus/chat',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          message?: string;
          imageBase64?: string;
          useLiveFrame?: boolean;
          brokerTabTitle?: string;
          brokerTabUrl?: string;
          history?: Array<{ role: 'user' | 'agent'; text: string }>;
        };
        if (!body.message || typeof body.message !== 'string') {
          res.status(400).json({ error: 'Envie uma mensagem ou comando válido.' });
          return;
        }
        const result = await runAgentLoxusChat({
          userId: req.uid!,
          message: body.message,
          imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
          useLiveFrame: body.useLiveFrame !== false,
          brokerTabTitle: typeof body.brokerTabTitle === 'string' ? body.brokerTabTitle : undefined,
          brokerTabUrl: typeof body.brokerTabUrl === 'string' ? body.brokerTabUrl : undefined,
          history: Array.isArray(body.history) ? body.history : undefined,
        });
        res.json(result);
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Erro ao consultar o Agente LOXUS.',
        });
      }
    }
  );

  app.post(
    '/api/agent-loxus/confirm-action',
    (req, res, next) => {
      applyScopedBridgeCors(req, res);
      next();
    },
    requireBridgeOrFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as { actionType?: AgentLoxusActionType };
      const allowed: AgentLoxusActionType[] = [
        'CALL',
        'PUT',
        'EXPLORE_CHART',
        'CLOSE_POPUPS',
        'START_CONTINUOUS',
        'STOP_CONTINUOUS',
        'START_CAPTURE',
        'PAUSE_CAPTURE',
      ];
      if (!body.actionType || !allowed.includes(body.actionType)) {
        res.status(400).json({ error: 'Tipo de ação inválido para confirmação.' });
        return;
      }
      const result = executeConfirmedAgentAction({
        userId: req.uid!,
        actionType: body.actionType,
      });
      res.json(result);
    }
  );

  app.get('/api/deriv/risefall/bootstrap', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await buildRiseFallSessionState(req.uid!);
      res.json({ state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao carregar terminal Deriv Rise/Fall.',
      });
    }
  });

  app.post('/api/deriv/risefall/sync-history', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const ops = (req.body as { operations?: RiseFallOperationRecord[] })?.operations;
    if (Array.isArray(ops)) {
      hydrateRiseFallOperations(req.uid!, ops);
    }
    res.json({ ok: true });
  });

  app.post('/api/deriv/risefall/patterns/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const patterns = (req.body as { patterns?: OperatorPatternRecord[] })?.patterns;
    const perfectPattern = hydrateOperatorPatterns(
      req.uid!,
      Array.isArray(patterns) ? patterns : []
    );
    res.json({ ok: true, perfectPattern });
  });

  app.post('/api/deriv/risefall/patterns/optimize', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        sniperIndices?: string[];
        sniperScoreMin?: number;
      };
      const perfectPattern = await runPerfectPatternOptimization({
        userId: req.uid!,
        sniperIndices: body?.sniperIndices,
        sniperScoreMin: body?.sniperScoreMin,
      });
      const state = await buildRiseFallSessionState(req.uid!);
      res.json({ perfectPattern, state });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao treinar/validar padrões LOXUS.',
      });
    }
  });

  app.post('/api/deriv/risefall/hunter/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const runs = (req.body as { runs?: StrategyHunterRunSummary[] })?.runs;
    const strategyHunter = hydrateStrategyHunterRuns(
      req.uid!,
      Array.isArray(runs) ? runs : []
    );
    res.json({ ok: true, strategyHunter });
  });

  app.post('/api/deriv/risefall/hunter/run', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        payoutAssumptionPct?: number;
        minSampleThreshold?: number;
        targetWinRatePct?: number;
      };
      const result = await runStrategyHunterCycle({
        userId: req.uid!,
        payoutAssumptionPct: body?.payoutAssumptionPct,
        minSampleThreshold: body?.minSampleThreshold,
        targetWinRatePct: body?.targetWinRatePct ?? 100,
      });
      const state = await buildRiseFallSessionState(req.uid!);
      res.json({
        strategyHunter: result.strategyHunter,
        latestRun: result.latestRun,
        state,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao executar busca automática Strategy Hunter.',
      });
    }
  });

  app.post('/api/deriv/risefall/settings', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        symbol?: string;
        mode?: 'analysis' | 'manual' | 'auto';
        autoAuthorized?: boolean;
        autoSelectAsset?: boolean;
        duration?: number;
        durationUnit?: 't' | 's' | 'm';
        stake?: number;
        allowEquals?: boolean;
        minConfidence?: number;
        recoveryEnabled?: boolean;
        resetCircuitBreaker?: boolean;
        strategyMode?: RiseFallStrategyMode;
        sniperScoreMin?: number;
        sniperIndices?: string[];
      };
      const state = await updateRiseFallSettings(req.uid!, body || {});
      res.json({ state });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao atualizar parâmetros Rise/Fall.',
      });
    }
  });

  app.post('/api/deriv/risefall/quote', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const quotes = await fetchRiseFallQuotes(req.uid!);
    res.json({ quotes });
  });

  app.post('/api/deriv/risefall/buy', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const dir = (req.body as { direction?: string })?.direction;
    if (dir !== 'RISE' && dir !== 'FALL') {
      res.status(400).json({ error: 'Direção inválida. Informe RISE ou FALL.' });
      return;
    }
    const result = await executeRiseFallTrade({
      userId: req.uid!,
      direction: dir,
      sourceMode: 'manual',
    });
    if (!result.executed) {
      res.status(400).json({ executed: false, error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/deriv/risefall/sell', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const contractId = String((req.body as { contractId?: unknown })?.contractId || '');
    const result = await sellOpenDerivContract(req.uid!, contractId);
    if (!result.sold) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/deriv/risefall/auto/start', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await startRiseFallAutomation(req.uid!);
      res.json({ started: true, state });
    } catch (err) {
      res.status(412).json({
        started: false,
        error: err instanceof Error ? err.message : 'Não foi possível iniciar automação Rise/Fall.',
      });
    }
  });

  app.post('/api/deriv/risefall/auto/stop', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    stopRiseFallAutomation(req.uid!);
    const state = await buildRiseFallSessionState(req.uid!);
    res.json({ stopped: true, state });
  });

  // Exness Multi-Market Real Routes
  app.get('/api/exness/state', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await getSyncedExnessState(req.uid!);
      res.json({ state, markets: EXNESS_MARKETS });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao carregar cotações reais da Exness.',
      });
    }
  });

  app.post('/api/exness/connect', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        login?: string;
        password?: string;
        server?: string;
        platform?: 'mt4' | 'mt5';
        accountType?: 'demo' | 'live';
        providerMode?: 'metaapi' | 'mt5_bridge';
        metaApiToken?: string;
        metaApiAccountId?: string;
        metaApiBaseUrl?: string;
        bridgeUrl?: string;
        bridgeSecret?: string;
        accountLoginHint?: string;
        serverHint?: string;
      };
      const state = await connectExnessBroker(req.uid!, {
        login: body?.login,
        password: body?.password,
        server: body?.server,
        platform: body?.platform,
        accountType: body?.accountType,
        providerMode: body?.providerMode,
        metaApiToken: body?.metaApiToken,
        metaApiAccountId: body?.metaApiAccountId,
        metaApiBaseUrl: body?.metaApiBaseUrl,
        bridgeUrl: body?.bridgeUrl,
        bridgeSecret: body?.bridgeSecret,
        accountLoginHint: body?.accountLoginHint,
        serverHint: body?.serverHint,
      });
      res.json({ connected: true, state });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao autenticar conta Exness.';
      const status = msg.includes('METAAPI_TOKEN') || msg.includes('EXNESS_MT5_BRIDGE_URL') ? 412 : 400;
      res.status(status).json({
        connected: false,
        error: msg,
      });
    }
  });

  app.post('/api/exness/disconnect', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const state = disconnectExnessBroker(req.uid!);
    res.json({ connected: false, state });
  });

  app.post('/api/exness/settings', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const state = updateExnessSettings(req.uid!, req.body || {});
    res.json({ state });
  });

  app.post('/api/exness/start', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const state = startExnessAutomation(req.uid!);
      res.json({ started: true, state });
    } catch (err) {
      res.status(412).json({
        started: false,
        error: err instanceof Error ? err.message : 'Pré-requisitos pendentes na conta Exness.',
      });
    }
  });

  app.post('/api/exness/stop', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const state = stopExnessAutomation(req.uid!);
    res.json({ stopped: true, state });
  });

  app.post('/api/exness/trade', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as { symbol?: string; type?: 'BUY' | 'SELL'; lotSize?: number };
      if (!body?.symbol || (body?.type !== 'BUY' && body?.type !== 'SELL')) {
        res.status(400).json({ error: 'Parâmetros de ordem Exness inválidos.' });
        return;
      }
      const op = await executeExnessTrade({
        userId: req.uid!,
        symbol: body.symbol,
        type: body.type,
        lotSize: body.lotSize,
      });
      const state = await getSyncedExnessState(req.uid!);
      res.json({ operation: op, state });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao executar ordem real na Exness.';
      const status = msg.includes('conecte') || msg.includes('bloqueada') ? 412 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/exness/command', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as { prompt?: string };
      if (!body?.prompt || typeof body.prompt !== 'string') {
        throw new Error('Comando de texto não informado.');
      }
      const result = await processExnessChatCommand(req.uid!, body.prompt);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao processar comando no chat.' });
    }
  });

  // LOXUS PHANTOM — Forex na Deriv Routes
  app.get('/api/deriv/phantom/bootstrap', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await buildPhantomSessionState(req.uid!);
      res.json({ state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao inicializar LOXUS PHANTOM.',
      });
    }
  });

  app.post('/api/deriv/phantom/sync', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      strategies?: PhantomStrategyRecord[];
      operations?: PhantomOperationRecord[];
    };
    hydratePhantomData(
      req.uid!,
      Array.isArray(body?.strategies) ? body.strategies : [],
      Array.isArray(body?.operations) ? body.operations : []
    );
    const state = await buildPhantomSessionState(req.uid!);
    res.json({ state });
  });

  app.post('/api/deriv/phantom/settings', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        labMethod?: PhantomLabMethod;
        selectedStrategyId?: string;
        selectedPair?: string;
        riskConfig?: Partial<PhantomRiskConfig>;
      };
      const state = await updatePhantomSettings(req.uid!, body || {});
      res.json({ state });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao salvar configurações do LOXUS PHANTOM.',
      });
    }
  });

  app.post('/api/deriv/phantom/lab/run', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const method = (req.body as { method?: PhantomLabMethod })?.method;
      if (method !== 'search' && method !== 'create') {
        res.status(400).json({ error: 'Escolha Opção 1 (Buscar Estratégia) ou Opção 2 (Criar Estratégia).' });
        return;
      }
      const result = await runPhantomLabAction({ userId: req.uid!, method });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro no Laboratório LOXUS PHANTOM.',
      });
    }
  });

  app.post('/api/deriv/phantom/strategy/evolve', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        strategyId?: string;
        trigger?: 'loss_analysis' | 'win_rate_drop' | 'regime_change' | 'manual_evolve';
      };
      if (!body?.strategyId) {
        res.status(400).json({ error: 'ID da estratégia não informado.' });
        return;
      }
      const result = await evolvePhantomStrategyAction({
        userId: req.uid!,
        strategyId: body.strategyId,
        trigger: body.trigger || 'manual_evolve',
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao criar nova versão da estratégia.',
      });
    }
  });

  app.post('/api/deriv/phantom/demo/validate', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const strategyId = String((req.body as { strategyId?: string })?.strategyId || '');
      const state = await startPhantomDemoValidation(req.uid!, strategyId);
      res.json({ state });
    } catch (err) {
      res.status(412).json({
        error: err instanceof Error ? err.message : 'Não foi possível iniciar validação DEMO.',
      });
    }
  });

  app.post('/api/deriv/phantom/auto/start', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await startPhantomContinuous(req.uid!);
      res.json({ state });
    } catch (err) {
      res.status(412).json({
        error: err instanceof Error ? err.message : 'Pré-requisitos pendentes para operações contínuas.',
      });
    }
  });

  app.post('/api/deriv/phantom/auto/pause', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const state = await pausePhantomContinuous(req.uid!);
    res.json({ state });
  });

  app.post('/api/deriv/phantom/auto/resume', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await resumePhantomContinuous(req.uid!);
      res.json({ state });
    } catch (err) {
      res.status(412).json({
        error: err instanceof Error ? err.message : 'Não foi possível retomar operações contínuas.',
      });
    }
  });

  app.post('/api/deriv/phantom/auto/stop', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const state = await stopPhantomContinuous(req.uid!);
    res.json({ state });
  });

  app.post('/api/deriv/phantom/emergency-stop', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const state = await emergencyStopPhantom(req.uid!);
    res.json({ state });
  });

  app.get('/api/performance/overview', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    res.json(getPerformanceOverview(req.uid!));
  });

  app.post('/api/performance/improve', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const raw = typeof req.body?.moduleId === 'string' ? req.body.moduleId : 'all';
    const valid: Array<PerformanceModuleId | 'all'> = [
      'all',
      'risefall',
      'phantom',
      'vision',
      'terminal',
      'exness',
    ];
    const targetModule = valid.includes(raw as PerformanceModuleId | 'all')
      ? (raw as PerformanceModuleId | 'all')
      : 'all';
    const overview = await runPerformanceImprovementCycle({
      userId: req.uid!,
      targetModule,
    });
    res.json(overview);
  });

  app.post('/api/performance/auto-cycle', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const enabled = Boolean(req.body?.enabled);
    const intervalMinutes = Number(req.body?.intervalMinutes ?? 30);
    const overview = setPerformanceAutoCycle({
      userId: req.uid!,
      enabled,
      intervalMinutes: Number.isFinite(intervalMinutes) ? intervalMinutes : 30,
    });
    res.json(overview);
  });

  app.get('/api/system/capabilities', requireFirebaseAuth, (_req, res) => {
    res.json({
      xkiroConfigured: isXkiroConfigured(),
      pythonOpenCvConfigured: Boolean(process.env.PYTHON_VISION_URL?.trim()),
      polariumOfficialApi: Boolean(
        process.env.POLARIUM_API_BASE_URL?.trim() &&
          process.env.POLARIUM_OAUTH_CLIENT_ID?.trim() &&
          process.env.POLARIUM_OAUTH_CLIENT_SECRET?.trim()
      ),
    });
  });

  const distPath = path.resolve(process.cwd(), 'dist');
  const isProductionRun =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' &&
      fs.existsSync(path.join(distPath, 'index.html')));

  if (!isProductionRun) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let authedUid: string | null = null;
    let unsubscribeSession: (() => void) | null = null;

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const decoded = await adminAuth.verifyIdToken(msg.token);
          if (!decoded.uid || !decoded.email_verified) {
            ws.send(JSON.stringify({ event: 'auth:error', payload: 'Não autorizado.' }));
            ws.close();
            return;
          }
          authedUid = decoded.uid;
          const session = getOrCreateSession(authedUid);
          const sender = (event: string, payload: unknown) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ event, payload }));
            }
          };
          session.subscribers.add(sender);
          unsubscribeSession = () => session.subscribers.delete(sender);

          ws.send(JSON.stringify({ event: 'auth:ok', payload: { uid: authedUid } }));
          await runSingleAnalysisCycle(authedUid);
        } else if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'pong', payload: Date.now() }));
          }
        }
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'auth:error', payload: 'Falha na autenticação WebSocket.' }));
        }
      }
    });

    ws.on('error', () => {
      if (unsubscribeSession) unsubscribeSession();
    });

    ws.on('close', () => {
      if (unsubscribeSession) unsubscribeSession();
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LOXUS AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LOXUS AI server:', err);
  process.exit(1);
});
