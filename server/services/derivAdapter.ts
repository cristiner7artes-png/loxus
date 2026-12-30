import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import type {
  BrokerConnectionState,
  Candle,
  Timeframe,
  TradeDirection,
} from '../../src/types/loxus.ts';

export const DERIV_OPTIONS_REST_BASE = 'https://api.derivws.com/trading/v1/options';
export const DERIV_OPTIONS_PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const DERIV_LEGACY_WS_BASE = 'wss://ws.derivws.com/websockets/v3';
const DEFAULT_DERIV_APP_ID = '1089';

type DerivAuthMode = 'options_v1' | 'legacy_v3';

export interface StoredDerivSession {
  mode: DerivAuthMode;
  token: string;
  appId: string;
  loginId: string;
  currency: string;
  isVirtual: boolean;
  balance: number;
  scopes: string[];
}

export interface DerivOrderRequest {
  userId: string;
  asset: string;
  direction: TradeDirection;
  amount: number;
  expirationMinutes: number;
  idempotencyKey: string;
}

export interface DerivOrderResponse {
  executed: boolean;
  orderStatus: 'confirmed' | 'rejected' | 'blocked';
  brokerOrderId: string;
  buyPrice?: number;
  balanceAfter?: number;
  reason: string;
}

export interface DerivSettlementUpdate {
  contractId: string;
  result: 'win' | 'loss' | 'cancelled';
  pnl: number;
  balanceAfter: number;
}

const derivCredentials = new Map<string, StoredDerivSession>();
const oauthStates = new Map<string, { userId: string; expiresAt: number }>();

export function getStoredDerivCredential(userId: string): StoredDerivSession | null {
  return derivCredentials.get(userId) ?? null;
}

export function updateStoredDerivBalance(userId: string, balance: number) {
  const stored = derivCredentials.get(userId);
  if (stored && Number.isFinite(balance) && balance >= 0) {
    stored.balance = Number(balance.toFixed(2));
  }
}

export function getDerivAppId(): string {
  return process.env.DERIV_APP_ID?.trim() || DEFAULT_DERIV_APP_ID;
}

export function hasCustomDerivAppId(): boolean {
  return Boolean(process.env.DERIV_APP_ID?.trim());
}

export function maskDerivLoginId(loginId: string): string {
  if (!loginId) return 'Não vinculada';
  if (loginId.length <= 5) return `${loginId.slice(0, 2)}•••`;
  return `${loginId.slice(0, 4)}•••${loginId.slice(-3)}`;
}

export function mapAssetToDerivSymbol(asset: string): string | null {
  const raw = String(asset || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!raw || raw.includes('OTC')) return null;
  const normalized = raw.replace(/-/g, '/').replace(/\/USDT$/i, '/USD');

  switch (normalized) {
    case 'R_100':
    case 'R_75':
    case 'R_50':
    case 'R_25':
    case 'R_10':
    case '1HZ100V':
    case '1HZ75V':
    case '1HZ50V':
    case '1HZ25V':
    case '1HZ10V':
    case 'BOOM1000':
    case 'BOOM500':
    case 'CRASH1000':
    case 'CRASH500':
    case 'STPIND':
    case 'JD75':
      return normalized;
    case 'FRXEURUSD':
    case 'EUR/USD':
    case 'EURUSD':
      return 'frxEURUSD';
    case 'FRXGBPUSD':
    case 'GBP/USD':
    case 'GBPUSD':
      return 'frxGBPUSD';
    case 'FRXUSDJPY':
    case 'USD/JPY':
    case 'USDJPY':
      return 'frxUSDJPY';
    case 'FRXAUDUSD':
    case 'AUD/USD':
    case 'AUDUSD':
      return 'frxAUDUSD';
    case 'FRXUSDCAD':
    case 'USD/CAD':
    case 'USDCAD':
      return 'frxUSDCAD';
    case 'FRXUSDCHF':
    case 'USD/CHF':
    case 'USDCHF':
      return 'frxUSDCHF';
    case 'FRXEURGBP':
    case 'EUR/GBP':
    case 'EURGBP':
      return 'frxEURGBP';
    case 'FRXEURJPY':
    case 'EUR/JPY':
    case 'EURJPY':
      return 'frxEURJPY';
    case 'FRXGBPJPY':
    case 'GBP/JPY':
    case 'GBPJPY':
      return 'frxGBPJPY';
    case 'FRXXAUUSD':
    case 'XAU/USD':
    case 'XAUUSD':
      return 'frxXAUUSD';
    case 'CRYBTCUSD':
    case 'BTC/USD':
    case 'BTCUSD':
      return 'cryBTCUSD';
    case 'CRYETHUSD':
    case 'ETH/USD':
    case 'ETHUSD':
      return 'cryETHUSD';
    default:
      return null;
  }
}

interface DerivRpcMessage {
  req_id?: number;
  msg_type?: string;
  error?: { code?: string; message?: string };
  [key: string]: unknown;
}

async function sendWsRpc<T extends DerivRpcMessage>(
  wsUrl: string,
  payload: Record<string, unknown>,
  authorizeToken?: string,
  timeoutMs = 12000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    let authorized = !authorizeToken;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error('Tempo limite excedido ao comunicar com a API oficial da Deriv.'));
      }
    }, timeoutMs);

    const finish = (err: Error | null, data?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (data) resolve(data);
    };

    ws.on('open', () => {
      if (authorizeToken) {
        ws.send(JSON.stringify({ authorize: authorizeToken, req_id: 1 }));
      } else {
        ws.send(JSON.stringify({ ...payload, req_id: 2 }));
      }
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as DerivRpcMessage;
        if (msg.error) {
          finish(new Error(msg.error.message || 'Erro retornado pela API da Deriv.'));
          return;
        }

        if (!authorized && msg.msg_type === 'authorize') {
          authorized = true;
          ws.send(JSON.stringify({ ...payload, req_id: 2 }));
          return;
        }

        if (msg.req_id === 2 || (!authorizeToken && msg.msg_type)) {
          finish(null, msg as T);
        }
      } catch {
        finish(new Error('Resposta inválida recebida da API da Deriv.'));
      }
    });

    ws.on('error', (err) => {
      finish(new Error(`Falha de conexão WebSocket com a Deriv (${err.message || 'erro de rede'}).`));
    });

    ws.on('close', () => {
      if (!settled) {
        finish(new Error('Conexão com a Deriv encerrada antes da confirmação.'));
      }
    });
  });
}

interface DerivOptionsAccount {
  account_id: string;
  balance: number;
  currency: string;
  account_type?: 'demo' | 'real';
  status?: string;
}

function buildDerivRestHeaders(token: string, appId?: string): Record<string, string> {
  const resolvedAppId = (appId || '').trim() || getDerivAppId();
  return {
    Authorization: `Bearer ${token}`,
    'Deriv-App-ID': resolvedAppId,
    'Content-Type': 'application/json',
  };
}

async function fetchDerivOptionsAccounts(
  token: string,
  appId?: string
): Promise<DerivOptionsAccount[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${DERIV_OPTIONS_REST_BASE}/accounts`, {
      method: 'GET',
      headers: buildDerivRestHeaders(token, appId),
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text();
      let detail = txt;
      try {
        const parsed = JSON.parse(txt) as {
          error?: { message?: string; code?: string };
          message?: string;
        };
        detail = parsed.error?.message || parsed.message || txt;
      } catch {
        // plain text error body
      }
      throw new Error(`HTTP_${res.status}:${detail}`);
    }
    const json = (await res.json()) as {
      data?: DerivOptionsAccount[] | { accounts?: DerivOptionsAccount[] };
      accounts?: DerivOptionsAccount[];
    };
    const rawList = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.data?.accounts)
        ? json.data.accounts
        : Array.isArray(json.accounts)
          ? json.accounts
          : [];
    return rawList;
  } finally {
    clearTimeout(timer);
  }
}

async function createDerivOptionsOtpWsUrl(
  token: string,
  accountId: string,
  appId?: string,
  isVirtual = true
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(
      `${DERIV_OPTIONS_REST_BASE}/accounts/${encodeURIComponent(accountId)}/otp`,
      {
        method: 'POST',
        headers: buildDerivRestHeaders(token, appId),
        signal: controller.signal,
      }
    );
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Não foi possível gerar sessão OTP na Deriv (${res.status}): ${text}`);
    }
    const json = JSON.parse(text) as {
      url?: string;
      websocket_url?: string;
      otp?: string;
      data?: {
        url?: string;
        websocket_url?: string;
        otp?: string;
      };
    };
    const directUrl =
      json.data?.url ||
      json.url ||
      json.data?.websocket_url ||
      json.websocket_url;
    if (directUrl && typeof directUrl === 'string') {
      return directUrl;
    }
    const otp = json.data?.otp || json.otp;
    if (otp && typeof otp === 'string') {
      const envPath = isVirtual ? 'demo' : 'real';
      return `wss://api.derivws.com/trading/v1/options/ws/${envPath}?otp=${encodeURIComponent(otp)}`;
    }
    throw new Error('Deriv não retornou a URL WebSocket autenticada.');
  } finally {
    clearTimeout(timer);
  }
}

export async function getAuthenticatedWsTarget(
  cred: StoredDerivSession
): Promise<{ wsUrl: string; authorizeToken?: string }> {
  if (cred.mode === 'options_v1') {
    const wsUrl = await createDerivOptionsOtpWsUrl(
      cred.token,
      cred.loginId,
      cred.appId,
      cred.isVirtual
    );
    return { wsUrl };
  }
  return {
    wsUrl: `${DERIV_LEGACY_WS_BASE}?app_id=${encodeURIComponent(cred.appId)}`,
    authorizeToken: cred.token,
  };
}

export function getDerivIntegrationState(userId: string): BrokerConnectionState {
  const stored = derivCredentials.get(userId);
  const oauthAvailable = hasCustomDerivAppId();

  if (!stored) {
    return {
      userId,
      brokerId: 'deriv',
      brokerName: 'Deriv',
      status: 'disconnected',
      environment: 'unavailable',
      maskedAccountId: 'Não vinculada',
      authorizedBalance: 0,
      currency: 'USD',
      statusMessage:
        'API oficial da Deriv pronta. Conecte sua conta individual utilizando seu Token de Acesso (PAT / API Token com Read e Trade) e seu App ID.',
      officialApiAvailable: true,
      executionEnabled: false,
      oauthAvailable,
      documentationSummary:
        'Conexão oficial via api.derivws.com (Options API + WebSocket em tempo real) sem solicitação de senha.',
    };
  }

  return {
    userId,
    brokerId: 'deriv',
    brokerName: 'Deriv',
    status: 'connected',
    environment: stored.isVirtual ? 'demo' : 'real',
    maskedAccountId: maskDerivLoginId(stored.loginId),
    authorizedBalance: stored.balance,
    currency: stored.currency,
    statusMessage: `Conta ${stored.isVirtual ? 'Demonstração' : 'Real'} conectada e autenticada via API oficial da Deriv (${stored.currency}).`,
    officialApiAvailable: true,
    executionEnabled: stored.scopes.includes('trade'),
    oauthAvailable,
    documentationSummary:
      'Execução oficial habilitada com confirmação real de contrato e liquidação automática.',
  };
}

export async function connectDerivWithToken(
  userId: string,
  rawToken: string,
  preferredEnvironment: 'demo' | 'real' = 'demo',
  rawAppId?: string
): Promise<BrokerConnectionState> {
  const token = rawToken.trim();
  if (!token || token.length < 8 || token.length > 512 || /\s/.test(token)) {
    throw new Error('Informe um Token de API da Deriv válido (sem espaços).');
  }
  if (token.includes('*')) {
    throw new Error(
      'O token colado contém asteriscos (***). Copie o token completo no momento em que ele for gerado na Deriv.'
    );
  }

  const cleanAppId = (rawAppId || '').trim();
  if (cleanAppId && !/^[A-Za-z0-9_-]{1,64}$/.test(cleanAppId)) {
    throw new Error('O App ID da Deriv deve conter apenas letras e números válidos (sem espaços).');
  }
  const appId = cleanAppId || getDerivAppId();

  // 1) Try modern Deriv Options REST API (api.derivws.com/trading/v1/options/accounts)
  let optionsRestError: string | null = null;
  try {
    const accounts = await fetchDerivOptionsAccounts(token, appId);
    if (accounts.length > 0) {
      const preferred =
        accounts.find((a) => a.account_type === preferredEnvironment) ||
        accounts.find((a) =>
          preferredEnvironment === 'demo'
            ? a.account_id.startsWith('V') || a.account_id.startsWith('DOT')
            : !a.account_id.startsWith('VRTC') && !a.account_id.startsWith('DOT')
        ) ||
        accounts[0];

      const isVirtual =
        preferred.account_type === 'demo' ||
        preferred.account_id.startsWith('VRTC') ||
        preferred.account_id.startsWith('DOT');

      derivCredentials.set(userId, {
        mode: 'options_v1',
        token,
        appId,
        loginId: preferred.account_id,
        currency: (preferred.currency || 'USD').toUpperCase(),
        isVirtual,
        balance: Number(preferred.balance ?? 0),
        scopes: ['read', 'trade'],
      });
      return getDerivIntegrationState(userId);
    }
    optionsRestError = 'Nenhuma conta de opções ativa encontrada para este token.';
  } catch (err) {
    optionsRestError = err instanceof Error ? err.message : 'Erro na Options API';
  }

  // 2) Fallback to Deriv WebSocket v3 (ws.derivws.com) for legacy API tokens
  try {
    const res = await sendWsRpc<
      DerivRpcMessage & {
        authorize?: {
          loginid?: string;
          is_virtual?: number;
          balance?: number;
          currency?: string;
          scopes?: string[];
        };
      }
    >(`${DERIV_LEGACY_WS_BASE}?app_id=${encodeURIComponent(appId)}`, { authorize: token });

    const auth = res.authorize;
    if (!auth?.loginid) {
      throw new Error('A Deriv não retornou os dados de autorização da conta.');
    }

    const scopes = Array.isArray(auth.scopes) ? auth.scopes.map((s) => s.toLowerCase()) : [];
    if (!scopes.includes('read') || !scopes.includes('trade')) {
      throw new Error(
        'Este token da Deriv precisa ter as permissões Read e Trade habilitadas.'
      );
    }

    derivCredentials.set(userId, {
      mode: 'legacy_v3',
      token,
      appId,
      loginId: auth.loginid,
      currency: (auth.currency || 'USD').toUpperCase(),
      isVirtual: Number(auth.is_virtual) === 1,
      balance: Number(auth.balance ?? 0),
      scopes,
    });

    return getDerivIntegrationState(userId);
  } catch (legacyErr) {
    const legacyMsg = legacyErr instanceof Error ? legacyErr.message : '';
    const restDetail = optionsRestError?.replace(/^HTTP_\d+:/, '').trim() || '';
    const legacyBlocked =
      /520|tempo limite|closed before|econn|network|falha de conex/i.test(legacyMsg);

    if (optionsRestError?.startsWith('HTTP_401') || optionsRestError?.startsWith('HTTP_403')) {
      if (legacyBlocked) {
        throw new Error(
          `A Deriv recusou o token na API oficial (${restDetail || 'Token ou App ID inválido'}) e o servidor legado ws.derivws.com está indisponível. Gere um Personal Access Token (PAT) em developers.deriv.com com permissões Read + Trade e informe seu App ID (ou 1089).`
        );
      }
      throw new Error(
        `Token ou App ID não aceito pela API da Deriv (${restDetail || '401 Unauthorized'}). Verifique se o PAT possui permissões Read e Trade em developers.deriv.com e se o App ID (${appId}) está correto.`
      );
    }
    if (legacyBlocked && restDetail) {
      throw new Error(
        `Não foi possível autenticar na API da Deriv (${restDetail}). Verifique seu Personal Access Token (PAT) e App ID em developers.deriv.com.`
      );
    }
    throw new Error(
      restDetail || legacyMsg || 'Não foi possível autenticar o token na Deriv.'
    );
  }
}

export async function refreshDerivBalance(userId: string): Promise<BrokerConnectionState> {
  const stored = derivCredentials.get(userId);
  if (!stored) return getDerivIntegrationState(userId);

  if (stored.mode === 'options_v1') {
    const accounts = await fetchDerivOptionsAccounts(stored.token, stored.appId);
    const match = accounts.find((a) => a.account_id === stored.loginId) || accounts[0];
    if (match) {
      stored.balance = Number(match.balance ?? stored.balance);
      stored.currency = (match.currency || stored.currency).toUpperCase();
    }
    return getDerivIntegrationState(userId);
  }

  const target = await getAuthenticatedWsTarget(stored);
  const res = await sendWsRpc<
    DerivRpcMessage & {
      balance?: { balance?: number; currency?: string };
    }
  >(target.wsUrl, { balance: 1 }, target.authorizeToken);

  if (res.balance && typeof res.balance.balance === 'number') {
    stored.balance = Number(res.balance.balance);
    if (res.balance.currency) {
      stored.currency = res.balance.currency.toUpperCase();
    }
  }
  return getDerivIntegrationState(userId);
}

export function disconnectDeriv(userId: string): BrokerConnectionState {
  derivCredentials.delete(userId);
  return getDerivIntegrationState(userId);
}

export function createDerivOAuthUrl(userId: string): string {
  if (!hasCustomDerivAppId()) {
    throw new Error(
      'Para usar redirecionamento OAuth da Deriv, configure DERIV_APP_ID no servidor ou conecte diretamente via Token de API.'
    );
  }
  const appId = getDerivAppId();
  const state = crypto.randomBytes(20).toString('hex');
  oauthStates.set(state, { userId, expiresAt: Date.now() + 5 * 60 * 1000 });
  return `https://oauth.deriv.com/oauth2/authorize?app_id=${encodeURIComponent(appId)}&l=PT&state=${encodeURIComponent(state)}`;
}

export async function completeDerivOAuthCallback(params: {
  state: string;
  token1: string;
}): Promise<{ userId: string; connection: BrokerConnectionState }> {
  const record = oauthStates.get(params.state);
  oauthStates.delete(params.state);
  if (!record || record.expiresAt < Date.now()) {
    throw new Error('Sessão OAuth expirada ou inválida. Tente conectar novamente.');
  }
  const connection = await connectDerivWithToken(record.userId, params.token1);
  return { userId: record.userId, connection };
}

export async function fetchDerivCandles(
  asset: string,
  timeframe: Timeframe
): Promise<{ candles: Candle[]; sourceName: string } | null> {
  const derivSymbol = mapAssetToDerivSymbol(asset);
  if (!derivSymbol) return null;

  const granularity = timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : 900;
  const payload = {
    ticks_history: derivSymbol,
    adjust_start_time: 1,
    count: 80,
    end: 'latest',
    style: 'candles',
    granularity,
  };

  const endpoints = [
    DERIV_OPTIONS_PUBLIC_WS,
    `${DERIV_LEGACY_WS_BASE}?app_id=${encodeURIComponent(getDerivAppId())}`,
  ];

  for (const wsUrl of endpoints) {
    try {
      const res = await sendWsRpc<
        DerivRpcMessage & {
          candles?: Array<{
            epoch: number;
            open: number;
            high: number;
            low: number;
            close: number;
          }>;
        }
      >(wsUrl, payload, undefined, 8000);

      if (Array.isArray(res.candles) && res.candles.length > 0) {
        const candles: Candle[] = res.candles.map((c) => ({
          time: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
          volume: 0,
        }));

        return {
          candles,
          sourceName: `Deriv Official WebSocket Feed (${derivSymbol})`,
        };
      }
    } catch {
      // try next endpoint
    }
  }

  return null;
}

export async function executeDerivOrder(
  req: DerivOrderRequest
): Promise<DerivOrderResponse> {
  const cred = derivCredentials.get(req.userId);
  if (!cred) {
    return {
      executed: false,
      orderStatus: 'blocked',
      brokerOrderId: '',
      reason: 'Execução bloqueada: conta individual da Deriv não está conectada.',
    };
  }

  if (!cred.scopes.includes('trade')) {
    return {
      executed: false,
      orderStatus: 'blocked',
      brokerOrderId: '',
      reason: 'Execução bloqueada: o token da Deriv não possui permissão Trade.',
    };
  }

  const derivSymbol = mapAssetToDerivSymbol(req.asset);
  if (!derivSymbol) {
    return {
      executed: false,
      orderStatus: 'rejected',
      brokerOrderId: '',
      reason: `Ativo ${req.asset} não é suportado para contratos Rise/Fall na Deriv. Selecione R_100, R_75, 1HZ100V, BTC/USD, ETH/USD ou EUR/USD.`,
    };
  }

  try {
    const target = await getAuthenticatedWsTarget(cred);
    const execResult = await new Promise<{
      contractId: number;
      buyPrice: number;
      balanceAfter?: number;
    }>((resolve, reject) => {
      const ws = new WebSocket(target.wsUrl);
      let finished = false;
      let proposalId = '';
      let askPrice = req.amount;
      const timer = setTimeout(() => {
        finish(new Error('Tempo esgotado aguardando confirmação da ordem na Deriv.'));
      }, 15000);

      const finish = (err: Error | null, data?: { contractId: number; buyPrice: number; balanceAfter?: number }) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // ignore
        }
        if (err) reject(err);
        else resolve(data!);
      };

      const sendProposal = () => {
        ws.send(
          JSON.stringify({
            proposal: 1,
            req_id: 2,
            amount: Number(req.amount.toFixed(2)),
            basis: 'stake',
            contract_type: req.direction,
            currency: cred.currency,
            duration: Math.max(1, req.expirationMinutes),
            duration_unit: 'm',
            ...(cred.mode === 'options_v1'
              ? { underlying_symbol: derivSymbol }
              : { symbol: derivSymbol }),
          })
        );
      };

      ws.on('open', () => {
        if (target.authorizeToken) {
          ws.send(JSON.stringify({ authorize: target.authorizeToken, req_id: 1 }));
        } else {
          sendProposal();
        }
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as DerivRpcMessage & {
            proposal?: { id?: string; ask_price?: number };
            buy?: { contract_id?: number; buy_price?: number; balance_after?: number };
          };
          if (msg.error) {
            finish(new Error(msg.error.message || 'Erro retornado pela API da Deriv.'));
            return;
          }
          if (msg.msg_type === 'authorize') {
            sendProposal();
            return;
          }
          if (msg.req_id === 2 || msg.msg_type === 'proposal') {
            const pid = msg.proposal?.id;
            const ap = Number(msg.proposal?.ask_price ?? req.amount);
            if (!pid || !Number.isFinite(ap) || ap <= 0) {
              finish(new Error('Deriv não retornou uma cotação válida para a ordem.'));
              return;
            }
            if (ap > req.amount * 1.05) {
              finish(new Error(`Cotação acima da stake solicitada (${ap.toFixed(2)} > ${req.amount.toFixed(2)}).`));
              return;
            }
            proposalId = pid;
            askPrice = ap;
            ws.send(JSON.stringify({ buy: proposalId, price: askPrice, req_id: 3 }));
            return;
          }
          if (msg.req_id === 3 || msg.msg_type === 'buy') {
            const cid = msg.buy?.contract_id;
            if (!cid) {
              finish(new Error('A Deriv não confirmou a abertura do contrato.'));
              return;
            }
            finish(null, {
              contractId: cid,
              buyPrice: Number(msg.buy?.buy_price ?? askPrice),
              balanceAfter:
                typeof msg.buy?.balance_after === 'number' ? Number(msg.buy.balance_after) : undefined,
            });
          }
        } catch {
          finish(new Error('Resposta inválida recebida da API da Deriv.'));
        }
      });

      ws.on('error', (err) => {
        finish(new Error(`Falha de conexão WebSocket com a Deriv (${err.message || 'erro de rede'}).`));
      });
      ws.on('close', () => {
        if (!finished) {
          finish(new Error('Conexão com a Deriv encerrada antes da confirmação.'));
        }
      });
    });

    const contractId = execResult.contractId;
    const buyPrice = execResult.buyPrice;
    const balanceAfter =
      typeof execResult.balanceAfter === 'number'
        ? execResult.balanceAfter
        : Math.max(0, cred.balance - buyPrice);

    cred.balance = balanceAfter;

    return {
      executed: true,
      orderStatus: 'confirmed',
      brokerOrderId: String(contractId),
      buyPrice,
      balanceAfter,
      reason: `Contrato ${contractId} confirmado na Deriv (${derivSymbol} · ${req.direction}).`,
    };
  } catch (err) {
    return {
      executed: false,
      orderStatus: 'rejected',
      brokerOrderId: '',
      reason:
        err instanceof Error
          ? `Ordem rejeitada pela Deriv: ${err.message}`
          : 'Ordem rejeitada pela Deriv.',
    };
  }
}

export async function watchDerivContractSettlement(params: {
  userId: string;
  contractId: string;
  expirationMinutes: number;
  onSettled: (update: DerivSettlementUpdate) => void;
}) {
  const cred = derivCredentials.get(params.userId);
  if (!cred) return;

  const numericContractId = Number(params.contractId);
  if (!Number.isFinite(numericContractId)) return;

  let target: { wsUrl: string; authorizeToken?: string };
  try {
    target = await getAuthenticatedWsTarget(cred);
  } catch {
    return;
  }

  const ws = new WebSocket(target.wsUrl);
  let finished = false;
  let pingTimer: NodeJS.Timeout | undefined;

  const maxWaitMs = Math.max(2, params.expirationMinutes + 3) * 60 * 1000;
  const maxTimer = setTimeout(() => {
    cleanup();
  }, maxWaitMs);

  const cleanup = () => {
    if (finished) return;
    finished = true;
    clearTimeout(maxTimer);
    if (pingTimer) clearInterval(pingTimer);
    try {
      ws.close();
    } catch {
      // ignore
    }
  };

  const subscribeContract = () => {
    ws.send(
      JSON.stringify({
        proposal_open_contract: 1,
        contract_id: numericContractId,
        subscribe: 1,
      })
    );
  };

  ws.on('open', () => {
    if (target.authorizeToken) {
      ws.send(JSON.stringify({ authorize: target.authorizeToken, req_id: 1 }));
    } else {
      subscribeContract();
    }
    pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ ping: 1 }));
      }
    }, 25000);
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as DerivRpcMessage & {
        proposal_open_contract?: {
          is_sold?: number;
          status?: string;
          profit?: number;
          sell_price?: number;
        };
      };

      if (msg.error) {
        cleanup();
        return;
      }

      if (msg.msg_type === 'authorize') {
        subscribeContract();
        return;
      }

      const poc = msg.proposal_open_contract;
      if (
        poc &&
        (Number(poc.is_sold) === 1 ||
          poc.status === 'won' ||
          poc.status === 'lost' ||
          poc.status === 'sold')
      ) {
        const pnl = Number.isFinite(Number(poc.profit)) ? Number(poc.profit) : 0;
        const result: 'win' | 'loss' | 'cancelled' =
          poc.status === 'won' || pnl > 0
            ? 'win'
            : poc.status === 'lost' || pnl < 0
              ? 'loss'
              : 'cancelled';
        const sellPrice = Number(poc.sell_price ?? 0);

        cleanup();
        void refreshDerivBalance(params.userId)
          .catch(() => {
            if (Number.isFinite(sellPrice) && sellPrice > 0) {
              cred.balance = Number((cred.balance + sellPrice).toFixed(2));
            }
          })
          .finally(() => {
            const latest = derivCredentials.get(params.userId);
            params.onSettled({
              contractId: params.contractId,
              result,
              pnl: Number(pnl.toFixed(2)),
              balanceAfter: latest ? latest.balance : cred.balance,
            });
          });
      }
    } catch {
      cleanup();
    }
  });

  ws.on('error', () => cleanup());
  ws.on('close', () => cleanup());
}
