import { GoogleGenAI } from '@google/genai';
import type {
  AiDecision,
  Candle,
  ExnessChatMessage,
  ExnessMarketQuote,
  ExnessMarketSpec,
  ExnessOperation,
  TechnicalIndicators,
  Timeframe,
  XkiroModel,
} from '../../src/types/loxus.ts';

const DEFAULT_BAZAARLINK_BASE_URL = 'https://api.bazaarlink.ai/v1';

// Honor provider rate limits across requests made by this server.
const modelCooldowns = new Map<string, number>();
const FREE_MODEL_COOLDOWN_MS = 65_000;

function reserveModelRequest(modelId: string): number {
  const now = Date.now();
  const until = modelCooldowns.get(modelId) || 0;
  if (until > now) return until;
  modelCooldowns.delete(modelId);
  return 0;
}

function applyRateLimit(modelId: string, retryAfter: string | null): number {
  const now = Date.now();
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  const date = retryAfter && !Number.isFinite(seconds) ? Date.parse(retryAfter) : NaN;
  const until = Number.isFinite(seconds) && seconds >= 0
    ? now + seconds * 1000 + 1000
    : Number.isFinite(date) && date > now
      ? date + 1000
      : now + FREE_MODEL_COOLDOWN_MS;
  const next = Math.max(modelCooldowns.get(modelId) || 0, until);
  modelCooldowns.set(modelId, next);
  return next;
}

function cooldownMessage(until: number): string {
  const seconds = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return `Limite de solicitações do BazaarLink atingido. Aguarde aproximadamente ${seconds} segundos para uma nova análise.`;
}

function getBaseUrl(): string {
  return DEFAULT_BAZAARLINK_BASE_URL;
}

function getXkiroApiKey(): string | undefined {
  const key = process.env.BAZAARLINK_API_KEY?.trim();
  return key && key.length > 0 ? key : undefined;
}

export function isXkiroConfigured(): boolean {
  return Boolean(getXkiroApiKey());
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

let cachedGeminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY!.trim(),
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

interface RawXkiroModel {
  id: string;
  name?: string;
  owned_by?: string;
  provider?: string;
  description?: string;
  context_length?: number;
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
  is_free?: boolean;
}

export async function fetchXkiroModels(): Promise<{
  configured: boolean;
  models: XkiroModel[];
  error?: string;
}> {
  const apiKey = getXkiroApiKey();
  const baseUrl = getBaseUrl();

  if (!apiKey) {
    return {
      configured: false,
      models: [],
      error:
        'A chave BazaarLink ainda não foi configurada. Adicione-a no formulário seguro para consultar os modelos.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        configured: true,
        models: [],
        error: `BazaarLink retornou status ${res.status}${text ? `: ${text.slice(0, 140)}` : ''}.`,
      };
    }

    const payload = (await res.json()) as { data?: RawXkiroModel[] } | RawXkiroModel[];
    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
        ? payload.data
        : [];

    const models: XkiroModel[] = list
      .filter((m) => typeof m?.id === 'string' && m.id.length > 0)
      .map((m) => {
        const promptCost = m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) : NaN;
        const completionCost =
          m.pricing?.completion !== undefined ? Number(m.pricing.completion) : NaN;
        const looksFree =
          m.is_free === true ||
          m.id.toLowerCase().endsWith(':free') ||
          (!Number.isNaN(promptCost) &&
            promptCost === 0 &&
            !Number.isNaN(completionCost) &&
            completionCost === 0);
        const looksPaid = !looksFree && !Number.isNaN(promptCost) && promptCost > 0;

        const provider =
          m.provider ||
          m.owned_by ||
          (m.id.includes('/') ? m.id.split('/')[0] : 'BazaarLink');

        return {
          id: m.id,
          name: m.name || m.id,
          provider,
          available: true,
          pricingType: looksFree ? 'free' : looksPaid ? 'paid' : 'unknown',
          contextLength: m.context_length || 128000,
          description: m.description,
        };
      });

    return { configured: true, models };
  } catch (err) {
    return {
      configured: true,
      models: [],
      error: err instanceof Error ? err.message : 'Falha ao conectar ao serviço BazaarLink.',
    };
  }
}

export async function pickBestFreeXkiroModel(
  preferred?: string | string[]
): Promise<{ ok: boolean; modelId: string; modelName: string; error?: string }> {
  const prefList = Array.isArray(preferred)
    ? preferred
    : preferred
      ? [preferred]
      : [];
  const res = await fetchXkiroModels();
  if (!res.configured || res.models.length === 0) {
    return {
      ok: false,
      modelId: prefList[0] || '',
      modelName: '',
      error: res.error || 'Nenhum modelo disponível no BazaarLink.',
    };
  }
  const pool = res.models.filter((m) => m.pricingType === 'free');
  if (pool.length === 0) {
    return { ok: false, modelId: '', modelName: '', error: 'Nenhum modelo gratuito disponível no BazaarLink.' };
  }
  for (const pref of prefList) {
    const found = pool.find((m) => m.id.toLowerCase() === pref.toLowerCase()) ||
      pool.find((m) => m.id.toLowerCase().includes(pref.toLowerCase()));
    if (found) return { ok: true, modelId: found.id, modelName: found.name };
  }
  return { ok: true, modelId: pool[0].id, modelName: pool[0].name };
}

export async function evaluateWithXkiroModel(params: {
  modelId: string;
  asset: string;
  timeframe: Timeframe;
  indicators: TechnicalIndicators;
  recentCandles?: Candle[];
  quantDecision?: AiDecision;
  quantConfidence?: number;
}): Promise<{
  ok: boolean;
  decision: AiDecision;
  confidence: number;
  reason: string;
  modelId: string;
  error?: string;
}> {
  const apiKey = getXkiroApiKey();
  const baseUrl = getBaseUrl();
  const { modelId, asset, timeframe, indicators, recentCandles, quantDecision, quantConfidence } =
    params;

  if (!apiKey) {
    return {
      ok: false,
      decision: 'NO_TRADE',
      confidence: 0,
      reason: 'Chave BazaarLink não configurada no servidor.',
      modelId,
      error: 'Chave BazaarLink não configurada no servidor.',
    };
  }

  const cooldownUntil = reserveModelRequest(modelId);
  if (cooldownUntil) {
    const reason = cooldownMessage(cooldownUntil);
    return { ok: false, decision: 'NO_TRADE', confidence: 0, reason, modelId, error: reason };
  }

  const lastCandles = (recentCandles || []).slice(-6).map((c) => ({
    o: c.open,
    h: c.high,
    l: c.low,
    c: c.close,
  }));

  const systemPrompt = `Você é um motor quantitativo de trading na LOXUS AI conectado ao gateway BazaarLink.
Analise os indicadores técnicos e candles e decida estritamente entre: "CALL", "PUT" ou "NO_TRADE".
Responda APENAS JSON válido (sem markdown):
{"decision":"CALL"|"PUT"|"NO_TRADE","confidence":number,"reason":"texto curto"}`;

  const userPrompt = `Ativo: ${asset} (${timeframe})
EMA9=${indicators.ema9}, EMA21=${indicators.ema21}, RSI14=${indicators.rsi14}, ATR14=${indicators.atr14}
Suporte=${indicators.supportLevel}, Resistência=${indicators.resistanceLevel}, Tendência=${indicators.trend}, Volatilidade=${indicators.volatilityLevel}
Leitura Quantitativa: ${quantDecision ?? 'NO_TRADE'} (${quantConfidence ?? 0}%)
Últimos candles: ${JSON.stringify(lastCandles)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.1,
        max_tokens: 300,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 429) {
        const reason = cooldownMessage(applyRateLimit(modelId, res.headers.get('retry-after')));
        return { ok: false, decision: 'NO_TRADE', confidence: 0, reason, modelId, error: reason };
      }
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        decision: 'NO_TRADE',
        confidence: 0,
        reason: `BazaarLink API erro ${res.status}: ${txt.slice(0, 120)}`,
        modelId,
        error: `BazaarLink API erro ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content || '';
    const clean = content.replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(clean) as {
      decision?: string;
      confidence?: number;
      reason?: string;
    };
    const rawDec = String(parsed.decision || 'NO_TRADE').toUpperCase();
    const decision: AiDecision =
      rawDec === 'CALL' || rawDec === 'PUT' ? rawDec : 'NO_TRADE';

    return {
      ok: true,
      decision,
      confidence: Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : 75,
      reason: String(parsed.reason || 'Análise concluída via BazaarLink.'),
      modelId,
    };
  } catch (err) {
    return {
      ok: false,
      decision: 'NO_TRADE',
      confidence: 0,
      reason: err instanceof Error ? err.message : 'Erro ao consultar modelo no BazaarLink.',
      modelId,
      error: err instanceof Error ? err.message : 'Erro BazaarLink',
    };
  }
}

export interface ExnessAiChatActions {
  activeSymbols?: string[];
  targetWinRatePct?: number;
  cooldownSeconds?: number;
  baseLotSize?: number;
  maxSimultaneousMarkets?: number;
  cancelGoal?: boolean;
  setGoal?: {
    startBalance?: number;
    targetBalance?: number;
  };
  automation?: 'start' | 'stop';
  manualTrade?: {
    symbol?: string;
    type?: 'BUY' | 'SELL';
    lotSize?: number;
  };
}

export async function runExnessAiChatWithXkiro(params: {
  prompt: string;
  preferredModelId?: string;
  connected?: boolean;
  providerMode?: string;
  server?: string;
  balance?: number;
  equity?: number;
  currency?: string;
  autoRunning?: boolean;
  targetWinRatePct?: number;
  cooldownSeconds?: number;
  baseLotSize?: number;
  maxSimultaneousMarkets?: number;
  activeSymbols?: string[];
  customGoal?: {
    startBalance: number;
    targetBalance: number;
    progressPct: number;
  } | null;
  markets?: ExnessMarketSpec[];
  quotes?: ExnessMarketQuote[];
  openPositions?: ExnessOperation[];
  recentHistory?: ExnessOperation[];
  chatHistory?: ExnessChatMessage[];
}): Promise<{
  ok: boolean;
  modelId: string;
  reply: string;
  actions?: ExnessAiChatActions;
  error?: string;
}> {
  const apiKey = getXkiroApiKey();
  const baseUrl = getBaseUrl();

  const systemPrompt = `Você é o assistente IA especialista em trading e automação Exness / Forex da LOXUS AI (gateway BazaarLink).
Responda em português de forma clara, realista e objetiva.
Se o usuário pedir alterações de configuração, meta, automação ou ordem manual, retorne um JSON no formato:
{
  "reply": "Sua resposta explicativa ao usuário",
  "actions": {
    "activeSymbols": ["EURUSD"],
    "targetWinRatePct": 95,
    "cooldownSeconds": 20,
    "baseLotSize": 0.01,
    "maxSimultaneousMarkets": 3,
    "cancelGoal": false,
    "setGoal": { "startBalance": 10, "targetBalance": 100 },
    "automation": "start" | "stop",
    "manualTrade": { "symbol": "EURUSD", "type": "BUY" | "SELL", "lotSize": 0.01 }
  }
}
Inclua dentro de "actions" APENAS as chaves explicitamente solicitadas pelo usuário. Se for apenas uma pergunta, retorne "actions": {}.`;

  const contextSummary = `Estado Exness: conectado=${Boolean(params.connected)}, saldo=${params.balance ?? 0} ${params.currency ?? 'USD'}, automação=${params.autoRunning ? 'ativa' : 'parada'}, ativos=${(params.activeSymbols || []).join(',')}, lote=${params.baseLotSize ?? 0.01}, winRateAlvo=${params.targetWinRatePct ?? 95}%, posiçõesAbertas=${params.openPositions?.length ?? 0}`;

  const parseAiJson = (raw: string): { reply: string; actions: ExnessAiChatActions } => {
    const clean = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
    try {
      const parsed = JSON.parse(clean) as { reply?: string; actions?: ExnessAiChatActions };
      if (parsed && typeof parsed.reply === 'string') {
        return { reply: parsed.reply, actions: parsed.actions || {} };
      }
    } catch {
      // plain text fallback
    }
    return { reply: raw.trim(), actions: {} };
  };

  if (apiKey) {
    let modelId = params.preferredModelId;
    if (!modelId) {
      const pick = await pickBestFreeXkiroModel();
      if (!pick.ok || !pick.modelId) return { ok: false, modelId: '', reply: '', error: pick.error || 'Nenhum modelo gratuito disponível no BazaarLink.' };
      modelId = pick.modelId;
    }

    const cooldownUntil = reserveModelRequest(modelId);
    if (cooldownUntil) return { ok: false, modelId, reply: '', error: cooldownMessage(cooldownUntil) };

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16000);
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: modelId,
          messages: [
            { role: 'system', content: `${systemPrompt}\n\n${contextSummary}` },
            ...(params.chatHistory || []).slice(-6).map((m) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: params.prompt },
          ],
          temperature: 0.3,
          max_tokens: 900,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content;
        if (content) {
          const parsed = parseAiJson(content);
          return {
            ok: true,
            modelId,
            reply: parsed.reply,
            actions: parsed.actions,
          };
        }
      } else if (res.status === 429) {
        return { ok: false, modelId, reply: '', error: cooldownMessage(applyRateLimit(modelId, res.headers.get('retry-after')) ) };
      } else if (!isGeminiConfigured()) {
        return { ok: false, modelId, reply: '', error: `BazaarLink retornou status ${res.status}. Confira sua chave e o acesso ao modelo.` };
      }
    } catch (err) {
      if (!isGeminiConfigured()) {
        return {
          ok: false,
          modelId,
          reply: '',
          error: err instanceof Error ? err.message : 'Falha ao consultar o modelo BazaarLink.',
        };
      }
    }
  }

  if (isGeminiConfigured()) {
    try {
      const gemini = getGeminiClient();
      const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const response = await gemini.models.generateContent({
        model: modelName,
        contents: `${systemPrompt}\n\n${contextSummary}\n\nMensagem do usuário: ${params.prompt}`,
      });
      const parsed = parseAiJson(response.text || 'Resposta gerada via Gemini.');
      return {
        ok: true,
        modelId: `${modelName} (fallback)`,
        reply: parsed.reply,
        actions: parsed.actions,
      };
    } catch (err) {
      return {
        ok: false,
        modelId: 'gemini-fallback',
        reply: '',
        error: err instanceof Error ? err.message : 'Erro no fallback Gemini.',
      };
    }
  }

  return {
    ok: false,
    modelId: '',
    reply: '',
    error:
      'Chave BazaarLink não configurada. Adicione-a no formulário seguro para habilitar os modelos.',
  };
}
