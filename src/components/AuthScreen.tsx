import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, Lock, ShieldCheck, TrendingUp, Activity, Cpu } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export const AuthScreen: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível autenticar sua conta. Verifique o bloqueador de pop-ups.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#060913] text-slate-100 flex flex-col lg:flex-row font-sans selection:bg-blue-600 selection:text-white">
      {/* Left Information Panel */}
      <div className="flex-1 flex flex-col justify-between p-8 lg:p-16 border-b lg:border-b-0 lg:border-r border-slate-800/85 relative overflow-hidden bg-gradient-to-br from-[#080B14] via-[#0B1020] to-[#04060C]">
        {/* Subtle grid pattern background */}
        <div className="absolute inset-0 bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:24px_24px] opacity-25 pointer-events-none" />

        <div className="flex items-center justify-between relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-violet-600 flex items-center justify-center shadow-lg shadow-blue-500/20 border border-blue-400/30">
              <Activity className="w-5 h-5 text-white animate-pulse" />
            </div>
            <div>
              <span className="font-display text-2xl font-bold tracking-tight text-white flex items-center gap-2">
                LOXUS <span className="text-blue-400 font-extrabold">AI</span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-300 font-mono font-semibold">PHANTOM 2.5</span>
              </span>
              <p className="text-[11px] text-slate-400 font-mono tracking-wide">QUANTITATIVE TRADING WORKSTATION</p>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span>Deriv & Exness Gateway Active</span>
          </div>
        </div>

        <div className="my-12 lg:my-0 max-w-xl space-y-6 relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-blue-600/10 border border-blue-500/30 text-blue-300 text-xs font-mono font-medium">
            <Cpu className="w-3.5 h-3.5 text-blue-400" />
            <span>Zero Martingale · 90%-100% Individual Win-Rate Rule</span>
          </div>

          <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.12]">
            Inteligência artificial quantitativa para operações em tempo real.
          </h1>
          <p className="text-base text-slate-300 leading-relaxed font-normal">
            Análise multi-mercado de alta precisão com laboratório de estratégias, verificação out-of-sample rigorosa e execução automática com controle estrito de risco.
          </p>

          <div className="grid sm:grid-cols-3 gap-5 pt-6 border-t border-slate-800/80">
            <div className="space-y-1.5 p-3 rounded-lg bg-slate-900/40 border border-slate-800/60">
              <div className="flex items-center gap-2 text-blue-400 text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0 text-blue-400" />
                <span>Risco Calculado</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Proteção contra sequências de perdas e travamento automático de drawdown.
              </p>
            </div>
            <div className="space-y-1.5 p-3 rounded-lg bg-slate-900/40 border border-slate-800/60">
              <div className="flex items-center gap-2 text-violet-400 text-sm font-semibold">
                <TrendingUp className="w-4 h-4 shrink-0 text-violet-400" />
                <span>Estratégias 90%+</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Laboratório autônomo rejeita qualquer padrão abaixo de 90% de acerto estatístico.
              </p>
            </div>
            <div className="space-y-1.5 p-3 rounded-lg bg-slate-900/40 border border-slate-800/60">
              <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold">
                <Lock className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Sessão Isolada</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Seus dados operacionais e histórico salvos com criptografia no Firestore.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500 pt-6 border-t border-slate-800/80 relative z-10 font-mono">
          <span>© 2026 LOXUS AI QUANTITATIVE SYSTEMS</span>
          <span className="text-slate-400">Ambiente de Produção · SSL Protegido</span>
        </div>
      </div>

      {/* Right Login Panel */}
      <div className="w-full lg:w-[480px] flex items-center justify-center p-8 lg:p-14 bg-[#0B1020] relative">
        <div className="w-full max-w-sm space-y-8">
          <div className="space-y-2">
            <div className="inline-block px-2.5 py-1 rounded bg-blue-500/10 text-blue-400 font-mono text-[11px] font-semibold">
              AUTENTICAÇÃO SEGURA
            </div>
            <h2 className="font-display text-2xl font-bold text-white">
              Acessar Loxus AI
            </h2>
            <p className="text-sm text-slate-400">
              Entre com sua conta Google para carregar seu painel individual e histórico de estratégias.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-red-950/60 border border-red-800/70 text-xs text-red-200 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-bold text-sm flex items-center justify-center gap-3 transition-all disabled:opacity-60 cursor-pointer shadow-xl shadow-black/30 border border-slate-200"
          >
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            <span className="font-semibold text-slate-800">
              {loading ? 'Conectando ao Google...' : 'Continuar com Google'}
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400 ml-auto" />
          </button>

          <div className="pt-6 border-t border-slate-800/80 space-y-3 text-xs text-slate-400 leading-relaxed font-mono">
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
              <span>OAuth 2.0 Client Autenticado</span>
            </div>
            <p className="text-slate-400">
              Ao continuar, o sistema valida suas credenciais em ambiente seguro Firebase Auth com restrição estrita por UID.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
