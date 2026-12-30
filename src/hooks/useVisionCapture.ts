import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VisionAnalysisSnapshot,
  VisionCalibration,
  VisionCaptureStatus,
  VisionCvExtractionResult,
  VisionSessionState,
} from '../types/loxus';

interface UseVisionCaptureOptions {
  calibration: VisionCalibration;
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  onSignalPersisted?: (snapshot: VisionAnalysisSnapshot) => void;
}

export function useVisionCapture({
  calibration,
  apiFetch,
  onSignalPersisted,
}: UseVisionCaptureOptions) {
  const [status, setStatus] = useState<VisionCaptureStatus>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cvResult, setCvResult] = useState<VisionCvExtractionResult | null>(null);
  const [signalSnapshot, setSignalSnapshot] = useState<VisionAnalysisSnapshot | null>(null);
  const [visionSession, setVisionSession] = useState<VisionSessionState | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [captureMode, setCaptureMode] = useState<'screen' | 'extension' | 'feed' | 'print'>('screen');
  const [processingFrame, setProcessingFrame] = useState(false);
  const [extensionDetected, setExtensionDetected] = useState(false);
  const [printPreviewUrl, setPrintPreviewUrl] = useState<string | null>(null);

  const screenCaptureSupported =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const statusRef = useRef<VisionCaptureStatus>('idle');
  const captureModeRef = useRef<'screen' | 'extension' | 'feed' | 'print'>('screen');
  const visionSessionRef = useRef<VisionSessionState | null>(null);
  const calibrationRef = useRef<VisionCalibration>(calibration);
  const extensionDetectedRef = useRef<boolean>(false);
  const lastSavedSignalKeyRef = useRef<string>('');
  const lastUploadedPrintRef = useRef<string | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  statusRef.current = status;
  captureModeRef.current = captureMode;
  visionSessionRef.current = visionSession;
  calibrationRef.current = calibration;
  extensionDetectedRef.current = extensionDetected;

  const pingExtension = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    if (extensionDetectedRef.current) return true;
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const onMsg = (ev: MessageEvent) => {
        if (ev.source === window && ev.data?.type === 'LOXUS_EXTENSION_PONG') {
          settled = true;
          setExtensionDetected(true);
          extensionDetectedRef.current = true;
          window.removeEventListener('message', onMsg);
          resolve(true);
        }
      };
      window.addEventListener('message', onMsg);
      window.postMessage({ type: 'LOXUS_PAGE_PING' }, window.location.origin);
      window.setTimeout(() => {
        if (!settled) {
          window.removeEventListener('message', onMsg);
          resolve(extensionDetectedRef.current);
        }
      }, 280);
    });
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake lock optional across browsers/iframes
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      void lock.release().catch(() => {});
    }
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopMediaTracks = useCallback(() => {
    setStream((prev) => {
      if (prev) {
        prev.getTracks().forEach((t) => t.stop());
      }
      return null;
    });
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
  }, []);

  const applyFrameResult = useCallback(
    (result: {
      session: VisionSessionState;
      cvResult: VisionCvExtractionResult;
      signalSnapshot: VisionAnalysisSnapshot;
    }) => {
      setCaptureError(null);
      if (result.session) setVisionSession(result.session);
      setCvResult(result.cvResult);
      setSignalSnapshot(result.signalSnapshot);
      const latestStatus = statusRef.current as VisionCaptureStatus;
      if (latestStatus === 'reading' || latestStatus === 'unavailable') {
        if (!result.cvResult.readingAvailable) {
          setStatus('unavailable');
        } else {
          setStatus('reading');
        }
      }

      if (
        result.signalSnapshot.signal === 'CALL' ||
        result.signalSnapshot.signal === 'PUT'
      ) {
        const dedupeKey = `${result.signalSnapshot.asset}_${result.signalSnapshot.timeframe}_${result.signalSnapshot.signal}_${result.signalSnapshot.detectedAt.slice(0, 16)}`;
        if (lastSavedSignalKeyRef.current !== dedupeKey) {
          lastSavedSignalKeyRef.current = dedupeKey;
          onSignalPersisted?.(result.signalSnapshot);
        }
      }
    },
    [onSignalPersisted]
  );

  const convertImageFileToPng = useCallback(async (file: File): Promise<string> => {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Não foi possível decodificar a imagem selecionada.'));
        image.src = objectUrl;
      });
      const maxDim = 1360;
      const maxSide = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const scale = maxSide > maxDim ? maxDim / maxSide : 1;
      const width = Math.max(120, Math.round((img.naturalWidth || img.width) * scale));
      const height = Math.max(120, Math.round((img.naturalHeight || img.height) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Contexto gráfico indisponível para converter a imagem.');
      }
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/png');
    } catch {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler a imagem selecionada.'));
        reader.readAsDataURL(file);
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, []);

  const analyzeImageFile = useCallback(
    async (file: File) => {
      const cal = calibrationRef.current;
      if (inFlightRef.current) {
        setCaptureNotice('Aguarde a análise em andamento finalizar e toque em "Analisar Print" novamente.');
        return;
      }
      inFlightRef.current = true;
      stopTimer();
      stopMediaTracks();
      releaseWakeLock();
      setCaptureMode('print');
      captureModeRef.current = 'print';
      setProcessingFrame(true);
      setCaptureError(null);
      setCaptureNotice(null);
      try {
        const pngDataUrl = await convertImageFileToPng(file);
        lastUploadedPrintRef.current = pngDataUrl;
        setPrintPreviewUrl(pngDataUrl);

        const result = await apiFetch<{
          session: VisionSessionState;
          cvResult: VisionCvExtractionResult;
          signalSnapshot: VisionAnalysisSnapshot;
        }>('/api/vision/analyze-frame', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'screen_png',
            imageBase64: pngDataUrl,
            clientDevice: screenCaptureSupported ? 'web' : 'android',
            calibration: cal,
            clientNowMs: Date.now(),
          }),
        });
        applyFrameResult(result);
        setCaptureNotice('Print do gráfico analisado pelo motor OpenCV + 18 fatores.');
      } catch (err) {
        setCaptureError(err instanceof Error ? err.message : 'Erro ao analisar print do gráfico.');
      } finally {
        inFlightRef.current = false;
        setProcessingFrame(false);
      }
    },
    [
      apiFetch,
      applyFrameResult,
      convertImageFileToPng,
      releaseWakeLock,
      screenCaptureSupported,
      stopMediaTracks,
      stopTimer,
    ]
  );

  const captureAndAnalyzeOnce = useCallback(async () => {
    const cal = calibrationRef.current;
    if (statusRef.current === 'paused' || inFlightRef.current) return;
    if (captureModeRef.current === 'extension') {
      try {
        const latest = await apiFetch<{ session: VisionSessionState }>('/api/vision/state');
        if (latest.session) {
          setVisionSession(latest.session);
          if (latest.session.lastCvResult) setCvResult(latest.session.lastCvResult);
          if (latest.session.lastSignal) setSignalSnapshot(latest.session.lastSignal);
        }
      } catch {
        // ignore manual refresh failure
      }
      return;
    }

    if (captureModeRef.current === 'print') {
      if (!lastUploadedPrintRef.current) {
        setCaptureError('Envie um print do gráfico clicando em "Analisar Print".');
        return;
      }
      inFlightRef.current = true;
      setProcessingFrame(true);
      setCaptureError(null);
      try {
        const result = await apiFetch<{
          session: VisionSessionState;
          cvResult: VisionCvExtractionResult;
          signalSnapshot: VisionAnalysisSnapshot;
        }>('/api/vision/analyze-frame', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'screen_png',
            imageBase64: lastUploadedPrintRef.current,
            clientDevice: screenCaptureSupported ? 'web' : 'android',
            calibration: cal,
            clientNowMs: Date.now(),
          }),
        });
        applyFrameResult(result);
        setCaptureNotice('Print reanalisado com os parâmetros atuais.');
      } catch (err) {
        setCaptureError(err instanceof Error ? err.message : 'Erro ao reanalisar print.');
      } finally {
        inFlightRef.current = false;
        setProcessingFrame(false);
      }
      return;
    }

    inFlightRef.current = true;
    setProcessingFrame(true);

    try {
      let result: {
        session: VisionSessionState;
        cvResult: VisionCvExtractionResult;
        signalSnapshot: VisionAnalysisSnapshot;
      };

      if (cal.platformSource === 'deriv_feed' || captureModeRef.current === 'feed') {
        result = await apiFetch('/api/vision/analyze-frame', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'authorized_feed',
            clientDevice: screenCaptureSupported ? 'web' : 'android',
            calibration: cal,
            clientNowMs: Date.now(),
          }),
        });
      } else {
        const video = videoElRef.current;
        if (!video || video.readyState < 2 || video.videoWidth < 60 || video.videoHeight < 60) {
          setCaptureError(
            screenCaptureSupported
              ? 'Clique em "Iniciar Leitura Contínua" e autorize a tela/aba ou envie um Print.'
              : 'Use a Extensão (Mises/Kiwi) ou toque em "Analisar Print" / "Feed de Mercado".'
          );
          return;
        }
        if (!canvasElRef.current) {
          canvasElRef.current = document.createElement('canvas');
        }
        const canvas = canvasElRef.current;
        const maxWidth = 960;
        const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pngDataUrl = canvas.toDataURL('image/png');

        result = await apiFetch('/api/vision/analyze-frame', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'screen_png',
            imageBase64: pngDataUrl,
            clientDevice: 'web',
            calibration: cal,
            clientNowMs: Date.now(),
          }),
        });
      }

      applyFrameResult(result);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Erro ao capturar quadro visual.');
    } finally {
      inFlightRef.current = false;
      setProcessingFrame(false);
    }
  }, [apiFetch, applyFrameResult, screenCaptureSupported]);

  const scheduleLoop = useCallback(
    (intervalMs: number) => {
      stopTimer();
      const safeDelay = Number.isFinite(intervalMs)
        ? Math.max(150, Math.min(30000, Math.round(intervalMs)))
        : 200;
      const tick = () => {
        if (statusRef.current !== 'reading' && statusRef.current !== 'unavailable') {
          timerRef.current = null;
          return;
        }
        void captureAndAnalyzeOnce().finally(() => {
          if (statusRef.current === 'reading' || statusRef.current === 'unavailable') {
            timerRef.current = window.setTimeout(tick, safeDelay);
          } else {
            timerRef.current = null;
          }
        });
      };
      timerRef.current = window.setTimeout(tick, safeDelay);
    },
    [captureAndAnalyzeOnce, stopTimer]
  );

  const startReading = useCallback(async () => {
    setCaptureError(null);
    setCaptureNotice(null);
    setPrintPreviewUrl(null);
    lastUploadedPrintRef.current = null;
    const cal = calibrationRef.current;

    try {
      let nextMode: 'screen' | 'extension' | 'feed' | 'print' = 'screen';

      if (cal.platformSource === 'deriv_feed') {
        nextMode = 'feed';
      } else if (!navigator.mediaDevices?.getDisplayMedia) {
        const hasExtLocal = await pingExtension();
        let bridgeConnected = Boolean(visionSessionRef.current?.executionStats?.bridgeConnected);
        if (!bridgeConnected) {
          const liveState = await apiFetch<{ session: VisionSessionState }>('/api/vision/state').catch(
            () => null
          );
          if (liveState?.session) {
            setVisionSession(liveState.session);
            bridgeConnected = Boolean(liveState.session.executionStats?.bridgeConnected);
          }
        }
        if (bridgeConnected || hasExtLocal) {
          nextMode = 'extension';
          setCaptureNotice(
            'Extensão ativa no navegador: abra ou volte para a aba de qualquer corretora. O LOXUS VISION lê os candles automaticamente e exibe o sinal ao vivo sobre o gráfico.'
          );
        } else {
          setCaptureError(
            'Para ler a aba de qualquer corretora no Android igual ao PC, baixe a Extensão (.zip) abaixo e instale no Mises Browser ou Kiwi Browser (mises://extensions) — ou use a 2ª opção abaixo (Feed de Mercado / Analisar Print).'
          );
          setStatus('unavailable');
          statusRef.current = 'unavailable';
          return;
        }
      } else {
        const mediaStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 5, max: 10 } },
          audio: false,
        });

        const [track] = mediaStream.getVideoTracks();
        if (track) {
          track.onended = () => {
            stopTimer();
            stopMediaTracks();
            releaseWakeLock();
            setStatus('idle');
            void apiFetch('/api/vision/session', {
              method: 'POST',
              body: JSON.stringify({ action: 'stop', clientDevice: 'web' }),
            }).catch(() => {});
          };
        }

        if (!videoElRef.current) {
          videoElRef.current = document.createElement('video');
          videoElRef.current.muted = true;
          videoElRef.current.playsInline = true;
        }
        videoElRef.current.srcObject = mediaStream;
        await videoElRef.current.play();
        setStream(mediaStream);
      }

      setCaptureMode(nextMode);
      captureModeRef.current = nextMode;

      await acquireWakeLock();
      setStatus('reading');
      statusRef.current = 'reading';
      await apiFetch('/api/vision/session', {
        method: 'POST',
        body: JSON.stringify({
          action: 'start',
          clientDevice: screenCaptureSupported ? 'web' : 'android',
          calibration: cal,
        }),
      });
      if (nextMode !== 'extension') {
        await captureAndAnalyzeOnce();
        scheduleLoop(cal.captureIntervalMs);
      }
    } catch (err) {
      releaseWakeLock();
      setCaptureError(
        err instanceof Error
          ? err.message
          : 'Permissão de captura de tela cancelada ou bloqueada pelo sistema.'
      );
      setStatus('idle');
    }
  }, [
    acquireWakeLock,
    apiFetch,
    captureAndAnalyzeOnce,
    pingExtension,
    releaseWakeLock,
    scheduleLoop,
    screenCaptureSupported,
    stopMediaTracks,
    stopTimer,
  ]);

  const startFeedReading = useCallback(async () => {
    setCaptureError(null);
    const cal = calibrationRef.current;
    try {
      stopMediaTracks();
      setCaptureMode('feed');
      captureModeRef.current = 'feed';
      setCaptureNotice(
        `2ª opção ativa: leitura contínua pelo Feed de Mercado em tempo real (${cal.asset} · ${cal.timeframe}), sem gravação de tela.`
      );
      await acquireWakeLock();
      setStatus('reading');
      statusRef.current = 'reading';
      await apiFetch('/api/vision/session', {
        method: 'POST',
        body: JSON.stringify({
          action: 'start',
          clientDevice: screenCaptureSupported ? 'web' : 'android',
          calibration: cal,
        }),
      });
      await captureAndAnalyzeOnce();
      scheduleLoop(cal.captureIntervalMs);
    } catch (err) {
      releaseWakeLock();
      setCaptureError(
        err instanceof Error
          ? err.message
          : 'Erro ao iniciar leitura contínua pelo Feed de Mercado.'
      );
      setStatus('idle');
      statusRef.current = 'idle';
    }
  }, [
    acquireWakeLock,
    apiFetch,
    captureAndAnalyzeOnce,
    releaseWakeLock,
    scheduleLoop,
    screenCaptureSupported,
    stopMediaTracks,
  ]);

  const pauseReading = useCallback(async () => {
    stopTimer();
    releaseWakeLock();
    setStatus('paused');
    statusRef.current = 'paused';
    await apiFetch('/api/vision/session', {
      method: 'POST',
      body: JSON.stringify({ action: 'pause', clientDevice: screenCaptureSupported ? 'web' : 'android' }),
    }).catch(() => {});
  }, [apiFetch, releaseWakeLock, screenCaptureSupported, stopTimer]);

  const resumeReading = useCallback(async () => {
    const cal = calibrationRef.current;
    if (
      cal.platformSource !== 'deriv_feed' &&
      captureModeRef.current === 'screen' &&
      !stream
    ) {
      await startReading();
      return;
    }
    await acquireWakeLock();
    setStatus('reading');
    statusRef.current = 'reading';
    await apiFetch('/api/vision/session', {
      method: 'POST',
      body: JSON.stringify({
        action: 'resume',
        clientDevice: screenCaptureSupported ? 'web' : 'android',
        calibration: cal,
      }),
    }).catch(() => {});
    if (captureModeRef.current !== 'extension') {
      await captureAndAnalyzeOnce();
      scheduleLoop(cal.captureIntervalMs);
    }
  }, [
    acquireWakeLock,
    apiFetch,
    captureAndAnalyzeOnce,
    scheduleLoop,
    screenCaptureSupported,
    startReading,
    stream,
  ]);

  const stopReading = useCallback(async () => {
    stopTimer();
    stopMediaTracks();
    releaseWakeLock();
    setStatus('idle');
    statusRef.current = 'idle';
    setCaptureNotice(null);
    setPrintPreviewUrl(null);
    lastUploadedPrintRef.current = null;
    if (captureModeRef.current === 'print') {
      setCaptureMode('screen');
      captureModeRef.current = 'screen';
    }
    await apiFetch('/api/vision/session', {
      method: 'POST',
      body: JSON.stringify({ action: 'stop', clientDevice: screenCaptureSupported ? 'web' : 'android' }),
    }).catch(() => {});
  }, [apiFetch, releaseWakeLock, screenCaptureSupported, stopMediaTracks, stopTimer]);

  const applyRemoteUpdate = useCallback(
    (payload: {
      session?: VisionSessionState;
      cvResult?: VisionCvExtractionResult;
      signalSnapshot?: VisionAnalysisSnapshot;
    }) => {
      if (payload.session) {
        setVisionSession(payload.session);
        if (payload.session.status) setStatus(payload.session.status);
      }
      if (payload.cvResult) setCvResult(payload.cvResult);
      if (payload.signalSnapshot) setSignalSnapshot(payload.signalSnapshot);
    },
    []
  );

  useEffect(() => {
    if (
      (status === 'reading' || status === 'unavailable') &&
      (captureMode === 'feed' || (captureMode === 'screen' && Boolean(stream)))
    ) {
      scheduleLoop(calibration.captureIntervalMs);
    } else {
      stopTimer();
    }
  }, [calibration.captureIntervalMs, captureMode, scheduleLoop, status, stopTimer, stream]);

  useEffect(() => {
    void pingExtension();
    const onMsg = (ev: MessageEvent) => {
      if (ev.source === window && ev.data?.type === 'LOXUS_EXTENSION_PONG') {
        setExtensionDetected(true);
        extensionDetectedRef.current = true;
      }
    };
    window.addEventListener('message', onMsg);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pingExtension();
        if (statusRef.current === 'reading') {
          void acquireWakeLock();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('message', onMsg);
      document.removeEventListener('visibilitychange', onVisibility);
      stopTimer();
      stopMediaTracks();
      releaseWakeLock();
    };
  }, [acquireWakeLock, pingExtension, releaseWakeLock, stopMediaTracks, stopTimer]);

  return {
    status,
    stream,
    cvResult,
    signalSnapshot,
    visionSession,
    setVisionSession,
    captureError,
    captureNotice,
    captureMode,
    printPreviewUrl,
    extensionDetected,
    screenCaptureSupported,
    processingFrame,
    startReading,
    startFeedReading,
    pauseReading,
    resumeReading,
    stopReading,
    captureAndAnalyzeOnce,
    analyzeImageFile,
    applyRemoteUpdate,
  };
}
