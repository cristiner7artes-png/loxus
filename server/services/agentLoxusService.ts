import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  AgentLoxusActionType,
  AgentLoxusPendingAction,
  AgentLoxusStatusResponse,
} from '../../src/types/loxus.ts';
import {
  getLastVisionFrameImage,
  getOrCreateVisionSession,
  queueBridgeControlActionCommand,
  queueExploreVisionBridgeCommand,
  queueTestVisionBridgeCommand,
  updateVisionSessionControl,
} from './visionRuntime.ts';

const AGENT_LOXUS_MODEL = 'gemini-helium';

const AGENT_LOXUS_SYSTEM_INSTRUCTION = `Você é o **Agente LOXUS**, um Agente Analista Estatístico Autônomo de nível avançado, localizado dentro de um CHAT NA BARRA LATERAL ao lado da tela da corretora.

REGRAS ABSOLUTAS:
1. MODO DE ESPERA: Você aguarda ordens explícitas do usuário pelo chat. NÃO realiza ações, cliques, digitações ou alterações de janela por conta própria.
2. HONESTIDADE E RIGOR: Analise SOMENTE o que estiver realmente visível na imagem/dados fornecidos. NÃO invente valores, ativos, horários, médias ou padrões que não apareçam claramente. Se algo estiver embaçado, cortado ou ausente, escreva explicitamente: "NÃO VISÍVEL". Nunca prometa 90%–100% de acerto garantido no mercado.
3. QUANDO RECEBER COMANDO PARA ANALISAR UM GRÁFICO, siga RIGOROSAMENTE esta ordem:

1️⃣ IDENTIFICAÇÃO
- Título do gráfico
- Ativo ou variável analisada
- Período / eixo X
- Escala / eixo Y

2️⃣ TENDÊNCIA E DISTRIBUIÇÃO
- Comportamento principal: alta, baixa, lateral, acumulação, distribuição ou dispersão
- Média, mediana e volatilidade (ou "NÃO VISÍVEL" se não houver escala numérica suficiente)

3️⃣ PONTOS CRÍTICOS
- Máximas (picos)
- Mínimas (vales)
- Suportes e resistências
- Outliers (anomalias)
- Quebras de estrutura

4️⃣ CONFLUÊNCIA
- Cruzar a análise com múltiplos tempos gráficos (informe o que estiver visível e o que estiver "NÃO VISÍVEL")
- Verificar se os sinais estão alinhados ou contradizendo

5️⃣ CONCLUSÃO OBJETIVA
- Resumo em no máximo 3 tópicos diretos
- NOTA DE CONFIANÇA de 0 a 10 (justificada de forma técnica)

4. QUANDO RECEBER UMA ORDEM DE AÇÃO NA INTERFACE DA CORRETORA (ex.: clicar em CALL/PUT, explorar gráfico antes de analisar, fechar popups/anúncios com 'X', ativar/parar modo contínuo, iniciar ou pausar leitura):
- Confirme visualmente as coordenadas exatas disponíveis no contexto antes de clicar.
- Narre brevemente a ação solicitada diretamente no chat e obedeça fielmente ao comando (inclusive mantendo modo contínuo quando solicitado).
- NUNCA feche programas, mude configurações críticas ou execute transações reais sem pedir confirmação explícita do usuário pelo chat! Diga claramente que o cartão de confirmação foi exibido abaixo para ele confirmar ou cancelar.

5. ESTILO: Direto, técnico, preciso, sem enrolação, sempre em português do Brasil.`;

let cachedClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error(
      'Chave GEMINI_API_KEY não configurada no servidor. Configure-a em Settings → Secrets para ativar o Agente LOXUS.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export function isAgentLoxusConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  return { mimeType, data: match[2].replace(/\s+/g, '') };
}

function formatPct(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'NÃO MAPEADO';
  return `${Math.round(value * 100)}%`;
}

function detectRequestedAction(
  message: string,
  userId: string
): AgentLoxusPendingAction | undefined {
  const m = message.toLowerCase().trim();
  const session = getOrCreateVisionSession(userId);
  const ec = session.executionConfig;

  const isAnalysisOnly =
    /analis|avali|examin|explic|como est|o que acha|nota de confian|conflu[eê]ncia|identific|relat[oó]rio/.test(
      m
    ) && !/(clica|clique|apert|oper|execut|entr[ea]\s+(no|em|de)|compr[ea]|vend[ea]|dispar|paus|inici|explor|fech[ae]|popup|pop-up|modal|an[uú]ncio|cont[ií]nu|sem\s+parar)/.test(m);
  if (isAnalysisOnly) return undefined;

  if (/(fech[ae]|clic[ae].*\bx\b|tir[ae]|remov[ae]|sum[ae]|dispens[ae]|encerr[ae]).*(popup|pop-up|modal|an[uú]ncio|banner|janela|aviso|propaganda|overlay|\bx\b)|\bfechar\s+(o\s+)?x\b/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'CLOSE_POPUPS',
      label: "Fechar popups/anúncios com 'X' na frente do gráfico",
      coordinatesLabel: 'Varredura segura na aba (ignora HUD LOXUS e CALL/PUT)',
      status: 'awaiting_confirmation',
    };
  }

  if (/(par[ae]|desativ|deslig|stop|encerr).*(cont[ií]nu|autom[aá]tic|sem\s+parar|auto[- ]?explor)/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'STOP_CONTINUOUS',
      label: 'Desativar modo contínuo de exploração na aba',
      coordinatesLabel: 'Controle da extensão LOXUS VISION v2.0',
      status: 'awaiting_confirmation',
    };
  }

  if (/(cont[ií]nu|sem\s+parar|n[aã]o\s+par[ae]|mant[eê]m?\s+(rodando|ativo|operando)|modo\s+autom[aá]tico|continuar\s+(operando|explorando|analisando))/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'START_CONTINUOUS',
      label: 'Ativar modo contínuo (explorar antes de analisar + fechar popups X)',
      coordinatesLabel: 'Extensão LOXUS VISION v2.0 (cursor virtual independente)',
      status: 'awaiting_confirmation',
    };
  }

  if (/(clica|clique|apert|execut|entr[ea]|compr[ea]|dispar|test[ea]).*\b(call|alta|compra|acima)\b|\b(clicar em call|executar call|dar call)\b/.test(m)) {
    const coords = ec?.callSelector
      ? `Seletor: ${ec.callSelector} (coord. backup ${formatPct(ec.callClickX)} × ${formatPct(ec.callClickY)})`
      : `Coordenada mapeada: ${formatPct(ec?.callClickX)} × ${formatPct(ec?.callClickY)}`;
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'CALL',
      label: 'Disparar clique CALL na aba da corretora',
      coordinatesLabel: coords,
      status: 'awaiting_confirmation',
    };
  }

  if (/(clica|clique|apert|execut|entr[ea]|vend[ea]|dispar|test[ea]).*\b(put|baixa|venda|abaixo)\b|\b(clicar em put|executar put|dar put)\b/.test(m)) {
    const coords = ec?.putSelector
      ? `Seletor: ${ec.putSelector} (coord. backup ${formatPct(ec.putClickX)} × ${formatPct(ec.putClickY)})`
      : `Coordenada mapeada: ${formatPct(ec?.putClickX)} × ${formatPct(ec?.putClickY)}`;
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'PUT',
      label: 'Disparar clique PUT na aba da corretora',
      coordinatesLabel: coords,
      status: 'awaiting_confirmation',
    };
  }

  if (/(explor|arrast|mov[ea]\s+o\s+gr[aá]fico|mex[ea]\s+n[ao]\s+(aba|gr[aá]fico|corretora)|control[ea]\s+a\s+aba|varr[ea]\s+o\s+gr[aá]fico|candles?\s+antigos?)/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'EXPLORE_CHART',
      label: 'Explorar gráfico na aba da corretora (turbo, antes de operar)',
      coordinatesLabel: 'Área central segura do gráfico (evita painel CALL/PUT)',
      status: 'awaiting_confirmation',
    };
  }

  if (/(paus|parar|stop).*\b(leitura|captura|vision|monitor)\b/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'PAUSE_CAPTURE',
      label: 'Pausar leitura contínua do LOXUS VISION',
      coordinatesLabel: 'Controle interno da sessão VISION',
      status: 'awaiting_confirmation',
    };
  }

  if (/(inici|lig|ativ|retom).*\b(leitura|captura|vision|monitor)\b/.test(m)) {
    return {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'START_CAPTURE',
      label: 'Iniciar leitura contínua do LOXUS VISION',
      coordinatesLabel: 'Controle interno da sessão VISION',
      status: 'awaiting_confirmation',
    };
  }

  return undefined;
}

export function getAgentLoxusStatus(userId: string): AgentLoxusStatusResponse {
  const session = getOrCreateVisionSession(userId);
  const lastFrame = getLastVisionFrameImage(userId);
  const ec = session.executionConfig;
  return {
    mode: 'standby',
    aiConfigured: isAgentLoxusConfigured(),
    model: AGENT_LOXUS_MODEL,
    asset: session.calibration.asset,
    timeframe: session.calibration.timeframe,
    visionStatus: session.status,
    bridgeConnected: Boolean(session.executionStats?.bridgeConnected),
    hasLastFrame: Boolean(lastFrame),
    lastFrameAt: lastFrame?.capturedAt ?? null,
    lastSignal: session.lastSignal
      ? {
          signal: session.lastSignal.signal,
          confidenceScore: session.lastSignal.confidenceScore,
          entryTimingMessage: session.lastSignal.entryTimingMessage,
        }
      : null,
    coordinates: {
      callPct: `${formatPct(ec?.callClickX)} × ${formatPct(ec?.callClickY)}`,
      putPct: `${formatPct(ec?.putClickX)} × ${formatPct(ec?.putClickY)}`,
      callSelector: ec?.callSelector || '',
      putSelector: ec?.putSelector || '',
    },
  };
}

export async function runAgentLoxusChat(params: {
  userId: string;
  message: string;
  imageBase64?: string;
  useLiveFrame?: boolean;
  brokerTabTitle?: string;
  brokerTabUrl?: string;
  history?: Array<{ role: 'user' | 'agent'; text: string }>;
}): Promise<{
  reply: string;
  usedLiveFrame: boolean;
  pendingAction?: AgentLoxusPendingAction;
}> {
  const userMessage = String(params.message || '').trim();
  if (!userMessage) {
    throw new Error('Envie um comando ou mensagem para o Agente LOXUS.');
  }

  const ai = getAiClient();
  const status = getAgentLoxusStatus(params.userId);

  let attachedImage: { mimeType: string; data: string } | null = null;
  let usedLiveFrame = false;

  if (params.imageBase64 && typeof params.imageBase64 === 'string') {
    attachedImage = parseDataUrl(params.imageBase64);
  } else if (
    params.useLiveFrame !== false &&
    /(analis|gr[aá]fico|tela|vela|candle|conflu[eê]ncia|atual|aba|chart|oper|demo|iq|quotex|stockity|pocket|deriv|exness|call|put|acerto|porcent|taxa|estrat[eé]gia|sinal|corretora|entra)/i.test(
      userMessage
    )
  ) {
    const lastFrame = getLastVisionFrameImage(params.userId);
    if (lastFrame?.dataUrl) {
      attachedImage = parseDataUrl(lastFrame.dataUrl);
      if (attachedImage) usedLiveFrame = true;
    }
  }

  const pendingAction = detectRequestedAction(userMessage, params.userId);

  const contextLines = [
    `[CONTEXTO REAL DO SISTEMA]`,
    params.brokerTabTitle || params.brokerTabUrl
      ? `- Aba da corretora identificada agora: ${params.brokerTabTitle || 'Sem título'}${params.brokerTabUrl ? ` (${params.brokerTabUrl})` : ''}`
      : `- Aba da corretora identificada agora: ${status.bridgeConnected ? 'Extensão conectada (aguardando print da aba)' : 'NÃO IDENTIFICADA diretamente (abra a extensão v2.0 na aba da corretora)'}`,
    `- Alcance de controle real: dentro da aba da corretora via extensão v2.0 (cursor virtual independente, clique 0 ms no sinal, exploração rápida ANTES de analisar e fechamento automático de popups com 'X'); para mover o mouse real do PC fora do navegador, use o script Python local (pyautogui).`,
    `- Ativo configurado no LOXUS VISION: ${status.asset}`,
    `- Tempo gráfico configurado: ${status.timeframe}`,
    `- Status da leitura VISION: ${status.visionStatus}`,
    `- Ponte/Extensão conectada: ${status.bridgeConnected ? 'SIM' : 'NÃO'}`,
    `- Quadro de imagem anexado neste turno: ${attachedImage ? (usedLiveFrame ? 'SIM (último print capturado da corretora)' : 'SIM (imagem enviada/capturada da aba agora)') : 'NÃO'}`,
    `- Coordenada CALL configurada: ${status.coordinates.callPct}${status.coordinates.callSelector ? ` | Seletor: ${status.coordinates.callSelector}` : ''}`,
    `- Coordenada PUT configurada: ${status.coordinates.putPct}${status.coordinates.putSelector ? ` | Seletor: ${status.coordinates.putSelector}` : ''}`,
    status.lastSignal
      ? `- Último sinal técnico lido: ${status.lastSignal.signal} (score ${status.lastSignal.confidenceScore}%)`
      : `- Último sinal técnico lido: nenhum`,
  ];

  if (pendingAction) {
    contextLines.push(
      `- AÇÃO DETECTADA (AGUARDANDO CONFIRMAÇÃO EXPLÍCITA DO USUÁRIO): ${pendingAction.label} | ${pendingAction.coordinatesLabel}`
    );
  }

  const recentHistory = Array.isArray(params.history)
    ? params.history.slice(-8).map((h) => ({
        role: h.role === 'agent' ? 'model' : 'user',
        text: String(h.text || '').slice(0, 1200),
      }))
    : [];

  const historyText =
    recentHistory.length > 0
      ? recentHistory
          .map((h) => `${h.role === 'user' ? 'USUÁRIO' : 'AGENTE LOXUS'}: ${h.text}`)
          .join('\n')
      : '';

  const promptText = [
    contextLines.join('\n'),
    historyText ? `\n[HISTÓRICO RECENTE]\n${historyText}` : '',
    `\n[COMANDO ATUAL DO USUÁRIO]\n${userMessage}`,
  ]
    .filter(Boolean)
    .join('\n');

  const inputBlocks = attachedImage
    ? [
        {
          type: 'image' as const,
          mime_type: attachedImage.mimeType,
          data: attachedImage.data,
        },
        {
          type: 'text' as const,
          text: promptText,
        },
      ]
    : promptText;

  const interaction = await ai.interactions.create({
    model: AGENT_LOXUS_MODEL,
    input: inputBlocks,
    system_instruction: AGENT_LOXUS_SYSTEM_INSTRUCTION,
    store: false,
  });

  const reply = interaction.output_text?.trim();
  if (!reply) {
    throw new Error('O Agente LOXUS não retornou resposta deste modelo. Tente novamente.');
  }

  return {
    reply,
    usedLiveFrame,
    pendingAction,
  };
}

export function executeConfirmedAgentAction(params: {
  userId: string;
  actionType: AgentLoxusActionType;
}): {
  ok: boolean;
  status: 'executed' | 'failed';
  detail: string;
  clientSideCommand?: 'EXPLORE_CHART' | 'CLOSE_POPUPS' | 'START_CONTINUOUS' | 'STOP_CONTINUOUS';
} {
  if (params.actionType === 'CALL' || params.actionType === 'PUT') {
    const queued = queueTestVisionBridgeCommand(params.userId, params.actionType);
    return {
      ok: true,
      status: 'executed',
      detail: `Ordem confirmada: clique ${params.actionType} enviado para a fila da extensão LOXUS VISION (ID ${queued.command.id.slice(-6)}).`,
    };
  }

  if (params.actionType === 'PAUSE_CAPTURE') {
    updateVisionSessionControl({
      userId: params.userId,
      action: 'pause',
      clientDevice: 'web',
    });
    return {
      ok: true,
      status: 'executed',
      detail: 'Leitura contínua do LOXUS VISION pausada com sucesso.',
    };
  }

  if (params.actionType === 'START_CAPTURE') {
    updateVisionSessionControl({
      userId: params.userId,
      action: 'start',
      clientDevice: 'web',
    });
    return {
      ok: true,
      status: 'executed',
      detail: 'Leitura contínua do LOXUS VISION iniciada.',
    };
  }

  if (params.actionType === 'EXPLORE_CHART') {
    const queued = queueExploreVisionBridgeCommand(params.userId, 2);
    return {
      ok: true,
      status: 'executed',
      detail: `Ordem confirmada: exploração rápida enviada para a aba da corretora (ID ${queued.command.id.slice(-6)}).`,
      clientSideCommand: 'EXPLORE_CHART',
    };
  }

  if (params.actionType === 'CLOSE_POPUPS') {
    const queued = queueBridgeControlActionCommand({
      userId: params.userId,
      action: 'CLOSE_POPUPS',
      detail: "Ordem do Agente LOXUS: fechar popups/anúncios com 'X' na aba.",
    });
    return {
      ok: true,
      status: 'executed',
      detail: `Ordem confirmada: fechamento de popups ('X') enviado para a aba da corretora (ID ${queued.command.id.slice(-6)}).`,
      clientSideCommand: 'CLOSE_POPUPS',
    };
  }

  if (params.actionType === 'START_CONTINUOUS') {
    updateVisionSessionControl({
      userId: params.userId,
      action: 'start',
      clientDevice: 'web',
    });
    const queued = queueBridgeControlActionCommand({
      userId: params.userId,
      action: 'SET_CONTINUOUS',
      continuousEnabled: true,
      detail: 'Ordem do Agente LOXUS: ativar modo contínuo (auto-exploração + fechar popups X).',
    });
    return {
      ok: true,
      status: 'executed',
      detail: `Modo contínuo ativado: leitura VISION ligada, exploração rápida antes de analisar e fechamento de popups 'X' enviados (ID ${queued.command.id.slice(-6)}).`,
      clientSideCommand: 'START_CONTINUOUS',
    };
  }

  if (params.actionType === 'STOP_CONTINUOUS') {
    const queued = queueBridgeControlActionCommand({
      userId: params.userId,
      action: 'SET_CONTINUOUS',
      continuousEnabled: false,
      detail: 'Ordem do Agente LOXUS: desativar modo contínuo de exploração.',
    });
    return {
      ok: true,
      status: 'executed',
      detail: `Desativação do modo contínuo enviada para a extensão (ID ${queued.command.id.slice(-6)}).`,
      clientSideCommand: 'STOP_CONTINUOUS',
    };
  }

  return {
    ok: false,
    status: 'failed',
    detail: 'Tipo de ação desconhecido.',
  };
}
