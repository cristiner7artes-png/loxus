import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  GripHorizontal,
  History,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Settings,
  Square,
  X,
} from 'lucide-react';
import {
  VisionAnalysisSnapshot,
  VisionCalibration,
  VisionCaptureStatus,
  VisionExecutionConfig,
  VisionSessionState,
} from '../types/loxus';

interface VisionFloatingPanelProps {
  open: boolean;
  status: VisionCaptureStatus;
  calibration: VisionCalibration;
  snapshot: VisionAnalysisSnapshot | null;
  streamActive: boolean;
  executionConfig?: VisionExecutionConfig;
  executionStats?: VisionSessionState['executionStats'];
  onClose: () => void;
  onStartReading: () => void;
  onPauseReading: () => void;
  onResumeReading: () => void;
  onStopReading: () => void;
  onOpenSettings: () => void;
  onOpenHistory: () => void;
}

export const VisionFloatingPanel: React.FC<VisionFloatingPanelProps> = ({
  open,
  status,
  calibration,
  snapshot,
  streamActive,
  executionConfig,
  executionStats,
  onClose,
  onStartReading,
  onPauseReading,
  onResumeReading,
  onStopReading,
  onOpenSettings,
  onOpenHistory,
}) => {
  const [pos, setPos] = useState({ x: 24, y: 88 });
  const [width, setWidth] = useState(360);
  const [pipSupported] = useState(() =>
    typeof window !== 'undefined' && 'documentPictureInPicture' in window
  );
  const [pipActive, setPipActive] = useState(false);

  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const resizingRef = useRef<{ startX: number; origW: number } | null>(null);
  const pipWindowRef = useRef<Window | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (draggingRef.current) {
        const dx = e.clientX - draggingRef.current.startX;
        const dy = e.clientY - draggingRef.current.startY;
        setPos({
          x: Math.max(8, Math.min(window.innerWidth - 260, draggingRef.current.origX + dx)),
          y: Math.max(8, Math.min(window.innerHeight - 160, draggingRef.current.origY + dy)),
        });
      } else if (resizingRef.current) {
        const dx = e.clientX - resizingRef.current.startX;
        setWidth(Math.max(300, Math.min(540, resizingRef.current.origW + dx)));
      }
    };
    const onUp = () => {
      draggingRef.current = null;
      resizingRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Update external Document Picture-in-Picture window if active
  useEffect(() => {
    const win = pipWindowRef.current;
    if (!win || win.closed) return;
    const body = win.document.body;
    const sig = snapshot?.signal || 'NO_ENTRY';
    const sigLabel =
      !snapshot?.readingAvailable
        ? 'LEITURA INDISPONÍVEL'
        : sig === 'CALL'
          ? 'CALL — COMPRA'
          : sig === 'PUT'
            ? 'PUT — VENDA'
            : 'SEM ENTRADA';
    const sigColor =
      sig === 'CALL' ? '#10B981' : sig === 'PUT' ? '#EF4444' : '#3B82F6';

    body.innerHTML = `
      <div style="font-family: Inter, system-ui, sans-serif; background:#080B14; color:#F1F5F9; padding:16px; min-height:100vh; box-sizing:border-box;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; border-bottom:1px solid #1E293B; padding-bottom:8px;">
          <strong style="font-size:13px; letter-spacing:0.04em;">LOXUS VISION</strong>
          <span style="font-size:11px; color:#94A3B8;">${calibration.asset} · ${calibration.timeframe}</span>
        </div>
        <div style="padding:12px; border-radius:10px; background:#0F1629; border:1px solid ${sigColor}; margin-bottom:10px;">
          <div style="font-size:11px; color:#94A3B8; text-transform:uppercase;">Último Sinal (${snapshot?.confirmationLevel || 'fraca'})</div>
          <div style="font-size:22px; font-weight:700; color:${sigColor}; margin-top:4px;">${sigLabel}</div>
          <div style="font-size:12px; color:#CBD5E1; margin-top:6px;">
            Tendência: <strong>${snapshot?.trend || 'lateral'}</strong> · Expiração: <strong>${snapshot?.suggestedExpirationMinutes || 1} min</strong>
          </div>
        </div>
        <div style="font-size:12px; color:#94A3B8; line-height:1.4;">
          ${snapshot?.entryTimingMessage || 'Aguardando captura contínua da tela.'}
        </div>
      </div>
    `;
  }, [snapshot, calibration]);

  const openDocumentPip = async () => {
    try {
      const dPip = (
        window as unknown as {
          documentPictureInPicture?: {
            requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
          };
        }
      ).documentPictureInPicture;
      if (!dPip) return;
      const pipWin = await dPip.requestWindow({ width: 340, height: 240 });
      pipWindowRef.current = pipWin;
      setPipActive(true);
      pipWin.addEventListener('pagehide', () => {
        setPipActive(false);
        pipWindowRef.current = null;
      });
    } catch {
      // ignore if user cancels or unsupported in iframe
    }
  };

  if (!open) return null;

  const signal = snapshot?.signal || 'NO_ENTRY';
  const readingAvailable = snapshot?.readingAvailable ?? false;

  const signalLabel = !snapshot
    ? 'AGUARDANDO LEITURA'
    : !readingAvailable
      ? 'LEITURA INDISPONÍVEL'
      : signal === 'CALL'
        ? 'CALL — COMPRA'
        : signal === 'PUT'
          ? 'PUT — VENDA'
          : 'SEM ENTRADA';

  const signalStyle = !snapshot || !readingAvailable
    ? 'text-slate-300 border-slate-700 bg-slate-900/90'
    : signal === 'CALL'
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-950/30'
      : signal === 'PUT'
        ? 'text-rose-400 border-rose-500/40 bg-rose-950/30'
        : 'text-blue-300 border-blue-500/30 bg-blue-950/20';

  const statusText =
    status === 'reading'
      ? 'Monitoramento 24h ativo'
      : status === 'paused'
        ? 'Leitura pausada'
        : status === 'unavailable'
          ? 'Leitura indisponível'
          : 'Aguardando início';

  return (
    <div
      style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${width}px` }}
      className="fixed z-50 rounded-xl bg-[#0B1020]/95 backdrop-blur-md border border-slate-700/80 shadow-2xl text-slate-100 select-none overflow-hidden"
    >
      {/* Drag Handle Header */}
      <div
        onMouseDown={(e) => {
          draggingRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pos.x,
            origY: pos.y,
          };
        }}
        className="px-3.5 py-2.5 bg-[#0F1629] border-b border-slate-800 flex items-center justify-between gap-2 cursor-move"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-slate-500 shrink-0" />
          <Eye className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="font-display text-xs font-bold tracking-wide text-white whitespace-nowrap">
            LOXUS VISION
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {pipSupported && (
            <button
              type="button"
              onClick={openDocumentPip}
              title="Abrir janela flutuante externa (Picture-in-Picture)"
              className={`p-1 rounded hover:bg-slate-800 transition-colors cursor-pointer ${
                pipActive ? 'text-blue-400' : 'text-slate-400 hover:text-white'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Fechar painel flutuante"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-medium text-slate-300">
            {calibration.asset} · {calibration.timeframe}
          </span>
          <span className={status === 'reading' ? 'text-emerald-400' : 'text-slate-400'}>
            {statusText}
          </span>
        </div>

        <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-[#080B14] border border-slate-800">
          <span className={executionConfig?.enabled ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
            {executionConfig?.enabled
              ? executionConfig.channel === 'deriv_free_ws'
                ? 'Auto-Operando (Deriv Grátis)'
                : 'Auto-Operando (Ponte Grátis Sem API)'
              : 'Somente Análise (Seguro)'}
          </span>
          {executionConfig?.enabled && executionConfig.channel === 'free_local_bridge' && (
            <span className={executionStats?.bridgeConnected ? 'text-emerald-400' : 'text-amber-400'}>
              {executionStats?.bridgeConnected ? 'Ponte Online' : 'Ponte Aguardando'}
            </span>
          )}
        </div>

        {/* Signal Highlight */}
        <div className={`rounded-lg border p-3 ${signalStyle}`}>
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider opacity-80">
            <span>Sinal Atual</span>
            <span>
              Confirmação:{' '}
              <strong className="uppercase">{snapshot?.confirmationLevel || 'fraca'}</strong>
            </span>
          </div>
          <div className="mt-1 font-display text-xl font-bold tracking-tight">
            {signalLabel}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-300">
            <span>
              Tendência: <strong className="capitalize">{snapshot?.trend || 'lateral'}</strong>
            </span>
            <span className="font-mono-tabular">
              Exp: <strong>{snapshot?.suggestedExpirationMinutes || 1}m</strong>
            </span>
          </div>
        </div>

        {/* Timing & Explanation */}
        <div className="space-y-1 text-xs">
          <p className="text-blue-300 font-medium leading-snug">
            {snapshot?.entryTimingMessage ||
              'Selecione a janela ou tela da Stockity e inicie a leitura contínua.'}
          </p>
          {snapshot?.explanation && (
            <p className="text-slate-400 leading-relaxed line-clamp-3">
              {snapshot.explanation}
            </p>
          )}
        </div>

        {/* Action Controls */}
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          {status !== 'reading' && status !== 'paused' ? (
            <button
              type="button"
              onClick={onStartReading}
              className="px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span>INICIAR LEITURA</span>
            </button>
          ) : status === 'paused' ? (
            <button
              type="button"
              onClick={onResumeReading}
              className="px-2.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>RETOMAR</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onPauseReading}
              className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5 shrink-0" />
              <span>PAUSAR</span>
            </button>
          )}

          <button
            type="button"
            onClick={onStopReading}
            disabled={!streamActive && status === 'idle'}
            className="px-2.5 py-2 rounded-lg bg-rose-950/60 hover:bg-rose-900/60 disabled:opacity-40 border border-rose-500/30 text-rose-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5 shrink-0" />
            <span>ENCERRAR</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span>CONFIGURAÇÕES</span>
          </button>

          <button
            type="button"
            onClick={onOpenHistory}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span>HISTÓRICO</span>
          </button>
        </div>
      </div>

      {/* Horizontal Resize Handle */}
      <div
        onMouseDown={(e) => {
          e.stopPropagation();
          resizingRef.current = { startX: e.clientX, origW: width };
        }}
        title="Arraste para redimensionar"
        className="h-2 w-full bg-slate-900/70 hover:bg-blue-500/40 cursor-ew-resize transition-colors"
      />
    </div>
  );
};
