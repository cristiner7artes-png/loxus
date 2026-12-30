import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ImagePlus,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentLoxusActionType,
  AgentLoxusMessage,
  AgentLoxusStatusResponse,
} from '../types/loxus';

interface AgentLoxusSidebarProps {
  open: boolean;
  onClose: () => void;
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
}

const WELCOME_MESSAGE: AgentLoxusMessage = {
  id: 'welcome',
  role: 'agent',
  text:
    'Agente LOXUS em MODO DE ESPERA.\n\nNão realizo nenhuma ação, clique ou alteração por conta própria. Envie um comando explícito abaixo ou anexe o print do gráfico para receber a análise estatística estruturada (1 a 5) com nota de confiança de 0 a 10.',
  createdAt: new Date().toISOString(),
};

const QUICK_COMMANDS = [
  'Analisar gráfico atual',
  'Verificar confluência e pontos críticos',
  'Explorar gráfico',
  'Fechar popups na aba',
  'Status da leitura VISION',
];

export const AgentLoxusSidebar: React.FC<AgentLoxusSidebarProps> = ({
  open,
  onClose,
  apiFetch,
}) => {
  const [messages, setMessages] = useState<AgentLoxusMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<AgentLoxusStatusResponse | null>(null);
  const [attachedImage, setAttachedImage] = useState<{ dataUrl: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch<AgentLoxusStatusResponse>('/api/agent-loxus/status');
      setStatus(res);
    } catch {
      // keep silent when status poll fails transiently
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!open) return;
    void loadStatus();
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [open, loadStatus]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  const handleAttachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Selecione apenas arquivos de imagem (PNG, JPG ou WebP).');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Imagem muito grande. Use um print de até 6 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        setAttachedImage({ dataUrl, name: file.name });
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    setError(null);
    if (!overrideText) setInput('');

    const imgToSend = attachedImage?.dataUrl;
    setAttachedImage(null);

    const userMsg: AgentLoxusMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      createdAt: new Date().toISOString(),
      imagePreviewUrl: imgToSend,
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const historyPayload = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-8)
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await apiFetch<{
        reply: string;
        usedLiveFrame?: boolean;
        pendingAction?: AgentLoxusMessage['pendingAction'];
      }>('/api/agent-loxus/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          imageBase64: imgToSend,
          useLiveFrame: true,
          history: historyPayload,
        }),
      });

      const agentMsg: AgentLoxusMessage = {
        id: `a_${Date.now()}`,
        role: 'agent',
        text: res.reply,
        createdAt: new Date().toISOString(),
        usedLiveFrame: res.usedLiveFrame,
        pendingAction: res.pendingAction,
      };
      setMessages((prev) => [...prev, agentMsg]);
      void loadStatus();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao consultar o Agente LOXUS.';
      setError(message);
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'agent',
          text: `Erro ao processar comando: ${message}`,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmAction = async (msgId: string, actionType: AgentLoxusActionType) => {
    setConfirmingId(msgId);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        status: 'executed' | 'failed';
        detail: string;
      }>('/api/agent-loxus/confirm-action', {
        method: 'POST',
        body: JSON.stringify({ actionType }),
      });

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.pendingAction
            ? {
                ...m,
                pendingAction: {
                  ...m.pendingAction,
                  status: res.status,
                  detail: res.detail,
                },
              }
            : m
        )
      );
      setMessages((prev) => [
        ...prev,
        {
          id: `exec_${Date.now()}`,
          role: 'agent',
          text: `${res.ok ? '✅' : '⚠️'} ${res.detail}`,
          createdAt: new Date().toISOString(),
        },
      ]);
      void loadStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao executar ação confirmada.';
      setError(msg);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.pendingAction
            ? {
                ...m,
                pendingAction: {
                  ...m.pendingAction,
                  status: 'failed',
                  detail: msg,
                },
              }
            : m
        )
      );
    } finally {
      setConfirmingId(null);
    }
  };

  const handleCancelAction = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.pendingAction
          ? {
              ...m,
              pendingAction: {
                ...m.pendingAction,
                status: 'cancelled',
                detail: 'Ação cancelada pelo usuário. Retornando ao modo de espera.',
              },
            }
          : m
      )
    );
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Chat Agente LOXUS"
      className="fixed inset-y-0 right-0 z-50 w-full sm:w-[390px] xl:static xl:w-[380px] xl:shrink-0 bg-[#0B1020] border-l border-slate-800/90 flex flex-col shadow-2xl xl:shadow-none h-screen xl:h-auto xl:min-h-screen"
    >
      {/* Header */}
      <div className="h-16 px-4 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0 bg-[#080B14]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-sky-400" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white leading-tight truncate">
              Agente LOXUS
            </div>
            <div className="text-[11px] text-emerald-400 flex items-center gap-1.5 leading-tight">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
              <span>{sending ? 'Analisando comando...' : 'Modo de Espera'}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="Limpar conversa"
            onClick={() => {
              setMessages([WELCOME_MESSAGE]);
              setError(null);
            }}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Fechar Agente LOXUS"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Broker Context Strip */}
      <div className="px-4 py-2 border-b border-slate-800/70 bg-[#0F1629]/70 text-[11px] text-slate-400 flex items-center justify-between gap-2 shrink-0">
        <span className="truncate">
          <strong className="text-slate-200">{status?.asset || 'Ativo'}</strong> ·{' '}
          {status?.timeframe || '1m'}
        </span>
        <span className="truncate">
          {status?.hasLastFrame ? 'Print live pronto' : 'Sem print live'} ·{' '}
          <span className={status?.bridgeConnected ? 'text-emerald-400' : 'text-amber-400'}>
            {status?.bridgeConnected ? 'Extensão ON' : 'Extensão OFF'}
          </span>
        </span>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                m.role === 'user'
                  ? 'bg-sky-600/25 border border-sky-500/40 text-sky-50'
                  : 'bg-[#11182C] border border-slate-800 text-slate-200'
              }`}
            >
              {m.imagePreviewUrl && (
                <img
                  src={m.imagePreviewUrl}
                  alt="Print anexado"
                  className="mb-2 rounded-lg border border-slate-700 max-h-40 w-full object-contain bg-black/40"
                />
              )}
              {m.usedLiveFrame && (
                <div className="mb-1.5 text-[10px] font-semibold text-sky-400">
                  Quadro atual da corretora analisado
                </div>
              )}
              {m.text}
            </div>

            {m.pendingAction && (
              <div className="mt-2 w-[92%] rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-amber-200">
                      Confirmação obrigatória
                    </div>
                    <div className="text-[11px] text-slate-200 mt-0.5">
                      {m.pendingAction.label}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                      {m.pendingAction.coordinatesLabel}
                    </div>
                  </div>
                </div>

                {m.pendingAction.status === 'awaiting_confirmation' ? (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={confirmingId === m.id}
                      onClick={() =>
                        void handleConfirmAction(m.id, m.pendingAction!.type)
                      }
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      {confirmingId === m.id ? 'Executando...' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      disabled={confirmingId === m.id}
                      onClick={() => handleCancelAction(m.id)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-[11px] pt-0.5">
                    {m.pendingAction.status === 'executed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="text-slate-300">
                      {m.pendingAction.detail || m.pendingAction.status}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-xl px-3.5 py-2.5 bg-[#11182C] border border-slate-800 text-xs text-sky-300">
              Processando leitura estatística...
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Quick Commands */}
      <div className="px-3 pt-2 pb-1 border-t border-slate-800/70 flex flex-wrap gap-1.5 shrink-0">
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={sending}
            onClick={() => void handleSend(cmd)}
            className="text-[10px] font-medium px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-300 cursor-pointer disabled:opacity-50"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Error Notice */}
      {error && (
        <div className="mx-3 mt-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200 shrink-0">
          {error}
        </div>
      )}

      {/* Composer */}
      <div className="p-3 shrink-0 bg-[#080B14] border-t border-slate-800/80 space-y-2">
        {attachedImage && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-300">
            <span className="truncate">Print: {attachedImage.name}</span>
            <button
              type="button"
              onClick={() => setAttachedImage(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleAttachFile}
            className="hidden"
          />
          <button
            type="button"
            title="Anexar print do gráfico"
            onClick={() => fileInputRef.current?.click()}
            className="h-10 w-10 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Envie um comando ao Agente LOXUS..."
            className="flex-1 min-h-[40px] max-h-28 resize-none rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
          <button
            type="button"
            disabled={sending || !input.trim()}
            onClick={() => void handleSend()}
            className="h-10 w-10 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
            title="Enviar comando"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
};
