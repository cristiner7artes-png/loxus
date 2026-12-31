import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Activity,
  Play,
  Square,
  Settings,
  TrendingUp,
  Globe,
  Award,
  Send,
  Bot,
  User as UserIcon,
  Sparkles,
  KeyRound,
  Target,
  CheckCircle2,
  AlertTriangle,
  Unplug,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import type { ExnessRuntimeState, ExnessMarketSpec } from '../types/loxus';
import { auth } from '../lib/firebase';

export const ExnessTradingView: React.FC = () => {
  const [state, setState] = useState<ExnessRuntimeState | null>(null);
  const [markets, setMarkets] = useState<ExnessMarketSpec[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Chat Command state
  const [chatInput, setChatInput] = useState('');
  const [sendingCommand, setSendingCommand] = useState(false);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const prevChatCountRef = useRef<number>(0);

  // Real Broker Connection state (Login + Senha de negociação + Servidor Exness)
  const [showConnectionConfig, setShowConnectionConfig] = useState(false);
  const [exnessLogin, setExnessLogin] = useState('');
  const [exnessPassword, setExnessPassword] = useState('');
  const [exnessServer, setExnessServer] = useState('Exness-MT5Real14');
  const [exnessPlatform, setExnessPlatform] = useState<'mt5' | 'mt4'>('mt5');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [savedSuccess, setSavedSuccess] = useState<string | null>(null);
  const [executingSymbol, setExecutingSymbol] = useState<string | null>(null);
  const settingsSeqRef = useRef(0);
  const settingsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (settingsDebounceRef.current) clearTimeout(settingsDebounceRef.current);
    };
  }, []);

  const fetchExnessState = useCallback(async () => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        state?: ExnessRuntimeState;
        markets?: ExnessMarketSpec[];
        error?: string;
      };
      if (res.ok && data.state) {
        setState(data.state);
        setMarkets(data.markets || []);
        if (data.state.connected && !data.state.lastError) {
          setConnectError(null);
          setError(null);
        }
      } else {
        setError(data.error || 'Erro ao carregar estado real da Exness.');
      }
    } catch {
      setError('Falha de conexão com o servidor Exness.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchExnessState();
    const interval = setInterval(() => {
      void fetchExnessState();
    }, 5000);
    return () => clearInterval(interval);
  }, [fetchExnessState]);

  useEffect(() => {
    const count = state?.chatMessages?.length ?? 0;
    if (count > prevChatCountRef.current && chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
    prevChatCountRef.current = count;
  }, [state?.chatMessages?.length]);

  const handleStartAuto = async () => {
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; error?: string };
      if (res.ok && data.state) {
        setState(data.state);
      } else {
        setError(data.error || 'Não foi possível iniciar o robô Exness.');
        if (!state?.connected) setShowConnectionConfig(true);
      }
    } catch {
      setError('Falha de comunicação ao tentar iniciar o robô Exness.');
    }
  };

  const handleStopAuto = async () => {
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/stop', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; error?: string };
      if (res.ok && data.state) {
        setState(data.state);
      } else {
        setError(data.error || 'Erro ao pausar o robô Exness.');
      }
    } catch {
      setError('Falha de comunicação ao pausar o robô Exness.');
    }
  };

  const handleUpdateSettings = async (patch: Partial<ExnessRuntimeState>) => {
    const seq = ++settingsSeqRef.current;
    setError(null);
    setState((prev) => (prev ? { ...prev, ...patch } : prev));
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/settings', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; error?: string };
      if (seq === settingsSeqRef.current) {
        if (res.ok && data.state) {
          setState(data.state);
        } else {
          setError(data.error || 'Erro ao atualizar parâmetros Exness.');
        }
      }
    } catch {
      if (seq === settingsSeqRef.current) {
        setError('Falha de comunicação ao atualizar configurações.');
      }
    }
  };

  const handleDebouncedSettings = (patch: Partial<ExnessRuntimeState>) => {
    setState((prev) => (prev ? { ...prev, ...patch } : prev));
    if (settingsDebounceRef.current) clearTimeout(settingsDebounceRef.current);
    settingsDebounceRef.current = setTimeout(() => {
      void handleUpdateSettings(patch);
    }, 180);
  };

  const handleConnectExness = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setError(null);
    setConnectError(null);
    setSavedSuccess(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/connect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          login: exnessLogin.trim(),
          password: exnessPassword,
          server: exnessServer.trim(),
          platform: exnessPlatform,
        }),
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; error?: string };
      if (res.ok && data.state) {
        setState(data.state);
        setExnessPassword('');
        setConnectError(null);
        setSavedSuccess('Conta Exness autenticada com saldo e posições reais!');
        setTimeout(() => setSavedSuccess(null), 4000);
      } else {
        const errMsg = data.error || 'Não foi possível conectar à conta Exness.';
        setConnectError(errMsg);
        setError(errMsg);
      }
    } catch {
      const netMsg = 'Falha de rede ao autenticar a conta Exness.';
      setConnectError(netMsg);
      setError(netMsg);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectExness = async () => {
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/exness/disconnect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState };
      if (res.ok && data.state) setState(data.state);
    } catch {
      setError('Erro ao desconectar conta Exness.');
    }
  };

  const handleManualTrade = async (symbol: string, type: 'BUY' | 'SELL') => {
    setExecutingSymbol(`${symbol}:${type}`);
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/exness/trade', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, type, lotSize: state?.baseLotSize }),
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; error?: string };
      if (res.ok && data.state) {
        setState(data.state);
      } else {
        setError(data.error || `Ordem ${type} em ${symbol} recusada.`);
      }
    } catch {
      setError(`Falha de conexão ao enviar ordem ${type} em ${symbol}.`);
    } finally {
      setExecutingSymbol(null);
    }
  };

  const handleSendCommand = async (textToSend?: string) => {
    const prompt = (textToSend ?? chatInput).trim();
    if (!prompt || sendingCommand) return;

    setSendingCommand(true);
    setChatInput('');
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/exness/command', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = (await res.json()) as { state?: ExnessRuntimeState; reply?: string; error?: string };
      if (res.ok && data.state) {
        setState(data.state);
      } else if (data.error) {
        setError(data.error);
      }
    } catch {
      setError('Erro ao enviar comando para o robô.');
    } finally {
      setSendingCommand(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-400 font-mono text-sm">
        Carregando cotações reais dos 20 mercados Exness...
      </div>
    );
  }

  const goal = state?.customGoal;
  const quoteBySymbol = new Map((state?.marketQuotes || []).map((q) => [q.symbol, q]));
  const closedOps = (state?.history || []).filter(
    (op) => op.result === 'win' || op.result === 'loss'
  );
  const winsCount = closedOps.filter((op) => op.result === 'win').length;
  const lossesCount = closedOps.filter((op) => op.result === 'loss').length;
  const realWinRatePct =
    closedOps.length > 0 ? Number(((winsCount / closedOps.length) * 100).toFixed(1)) : null;
  const qualifyingSignalsCount = (state?.marketQuotes || []).filter(
    (q) =>
      q.live &&
      (q.signal === 'BUY' || q.signal === 'SELL') &&
      q.confidencePct >= (state?.targetWinRatePct ?? 95)
  ).length;

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-emerald-950/80 via-[#0F1629] to-blue-950/80 border border-emerald-500/30 rounded-2xl p-6 shadow-2xl flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Globe className="w-6 h-6 text-emerald-400" />
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-wide">
              LOXUS EXNESS MULTI-MARKET
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                state?.connected
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              }`}
            >
              {state?.connected ? `CONTA REAL/DEMO CONECTADA (${state.providerMode.toUpperCase()})` : 'SOMENTE DADOS REAIS · CONTA DESCONECTADA'}
            </span>
          </div>
          <p className="text-sm text-slate-300">
            Cotações e análise técnica em tempo real nos 20 mercados da Exness (Forex, Metais, Criptos, Índices e Energias), conectado à sua conta MT4/MT5.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowConnectionConfig((prev) => !prev)}
            className="px-3.5 py-2 rounded-xl bg-[#080B14] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 flex items-center gap-2 cursor-pointer transition-colors"
          >
            <KeyRound className="w-4 h-4 text-emerald-400" />
            <span>{state?.connected ? 'Trocar Conta Exness' : 'Conectar Conta Exness'}</span>
          </button>

          <div className="bg-[#080B14] px-4 py-2 rounded-xl border border-slate-800 text-right">
            <p className="text-[11px] text-slate-400">Taxa de Acerto Real</p>
            <p className="font-mono-tabular text-lg font-bold text-cyan-400">
              {realWinRatePct !== null ? `${realWinRatePct}%` : '—'}
            </p>
            <p className="text-[10px] font-mono text-slate-500">
              {closedOps.length > 0
                ? `${winsCount}V / ${lossesCount}D (${closedOps.length} ops)`
                : 'Aguardando ordens reais'}
            </p>
          </div>

          <div className="bg-[#080B14] px-4 py-2 rounded-xl border border-slate-800 text-right">
            <p className="text-[11px] text-slate-400">
              {state?.connected ? `Conta ${state.accountId} (${state.server})` : 'Conta não conectada'}
            </p>
            <p className="font-mono-tabular text-lg font-bold text-emerald-400">
              ${(state?.balance ?? 0).toFixed(2)} {state?.currency || 'USD'}
            </p>
          </div>

          <button
            type="button"
            disabled={Boolean(state?.autoRunning)}
            onClick={() => void handleStartAuto()}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-40 text-white font-semibold text-sm flex items-center gap-2 shadow-lg cursor-pointer transition-transform active:scale-95"
          >
            <Play className="w-4 h-4" />
            <span>{state?.autoRunning ? 'Robô Exness Ativo' : 'Iniciar Robô'}</span>
          </button>

          <button
            type="button"
            disabled={!state?.autoRunning}
            onClick={() => void handleStopAuto()}
            className="px-5 py-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 disabled:opacity-40 text-rose-200 font-semibold text-sm flex items-center gap-2 cursor-pointer transition-transform active:scale-95"
          >
            <Square className="w-4 h-4" />
            <span>Pausar</span>
          </button>
        </div>
      </div>

      {!state?.connected && (
        <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-100">Execução real bloqueada até conectar sua conta Exness MT4/MT5</p>
              <p className="text-amber-200/80 mt-0.5">
                Não existe modo simulado ou saldo fictício. O scanner abaixo já lê cotações reais ao vivo, mas o envio de ordens exige autenticação real com Login, Senha de negociação e Servidor da Exness.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowConnectionConfig(true)}
            className="px-3.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-semibold text-xs shrink-0 cursor-pointer"
          >
            Conectar Agora
          </button>
        </div>
      )}

      {(error || state?.lastError) && (
        <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-500/50 text-rose-200 text-sm flex items-center justify-between gap-3">
          <span>{error || state?.lastError}</span>
          {error && (
            <button type="button" onClick={() => setError(null)} className="text-xs text-rose-400 underline cursor-pointer">
              Fechar
            </button>
          )}
        </div>
      )}

      {/* Real Exness MT4/MT5 Account Login Panel */}
      {showConnectionConfig && (
        <div className="bg-[#0F1629] border border-cyan-500/40 rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-cyan-400" />
              <h3 className="font-display text-sm font-semibold text-white">
                Conectar Conta Exness (MT4 / MT5)
              </h3>
            </div>
            {state?.connected && (
              <button
                type="button"
                onClick={() => void handleDisconnectExness()}
                className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>Desconectar Conta</span>
              </button>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-blue-950/30 border border-blue-800/60 text-xs text-slate-300 space-y-1.5 leading-relaxed">
            <p className="font-semibold text-blue-200">Onde encontrar seus dados na Exness:</p>
            <p>
              No aplicativo ou Área Pessoal da Exness, clique na engrenagem da sua conta MT4/MT5 → <strong>Informações da Conta</strong> e informe exatamente:
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-slate-300">
              <li><strong>Login:</strong> número da conta MT4/MT5 (ex.: <em>123456789</em>).</li>
              <li><strong>Senha de negociação:</strong> sua Trading Password da conta (não é a senha de leitura/investidor).</li>
              <li><strong>Servidor:</strong> servidor exato mostrado pela Exness (ex.: <em>Exness-MT5Real14</em> ou <em>Exness-MT5Trial</em>).</li>
            </ul>
            <p className="text-[11px] text-slate-400 pt-1">
              O servidor autentica diretamente com o broker via gateway MT4/MT5 configurado em <em>Settings → Environment</em> (<code className="text-cyan-300">METAAPI_TOKEN</code> ou <code className="text-cyan-300">EXNESS_MT5_BRIDGE_URL</code>), sem simulação.
            </p>
          </div>

          <form onSubmit={(e) => void handleConnectExness(e)} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label htmlFor="exness-login-input" className="text-slate-300 font-medium block mb-1">
                Login (número da conta MT4/MT5)
              </label>
              <input
                id="exness-login-input"
                type="text"
                inputMode="numeric"
                required
                placeholder="Ex: 123456789"
                value={exnessLogin}
                onChange={(e) => setExnessLogin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-white font-mono placeholder-slate-600 focus:border-cyan-500 outline-none"
              />
            </div>

            <div>
              <label htmlFor="exness-password-input" className="text-slate-300 font-medium block mb-1">
                Senha de negociação
              </label>
              <input
                id="exness-password-input"
                type="password"
                required
                autoComplete="current-password"
                placeholder="Sua Trading Password"
                value={exnessPassword}
                onChange={(e) => setExnessPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-white placeholder-slate-600 focus:border-cyan-500 outline-none"
              />
            </div>

            <div>
              <label htmlFor="exness-server-input" className="text-slate-300 font-medium block mb-1">
                Servidor (ex.: Exness-MT5Real14)
              </label>
              <input
                id="exness-server-input"
                type="text"
                list="exness-servers-list"
                required
                placeholder="Exness-MT5Real14"
                value={exnessServer}
                onChange={(e) => {
                  const val = e.target.value;
                  setExnessServer(val);
                  if (/mt4/i.test(val)) setExnessPlatform('mt4');
                  else if (/mt5/i.test(val)) setExnessPlatform('mt5');
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-white font-mono placeholder-slate-600 focus:border-cyan-500 outline-none"
              />
              <datalist id="exness-servers-list">
                <option value="Exness-MT5Real14" />
                <option value="Exness-MT5Real" />
                <option value="Exness-MT5Real2" />
                <option value="Exness-MT5Real8" />
                <option value="Exness-MT5Real11" />
                <option value="Exness-MT5Trial" />
                <option value="Exness-MT5Trial10" />
                <option value="Exness-MT5Trial11" />
                <option value="ExnessSC-MT5Real11" />
                <option value="Exness-Real" />
                <option value="Exness-Trial" />
              </datalist>
            </div>

            <div>
              <label htmlFor="exness-platform-select" className="text-slate-300 font-medium block mb-1">
                Plataforma
              </label>
              <select
                id="exness-platform-select"
                value={exnessPlatform}
                onChange={(e) => setExnessPlatform(e.target.value === 'mt4' ? 'mt4' : 'mt5')}
                className="w-full px-3 py-2 rounded-lg bg-[#080B14] border border-slate-800 text-white focus:border-cyan-500 outline-none cursor-pointer"
              >
                <option value="mt5">MetaTrader 5 (MT5)</option>
                <option value="mt4">MetaTrader 4 (MT4)</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex-1 min-w-[200px]">
                {(connectError || error || state?.lastError) && (
                  <p className="text-rose-300 text-xs bg-rose-950/50 border border-rose-500/40 rounded-lg px-3 py-2">
                    {connectError || error || state?.lastError}
                  </p>
                )}
                {savedSuccess && (
                  <span className="text-emerald-400 text-xs flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="w-4 h-4" /> {savedSuccess}
                  </span>
                )}
              </div>
              <button
                type="submit"
                disabled={connecting}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs cursor-pointer shadow-md shrink-0"
              >
                {connecting ? 'Autenticando na Exness (até 45s)...' : 'Conectar Conta Exness'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Active Goal Progress Strip */}
      {goal && goal.active && (
        <div className="bg-gradient-to-r from-emerald-950/90 via-[#0F1629] to-cyan-950/90 border border-emerald-500/50 rounded-2xl p-5 shadow-xl space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-emerald-400" />
              <h3 className="font-display text-base font-bold text-white">
                Meta Real Configurada: ${goal.startBalance.toFixed(2)} → ${goal.targetBalance.toFixed(2)} {state?.currency || 'USD'}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                Progresso Real: {goal.progressPct}%
              </span>
              <button
                type="button"
                onClick={() => void handleUpdateSettings({ customGoal: null })}
                className="text-xs text-slate-400 hover:text-rose-300 underline cursor-pointer"
              >
                Cancelar Meta
              </button>
            </div>
          </div>

          <div className="w-full bg-slate-900 rounded-full h-3 overflow-hidden border border-slate-700">
            <div
              className="bg-gradient-to-r from-emerald-500 to-cyan-400 h-full transition-all duration-500"
              style={{ width: `${Math.min(100, goal.progressPct)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between text-xs font-mono text-slate-300 pt-1">
            <span>Base: <strong>${goal.startBalance.toFixed(2)}</strong></span>
            <span>Saldo Real: <strong className="text-emerald-400">${(state?.balance ?? 0).toFixed(2)}</strong></span>
            <span>Meta Final: <strong className="text-cyan-400">${goal.targetBalance.toFixed(2)}</strong></span>
            <span>Ordens Reais Enviadas: <strong>{goal.tradesExecuted}</strong></span>
          </div>
        </div>
      )}

      {/* AI Command Chat & Control Grid */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Terminal de Comandos de IA (Chat Interativo Real via BazaarLink) */}
        <div className="lg:col-span-7 bg-[#0F1629] border border-slate-800/90 rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-emerald-400" />
              <div>
                <h3 className="font-display text-base font-bold text-white">
                  Terminal de Comandos IA (Exness Multi-Market)
                </h3>
                <p className="text-[11px] font-mono text-slate-400">
                  {state?.aiConfigured
                    ? state.aiModelId?.includes('fallback')
                      ? `IA ativa: ${state.aiModelId} · adicione BAZAARLINK_API_KEY para usar modelo gratuito BazaarLink`
                      : state.aiModelId
                        ? `Modelo gratuito BazaarLink ativo: ${state.aiModelId}`
                        : 'Buscando melhor modelo gratuito no BazaarLink...'
                    : 'IA não configurada no servidor'}
                </p>
              </div>
            </div>
            <span className="text-xs text-emerald-400 font-mono flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  state?.aiConfigured && state?.connected
                    ? 'bg-emerald-400 animate-pulse'
                    : state?.aiConfigured
                      ? 'bg-cyan-400'
                      : 'bg-rose-400'
                }`}
              />
              {state?.connected ? 'Execução Real Liberada' : 'Somente Leitura Real'}
            </span>
          </div>

          {(!state?.aiConfigured || state?.aiModelError) && (
            <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-rose-100">
                  {!state?.aiConfigured
                    ? 'Chat de IA aguarda configuração no servidor'
                    : 'Erro no modelo de IA'}
                </p>
                <p className="text-rose-200/85">
                  {state?.aiModelError ||
                    'Configure BAZAARLINK_API_KEY nos segredos do servidor (Settings → Environment).'}
                </p>
              </div>
            </div>
          )}

          <div ref={chatContainerRef} className="space-y-3 max-h-80 overflow-y-auto overscroll-contain pr-1">
            {state?.chatMessages?.map((msg) => (
              <div
                key={msg.id}
                className={`p-3 rounded-xl text-xs space-y-1 ${
                  msg.sender === 'user'
                    ? 'bg-blue-950/40 border border-blue-800/60 ml-8 text-blue-100'
                    : 'bg-[#080B14] border border-slate-800 mr-8 text-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                  <span className="flex items-center gap-1.5 font-semibold">
                    {msg.sender === 'user' ? (
                      <>
                        <UserIcon className="w-3 h-3 text-blue-400" />
                        <span>Você</span>
                      </>
                    ) : (
                      <>
                        <Bot className="w-3 h-3 text-emerald-400" />
                        <span>LOXUS AI Engine</span>
                        {msg.modelId && (
                          <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/40 text-emerald-300">
                            {msg.modelId}
                          </span>
                        )}
                      </>
                    )}
                  </span>
                  <span>{new Date(msg.timestamp).toLocaleTimeString('pt-BR')}</span>
                </div>
                <p className="leading-relaxed whitespace-pre-line">{msg.text}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <p className="text-[11px] text-slate-400 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Comandos rápidos para a IA:</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                'Alavanque minha conta que ta com saldo de 10 usd para 100 usd',
                'Analise os 20 mercados agora e indique os melhores sinais',
                'Opere apenas Ouro e Bitcoin',
                'Mude o cooldown para 20 segundos',
                'Mude a taxa de acerto para 90%',
                'Pausar as operações',
              ].map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={!state?.aiConfigured || sendingCommand}
                  onClick={() => void handleSendCommand(cmd)}
                  className="px-2.5 py-1 rounded-lg bg-[#080B14] hover:bg-slate-800 disabled:opacity-40 border border-slate-800 hover:border-slate-700 text-slate-300 text-[11px] transition-colors cursor-pointer text-left"
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendCommand();
            }}
            className="flex items-center gap-2 pt-2"
          >
            <input
              type="text"
              placeholder={
                state?.aiConfigured
                  ? "Converse ou dê comandos reais (Ex: 'Analise XAUUSD e ajuste para 90%')..."
                  : 'Configure BAZAARLINK_API_KEY em Settings → Environment para ativar a IA real...'
              }
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={sendingCommand || !state?.aiConfigured}
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#080B14] border border-slate-800 disabled:opacity-50 text-xs text-white placeholder-slate-500 focus:border-emerald-500 outline-none"
            />
            <button
              type="submit"
              disabled={sendingCommand || !chatInput.trim() || !state?.aiConfigured}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-md"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sendingCommand ? 'Pensando...' : 'Enviar'}</span>
            </button>
          </form>
        </div>

        {/* Configuration Card */}
        <div className="lg:col-span-5 bg-[#0F1629] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <Settings className="w-4 h-4 text-emerald-400" />
              <span>Parâmetros Reais de Execução</span>
            </h3>
            <span className="text-xs text-cyan-400 font-mono">Equity: ${(state?.equity ?? 0).toFixed(2)}</span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="exness-win-rate" className="text-slate-300 font-medium">
                  Taxa de Acerto Alvo (Filtro): <strong className="text-emerald-400">{state?.targetWinRatePct ?? 95}%</strong>
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="exness-win-rate-num"
                    type="number"
                    min={75}
                    max={100}
                    step={1}
                    value={state?.targetWinRatePct ?? 95}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        void handleUpdateSettings({ targetWinRatePct: Math.max(75, Math.min(100, Math.round(val))) });
                      }
                    }}
                    className="w-16 px-2 py-1 rounded bg-[#080B14] border border-slate-800 text-white font-mono text-right"
                  />
                  <span className="text-slate-400 font-mono">%</span>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {[75, 85, 90, 95, 100].map((pct) => {
                  const active = (state?.targetWinRatePct ?? 95) === pct;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => void handleUpdateSettings({ targetWinRatePct: pct })}
                      className={`py-1 rounded-md border text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-[#080B14] hover:bg-slate-800 border-slate-800 text-slate-300'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>

              <input
                id="exness-win-rate"
                type="range"
                min={75}
                max={100}
                step={1}
                value={state?.targetWinRatePct || 95}
                onChange={(e) => handleDebouncedSettings({ targetWinRatePct: Number(e.target.value) })}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                <span>75% (Mais Sinais)</span>
                <span>{qualifyingSignalsCount} ativo(s) atingindo ≥ {state?.targetWinRatePct ?? 95}% agora</span>
                <span>100%</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                O motor exige que a confluência técnica real dos indicadores atinja esse percentual antes de enviar ordem.
              </p>
            </div>

            <div>
              <label className="text-slate-400 block mb-1">Intervalo entre Varreduras: {state?.cooldownSeconds}s</label>
              <input
                type="range"
                min={10}
                max={120}
                step={5}
                value={state?.cooldownSeconds || 15}
                onChange={(e) => handleDebouncedSettings({ cooldownSeconds: Number(e.target.value) })}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div>
              <label className="text-slate-400 block mb-1">Lote Base MT5: {state?.baseLotSize} lotes</label>
              <input
                type="number"
                min={0.01}
                max={5.0}
                step={0.01}
                value={state?.baseLotSize || 0.01}
                onChange={(e) => void handleUpdateSettings({ baseLotSize: Number(e.target.value) })}
                className="w-full px-3 py-1.5 rounded-lg bg-[#080B14] border border-slate-800 text-white font-mono"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <span className="text-slate-300">Máx. Posições Simultâneas: {state?.maxSimultaneousMarkets}</span>
              <input
                type="number"
                min={1}
                max={10}
                value={state?.maxSimultaneousMarkets || 5}
                onChange={(e) => void handleUpdateSettings({ maxSimultaneousMarkets: Number(e.target.value) })}
                className="w-16 px-2 py-1 rounded bg-[#080B14] border border-slate-800 text-white font-mono text-right"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#080B14] border border-slate-800 text-xs space-y-1">
            <p className="font-semibold text-emerald-300">Status do Motor Exness:</p>
            <p className="text-slate-300 leading-snug">{state?.statusMessage}</p>
          </div>
        </div>
      </div>

      {/* Live Real Market Scanner (20 Markets) */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-cyan-400" />
            <span>Scanner em Tempo Real dos 20 Mercados Exness (Cotações Reais + Análise Técnica)</span>
          </h3>
          <span className="text-xs text-slate-400 font-mono">
            {(state?.marketQuotes || []).filter((q) => q.live).length}/{markets.length} Feeds Reais Ativos
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {markets.map((m) => {
            const isActive = state?.activeSymbols?.includes(m.symbol);
            const q = quoteBySymbol.get(m.symbol);
            const signalColor =
              q?.signal === 'BUY'
                ? 'text-emerald-400 bg-emerald-950/60 border-emerald-600/40'
                : q?.signal === 'SELL'
                  ? 'text-rose-400 bg-rose-950/60 border-rose-600/40'
                  : 'text-slate-400 bg-slate-900 border-slate-700';

            return (
              <div
                key={m.symbol}
                className={`p-3 rounded-xl border text-xs transition-colors space-y-2 ${
                  isActive
                    ? 'bg-emerald-950/25 border-emerald-500/50 text-white'
                    : 'bg-[#080B14] border-slate-800 text-slate-400'
                }`}
              >
                <div
                  onClick={() => {
                    const currentActive = state?.activeSymbols || [];
                    const symbols = isActive
                      ? currentActive.filter((s) => s !== m.symbol)
                      : [...currentActive, m.symbol];
                    void handleUpdateSettings({ activeSymbols: symbols });
                  }}
                  className="flex items-start justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono font-bold">
                      <span>{m.symbol}</span>
                      <span className="text-[10px] px-1.5 rounded bg-slate-800 text-slate-300 uppercase">
                        {m.assetClass}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">{m.name}</p>
                  </div>
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 ${isActive ? 'bg-emerald-400' : 'bg-slate-700'}`} />
                </div>

                <div className="flex items-center justify-between font-mono-tabular pt-1 border-t border-slate-800/80">
                  <span className="text-white font-semibold">
                    {q?.price !== null && q?.price !== undefined ? q.price.toFixed(m.pipSize >= 0.1 ? 2 : m.pipSize >= 0.01 ? 3 : 5) : 'Indisp.'}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] border ${signalColor}`}>
                    {q?.live ? `${q.signal} · ${q.confidencePct}%` : 'Sem feed'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10px] text-slate-500">
                  <span>RSI: {q?.rsi14 ?? '—'}</span>
                  <span className="truncate max-w-[140px]" title={q?.sourceName}>
                    {q?.sourceName?.split('(')[0].trim()}
                  </span>
                </div>

                {state?.connected && (
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={executingSymbol === `${m.symbol}:BUY`}
                      onClick={() => void handleManualTrade(m.symbol, 'BUY')}
                      className="py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-300 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <ArrowUpRight className="w-3 h-3" /> BUY
                    </button>
                    <button
                      type="button"
                      disabled={executingSymbol === `${m.symbol}:SELL`}
                      onClick={() => void handleManualTrade(m.symbol, 'SELL')}
                      className="py-1 rounded bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/40 text-rose-300 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <ArrowDownRight className="w-3 h-3" /> SELL
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Open Positions & Audited Real History */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-amber-400" />
              <span>Posições Abertas na Conta Exness ({state?.openPositions?.length || 0})</span>
            </h3>
          </div>

          {state?.openPositions?.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              {state?.connected
                ? 'Nenhuma posição aberta na sua conta Exness no momento.'
                : 'Conecte sua conta Exness (Login, Senha e Servidor) para exibir suas posições abertas reais.'}
            </p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {state?.openPositions?.map((op) => (
                <div key={op.id} className="p-3 rounded-xl bg-[#080B14] border border-slate-800 flex items-center justify-between text-xs">
                  <div>
                    <div className="flex items-center gap-2 font-mono">
                      <span className={op.type === 'BUY' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {op.type}
                      </span>
                      <span className="font-bold text-white">{op.symbol}</span>
                      <span className="text-slate-400">({op.lotSize} lotes)</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Ticket #{op.ticketId} · Abertura: {op.openPrice} · SL: {op.sl} · TP: {op.tp}
                    </p>
                  </div>
                  <span className={`font-mono font-bold text-xs ${op.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {op.pnl >= 0 ? '+' : ''}${op.pnl.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#0F1629] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-400" />
              <span>Histórico Real Exness ({state?.history?.length || 0} operações)</span>
            </h3>
            <span className="text-xs font-mono text-cyan-400">
              {realWinRatePct !== null
                ? `Taxa de acerto: ${realWinRatePct}% (${winsCount}V/${lossesCount}D)`
                : 'Taxa de acerto: — (sem fechamentos)'}
            </span>
          </div>

          {state?.history?.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              {state?.connected
                ? 'Nenhum fechamento registrado nas últimas 24h nesta conta.'
                : 'O histórico real de ordens fechadas na Exness será exibido após autenticar sua conta.'}
            </p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {state?.history?.map((op) => (
                <div key={op.id} className="p-3 rounded-xl bg-[#080B14] border border-slate-800 flex items-center justify-between text-xs">
                  <div>
                    <div className="flex items-center gap-2 font-mono">
                      <span className={op.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>
                        {op.type}
                      </span>
                      <span className="font-bold text-white">{op.symbol}</span>
                      <span className="text-slate-400">{op.lotSize} lotes</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {new Date(op.executedAt).toLocaleTimeString('pt-BR')} · {op.strategyName}
                    </p>
                  </div>
                  <span
                    className={`font-mono font-bold text-xs ${
                      op.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {op.pnl >= 0 ? '+' : ''}${op.pnl.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
