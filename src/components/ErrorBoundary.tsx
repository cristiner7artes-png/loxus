import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Erro inesperado na aplicação.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#080B14] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#0F1629] border border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-xl font-semibold text-white">
              Ocorreu uma interrupção de segurança
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              A LOXUS AI interceptou uma falha operacional e manteve a automação interrompida para proteger seus dados.
            </p>
            <pre className="text-xs font-mono-tabular bg-[#080B14] border border-slate-800 rounded-lg p-3 overflow-x-auto text-slate-400">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              Recarregar plataforma
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
