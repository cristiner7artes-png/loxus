import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import {
  Candle,
  DerivOpenContract,
  DerivTickPoint,
  RiseFallAnalysisSnapshot,
  RiseFallChartMarker,
} from '../types/loxus';

export type RiseFallChartMode = 'ticks' | 'candles';

interface RiseFallChartProps {
  symbol: string;
  symbolLabel: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  analysis: RiseFallAnalysisSnapshot | null;
  openContracts: DerivOpenContract[];
  markers: RiseFallChartMarker[];
  feedLive: boolean;
  wsConnected: boolean;
}

function emaArray(values: number[], period: number): Array<number | null> {
  if (values.length < period) return values.map(() => null);
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  return values.map((v, idx) => {
    if (idx < period - 1) return null;
    if (idx === period - 1) return ema;
    ema = v * k + ema * (1 - k);
    return ema;
  });
}

function bbArrays(values: number[], period = 20, mult = 2) {
  const upper: Array<number | null> = [];
  const lower: Array<number | null> = [];
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      upper.push(null);
      lower.push(null);
      continue;
    }
    const slice = values.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const sd = Math.sqrt(slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period);
    upper.push(mean + mult * sd);
    lower.push(mean - mult * sd);
  }
  return { upper, lower };
}

export const RiseFallChart: React.FC<RiseFallChartProps> = ({
  symbol,
  symbolLabel,
  ticks,
  candles,
  analysis,
  openContracts,
  markers,
  feedLive,
  wsConnected,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [chartMode, setChartMode] = useState<RiseFallChartMode>('ticks');
  const [showEma, setShowEma] = useState(true);
  const [showBollinger, setShowBollinger] = useState(true);
  const [showSr, setShowSr] = useState(true);
  const [visibleCount, setVisibleCount] = useState(75);
  const [panOffset, setPanOffset] = useState(0);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{ active: boolean; startX: number; startOffset: number }>({
    active: false,
    startX: 0,
    startOffset: 0,
  });

  const totalItems = chartMode === 'ticks' ? ticks.length : candles.length;
  const clampedVisible = Math.max(15, Math.min(180, visibleCount));
  const maxOffset = Math.max(0, totalItems - Math.min(totalItems, clampedVisible));
  const safeOffset = Math.max(0, Math.min(maxOffset, panOffset));

  const decimals = useMemo(() => {
    const ref =
      ticks[ticks.length - 1]?.quote ?? candles[candles.length - 1]?.close ?? analysis?.price ?? 100;
    if (ref < 5) return 5;
    if (ref < 50) return 4;
    return 2;
  }, [ticks, candles, analysis?.price]);

  const latestQuote = ticks[ticks.length - 1]?.quote ?? candles[candles.length - 1]?.close ?? null;
  const prevQuote = ticks[ticks.length - 2]?.quote ?? candles[candles.length - 2]?.close ?? null;
  const quoteDelta =
    latestQuote !== null && prevQuote !== null ? latestQuote - prevQuote : 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const render = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(340, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Background
      ctx.fillStyle = '#070B14';
      ctx.fillRect(0, 0, width, height);

      const padTop = 22;
      const padBottom = 30;
      const padLeft = 12;
      const padRight = 84;
      const chartW = Math.max(80, width - padLeft - padRight);
      const chartH = Math.max(80, height - padTop - padBottom);

      const sliceEnd = totalItems - safeOffset;
      const sliceStart = Math.max(0, sliceEnd - clampedVisible);

      const visibleTicks = ticks.slice(sliceStart, sliceEnd);
      const visibleCandles = candles.slice(sliceStart, sliceEnd);

      const activeLen = chartMode === 'ticks' ? visibleTicks.length : visibleCandles.length;
      if (activeLen === 0) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '13px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          wsConnected
            ? `Carregando cotações reais da Deriv para ${symbol}...`
            : 'Conectando ao feed em tempo real da Deriv...',
          width / 2,
          height / 2
        );
        ctx.restore();
        return;
      }

      let minPrice = Infinity;
      let maxPrice = -Infinity;

      if (chartMode === 'ticks') {
        for (const t of visibleTicks) {
          if (t.quote < minPrice) minPrice = t.quote;
          if (t.quote > maxPrice) maxPrice = t.quote;
        }
      } else {
        for (const c of visibleCandles) {
          if (c.low < minPrice) minPrice = c.low;
          if (c.high > maxPrice) maxPrice = c.high;
        }
      }

      for (const oc of openContracts) {
        if (oc.symbol === symbol && oc.entrySpot) {
          minPrice = Math.min(minPrice, oc.entrySpot);
          maxPrice = Math.max(maxPrice, oc.entrySpot);
        }
      }

      if (showSr && analysis?.indicatorsSummary.supportLevel) {
        minPrice = Math.min(minPrice, analysis.indicatorsSummary.supportLevel);
      }
      if (showSr && analysis?.indicatorsSummary.resistanceLevel) {
        maxPrice = Math.max(maxPrice, analysis.indicatorsSummary.resistanceLevel);
      }

      const rawSpread = Math.max(maxPrice - minPrice, Math.abs(maxPrice) * 0.00025 || 1e-5);
      minPrice -= rawSpread * 0.12;
      maxPrice += rawSpread * 0.12;

      const priceToY = (p: number) =>
        padTop + chartH - ((p - minPrice) / (maxPrice - minPrice || 1)) * chartH;

      // Grid lines + right Y scale
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';

      for (let i = 0; i <= 4; i++) {
        const ratio = i / 4;
        const y = Math.round(padTop + chartH * ratio) + 0.5;
        const p = maxPrice - (maxPrice - minPrice) * ratio;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(width - padRight, y);
        ctx.stroke();
        ctx.fillText(p.toFixed(decimals), width - padRight + 8, y + 4);
      }

      // Support & Resistance horizontal lines
      if (showSr && analysis?.indicatorsSummary.supportLevel) {
        const sy = priceToY(analysis.indicatorsSummary.supportLevel);
        if (sy >= padTop && sy <= padTop + chartH) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
          ctx.beginPath();
          ctx.moveTo(padLeft, sy);
          ctx.lineTo(width - padRight, sy);
          ctx.stroke();
          ctx.fillStyle = '#34D399';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText(
            `Suporte ${analysis.indicatorsSummary.supportLevel.toFixed(decimals)}`,
            padLeft + 6,
            sy - 5
          );
          ctx.restore();
        }
      }

      if (showSr && analysis?.indicatorsSummary.resistanceLevel) {
        const ry = priceToY(analysis.indicatorsSummary.resistanceLevel);
        if (ry >= padTop && ry <= padTop + chartH) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
          ctx.beginPath();
          ctx.moveTo(padLeft, ry);
          ctx.lineTo(width - padRight, ry);
          ctx.stroke();
          ctx.fillStyle = '#FB7185';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText(
            `Resistência ${analysis.indicatorsSummary.resistanceLevel.toFixed(decimals)}`,
            padLeft + 6,
            ry - 5
          );
          ctx.restore();
        }
      }

      const step = chartW / Math.max(activeLen, 1);
      const getX = (idx: number) => padLeft + idx * step + step / 2;

      // Series & technical overlays
      const seriesCloses =
        chartMode === 'ticks'
          ? visibleTicks.map((t) => t.quote)
          : visibleCandles.map((c) => c.close);

      const fullCloses =
        chartMode === 'ticks' ? ticks.map((t) => t.quote) : candles.map((c) => c.close);

      if (showBollinger && fullCloses.length >= 20) {
        const bb = bbArrays(fullCloses, 20, 2);
        const visUpper = bb.upper.slice(sliceStart, sliceEnd);
        const visLower = bb.lower.slice(sliceStart, sliceEnd);

        const drawBand = (arr: Array<number | null>, color: string) => {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          let started = false;
          arr.forEach((v, i) => {
            if (v === null) return;
            const x = getX(i);
            const y = priceToY(v);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          });
          ctx.stroke();
          ctx.restore();
        };

        drawBand(visUpper, 'rgba(56, 189, 248, 0.35)');
        drawBand(visLower, 'rgba(56, 189, 248, 0.35)');
      }

      if (showEma && fullCloses.length >= 21) {
        const e9 = emaArray(fullCloses, 9).slice(sliceStart, sliceEnd);
        const e21 = emaArray(fullCloses, 21).slice(sliceStart, sliceEnd);

        const drawEma = (arr: Array<number | null>, color: string) => {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          let started = false;
          arr.forEach((v, i) => {
            if (v === null) return;
            const x = getX(i);
            const y = priceToY(v);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          });
          ctx.stroke();
          ctx.restore();
        };

        drawEma(e9, '#3B82F6');
        drawEma(e21, '#A855F7');
      }

      // Main price rendering (Tick Area Line OR Japanese Candlesticks)
      if (chartMode === 'ticks') {
        const points = visibleTicks.map((t, i) => ({
          x: getX(i),
          y: priceToY(t.quote),
          epoch: t.epoch,
          price: t.quote,
        }));

        // Area gradient under tick curve
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + chartH);
        grad.addColorStop(0, 'rgba(59, 130, 246, 0.24)');
        grad.addColorStop(1, 'rgba(59, 130, 246, 0.0)');

        ctx.beginPath();
        points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.strokeStyle = '#60A5FA';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.lineTo(points[points.length - 1].x, padTop + chartH);
        ctx.lineTo(points[0].x, padTop + chartH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Subtle tick vertices when zoomed in
        if (visibleTicks.length <= 50) {
          ctx.fillStyle = '#93C5FD';
          points.forEach((pt) => {
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2, 0, Math.PI * 2);
            ctx.fill();
          });
        }

        const lastPt = points[points.length - 1];
        if (lastPt && safeOffset === 0) {
          ctx.fillStyle = '#3B82F6';
          ctx.beginPath();
          ctx.arc(lastPt.x, lastPt.y, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(lastPt.x, lastPt.y, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const bodyW = Math.max(3, Math.min(12, step * 0.62));
        visibleCandles.forEach((c, i) => {
          const x = getX(i);
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const yOpen = priceToY(c.open);
          const yClose = priceToY(c.close);
          const bull = c.close >= c.open;
          const color = bull ? '#10B981' : '#F43F5E';

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(x, yHigh);
          ctx.lineTo(x, yLow);
          ctx.stroke();

          ctx.fillStyle = color;
          const top = Math.min(yOpen, yClose);
          const h = Math.max(1.5, Math.abs(yClose - yOpen));
          ctx.fillRect(x - bodyW / 2, top, bodyW, h);
        });
      }

      // Open Contracts Entry Spot Lines
      for (const oc of openContracts) {
        if (oc.symbol !== symbol || !oc.entrySpot) continue;
        const ey = priceToY(oc.entrySpot);
        const isRise = oc.direction === 'RISE';
        const cColor = isRise ? '#10B981' : '#F43F5E';

        ctx.save();
        ctx.strokeStyle = cColor;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, ey);
        ctx.lineTo(width - padRight, ey);
        ctx.stroke();
        ctx.setLineDash([]);

        // Label badge on left
        const pnlTxt = `${oc.profit >= 0 ? '+' : ''}${oc.profit.toFixed(2)}`;
        const tag = `${oc.direction} · Entrada ${oc.entrySpot.toFixed(decimals)} · ${pnlTxt}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width + 12;
        ctx.fillStyle = isRise ? 'rgba(16, 185, 129, 0.92)' : 'rgba(244, 63, 94, 0.92)';
        ctx.fillRect(padLeft + 4, Math.max(padTop + 2, ey - 18), tw, 16);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tag, padLeft + 10, Math.max(padTop + 13, ey - 7));
        ctx.restore();
      }

      // Signal / Execution / Settlement Markers
      const epochList =
        chartMode === 'ticks'
          ? visibleTicks.map((t) => t.epoch)
          : visibleCandles.map((c) => c.time);
      const firstEpoch = epochList[0];
      const lastEpoch = epochList[epochList.length - 1];

      for (const m of markers) {
        if (m.epoch < firstEpoch - 60 || m.epoch > lastEpoch + 60) continue;
        // Find closest visible index by epoch
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < epochList.length; i++) {
          const diff = Math.abs(epochList[i] - m.epoch);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        const mx = getX(bestIdx);
        const my = priceToY(m.price);

        ctx.save();
        if (m.stage === 'signal') {
          ctx.fillStyle = m.direction === 'RISE' ? '#34D399' : '#FB7185';
          ctx.beginPath();
          ctx.moveTo(mx, my - 6);
          ctx.lineTo(mx + 5, my);
          ctx.lineTo(mx, my + 6);
          ctx.lineTo(mx - 5, my);
          ctx.closePath();
          ctx.fill();
        } else if (m.stage === 'executed') {
          ctx.fillStyle = m.direction === 'RISE' ? '#10B981' : '#F43F5E';
          ctx.beginPath();
          if (m.direction === 'RISE') {
            ctx.moveTo(mx, my - 8);
            ctx.lineTo(mx + 6, my + 4);
            ctx.lineTo(mx - 6, my + 4);
          } else {
            ctx.moveTo(mx, my + 8);
            ctx.lineTo(mx + 6, my - 4);
            ctx.lineTo(mx - 6, my - 4);
          }
          ctx.closePath();
          ctx.fill();
        } else if (m.stage === 'settled') {
          ctx.fillStyle = m.result === 'win' ? '#10B981' : '#F43F5E';
          ctx.beginPath();
          ctx.arc(mx, my, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Current Live Spot Price Line + Right-Axis Highlight Pill
      const liveSpot = seriesCloses[seriesCloses.length - 1];
      const liveY = priceToY(liveSpot);
      ctx.save();
      ctx.strokeStyle = quoteDelta >= 0 ? 'rgba(59, 130, 246, 0.7)' : 'rgba(244, 63, 94, 0.7)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, liveY);
      ctx.lineTo(width - padRight, liveY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#2563EB';
      ctx.fillRect(width - padRight + 2, liveY - 10, padRight - 6, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(liveSpot.toFixed(decimals), width - padRight + 7, liveY + 4);
      ctx.restore();

      // Time axis labels
      ctx.fillStyle = '#64748B';
      ctx.font = '10px "JetBrains Mono", monospace';
      const timeIndices = [0, Math.floor(activeLen / 2), activeLen - 1];
      for (const idx of timeIndices) {
        const ep = epochList[idx];
        if (!ep) continue;
        const tx = Math.min(width - padRight - 48, Math.max(padLeft + 4, getX(idx) - 20));
        const label = new Date(ep * 1000).toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          second: chartMode === 'ticks' ? '2-digit' : undefined,
        });
        ctx.fillText(label, tx, height - 10);
      }

      // Crosshair & Hover Readout
      if (hoverPos && hoverPos.x >= padLeft && hoverPos.x <= width - padRight) {
        const rawIdx = Math.floor((hoverPos.x - padLeft) / step);
        const idx = Math.max(0, Math.min(activeLen - 1, rawIdx));
        const cx = getX(idx);

        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, padTop);
        ctx.lineTo(cx, padTop + chartH);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(padLeft, hoverPos.y);
        ctx.lineTo(width - padRight, hoverPos.y);
        ctx.stroke();
        ctx.restore();

        const ep = epochList[idx];
        const timeStr = ep
          ? new Date(ep * 1000).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          : '';
        const text =
          chartMode === 'ticks'
            ? `${timeStr} · Spot ${visibleTicks[idx]?.quote.toFixed(decimals)}`
            : `${timeStr} · F ${visibleCandles[idx]?.close.toFixed(decimals)} (H ${visibleCandles[idx]?.high.toFixed(decimals)} / L ${visibleCandles[idx]?.low.toFixed(decimals)})`;

        ctx.save();
        ctx.font = '11px "JetBrains Mono", monospace';
        const boxW = ctx.measureText(text).width + 16;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = 'rgba(51, 65, 85, 0.9)';
        ctx.fillRect(padLeft + 8, padTop + 4, boxW, 22);
        ctx.strokeRect(padLeft + 8, padTop + 4, boxW, 22);
        ctx.fillStyle = '#E2E8F0';
        ctx.fillText(text, padLeft + 16, padTop + 19);
        ctx.restore();
      }

      ctx.restore();
    };

    render();
    const ro = new ResizeObserver(() => render());
    ro.observe(container);
    return () => ro.disconnect();
  }, [
    symbol,
    ticks,
    candles,
    chartMode,
    showEma,
    showBollinger,
    showSr,
    clampedVisible,
    safeOffset,
    totalItems,
    decimals,
    analysis,
    openContracts,
    markers,
    hoverPos,
    wsConnected,
    quoteDelta,
  ]);

  return (
    <div className="space-y-3">
      {/* Chart Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-display text-sm font-semibold text-white">{symbolLabel}</span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="font-mono-tabular text-slate-300">
            Spot:{' '}
            <strong className={quoteDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {latestQuote !== null ? latestQuote.toFixed(decimals) : '—'}
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className={feedLive ? 'text-emerald-400' : 'text-amber-400'}>
            {feedLive ? 'Stream ao vivo' : wsConnected ? 'Sincronizando ticks' : 'Desconectado'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Ticks vs Candles */}
          <div className="flex items-center gap-1 p-1 bg-[#080B14] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setChartMode('ticks');
                setPanOffset(0);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                chartMode === 'ticks' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Linha de Ticks
            </button>
            <button
              type="button"
              onClick={() => {
                setChartMode('candles');
                setPanOffset(0);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                chartMode === 'candles'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Candles (1m)
            </button>
          </div>

          {/* Indicator overlays */}
          <button
            type="button"
            onClick={() => setShowEma((v) => !v)}
            className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              showEma
                ? 'bg-blue-950/50 border-blue-700/60 text-blue-300'
                : 'bg-[#080B14] border-slate-800 text-slate-400'
            }`}
          >
            EMAs
          </button>
          <button
            type="button"
            onClick={() => setShowBollinger((v) => !v)}
            className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              showBollinger
                ? 'bg-sky-950/50 border-sky-700/60 text-sky-300'
                : 'bg-[#080B14] border-slate-800 text-slate-400'
            }`}
          >
            Bollinger
          </button>
          <button
            type="button"
            onClick={() => setShowSr((v) => !v)}
            className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              showSr
                ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300'
                : 'bg-[#080B14] border-slate-800 text-slate-400'
            }`}
          >
            S/R
          </button>

          {/* Zoom & Recenter */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Ampliar gráfico"
              onClick={() => setVisibleCount((v) => Math.max(20, v - 15))}
              className="p-1.5 rounded-lg bg-[#080B14] border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reduzir gráfico"
              onClick={() => setVisibleCount((v) => Math.min(180, v + 15))}
              className="p-1.5 rounded-lg bg-[#080B14] border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            {safeOffset > 0 && (
              <button
                type="button"
                onClick={() => setPanOffset(0)}
                className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-xs text-blue-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span>Ao vivo</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Canvas */}
      <div
        ref={containerRef}
        className="relative h-[380px] sm:h-[430px] w-full rounded-xl border border-slate-800/90 overflow-hidden bg-[#070B14] cursor-crosshair select-none"
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY > 0 ? 10 : -10;
          setVisibleCount((v) => Math.max(20, Math.min(180, v + delta)));
        }}
        onMouseDown={(e) => {
          dragRef.current = { active: true, startX: e.clientX, startOffset: safeOffset };
        }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHoverPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
          if (dragRef.current.active) {
            const dx = e.clientX - dragRef.current.startX;
            const shiftItems = Math.round(dx / 8);
            setPanOffset(
              Math.max(0, Math.min(maxOffset, dragRef.current.startOffset + shiftItems))
            );
          }
        }}
        onMouseUp={() => {
          dragRef.current.active = false;
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoverPos(null);
        }}
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>

      {/* Legend line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span>Losango: Sinal da IA</span>
          <span aria-hidden="true">·</span>
          <span>Seta: Entrada executada</span>
          <span aria-hidden="true">·</span>
          <span>Círculo: Contrato encerrado</span>
        </div>
        <span>Arraste para ver histórico · Roda do mouse ajusta zoom</span>
      </div>
    </div>
  );
};
