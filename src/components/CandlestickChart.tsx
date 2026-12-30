import React, { useMemo, useState } from 'react';
import { AiAnalysisResult, Candle } from '../types/loxus';

interface CandlestickChartProps {
  candles: Candle[];
  asset: string;
  analysis: AiAnalysisResult | null;
  live: boolean;
  sourceName: string;
}

function computeEmaSeries(closes: number[], period: number): Array<number | null> {
  const result: Array<number | null> = [];
  if (closes.length < period) return closes.map(() => null);
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else if (i === period - 1) {
      result.push(ema);
    } else {
      ema = closes[i] * k + ema * (1 - k);
      result.push(ema);
    }
  }
  return result;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  asset,
  analysis,
  live,
  sourceName,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visible = useMemo(() => candles.slice(-60), [candles]);
  const closes = useMemo(() => visible.map((c) => c.close), [visible]);
  const ema9Series = useMemo(() => computeEmaSeries(closes, 9), [closes]);
  const ema21Series = useMemo(() => computeEmaSeries(closes, 21), [closes]);

  const width = 920;
  const height = 360;
  const padTop = 24;
  const padBottom = 32;
  const padLeft = 14;
  const padRight = 84;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const { minPrice, maxPrice } = useMemo(() => {
    if (visible.length === 0) return { minPrice: 0, maxPrice: 1 };
    let min = Math.min(...visible.map((c) => c.low));
    let max = Math.max(...visible.map((c) => c.high));
    if (analysis?.indicators.supportLevel) {
      min = Math.min(min, analysis.indicators.supportLevel);
    }
    if (analysis?.indicators.resistanceLevel) {
      max = Math.max(max, analysis.indicators.resistanceLevel);
    }
    const spread = Math.max(max - min, max * 0.0005 || 1e-5);
    return { minPrice: min - spread * 0.08, maxPrice: max + spread * 0.08 };
  }, [visible, analysis]);

  const priceToY = (price: number) => {
    const ratio = (price - minPrice) / (maxPrice - minPrice || 1);
    return padTop + chartH - ratio * chartH;
  };

  const decimals = useMemo(() => {
    const ref = visible[visible.length - 1]?.close ?? 1;
    if (ref < 10) return 5;
    return 2;
  }, [visible]);

  const buildEmaPath = (series: Array<number | null>) => {
    let d = '';
    const step = chartW / Math.max(visible.length, 1);
    series.forEach((val, idx) => {
      if (val === null) return;
      const x = padLeft + idx * step + step / 2;
      const y = priceToY(val);
      d += d === '' ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return d;
  };

  const hoveredCandle = hoverIdx !== null ? visible[hoverIdx] : visible[visible.length - 1];

  if (!live || visible.length === 0) {
    return (
      <div className="h-[360px] flex flex-col items-center justify-center bg-[#0A0F1E] border border-slate-800/80 rounded-xl p-6 text-center space-y-2">
        <p className="text-sm font-semibold text-slate-200">
          Aguardando dados reais de mercado para {asset}
        </p>
        <p className="text-xs text-slate-400 max-w-md">
          {sourceName}. A LOXUS AI nunca exibe gráficos fictícios ou simulados quando o feed autorizado está indisponível.
        </p>
      </div>
    );
  }

  const step = chartW / visible.length;
  const candleBodyWidth = Math.max(3, Math.min(10, step * 0.62));
  const lastCandle = visible[visible.length - 1];
  const lastPriceY = priceToY(lastCandle.close);
  const gridSteps = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
          <span className="text-slate-200 font-semibold">{asset}</span>
          <span aria-hidden="true">·</span>
          <span>
            Abertura: <strong className="text-slate-200">{hoveredCandle.open.toFixed(decimals)}</strong>
          </span>
          <span>
            Máx: <strong className="text-emerald-400">{hoveredCandle.high.toFixed(decimals)}</strong>
          </span>
          <span>
            Mín: <strong className="text-rose-400">{hoveredCandle.low.toFixed(decimals)}</strong>
          </span>
          <span>
            Fech: <strong className="text-white">{hoveredCandle.close.toFixed(decimals)}</strong>
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <span className="text-blue-400">EMA 9</span>
          <span className="text-violet-400">EMA 21</span>
          <span className="text-slate-400">{sourceName}</span>
        </div>
      </div>

      <div className="relative bg-[#090D19] border border-slate-800/80 rounded-xl overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-[320px] sm:h-[360px] select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {gridSteps.map((ratio) => {
            const y = padTop + chartH * ratio;
            const price = maxPrice - (maxPrice - minPrice) * ratio;
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="rgba(148,163,184,0.09)"
                  strokeWidth="1"
                />
                <text
                  x={width - padRight + 8}
                  y={y + 4}
                  fill="#64748B"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {price.toFixed(decimals)}
                </text>
              </g>
            );
          })}

          {analysis?.indicators.supportLevel && (
            <g>
              <line
                x1={padLeft}
                y1={priceToY(analysis.indicators.supportLevel)}
                x2={width - padRight}
                y2={priceToY(analysis.indicators.supportLevel)}
                stroke="rgba(16,185,129,0.45)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text
                x={padLeft + 6}
                y={priceToY(analysis.indicators.supportLevel) - 5}
                fill="#34D399"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                Suporte {analysis.indicators.supportLevel.toFixed(decimals)}
              </text>
            </g>
          )}

          {analysis?.indicators.resistanceLevel && (
            <g>
              <line
                x1={padLeft}
                y1={priceToY(analysis.indicators.resistanceLevel)}
                x2={width - padRight}
                y2={priceToY(analysis.indicators.resistanceLevel)}
                stroke="rgba(239,68,68,0.45)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text
                x={padLeft + 6}
                y={priceToY(analysis.indicators.resistanceLevel) - 5}
                fill="#F87171"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                Resistência {analysis.indicators.resistanceLevel.toFixed(decimals)}
              </text>
            </g>
          )}

          {visible.map((candle, idx) => {
            const xCenter = padLeft + idx * step + step / 2;
            const yHigh = priceToY(candle.high);
            const yLow = priceToY(candle.low);
            const yOpen = priceToY(candle.open);
            const yClose = priceToY(candle.close);
            const isBull = candle.close >= candle.open;
            const color = isBull ? '#10B981' : '#EF4444';
            const bodyTop = Math.min(yOpen, yClose);
            const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
            const isHovered = hoverIdx === idx;

            return (
              <g
                key={candle.time}
                onMouseEnter={() => setHoverIdx(idx)}
                className="cursor-crosshair"
              >
                <rect
                  x={padLeft + idx * step}
                  y={padTop}
                  width={step}
                  height={chartH}
                  fill={isHovered ? 'rgba(59,130,246,0.06)' : 'transparent'}
                />
                <line
                  x1={xCenter}
                  y1={yHigh}
                  x2={xCenter}
                  y2={yLow}
                  stroke={color}
                  strokeWidth="1.25"
                />
                <rect
                  x={xCenter - candleBodyWidth / 2}
                  y={bodyTop}
                  width={candleBodyWidth}
                  height={bodyHeight}
                  fill={color}
                  rx="1"
                />
              </g>
            );
          })}

          <path d={buildEmaPath(ema9Series)} fill="none" stroke="#3B82F6" strokeWidth="1.6" />
          <path d={buildEmaPath(ema21Series)} fill="none" stroke="#8B5CF6" strokeWidth="1.6" />

          {analysis && analysis.decision !== 'NO_TRADE' && (
            <g>
              {(() => {
                const x = padLeft + (visible.length - 1) * step + step / 2;
                const isCall = analysis.decision === 'CALL';
                const y = isCall ? priceToY(lastCandle.low) + 18 : priceToY(lastCandle.high) - 12;
                const fill = isCall ? '#10B981' : '#EF4444';
                return (
                  <text
                    x={x - 16}
                    y={y}
                    fill={fill}
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {analysis.decision}
                  </text>
                );
              })()}
            </g>
          )}

          <g>
            <line
              x1={padLeft}
              y1={lastPriceY}
              x2={width - padRight}
              y2={lastPriceY}
              stroke="#60A5FA"
              strokeDasharray="2 3"
              strokeWidth="1"
            />
            <rect
              x={width - padRight + 2}
              y={lastPriceY - 10}
              width={padRight - 6}
              height={20}
              rx={4}
              fill="#2563EB"
            />
            <text
              x={width - padRight + 8}
              y={lastPriceY + 4}
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="600"
              fontFamily="JetBrains Mono, monospace"
            >
              {lastCandle.close.toFixed(decimals)}
            </text>
          </g>

          {[0, Math.floor(visible.length / 2), visible.length - 1].map((idx) => {
            const c = visible[idx];
            if (!c) return null;
            const x = padLeft + idx * step + step / 2;
            const label = new Date(c.time * 1000).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <text
                key={idx}
                x={Math.min(width - padRight - 36, Math.max(padLeft, x - 16))}
                y={height - 10}
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {label}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
