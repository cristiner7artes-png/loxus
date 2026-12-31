import React, { useMemo, useState } from 'react';
import { Check, Cpu, RefreshCw, Search } from 'lucide-react';
import { TradingConfig, XkiroModel } from '../types/loxus';

interface XkiroModelsViewProps {
  models: XkiroModel[];
  configured: boolean;
  error: string | null;
  loading: boolean;
  config: TradingConfig;
  onRefresh: () => Promise<void>;
  onSelectModel: (model: XkiroModel) => Promise<void>;
}

export const XkiroModelsView: React.FC<XkiroModelsViewProps> = ({
  models,
  configured,
  error,
  loading,
  config,
  onRefresh,
  onSelectModel,
}) => {
  const [search, setSearch] = useState('');
  const [pricingFilter, setPricingFilter] = useState<'all' | 'free' | 'paid'>('all');

  const filtered = useMemo(() => {
    return models.filter((m) => {
      if (pricingFilter === 'free' && m.pricingType !== 'free') return false;
      if (pricingFilter === 'paid' && m.pricingType !== 'paid') return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [models, search, pricingFilter]);

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-white">
            Modelos de Inteligência Artificial (UnoRouter)
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Consulta dinâmica via UnoRouter no servidor. A chave de API nunca é exposta ao navegador.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar modelos</span>
        </button>
      </div>

      <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Modelo selecionado para análise</p>
          <p className="font-display text-base font-semibold text-white">
            {config.selectedAiModelId ? config.selectedAiModelName : 'Nenhum modelo selecionado'}
          </p>
          <p className="text-xs text-slate-400">
            Provedor: {config.selectedAiProvider === 'Xkiro' ? 'UnoRouter' : (config.selectedAiProvider || 'UnoRouter')}
            <span className="mx-2" aria-hidden="true">·</span>
            Motor de risco independente: ativo
          </p>
        </div>
        <p className="text-xs text-slate-400 max-w-md">
          Se o modelo escolhido estiver indisponível ou a chave UNOROUTER_API_KEY não estiver configurada, a LOXUS AI utiliza o motor quantitativo rigoroso e não executa entradas sem análise válida.
        </p>
      </div>

      {(!configured || error) && (
        <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-800/50 space-y-1.5">
          <p className="text-sm font-semibold text-amber-300">
            {configured ? 'Falha ao consultar UnoRouter' : 'UnoRouter aguardando chave no servidor'}
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            {error ||
              'Defina UNOROUTER_API_KEY nas variáveis de ambiente do servidor (Settings → Environment) para listar os modelos reais disponíveis no UnoRouter. Nenhum modelo fictício é exibido.'}
          </p>
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar modelo ou provedor..."
            className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-lg bg-[#0F1629] border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#0F1629] border border-slate-800 rounded-lg self-start">
          {[
            { id: 'all', label: 'Todos' },
            { id: 'free', label: 'Gratuitos' },
            { id: 'paid', label: 'Pagos' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPricingFilter(tab.id as 'all' | 'free' | 'paid')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                pricingFilter === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl p-10 text-center space-y-2">
          <Cpu className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">
            Nenhum modelo carregado do UnoRouter
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Configure a variável UNOROUTER_API_KEY no servidor e clique em Atualizar modelos para carregar a lista oficial em tempo real.
          </p>
        </div>
      ) : (
        <div className="bg-[#0F1629] border border-slate-800/90 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Nome do modelo</th>
                  <th className="py-3 px-4 font-medium">Provedor</th>
                  <th className="py-3 px-4 font-medium">Disponibilidade</th>
                  <th className="py-3 px-4 font-medium">Modalidade</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {filtered.map((model) => {
                  const isSelected = config.selectedAiModelId === model.id;
                  return (
                    <tr key={model.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-medium text-white">{model.name}</div>
                        <div className="text-xs font-mono-tabular text-slate-400">{model.id}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-300">{model.provider}</td>
                      <td className="py-3 px-4 text-emerald-400 text-xs font-medium">
                        {model.available ? 'Disponível' : 'Indisponível'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">
                        {model.pricingType === 'free'
                          ? 'Gratuito'
                          : model.pricingType === 'paid'
                            ? 'Pago'
                            : 'Conforme conta'}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {isSelected ? (
                          <span className="text-blue-400 font-semibold">Em utilização</span>
                        ) : (
                          <span className="text-slate-500">Inativo</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectModel(model)}
                          disabled={isSelected}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                              : 'bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                          <span>{isSelected ? 'Selecionado' : 'Selecionar'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
