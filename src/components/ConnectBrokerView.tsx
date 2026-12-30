import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldAlert,
  Unlink,
} from 'lucide-react';
import { formatMoney } from '../lib/format';
import { BrokerId, BrokerStatusBundle } from '../types/loxus';

interface ConnectBrokerViewProps {
  bundle: BrokerStatusBundle;
  onSelectBroker: (broker: BrokerId) => Promise<void>;
  onConnectDerivToken: (token: string, environment: 'demo' | 'real', appId?: string) => Promise<void>;
  onConnectDerivOAuth: () => Promise<void>;
  onRefreshDerivBalance: () => Promise<void>;
  onDisconnectDeriv: () => Promise<void>;
  onConnectPolarium: () => Promise<void>;
  onDisconnectPolarium: () => Promise<void>;
}

export const ConnectBrokerView: React.FC<ConnectBrokerViewProps> = ({
  bundle,
  onSelectBroker,
  onConnectDerivToken,
  onConnectDerivOAuth,
  onRefreshDerivBalance,
  onDisconnectDeriv,
  onConnectPolarium,
  onDisconnectPolarium,
}) => {
  const [apiToken, setApiToken] = useState('');
  const [appIdInput, setAppIdInput] = useState('');
  const [preferredEnv, setPreferredEnv] = useState<'demo' | 'real'>('demo');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const activeConnection = bundle.activeBroker === 'deriv' ? bundle.deriv : bundle.polarium;

  const handleSelectBroker = async (broker: BrokerId) => {
    setBusy(true);
    setFeedback(null);
    try {
      await onSelectBroker(broker);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao alternar corretora.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectDerivToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiToken.trim()) {
      setFeedback({
        type: 'error',
        text: 'Cole seu Token de API da Deriv com permissões Read e Trade.',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onConnectDerivToken(apiToken.trim(), preferredEnv, appIdInput.trim() || undefined);
      setApiToken('');
      setFeedback({
        type: 'ok',
        text: 'Conta Deriv conectada, saldo sincronizado e execução oficial liberada.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível validar o token na Deriv.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectDerivOAuth = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onConnectDerivOAuth();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'OAuth da Deriv indisponível neste servidor.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshBalance = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onRefreshDerivBalance();
      setFeedback({ type: 'ok', text: 'Saldo atualizado diretamente pela API da Deriv.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao atualizar saldo.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      if (bundle.activeBroker === 'deriv') {
        await onDisconnectDeriv();
      } else {
        await onDisconnectPolarium();
      }
      setFeedback({
        type: 'ok',
        text: 'Conta desconectada com segurança e automação interrompida.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectPolarium = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onConnectPolarium();
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'API oficial da Polarium Broker indisponível no momento.',
      });
    } finally {
      setBusy(false);
    }
  };

  const statusLabel =
    activeConnection.status === 'connected'
      ? 'Conectada e autorizada'
      : activeConnection.status === 'pending_official_api'
        ? 'API oficial não disponibilizada publicamente'
        : activeConnection.status === 'error'
          ? 'Erro de validação'
          : 'Desconectada';

  const environmentLabel =
    activeConnection.environment === 'real'
      ? 'Conta Real'
      : activeConnection.environment === 'demo'
        ? 'Conta Demonstração'
        : 'Indisponível até autorização';

  return (
    <div className="space-y-8 max-w-5xl">
      <div>
        <h2 className="font-display text-2xl font-semibold text-white">Conectar corretora</h2>
        <p className="text-sm text-slate-400 mt-1">
          Escolha sua corretora e conecte sua conta individual por método oficial autorizado, sem nunca informar sua senha.
        </p>
      </div>

      {/* Broker Selector */}
      <div className="grid sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => handleSelectBroker('deriv')}
          disabled={busy}
          className={`text-left p-5 rounded-xl border transition-all cursor-pointer ${
            bundle.activeBroker === 'deriv'
              ? 'bg-[#0F1629] border-blue-500'
              : 'bg-[#0B1020] border-slate-800/90 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-display text-lg font-semibold text-white">Deriv</span>
            <span
              className={`text-xs font-medium ${
                bundle.deriv.status === 'connected' ? 'text-emerald-400' : 'text-blue-400'
              }`}
            >
              {bundle.deriv.status === 'connected' ? 'Conectada' : 'API Oficial Ativa'}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Integração oficial via API Deriv (api.derivws.com) com saldo em tempo real, contas Demo/Real, ticks/candles 24/7 e execução automática Rise/Fall.
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectBroker('polarium')}
          disabled={busy}
          className={`text-left p-5 rounded-xl border transition-all cursor-pointer ${
            bundle.activeBroker === 'polarium'
              ? 'bg-[#0F1629] border-blue-500'
              : 'bg-[#0B1020] border-slate-800/90 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-display text-lg font-semibold text-white">Polarium Broker</span>
            <span className="text-xs font-medium text-amber-400">
              {bundle.polarium.officialApiAvailable ? 'OAuth configurado' : 'Sem API pública'}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Suporte preparado para OAuth institucional oficial. Execução mantida desativada até liberação pública ou credenciamento da corretora.
          </p>
        </button>
      </div>

      {/* Active Broker Panel */}
      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-800/80">
          <div className="space-y-1">
            <h3 className="font-display text-xl font-semibold text-white">
              {activeConnection.brokerName}
            </h3>
            <p className="text-xs text-slate-400">
              Status: <span className="text-slate-200 font-medium">{statusLabel}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              Ambiente: <span className="text-slate-200 font-medium">{environmentLabel}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {bundle.activeBroker === 'deriv' && activeConnection.status === 'connected' && (
              <button
                type="button"
                onClick={handleRefreshBalance}
                disabled={busy}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Atualizar saldo</span>
              </button>
            )}

            {bundle.activeBroker === 'polarium' && (
              <button
                type="button"
                onClick={handleConnectPolarium}
                disabled={busy || activeConnection.status === 'connected'}
                className="min-h-[42px] px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white text-sm font-semibold flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4" />
                <span>Conectar conta</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDisconnect}
              disabled={busy || activeConnection.status !== 'connected'}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 text-sm font-medium flex items-center gap-2 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Unlink className="w-4 h-4" />
              <span>Desconectar</span>
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-6">
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Identificação da conta</p>
            <p className="font-mono-tabular text-base font-semibold text-white">
              {activeConnection.maskedAccountId}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Saldo autorizado pela corretora</p>
            <p className="font-mono-tabular text-base font-semibold text-white">
              {activeConnection.status === 'connected'
                ? `${formatMoney(activeConnection.authorizedBalance, activeConnection.currency)} (${activeConnection.currency || 'USD'})`
                : 'Aguardando autorização'}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Execução automática</p>
            <p
              className={`text-base font-semibold ${
                activeConnection.executionEnabled ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {activeConnection.executionEnabled ? 'Habilitada' : 'Desativada por segurança'}
            </p>
          </div>
        </div>

        {/* Deriv Token / OAuth Connection Form */}
        {bundle.activeBroker === 'deriv' && activeConnection.status !== 'connected' && (
          <form
            onSubmit={handleConnectDerivToken}
            className="p-5 rounded-xl bg-[#080B14] border border-slate-800 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-blue-400">
                <KeyRound className="w-4 h-4" />
                <span className="text-sm font-semibold text-white">
                  Autorização oficial via Token de API da Deriv
                </span>
              </div>
              <a
                href="https://developers.deriv.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <span>Portal API Deriv</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Crie um <strong className="text-slate-200">Personal Access Token (PAT)</strong> no portal{' '}
              <strong className="text-slate-200">developers.deriv.com</strong> com permissões{' '}
              <strong className="text-slate-200">Read</strong> e{' '}
              <strong className="text-slate-200">Trade</strong> e informe seu{' '}
              <strong className="text-slate-200">App ID</strong> (padrão 1089 se não possuir um registrado). O token permanece isolado em memória no servidor durante a sessão e nunca solicita sua senha.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 mr-1">Conta preferida:</span>
              <button
                type="button"
                onClick={() => setPreferredEnv('demo')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  preferredEnv === 'demo'
                    ? 'bg-blue-600/20 border-blue-500 text-white'
                    : 'bg-[#0F1629] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Demonstração
              </button>
              <button
                type="button"
                onClick={() => setPreferredEnv('real')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  preferredEnv === 'real'
                    ? 'bg-violet-600/20 border-violet-500 text-white'
                    : 'bg-[#0F1629] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Conta Real
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="password"
                autoComplete="off"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder="Cole aqui seu Token PAT da Deriv (Read + Trade)"
                className="flex-1 min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0F1629] border border-slate-800 text-sm font-mono-tabular text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <input
                type="text"
                autoComplete="off"
                value={appIdInput}
                onChange={(e) => setAppIdInput(e.target.value)}
                placeholder="App ID da Deriv (alfanumérico ou 1089)"
                className="sm:w-56 min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0F1629] border border-slate-800 text-sm font-mono-tabular text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[42px] px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4" />
                <span>{busy ? 'Validando...' : 'Conectar conta Deriv'}</span>
              </button>
            </div>

            {bundle.deriv.oauthAvailable && (
              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400">
                  Prefere autorizar diretamente no portal OAuth da Deriv?
                </span>
                <button
                  type="button"
                  onClick={handleConnectDerivOAuth}
                  disabled={busy}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white cursor-pointer"
                >
                  Autorizar via OAuth
                </button>
              </div>
            )}
          </form>
        )}

        {/* Status Info Banner */}
        <div
          className={`p-4 rounded-lg border space-y-2 ${
            activeConnection.officialApiAvailable
              ? 'bg-blue-950/25 border-blue-800/50'
              : 'bg-amber-950/30 border-amber-800/50'
          }`}
        >
          <div
            className={`flex items-center gap-2 text-sm font-semibold ${
              activeConnection.officialApiAvailable ? 'text-blue-300' : 'text-amber-300'
            }`}
          >
            {activeConnection.officialApiAvailable ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>Verificação Técnica Oficial — {activeConnection.brokerName}</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            {activeConnection.statusMessage}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {activeConnection.documentationSummary}
          </p>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-lg border text-xs ${
              feedback.type === 'ok'
                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-200'
                : 'bg-red-950/40 border-red-800/60 text-red-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-lg font-semibold text-white">
            Fluxo oficial de conexão individual
          </h3>
          <ol className="space-y-3 text-xs text-slate-300 leading-relaxed">
            {[
              '1. O usuário acessa sua conta isolada na LOXUS AI.',
              '2. Seleciona a corretora autorizada (Deriv ou Polarium quando disponível).',
              '3. Gera um Token de API com permissões Read e Trade ou utiliza OAuth oficial.',
              '4. Concede permissão sem nunca informar sua senha da corretora.',
              '5. A LOXUS AI valida o token via WebSocket oficial e detecta se a conta é Demo ou Real.',
              '6. O saldo e a moeda da conta são sincronizados em tempo real.',
              '7. Somente após configurar meta, entrada e limites de risco a automação pode iniciar.',
            ].map((step) => (
              <li key={step} className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-violet-400">
            <ShieldAlert className="w-5 h-5" />
            <h3 className="font-display text-lg font-semibold text-white">
              Política de conformidade
            </h3>
          </div>
          <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
            <p>
              A LOXUS AI utiliza exclusivamente protocolos oficiais documentados pelas corretoras, nunca solicita senhas e só registra operações após confirmação real do identificador do contrato.
            </p>
            <p>
              Na Deriv, cada entrada CALL/PUT é cotada via <span className="font-mono-tabular text-blue-300">proposal</span>, confirmada via <span className="font-mono-tabular text-blue-300">buy</span> e liquidada pelo evento real <span className="font-mono-tabular text-blue-300">proposal_open_contract</span> antes de contabilizar lucro ou derrota.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
