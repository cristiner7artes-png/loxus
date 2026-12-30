// Pure client-side generator for 100% Free Zero-API execution tools:
// 1. Chrome / Edge Manifest V3 Extension (.zip, STORE method 0, zero dependencies)
// 2. Python Desktop Local Clicker (.py using pyautogui + urllib)

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosDateTime(now = new Date()): { time: number; date: number } {
  const year = Math.max(1980, now.getFullYear());
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const seconds = Math.floor(now.getSeconds() / 2);
  const time = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const date = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { time, date };
}

function createStoredZip(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  const dos = getDosDateTime();
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const sum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE (uncompressed)
    lv.setUint16(10, dos.time, true);
    lv.setUint16(12, dos.date, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dos.time, true);
    cv.setUint16(14, dos.date, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [...localParts, ...centralParts, endRecord].map(
    (u8) => u8.buffer as ArrayBuffer
  );
  return new Blob(blobParts, { type: 'application/zip' });
}

export function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadFreeChromeExtensionZip(params: {
  serverUrl: string;
  bridgeToken: string;
}) {
  const cleanServerUrl = params.serverUrl.replace(/\/+$/, '');

  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'LOXUS VISION — Leitor & Executor Universal',
      version: '2.1.8',
      description:
        'Modo Seguro Ultra Turbo v2.1.8: conexão persistente, captura rápida, sincronização automática de relógio servidor/PC e execução imediata.',
      permissions: ['storage', 'tabs', 'scripting', 'activeTab', 'alarms', 'sidePanel'],
      host_permissions: ['<all_urls>'],
      background: {
        service_worker: 'background.js',
      },
      side_panel: {
        default_path: 'sidepanel.html',
      },
      action: {
        default_popup: 'popup.html',
        default_title: 'LOXUS VISION · Leitor & Ponte',
      },
      options_page: 'popup.html',
      content_scripts: [
        {
          matches: ['<all_urls>'],
          js: ['content.js'],
          run_at: 'document_idle',
          all_frames: true,
        },
      ],
    },
    null,
    2
  );

  const backgroundJs = `const DEFAULT_SERVER = ${JSON.stringify(cleanServerUrl)};
const DEFAULT_TOKEN = ${JSON.stringify(params.bridgeToken)};
const handledCmdIds = new Set();
function rememberHandledCmd(id) {
  handledCmdIds.add(id);
  if (handledCmdIds.size > 60) {
    const oldest = handledCmdIds.values().next().value;
    if (oldest) handledCmdIds.delete(oldest);
  }
}
let pollingActive = false;
let frameUploadInFlight = false;
let lastFrameSentAt = 0;
let wasCaptureActive = false;
let lastExploreAt = 0;
let exploreBusyUntilMs = 0;
let lastPopupScanAt = 0;
let lastSignalCache = null;
let serverClockOffsetMs = 0;

function updateServerClockOffset(serverTimeIso) {
  if (!serverTimeIso) return;
  const sMs = Date.parse(serverTimeIso);
  if (Number.isFinite(sMs)) {
    serverClockOffsetMs = sMs - Date.now();
  }
}

function isRestrictedUrl(url) {
  if (!url) return true;
  const u = String(url).toLowerCase();
  return (
    u.startsWith('chrome') ||
    u.startsWith('edge:') ||
    u.startsWith('mises') ||
    u.startsWith('kiwi') ||
    u.startsWith('about:') ||
    u.startsWith('moz-extension:') ||
    u.startsWith('devtools:')
  );
}

function isBrokerLikeUrl(url) {
  return /stockity|quotex|iqoption|exnova|pocketoption|expertoption|exness|tradingview|binance|deriv|olymp|binomo|bybit|okx|etoro|plus500|xtb|puma|icmarkets|fbs|xm\\.com|pepperstone|oanda|capital\\.com|metatrader|mql5|coinbase|kraken|bitget|kucoin/i.test(
    String(url || '')
  );
}

async function getSettings() {
  const res = await chrome.storage.local.get([
    'serverUrl',
    'bridgeToken',
    'bridgeEnabled',
    'callSelector',
    'putSelector',
    'callTabSelector',
    'putTabSelector',
    'callCoords',
    'putCoords',
    'callTabCoords',
    'putTabCoords',
    'chartAreaSelector',
    'chartAreaCoords',
    'liveBtnSelector',
    'liveBtnCoords',
    'autoExploreEnabled',
    'autoExploreIntervalSec',
    'preTradeExploreEnabled',
    'autoClosePopups',
    'ignoreUserMouse',
    'stepDelayMs',
    'v18UltraClickMigrated',
    'v20ZeroEntryDelayMigrated',
    'targetTabId',
    'hudHidden'
  ]);
  let rawDelay = Number(res.stepDelayMs);
  if (!res.v18UltraClickMigrated) {
    rawDelay = 0;
    void chrome.storage.local.set({ stepDelayMs: 0, v18UltraClickMigrated: true });
  }
  let preTradeExploreEnabled = Boolean(res.preTradeExploreEnabled);
  let autoExploreEnabled = res.autoExploreEnabled !== false;
  let parsedExploreSec = Number(res.autoExploreIntervalSec);
  let autoClosePopups = res.autoClosePopups !== false;
  if (!res.v20ZeroEntryDelayMigrated) {
    preTradeExploreEnabled = false;
    autoExploreEnabled = true;
    parsedExploreSec = 15;
    autoClosePopups = true;
    void chrome.storage.local.set({
      preTradeExploreEnabled: false,
      autoExploreEnabled: true,
      autoExploreIntervalSec: 15,
      autoClosePopups: true,
      v20ZeroEntryDelayMigrated: true,
    });
  }
  const stepDelayMs = Number.isFinite(rawDelay) ? Math.max(0, Math.min(3000, Math.round(rawDelay))) : 0;
  const autoExploreIntervalSec = Number.isFinite(parsedExploreSec)
    ? Math.max(0, Math.min(300, Math.round(parsedExploreSec)))
    : 15;
  return {
    serverUrl: String(res.serverUrl || DEFAULT_SERVER).replace(/\\/+$/, ''),
    bridgeToken: String(res.bridgeToken || DEFAULT_TOKEN).trim(),
    bridgeEnabled: res.bridgeEnabled !== false,
    callSelector: res.callSelector || '',
    putSelector: res.putSelector || '',
    callTabSelector: res.callTabSelector || '',
    putTabSelector: res.putTabSelector || '',
    callCoords: res.callCoords && typeof res.callCoords.xPct === 'number' ? res.callCoords : null,
    putCoords: res.putCoords && typeof res.putCoords.xPct === 'number' ? res.putCoords : null,
    callTabCoords: res.callTabCoords && typeof res.callTabCoords.xPct === 'number' ? res.callTabCoords : null,
    putTabCoords: res.putTabCoords && typeof res.putTabCoords.xPct === 'number' ? res.putTabCoords : null,
    chartAreaSelector: res.chartAreaSelector || '',
    chartAreaCoords: res.chartAreaCoords && typeof res.chartAreaCoords.xPct === 'number' ? res.chartAreaCoords : null,
    liveBtnSelector: res.liveBtnSelector || '',
    liveBtnCoords: res.liveBtnCoords && typeof res.liveBtnCoords.xPct === 'number' ? res.liveBtnCoords : null,
    autoExploreEnabled,
    autoExploreIntervalSec,
    preTradeExploreEnabled,
    autoClosePopups,
    ignoreUserMouse: res.ignoreUserMouse !== false,
    stepDelayMs,
    targetTabId: typeof res.targetTabId === 'number' ? res.targetTabId : null,
    hudHidden: Boolean(res.hudHidden),
  };
}

async function downscalePngDataUrl(dataUrl, maxDim = 1100) {
  try {
    if (!dataUrl || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
      return dataUrl;
    }
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const maxSide = Math.max(bmp.width, bmp.height);
    if (maxSide <= maxDim && blob.size <= 1400000) {
      bmp.close();
      return dataUrl;
    }
    const scale = maxSide > maxDim ? maxDim / maxSide : 1;
    const w = Math.max(120, Math.round(bmp.width * scale));
    const h = Math.max(120, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return dataUrl;
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const outBlob = await canvas.convertToBlob({ type: 'image/png' });
    const buf = await outBlob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:image/png;base64,' + btoa(binary);
  } catch {
    return dataUrl;
  }
}

async function ensureInjected(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content.js'],
    });
  } catch {
    // ignore frame injection failure
  }
}

async function sendTabMessageSafe(tabId, payload) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    await ensureInjected(tabId);
    return await chrome.tabs.sendMessage(tabId, payload);
  }
}

async function captureChartCanvasFromTab(tabId) {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const canvases = Array.from(document.querySelectorAll('canvas'));
        const candidates = [];
        for (const c of canvases) {
          const rect = c.getBoundingClientRect();
          if (rect.width >= 180 && rect.height >= 120 && c.width >= 150 && c.height >= 100) {
            candidates.push({ el: c, rect, area: rect.width * rect.height });
          }
        }
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => b.area - a.area);
        const main = candidates[0];
        const overlapping = candidates.filter((item) => {
          const dx = Math.abs(item.rect.left - main.rect.left);
          const dy = Math.abs(item.rect.top - main.rect.top);
          return dx < 60 && dy < 60 && item.rect.width >= main.rect.width * 0.6;
        });
        const maxSide = Math.max(main.rect.width, main.rect.height);
        const scale = maxSide > 920 ? 920 / maxSide : 1;
        const out = document.createElement('canvas');
        out.width = Math.max(160, Math.round(main.rect.width * scale));
        out.height = Math.max(140, Math.round(main.rect.height * scale));
        const ctx = out.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#0B111E';
        ctx.fillRect(0, 0, out.width, out.height);
        // Draw back-to-front in DOM order
        for (const item of overlapping.reverse()) {
          try {
            ctx.drawImage(
              item.el,
              Math.round((item.rect.left - main.rect.left) * scale),
              Math.round((item.rect.top - main.rect.top) * scale),
              Math.round(item.rect.width * scale),
              Math.round(item.rect.height * scale)
            );
          } catch {
            // skip tainted canvas
          }
        }
        try {
          const pxData = ctx.getImageData(0, 0, out.width, out.height).data;
          let colorfulSamples = 0;
          const stepX = Math.max(4, Math.floor(out.width / 28));
          const stepY = Math.max(4, Math.floor(out.height / 24));
          for (let y = 0; y < out.height; y += stepY) {
            for (let x = 0; x < out.width; x += stepX) {
              const i = (y * out.width + x) * 4;
              const r = pxData[i];
              const g = pxData[i + 1];
              const b = pxData[i + 2];
              const maxC = Math.max(r, g, b);
              const minC = Math.min(r, g, b);
              if (maxC - minC >= 20 && (Math.abs(r - 11) > 12 || Math.abs(g - 17) > 12 || Math.abs(b - 30) > 12)) {
                colorfulSamples++;
                if (colorfulSamples >= 8) break;
              }
            }
            if (colorfulSamples >= 8) break;
          }
          if (colorfulSamples < 8) return null;
          return { dataUrl: out.toDataURL('image/png'), area: main.area };
        } catch {
          return null;
        }
      },
    });
    const best = (frames || [])
      .map((f) => f && f.result)
      .filter((r) => r && typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image/png'))
      .sort((a, b) => b.area - a.area)[0];
    return best ? best.dataUrl : null;
  } catch {
    return null;
  }
}

async function sendAck(settings, commandId, status, detail) {
  try {
    await fetch(settings.serverUrl + '/api/vision/bridge/ack', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-loxus-bridge-token': settings.bridgeToken,
      },
      body: JSON.stringify({ commandId, status, detail }),
    });
  } catch (err) {
    console.warn('LOXUS ack erro:', err);
  }
}

async function findBrokerTab(settings) {
  if (settings.targetTabId) {
    try {
      const tab = await chrome.tabs.get(settings.targetTabId);
      if (tab && tab.id && !isRestrictedUrl(tab.url) && !String(tab.url || '').startsWith(settings.serverUrl)) {
        return tab;
      }
    } catch {
      // tab closed
    }
  }
  const allTabs = await chrome.tabs.query({});
  const nonLoxusTabs = allTabs.filter(
    (t) => t && t.id && !isRestrictedUrl(t.url) && !String(t.url || '').startsWith(settings.serverUrl)
  );
  const brokerMatch = nonLoxusTabs.find((t) => isBrokerLikeUrl(t.url));
  if (brokerMatch) return brokerMatch;

  const activeExternal = nonLoxusTabs.find((t) => t.active);
  if (activeExternal) return activeExternal;

  return nonLoxusTabs[0] || null;
}

async function pushHudUpdate(settings, captureActive, signalData) {
  if (settings.hudHidden) return;
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.id || isRestrictedUrl(activeTab.url)) return;
    if (String(activeTab.url || '').startsWith(settings.serverUrl)) return;
    await sendTabMessageSafe(activeTab.id, {
      type: 'LOXUS_VISION_HUD_UPDATE',
      captureActive: Boolean(captureActive),
      signalData: signalData || lastSignalCache,
    }).catch(() => {});
  } catch {
    // ignore HUD update failure
  }
}

async function executePendingCommand(settings, cmd, receivedAtMs = Date.now()) {
  if (!cmd || !cmd.id || handledCmdIds.has(cmd.id)) return;
  rememberHandledCmd(cmd.id);

  // Safety: never click stale/expired live trade signals (uses server-aligned clock offset + local elapsed guard)
  if (!cmd.isTest) {
    const expMs = cmd.expiresAt ? Date.parse(cmd.expiresAt) : NaN;
    const serverAlignedNow = Date.now() + serverClockOffsetMs;
    const staleLocal = Date.now() - receivedAtMs > 8000;
    const staleServer = Number.isFinite(expMs) && serverAlignedNow > expMs;
    if (staleLocal || staleServer) {
      await sendAck(
        settings,
        cmd.id,
        'failed',
        'Sinal expirado antes do clique — entrada tardia bloqueada por segurança.'
      );
      return;
    }
  }

  const tab = await findBrokerTab(settings);
  if (!tab || !tab.id) {
    await sendAck(settings, cmd.id, 'failed', 'Nenhuma aba de corretora aberta encontrada.');
    return;
  }

  const protectedSelectors = [
    settings.callSelector,
    settings.putSelector,
    settings.callTabSelector,
    settings.putTabSelector,
  ].filter(Boolean);

  // Direct CLOSE_POPUPS command queued by Agente LOXUS sidebar / API
  if (cmd.action === 'CLOSE_POPUPS') {
    try {
      const closeRes = await sendTabMessageSafe(tab.id, {
        type: 'LOXUS_CLOSE_POPUPS',
        protectedSelectors,
      });
      const count = closeRes && typeof closeRes.closedCount === 'number' ? closeRes.closedCount : 0;
      await sendAck(
        settings,
        cmd.id,
        'executed',
        count > 0
          ? count + ' popup(s)/anúncio(s) fechado(s) na aba da corretora.'
          : 'Nenhum popup bloqueando o gráfico no momento.'
      );
    } catch {
      await sendAck(settings, cmd.id, 'failed', 'Falha ao verificar popups na aba da corretora.');
    }
    return;
  }

  // Direct SET_CONTINUOUS command queued by Agente LOXUS sidebar / API
  if (cmd.action === 'SET_CONTINUOUS') {
    const enabled = cmd.continuousEnabled !== false;
    await chrome.storage.local.set({
      autoExploreEnabled: enabled,
      ...(enabled ? { autoClosePopups: true, ignoreUserMouse: true, preTradeExploreEnabled: false } : {}),
      v20ZeroEntryDelayMigrated: true,
    });
    await sendAck(
      settings,
      cmd.id,
      'executed',
      enabled
        ? 'Modo contínuo ATIVADO: exploração rápida antes de analisar + fechar popups X.'
        : 'Modo contínuo de auto-exploração DESATIVADO.'
    );
    return;
  }

  // Direct EXPLORE_CHART command queued by Agente LOXUS sidebar / API
  if (cmd.action === 'EXPLORE_CHART') {
    try {
      const exploreRes = await sendTabMessageSafe(tab.id, {
        type: 'LOXUS_EXPLORE_CHART',
        chartAreaSelector: settings.chartAreaSelector,
        chartAreaCoords: settings.chartAreaCoords,
        liveBtnSelector: settings.liveBtnSelector,
        liveBtnCoords: settings.liveBtnCoords,
        sweeps: Number(cmd.sweeps) || 2,
        turbo: true,
        ignoreUserMouse: settings.ignoreUserMouse !== false,
      });
      if (exploreRes && exploreRes.ok) {
        await sendAck(
          settings,
          cmd.id,
          'executed',
          exploreRes.aborted
            ? 'Exploração interrompida pelo usuário (ESC/Parar).'
            : (exploreRes.detail || 'Exploração executada na aba da corretora.')
        );
      } else {
        await sendAck(
          settings,
          cmd.id,
          'failed',
          (exploreRes && exploreRes.detail) || 'Não foi possível explorar a aba da corretora.'
        );
      }
    } catch {
      await sendAck(settings, cmd.id, 'failed', 'Falha ao acessar a aba da corretora para explorar.');
    }
    return;
  }

  // Opt-in only (FALSE by default in v2.0.0 so CALL/PUT clicks fire with ZERO entry delay!)
  if (!cmd.isTest && settings.preTradeExploreEnabled) {
    try {
      const exploreRes = await sendTabMessageSafe(tab.id, {
        type: 'LOXUS_EXPLORE_CHART',
        chartAreaSelector: settings.chartAreaSelector,
        chartAreaCoords: settings.chartAreaCoords,
        liveBtnSelector: settings.liveBtnSelector,
        liveBtnCoords: settings.liveBtnCoords,
        sweeps: 1,
        turbo: true,
        ignoreUserMouse: settings.ignoreUserMouse !== false,
      });
      if (exploreRes && exploreRes.aborted && !settings.ignoreUserMouse) {
        await sendAck(settings, cmd.id, 'failed', 'Operação cancelada — usuário interrompeu a exploração pré-trade.');
        return;
      }
    } catch {
      // Proceed to click if content script couldn't explore
    }
  }

  const clickPayload = {
    type: 'LOXUS_EXECUTE_CLICK',
    command: cmd,
    overrideCallSelector: settings.callSelector,
    overridePutSelector: settings.putSelector,
    overrideCallTabSelector: settings.callTabSelector,
    overridePutTabSelector: settings.putTabSelector,
    callCoords: settings.callCoords,
    putCoords: settings.putCoords,
    callTabCoords: settings.callTabCoords,
    putTabCoords: settings.putTabCoords,
    protectedSelectors,
    autoClosePopups: settings.autoClosePopups !== false,
    stepDelayMs: settings.stepDelayMs,
  };

  try {
    const res = await sendTabMessageSafe(tab.id, clickPayload);
    if (res && res.ok) {
      await sendAck(settings, cmd.id, 'executed', res.detail || 'Clique executado na aba da corretora.');
    } else {
      await sendAck(settings, cmd.id, 'failed', (res && res.detail) || 'Botão CALL/PUT não encontrado na página.');
    }
  } catch {
    await sendAck(settings, cmd.id, 'failed', 'Não foi possível acessar os controles desta aba da corretora.');
  }
}

async function captureBrokerSnapshotWithMeta(settings) {
  const tab = await findBrokerTab(settings);
  if (!tab || !tab.id) {
    return { ok: false, reason: 'Nenhuma aba de corretora aberta foi encontrada.' };
  }
  let dataUrl = await captureChartCanvasFromTab(tab.id);
  let via = 'canvas';
  if (!dataUrl && tab.active) {
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      via = 'visible_tab';
    } catch {
      try {
        dataUrl = await chrome.tabs.captureVisibleTab(null, { format: 'png' });
        via = 'visible_tab';
      } catch {
        dataUrl = null;
      }
    }
    if (dataUrl) {
      dataUrl = await downscalePngDataUrl(dataUrl, 960);
    }
  }
  if (!dataUrl || typeof dataUrl !== 'string') {
    return {
      ok: false,
      tabId: tab.id,
      tabTitle: tab.title || '',
      tabUrl: tab.url || '',
      reason: 'Aba encontrada (' + (tab.title || tab.url) + '), mas não foi possível capturar o quadro.',
    };
  }
  return {
    ok: true,
    dataUrl,
    tabId: tab.id,
    tabTitle: tab.title || '',
    tabUrl: tab.url || '',
    via,
  };
}

let lastContextCache = { at: 0, tabId: 0, ctx: null };

async function getFastDetectedContext(tabId) {
  if (!tabId) return null;
  const now = Date.now();
  if (lastContextCache.tabId === tabId && lastContextCache.ctx && now - lastContextCache.at < 600) {
    return lastContextCache.ctx;
  }
  try {
    const ctx = await Promise.race([
      sendTabMessageSafe(tabId, { type: 'LOXUS_DETECT_CONTEXT' }),
      new Promise((resolve) => setTimeout(() => resolve(null), 120)),
    ]);
    if (ctx && ctx.ok) {
      lastContextCache = { at: now, tabId, ctx };
      return ctx;
    }
  } catch {
    // non-fatal
  }
  return lastContextCache.tabId === tabId ? lastContextCache.ctx : null;
}

async function captureAndSendFrame(settings, force = false, overrideInterval = 150, skipAutoTrade = false) {
  if (frameUploadInFlight && !force) return;
  if (!skipAutoTrade && Date.now() < exploreBusyUntilMs) return;
  const parsedInterval = Number(overrideInterval);
  const interval = Number.isFinite(parsedInterval) ? Math.max(0, parsedInterval) : 150;
  if (!force && interval > 0 && Date.now() - lastFrameSentAt < interval) return;
  frameUploadInFlight = true;

  try {
    const contextPromise = settings.targetTabId ? getFastDetectedContext(settings.targetTabId) : null;
    const snap = await captureBrokerSnapshotWithMeta(settings);
    if (!snap.ok || !snap.dataUrl) return;
    lastFrameSentAt = Date.now();
    const isAndroid = /Android/i.test(navigator.userAgent || '');
    const detected =
      snap.tabId && snap.tabId === settings.targetTabId && contextPromise
        ? await contextPromise
        : snap.tabId
          ? await getFastDetectedContext(snap.tabId)
          : null;

    const resp = await fetch(settings.serverUrl + '/api/vision/bridge/frame', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-loxus-bridge-token': settings.bridgeToken,
      },
      body: JSON.stringify({
        imageBase64: snap.dataUrl,
        skipAutoTrade: Boolean(skipAutoTrade),
        clientDevice: isAndroid ? 'android' : 'web',
        detectedAsset: detected && detected.asset ? detected.asset : undefined,
        detectedTimeframe: detected && detected.timeframe ? detected.timeframe : undefined,
        detectedPlatform: detected && detected.platform ? detected.platform : undefined,
        clientNowMs: Date.now(),
      }),
    });
    if (resp.ok) {
      const json = await resp.json();
      if (json && json.serverTime) updateServerClockOffset(json.serverTime);
      lastSignalCache = json;
      // 0ms latency fast-path: if backend queued a CALL/PUT on a LIVE frame, execute immediately!
      if (!skipAutoTrade && json && json.pendingCommand) {
        void executePendingCommand(settings, json.pendingCommand, Date.now());
      }
      if (snap.tabId) {
        void pushHudUpdate(settings, true, json);
      }
    } else if (resp.status === 401 && snap.tabId) {
      void pushHudUpdate(settings, false, {
        readingAvailable: false,
        signal: 'NO_ENTRY',
        confidenceScore: 0,
        entryTimingMessage: 'Token da ponte inválido/expirado — copie o novo token no painel e cole na extensão.',
      });
    }
  } catch {
    // skip transient capture failure
  } finally {
    frameUploadInFlight = false;
  }
}

async function pollOnce() {
  if (pollingActive) return;
  pollingActive = true;
  try {
    const settings = await getSettings();
    if (!settings.bridgeEnabled || !settings.bridgeToken) return;

    const resp = await fetch(settings.serverUrl + '/api/vision/bridge/pending', {
      method: 'GET',
      headers: { 'x-loxus-bridge-token': settings.bridgeToken },
    });
    if (!resp.ok) {
      if (resp.status === 401) {
        void pushHudUpdate(settings, false, {
          readingAvailable: false,
          signal: 'NO_ENTRY',
          confidenceScore: 0,
          entryTimingMessage: 'Token da ponte inválido/expirado — copie o novo token no painel e cole na extensão.',
        });
      }
      return;
    }
    const data = await resp.json();
    if (data && data.serverTime) updateServerClockOffset(data.serverTime);

    // Priority #1: Execute pending click command FIRST before any image capture!
    if (data && data.command) {
      await executePendingCommand(settings, data.command, Date.now());
    }

    if (data && data.lastSignal) {
      lastSignalCache = {
        ...(lastSignalCache || {}),
        readingAvailable: data.lastSignal.readingAvailable,
        signal: data.lastSignal.signal,
        confidenceScore: data.lastSignal.confidenceScore,
        asset: data.lastSignal.asset || data.asset,
        timeframe: data.lastSignal.timeframe || data.timeframe,
      };
    }

    void pushHudUpdate(settings, Boolean(data && data.captureActive), lastSignalCache);

    // Priority #2: Non-blocking frame capture + proactive exploration BEFORE analysis (never during a trade command!)
    const hasPendingCmd = Boolean(data && data.command);
    const isNowActive = Boolean(data && data.captureActive);
    const justStarted = isNowActive && !wasCaptureActive;
    wasCaptureActive = isNowActive;
    if (isNowActive) {
      void captureAndSendFrame(settings, justStarted, data.captureIntervalMs);
      if (!hasPendingCmd && settings.autoClosePopups && Date.now() - lastPopupScanAt >= 900) {
        const brokerTabForPopup = await findBrokerTab(settings);
        if (brokerTabForPopup && brokerTabForPopup.id) {
          lastPopupScanAt = Date.now();
          const protectedSelectors = [
            settings.callSelector,
            settings.putSelector,
            settings.callTabSelector,
            settings.putTabSelector,
          ].filter(Boolean);
          void sendTabMessageSafe(brokerTabForPopup.id, {
            type: 'LOXUS_CLOSE_POPUPS',
            protectedSelectors,
          }).catch(() => {});
        }
      }
      if (
        !hasPendingCmd &&
        settings.autoExploreEnabled &&
        settings.autoExploreIntervalSec > 0 &&
        Date.now() - lastExploreAt >= settings.autoExploreIntervalSec * 1000
      ) {
        const brokerTab = await findBrokerTab(settings);
        if (brokerTab && brokerTab.id) {
          lastExploreAt = Date.now();
          exploreBusyUntilMs = Date.now() + 260;
          void sendTabMessageSafe(brokerTab.id, {
            type: 'LOXUS_EXPLORE_CHART',
            chartAreaSelector: settings.chartAreaSelector,
            chartAreaCoords: settings.chartAreaCoords,
            liveBtnSelector: settings.liveBtnSelector,
            liveBtnCoords: settings.liveBtnCoords,
            sweeps: 1,
            turbo: true,
            ignoreUserMouse: settings.ignoreUserMouse !== false,
          })
            .finally(() => {
              exploreBusyUntilMs = Date.now() + 80;
            })
            .catch(() => {});
        }
      }
    }
  } catch {
    // offline or sleeping
  } finally {
    pollingActive = false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'LOXUS_SYNC_SETTINGS') {
    const cleanServer = msg.serverUrl ? String(msg.serverUrl).replace(/\\/+$/, '') : undefined;
    const cleanToken = msg.bridgeToken ? String(msg.bridgeToken).trim() : undefined;
    chrome.storage.local.set({
      ...(cleanServer ? { serverUrl: cleanServer } : {}),
      ...(cleanToken ? { bridgeToken: cleanToken } : {}),
      bridgeEnabled: true,
    }).then(() => {
      void pollOnce();
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'LOXUS_TOGGLE_CAPTURE') {
    (async () => {
      const settings = await getSettings();
      const action = msg.action === 'pause' || msg.action === 'stop' ? msg.action : 'start';
      const isAndroid = /Android/i.test(navigator.userAgent || '');
      if (sender && sender.tab && sender.tab.id && action === 'start') {
        await chrome.storage.local.set({ targetTabId: sender.tab.id });
      }
      if (typeof msg.tabId === 'number' && action === 'start') {
        await chrome.storage.local.set({ targetTabId: msg.tabId });
      }
      const resp = await fetch(settings.serverUrl + '/api/vision/bridge/control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-loxus-bridge-token': settings.bridgeToken,
        },
        body: JSON.stringify({
          action,
          clientDevice: isAndroid ? 'android' : 'web',
        }),
      });
      const json = resp.ok ? await resp.json() : { ok: false };
      if (json.captureActive) {
        await captureAndSendFrame(await getSettings(), true, 200);
      } else {
        await pushHudUpdate(await getSettings(), false, lastSignalCache);
      }
      sendResponse(json);
    })().catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'LOXUS_SET_HUD_HIDDEN') {
    chrome.storage.local.set({ hudHidden: Boolean(msg.hidden) }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'LOXUS_EXPLORE_FRAME') {
    (async () => {
      const settings = await getSettings();
      // ALWAYS skipAutoTrade=true on exploration frames so old historical candles NEVER trigger live CALL/PUT orders!
      await captureAndSendFrame(settings, true, 200, true);
      sendResponse({ ok: true });
    })().catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'LOXUS_EXPLORE_TRIGGER') {
    (async () => {
      const settings = await getSettings();
      let tab = null;
      if (typeof msg.tabId === 'number') {
        try {
          tab = await chrome.tabs.get(msg.tabId);
        } catch {
          tab = null;
        }
      }
      if (!tab) {
        tab = await findBrokerTab(settings);
      }
      if (!tab || !tab.id) {
        sendResponse({ ok: false, detail: 'Nenhuma aba de corretora aberta.' });
        return;
      }
      lastExploreAt = Date.now();
      const res = await sendTabMessageSafe(tab.id, {
        type: 'LOXUS_EXPLORE_CHART',
        chartAreaSelector: settings.chartAreaSelector,
        chartAreaCoords: settings.chartAreaCoords,
        liveBtnSelector: settings.liveBtnSelector,
        liveBtnCoords: settings.liveBtnCoords,
        sweeps: Number(msg.sweeps) || 2,
        turbo: msg.turbo !== false,
        ignoreUserMouse: settings.ignoreUserMouse !== false,
      });
      sendResponse(res || { ok: true });
    })().catch(() => sendResponse({ ok: false, detail: 'Falha ao iniciar exploração na aba.' }));
    return true;
  }

  if (msg.type === 'LOXUS_CLOSE_POPUPS_TRIGGER') {
    (async () => {
      const settings = await getSettings();
      const tab = await findBrokerTab(settings);
      if (!tab || !tab.id) {
        sendResponse({ ok: false, closedCount: 0, detail: 'Nenhuma aba de corretora aberta.' });
        return;
      }
      const protectedSelectors = [
        settings.callSelector,
        settings.putSelector,
        settings.callTabSelector,
        settings.putTabSelector,
      ].filter(Boolean);
      const res = await sendTabMessageSafe(tab.id, {
        type: 'LOXUS_CLOSE_POPUPS',
        protectedSelectors,
      });
      sendResponse(res || { ok: true, closedCount: 0 });
    })().catch(() => sendResponse({ ok: false, closedCount: 0, detail: 'Falha ao fechar popups na aba.' }));
    return true;
  }

  if (msg.type === 'LOXUS_SET_CONTINUOUS_TRIGGER') {
    const enabled = msg.enabled !== false;
    chrome.storage.local
      .set({
        autoExploreEnabled: enabled,
        ...(enabled ? { autoClosePopups: true, ignoreUserMouse: true, preTradeExploreEnabled: false } : {}),
        v20ZeroEntryDelayMigrated: true,
      })
      .then(() => {
        sendResponse({ ok: true, enabled });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'LOXUS_GET_BROKER_FRAME') {
    (async () => {
      const settings = await getSettings();
      const snap = await captureBrokerSnapshotWithMeta(settings);
      if (snap.ok && snap.dataUrl) {
        // Inspection snapshot from Agente LOXUS sidebar MUST NEVER trigger live CALL/PUT trades!
        void fetch(settings.serverUrl + '/api/vision/bridge/frame', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-loxus-bridge-token': settings.bridgeToken,
          },
          body: JSON.stringify({
            imageBase64: snap.dataUrl,
            skipAutoTrade: true,
            clientDevice: /Android/i.test(navigator.userAgent || '') ? 'android' : 'web',
          }),
        }).catch(() => {});
      }
      sendResponse(snap);
    })().catch(() => sendResponse({ ok: false, reason: 'Erro ao identificar aba da corretora.' }));
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'loxus_keepalive') return;
  port.onMessage.addListener(() => {
    void pollOnce();
  });
});

if (chrome.alarms) {
  chrome.alarms.create('loxus_keepalive', { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'loxus_keepalive') {
      void pollOnce();
    }
  });
}

setInterval(pollOnce, 20);
void pollOnce();
`;

  const contentJs = `(() => {
  if (window.__LOXUS_VISION_CONTENT_LOADED__) return;
  window.__LOXUS_VISION_CONTENT_LOADED__ = true;

  const isTopFrame = window === window.top;
  let pickingFor = null; // 'CALL' | 'PUT' | 'CALL_TAB' | 'PUT_TAB' | 'CHART_AREA' | 'LIVE_BTN'
  let highlightEl = null;
  let pickBannerEl = null;
  let toastTimer = null;
  let hudEl = null;
  let hudCaptureActive = false;
  let hudMinimized = false;
  let exploringChart = false;
  let exploreAbortFlag = false;
  let exploreCursorEl = null;

  const PICK_LABELS = {
    CALL_TAB: { label: 'ABA CALL', color: '#0EA5E9', selKey: 'callTabSelector', coordKey: 'callTabCoords', isTab: true },
    PUT_TAB: { label: 'ABA PUT', color: '#F59E0B', selKey: 'putTabSelector', coordKey: 'putTabCoords', isTab: true },
    CALL: { label: 'BOTÃO CALL', color: '#10B981', selKey: 'callSelector', coordKey: 'callCoords', isTab: false },
    PUT: { label: 'BOTÃO PUT', color: '#EF4444', selKey: 'putSelector', coordKey: 'putCoords', isTab: false },
    CHART_AREA: { label: 'ÁREA DO GRÁFICO', color: '#38BDF8', selKey: 'chartAreaSelector', coordKey: 'chartAreaCoords', isTab: false },
    LIVE_BTN: { label: 'BOTÃO TEMPO REAL (>>)', color: '#14B8A6', selKey: 'liveBtnSelector', coordKey: 'liveBtnCoords', isTab: false },
  };

  // Keep MV3 Service Worker awake on Android Mises/Kiwi while tab is open
  let keepAlivePort = null;
  function pingBackground() {
    try {
      if (!keepAlivePort) {
        keepAlivePort = chrome.runtime.connect({ name: 'loxus_keepalive' });
        keepAlivePort.onDisconnect.addListener(() => {
          keepAlivePort = null;
        });
      }
      keepAlivePort.postMessage({ t: Date.now() });
    } catch {
      keepAlivePort = null;
    }
  }

  if (isTopFrame) {
    setInterval(() => {
      if (document.visibilityState === 'visible') {
        pingBackground();
      }
    }, 1400);

    // Handshake & Auto-Sync with LOXUS AI Web App tab
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'LOXUS_PAGE_PING') {
        window.postMessage({ type: 'LOXUS_EXTENSION_PONG', version: '2.1.8' }, window.location.origin);
      } else if (event.data && event.data.type === 'LOXUS_BRIDGE_SYNC' && event.data.bridgeToken) {
        chrome.runtime.sendMessage({
          type: 'LOXUS_SYNC_SETTINGS',
          serverUrl: event.data.serverUrl || window.location.origin,
          bridgeToken: event.data.bridgeToken,
        }).catch(() => {});
        window.postMessage({ type: 'LOXUS_EXTENSION_PONG', version: '2.1.8' }, window.location.origin);
      }
    });
  }

  function showPickBanner(text, accentColor, showCancel) {
    if (!isTopFrame) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (!pickBannerEl) {
      const b = document.createElement('div');
      b.id = 'loxus-vision-pick-banner';
      b.style.cssText = [
        'position:fixed',
        'top:12px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'max-width:92vw',
        'background:rgba(8,11,20,0.96)',
        'color:#F8FAFC',
        'border:2px solid #38BDF8',
        'border-radius:12px',
        'padding:10px 14px',
        'display:flex',
        'align-items:center',
        'gap:10px',
        'font-family:Inter,system-ui,-apple-system,sans-serif',
        'font-size:12px',
        'font-weight:700',
        'box-shadow:0 12px 32px rgba(0,0,0,0.55)',
      ].join(';');
      (document.body || document.documentElement).appendChild(b);
      pickBannerEl = b;
    }
    pickBannerEl.innerHTML = '';
    pickBannerEl.style.borderColor = accentColor || '#38BDF8';
    pickBannerEl.style.display = 'flex';

    const span = document.createElement('span');
    span.textContent = text;
    pickBannerEl.appendChild(span);

    if (showCancel) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Cancelar';
      btn.style.cssText = 'background:#1E293B;border:1px solid #475569;color:#F8FAFC;border-radius:7px;padding:4px 9px;font-size:11px;font-weight:700;cursor:pointer;';
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        pickingFor = null;
        if (highlightEl) highlightEl.style.display = 'none';
        if (pickBannerEl) pickBannerEl.style.display = 'none';
      });
      pickBannerEl.appendChild(btn);
    }
  }

  function flashBannerToast(text, accentColor, ms = 3600) {
    showPickBanner(text, accentColor, false);
    toastTimer = setTimeout(() => {
      if (pickBannerEl && !pickingFor) {
        pickBannerEl.style.display = 'none';
      }
    }, ms);
  }

  function ensureHud() {
    if (!isTopFrame) return null;
    if (hudEl) return hudEl;
    const host = document.createElement('div');
    host.id = 'loxus-vision-floating-hud';
    host.style.cssText = [
      'position:fixed',
      'top:10px',
      'right:10px',
      'z-index:2147483646',
      'width:214px',
      'background:rgba(8,11,20,0.92)',
      'backdrop-filter:blur(8px)',
      'border:1px solid rgba(56,189,248,0.45)',
      'border-radius:12px',
      'padding:9px 11px',
      'color:#F8FAFC',
      'font-family:Inter,system-ui,-apple-system,sans-serif',
      'font-size:11px',
      'box-shadow:0 10px 28px rgba(0,0,0,0.5)',
      'touch-action:none',
      'user-select:none',
      'display:none',
    ].join(';');

    host.innerHTML = [
      '<div id="lx-hud-drag" style="display:flex;align-items:center;justify-content:space-between;gap:6px;cursor:move;">',
      '  <div style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:10px;letter-spacing:0.04em;color:#93C5FD;">',
      '    <span id="lx-hud-dot" style="width:7px;height:7px;border-radius:9999px;background:#10B981;display:inline-block;"></span>',
      '    <span>LOXUS VISION</span>',
      '  </div>',
      '  <div style="display:flex;gap:4px;">',
      '    <button id="lx-hud-min" type="button" style="background:#1E293B;border:1px solid #334155;color:#CBD5E1;border-radius:6px;padding:1px 6px;font-size:10px;cursor:pointer;">—</button>',
      '    <button id="lx-hud-close" type="button" style="background:#1E293B;border:1px solid #334155;color:#CBD5E1;border-radius:6px;padding:1px 6px;font-size:10px;cursor:pointer;">×</button>',
      '  </div>',
      '</div>',
      '<div id="lx-hud-body" style="margin-top:6px;">',
      '  <div id="lx-hud-sig" style="font-size:14px;font-weight:800;letter-spacing:-0.01em;color:#38BDF8;">LENDO GRÁFICO...</div>',
      '  <div id="lx-hud-meta" style="margin-top:3px;color:#94A3B8;font-size:10px;">Aguardando candles...</div>',
      '  <div style="display:flex;gap:5px;margin-top:7px;">',
      '    <button id="lx-hud-toggle" type="button" style="flex:1;padding:6px 6px;border-radius:8px;border:0;background:#059669;color:#FFF;font-weight:700;font-size:10px;cursor:pointer;">Pausar</button>',
      '    <button id="lx-hud-explore" type="button" style="flex:1;padding:6px 6px;border-radius:8px;border:1px solid rgba(56,189,248,0.45);background:#0C4A6E;color:#E0F2FE;font-weight:700;font-size:10px;cursor:pointer;">Explorar</button>',
      '  </div>',
      '</div>',
    ].join('');

    (document.body || document.documentElement).appendChild(host);
    hudEl = host;

    // Touch & pointer drag support so HUD never covers BUY/SELL on mobile
    const dragBar = host.querySelector('#lx-hud-drag');
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    const onMove = (clientX, clientY) => {
      if (!dragging) return;
      const nx = Math.max(4, Math.min(window.innerWidth - host.offsetWidth - 4, startLeft + (clientX - startX)));
      const ny = Math.max(4, Math.min(window.innerHeight - host.offsetHeight - 4, startTop + (clientY - startY)));
      host.style.left = nx + 'px';
      host.style.top = ny + 'px';
      host.style.right = 'auto';
    };
    dragBar.addEventListener('pointerdown', (e) => {
      if (e.target && e.target.tagName === 'BUTTON') return;
      dragging = true;
      const rect = host.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      dragBar.setPointerCapture(e.pointerId);
    });
    dragBar.addEventListener('pointermove', (e) => onMove(e.clientX, e.clientY));
    dragBar.addEventListener('pointerup', () => { dragging = false; });

    host.querySelector('#lx-hud-min').addEventListener('click', () => {
      hudMinimized = !hudMinimized;
      host.querySelector('#lx-hud-body').style.display = hudMinimized ? 'none' : 'block';
    });

    host.querySelector('#lx-hud-close').addEventListener('click', () => {
      host.style.display = 'none';
      chrome.runtime.sendMessage({ type: 'LOXUS_SET_HUD_HIDDEN', hidden: true }).catch(() => {});
    });

    host.querySelector('#lx-hud-toggle').addEventListener('click', () => {
      const nextAction = hudCaptureActive ? 'pause' : 'start';
      chrome.runtime.sendMessage({ type: 'LOXUS_TOGGLE_CAPTURE', action: nextAction }).catch(() => {});
    });

    host.querySelector('#lx-hud-explore').addEventListener('click', () => {
      if (exploringChart) {
        stopChartExploration('Exploração interrompida pelo usuário.');
        return;
      }
      chrome.storage.local.get(['chartAreaSelector', 'chartAreaCoords', 'ignoreUserMouse'], (cfg) => {
        void exploreBrokerChart({
          chartAreaSelector: cfg && cfg.chartAreaSelector ? cfg.chartAreaSelector : '',
          chartAreaCoords: cfg && cfg.chartAreaCoords ? cfg.chartAreaCoords : null,
          sweeps: 2,
          turbo: true,
          ignoreUserMouse: !(cfg && cfg.ignoreUserMouse === false),
        });
      });
    });

    return host;
  }

  function renderHud(captureActive, signalData) {
    if (!isTopFrame) return;
    hudCaptureActive = Boolean(captureActive);
    if (!hudCaptureActive && !signalData) {
      if (hudEl) hudEl.style.display = 'none';
      return;
    }
    const host = ensureHud();
    if (!host) return;
    host.style.display = 'block';

    const dot = host.querySelector('#lx-hud-dot');
    const sigEl = host.querySelector('#lx-hud-sig');
    const metaEl = host.querySelector('#lx-hud-meta');
    const toggleBtn = host.querySelector('#lx-hud-toggle');
    const exploreBtn = host.querySelector('#lx-hud-explore');

    dot.style.background = exploringChart ? '#38BDF8' : (hudCaptureActive ? '#10B981' : '#64748B');
    toggleBtn.textContent = hudCaptureActive ? 'Pausar' : 'Ler';
    toggleBtn.style.background = hudCaptureActive ? '#334155' : '#059669';
    if (exploreBtn) {
      exploreBtn.textContent = exploringChart ? 'Parar' : 'Explorar';
      exploreBtn.style.background = exploringChart ? '#BE123C' : '#0C4A6E';
      exploreBtn.style.borderColor = exploringChart ? '#FB7185' : 'rgba(56,189,248,0.45)';
    }

    if (!signalData || !signalData.readingAvailable) {
      sigEl.textContent = hudCaptureActive ? 'LENDO GRÁFICO...' : 'PAUSADO';
      sigEl.style.color = '#38BDF8';
      metaEl.textContent = signalData && signalData.entryTimingMessage
        ? String(signalData.entryTimingMessage).slice(0, 70)
        : 'Centralize os candles visíveis na tela';
      return;
    }

    const sig = signalData.signal;
    const conf = signalData.confidenceScore || 0;
    if (sig === 'CALL') {
      sigEl.textContent = 'CALL — COMPRA (' + conf + '%)';
      sigEl.style.color = '#34D399';
    } else if (sig === 'PUT') {
      sigEl.textContent = 'PUT — VENDA (' + conf + '%)';
      sigEl.style.color = '#FB7185';
    } else {
      sigEl.textContent = 'SEM ENTRADA (' + conf + '%)';
      sigEl.style.color = '#93C5FD';
    }
    const b = typeof signalData.bullishCount === 'number' ? signalData.bullishCount : '-';
    const r = typeof signalData.bearishCount === 'number' ? signalData.bearishCount : '-';
    if ((sig === 'CALL' || sig === 'PUT') && signalData.autoTradeReason) {
      metaEl.textContent = String(signalData.autoTradeReason).slice(0, 74);
    } else {
      metaEl.textContent = (signalData.asset || 'Ativo') + ' · ' + (signalData.timeframe || '1m') + ' · V:' + b + ' R:' + r;
    }
  }

  function ensureHighlightBox() {
    if (highlightEl) return highlightEl;
    const box = document.createElement('div');
    box.id = 'loxus-vision-highlight-box';
    box.style.position = 'fixed';
    box.style.pointerEvents = 'none';
    box.style.zIndex = '2147483647';
    box.style.border = '2px solid #38BDF8';
    box.style.background = 'rgba(56, 189, 248, 0.15)';
    box.style.borderRadius = '6px';
    box.style.boxSizing = 'border-box';
    box.style.display = 'none';
    document.documentElement.appendChild(box);
    highlightEl = box;
    return box;
  }

  function isOversizedOrCanvasElement(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'CANVAS' || tag === 'HTML' || tag === 'BODY') return true;
    if (!el.getBoundingClientRect) return true;
    const r = el.getBoundingClientRect();
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    if (r.width >= vw * 0.85) return true;
    if (r.height >= vh * 0.45) return true;
    if (r.width >= vw * 0.55 && r.height >= vh * 0.25) return true;
    if ((r.width * r.height) / (vw * vh) >= 0.22) return true;
    return false;
  }

  function buildSurfaceSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && !/[0-9]{5,}/.test(el.id)) return '#' + CSS.escape(el.id);
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'canvas') {
      const canvases = Array.from(document.querySelectorAll('canvas'));
      const idx = canvases.indexOf(el);
      if (canvases.length === 1) return 'canvas';
      if (idx >= 0) return 'canvas:nth-of-type(' + (idx + 1) + ')';
    }
    return '';
  }

  function resolveInteractiveElement(el) {
    if (!el || el.nodeType !== 1) return el;
    const interactive = el.closest('button, a, [role="tab"], [role="button"], [tabindex]:not([tabindex="-1"])');
    if (interactive && !isOversizedOrCanvasElement(interactive)) {
      const r = interactive.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return interactive;
      }
    }
    return el;
  }

  function buildUniqueSelector(rawEl) {
    const el = resolveInteractiveElement(rawEl);
    if (!el || el.nodeType !== 1) return '';
    if (el.id && !/[0-9]{5,}/.test(el.id)) return '#' + CSS.escape(el.id);

    const testId = el.getAttribute && el.getAttribute('data-testid');
    if (testId) return '[data-testid="' + CSS.escape(testId) + '"]';

    const qaId = el.getAttribute && el.getAttribute('data-qa');
    if (qaId) return '[data-qa="' + CSS.escape(qaId) + '"]';

    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.length <= 40) {
      const cand = el.tagName.toLowerCase() + '[aria-label="' + CSS.escape(aria) + '"]';
      try {
        if (document.querySelectorAll(cand).length === 1) return cand;
      } catch {
        // continue fallback
      }
    }

    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 5) {
      let sel = cur.tagName.toLowerCase();
      if (cur.classList && cur.classList.length > 0) {
        const cls = Array.from(cur.classList)
          .filter((c) => c && !/[0-9]{4,}|:/.test(c))
          .slice(0, 2);
        if (cls.length) sel += '.' + cls.map((c) => CSS.escape(c)).join('.');
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((ch) => ch.tagName === cur.tagName);
        if (siblings.length > 1) {
          sel += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        }
      }
      parts.unshift(sel);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ');
  }

  function flashRing(x, y, color) {
    const ring = document.createElement('div');
    ring.style.position = 'fixed';
    ring.style.left = Math.round(x - 18) + 'px';
    ring.style.top = Math.round(y - 18) + 'px';
    ring.style.width = '36px';
    ring.style.height = '36px';
    ring.style.borderRadius = '9999px';
    ring.style.border = '3px solid ' + color;
    ring.style.boxShadow = '0 0 14px ' + color;
    ring.style.pointerEvents = 'none';
    ring.style.zIndex = '2147483647';
    document.documentElement.appendChild(ring);
    setTimeout(() => ring.remove(), 1100);
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
      return false;
    }
    return true;
  }

  function findTarget(selector, coords) {
    const hasViewportCoords = Boolean(
      coords &&
        typeof coords.xPct === 'number' &&
        Number.isFinite(coords.xPct) &&
        typeof coords.yPct === 'number' &&
        Number.isFinite(coords.yPct)
    );
    const hasRelCoords = Boolean(
      coords &&
        typeof coords.relX === 'number' &&
        Number.isFinite(coords.relX) &&
        typeof coords.relY === 'number' &&
        Number.isFinite(coords.relY)
    );

    const resolveFromPoint = (rawX, rawY, fallbackEl, viaTag) => {
      const cx = Math.max(1, Math.min(window.innerWidth - 2, Math.round(rawX)));
      const cy = Math.max(1, Math.min(window.innerHeight - 2, Math.round(rawY)));
      const hitEl = document.elementFromPoint(cx, cy) || fallbackEl;
      if (!hitEl) return null;
      return { target: hitEl, cx, cy, via: viaTag };
    };

    if (selector) {
      try {
        const cand = document.querySelector(selector);
        if (cand && isElementVisible(cand)) {
          const r = cand.getBoundingClientRect();
          if (isOversizedOrCanvasElement(cand)) {
            // Never click the center of a canvas or full-screen wrapper (e.g., IQ Option)!
            if (coords && coords.canvasOnly && hasRelCoords) {
              return resolveFromPoint(
                r.left + r.width * coords.relX,
                r.top + r.height * coords.relY,
                cand,
                'canvas_coords'
              );
            }
            if (hasViewportCoords) {
              return resolveFromPoint(
                window.innerWidth * coords.xPct,
                window.innerHeight * coords.yPct,
                cand,
                'canvas_coords'
              );
            }
            return null;
          }
          // Real button element: preserve exact relative click spot if mapped, else center.
          const cx =
            hasRelCoords && (!coords || !coords.canvasOnly)
              ? r.left + Math.max(2, Math.min(r.width - 2, r.width * coords.relX))
              : r.left + r.width / 2;
          const cy =
            hasRelCoords && (!coords || !coords.canvasOnly)
              ? r.top + Math.max(2, Math.min(r.height - 2, r.height * coords.relY))
              : r.top + r.height / 2;
          return { target: cand, cx, cy, via: 'selector' };
        }
      } catch {
        // continue to surface/coordinate fallback
      }
    }

    // Canvas-relative mapping (preferred for WebGL brokers like IQ Option)
    if (coords && coords.surfaceSelector && hasRelCoords) {
      try {
        const surface = document.querySelector(coords.surfaceSelector);
        if (surface && isElementVisible(surface)) {
          const r = surface.getBoundingClientRect();
          const rx = r.left + r.width * coords.relX;
          const ry = r.top + r.height * coords.relY;
          if (rx >= 0 && rx <= window.innerWidth && ry >= 0 && ry <= window.innerHeight) {
            const hit = resolveFromPoint(rx, ry, surface, 'canvas_coords');
            if (hit) return hit;
          }
        }
      } catch {
        // fallback to viewport coordinates
      }
    }

    if (hasViewportCoords) {
      return resolveFromPoint(
        window.innerWidth * coords.xPct,
        window.innerHeight * coords.yPct,
        null,
        'coords'
      );
    }

    return null;
  }

  function dispatchRealClick(target, clientX, clientY, via) {
    const isCanvasOrCoords =
      via === 'canvas_coords' ||
      via === 'coords' ||
      String((target && target.tagName) || '').toUpperCase() === 'CANVAS';

    if (!isCanvasOrCoords) {
      try {
        const r = target.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
          target.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
          const nr = target.getBoundingClientRect();
          clientX = nr.left + nr.width / 2;
          clientY = nr.top + nr.height / 2;
        }
      } catch {
        // ignore scroll fallback
      }
    }

    const screenX = Math.round((window.screenX || 0) + clientX);
    const screenY = Math.round((window.screenY || 0) + clientY);
    const baseOpts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX,
      screenY,
      button: 0,
    };
    const ptrDownOpts = { ...baseOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 };
    const ptrUpOpts = { ...baseOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 };
    const mouseDownOpts = { ...baseOpts, buttons: 1, detail: 1 };
    const mouseUpOpts = { ...baseOpts, buttons: 0, detail: 1 };

    try {
      if (typeof PointerEvent === 'function') {
        target.dispatchEvent(new PointerEvent('pointerover', ptrUpOpts));
        target.dispatchEvent(new PointerEvent('pointerenter', { ...ptrUpOpts, bubbles: false }));
        target.dispatchEvent(new PointerEvent('pointermove', ptrUpOpts));
        target.dispatchEvent(new PointerEvent('pointerdown', ptrDownOpts));
      }
      target.dispatchEvent(new MouseEvent('mouseover', mouseUpOpts));
      target.dispatchEvent(new MouseEvent('mousemove', mouseUpOpts));
      target.dispatchEvent(new MouseEvent('mousedown', mouseDownOpts));
      if (typeof PointerEvent === 'function') {
        target.dispatchEvent(new PointerEvent('pointerup', ptrUpOpts));
      }
      target.dispatchEvent(new MouseEvent('mouseup', mouseUpOpts));
      target.dispatchEvent(new MouseEvent('click', mouseUpOpts));
      // Do NOT call native target.click() on canvas/coord targets: browsers fire a second click at (0,0)!
      if (!isCanvasOrCoords && typeof target.click === 'function') {
        target.click();
      }
    } catch {
      if (!isCanvasOrCoords && typeof target.click === 'function') {
        target.click();
      }
    }
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function ensureExploreCursor() {
    if (exploreCursorEl) return exploreCursorEl;
    const c = document.createElement('div');
    c.id = 'loxus-vision-explore-cursor';
    c.style.cssText = [
      'position:fixed',
      'left:0px',
      'top:0px',
      'width:26px',
      'height:26px',
      'border-radius:9999px',
      'border:3px solid #38BDF8',
      'background:radial-gradient(circle, rgba(56,189,248,0.9) 0 4px, rgba(8,11,20,0.2) 5px 100%)',
      'box-shadow:0 0 18px rgba(56,189,248,0.85)',
      'pointer-events:none',
      'z-index:2147483647',
      'transform:translate(-50%,-50%)',
      'display:none',
      'transition:border-color 120ms ease, box-shadow 120ms ease',
    ].join(';');
    (document.body || document.documentElement).appendChild(c);
    exploreCursorEl = c;
    return c;
  }

  function moveExploreCursor(x, y, dragging) {
    const c = ensureExploreCursor();
    c.style.display = 'block';
    c.style.left = Math.round(x) + 'px';
    c.style.top = Math.round(y) + 'px';
    c.style.borderColor = dragging ? '#34D399' : '#38BDF8';
    c.style.boxShadow = dragging ? '0 0 20px rgba(52,211,153,0.9)' : '0 0 16px rgba(56,189,248,0.75)';
  }

  let virtualCursorHideTimer = null;
  function showVirtualClickCursor(x, y, color) {
    try {
      const c = ensureExploreCursor();
      c.style.display = 'block';
      c.style.transition = 'left 130ms cubic-bezier(0.22,1,0.36,1), top 130ms cubic-bezier(0.22,1,0.36,1), border-color 100ms ease, box-shadow 100ms ease';
      c.style.borderColor = color || '#10B981';
      c.style.boxShadow = '0 0 20px ' + (color || '#10B981');
      c.style.left = Math.round(x) + 'px';
      c.style.top = Math.round(y) + 'px';
      if (virtualCursorHideTimer) clearTimeout(virtualCursorHideTimer);
      virtualCursorHideTimer = setTimeout(() => {
        if (!exploringChart) hideExploreCursor();
      }, 950);
    } catch {
      // ignore visual cursor error
    }
  }

  function hideExploreCursor() {
    if (exploreCursorEl) exploreCursorEl.style.display = 'none';
  }

  function stopChartExploration(reason) {
    exploreAbortFlag = true;
    exploringChart = false;
    hideExploreCursor();
    if (hudEl) {
      const exploreBtn = hudEl.querySelector('#lx-hud-explore');
      if (exploreBtn) {
        exploreBtn.textContent = 'Explorar';
        exploreBtn.style.background = '#0C4A6E';
        exploreBtn.style.borderColor = 'rgba(56,189,248,0.45)';
      }
    }
    if (reason) flashBannerToast(reason, '#F59E0B', 2600);
  }

  function resolveChartDragZone(opts) {
    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(240, window.innerHeight);

    // 1. User-mapped chart center point (optional)
    if (opts && opts.chartAreaCoords && typeof opts.chartAreaCoords.xPct === 'number' && typeof opts.chartAreaCoords.yPct === 'number') {
      const cx = Math.max(80, Math.min(vw - 120, Math.round(vw * opts.chartAreaCoords.xPct)));
      const cy = Math.max(80, Math.min(vh - 80, Math.round(vh * opts.chartAreaCoords.yPct)));
      const hitEl = document.elementFromPoint(cx, cy);
      if (hitEl) {
        const halfSpan = Math.max(90, Math.min(190, Math.round(vw * 0.16)));
        return {
          target: hitEl,
          centerX: cx,
          centerY: cy,
          leftBound: Math.max(40, cx - halfSpan),
          rightBound: Math.min(vw - 100, cx + halfSpan),
          chartRight: Math.min(vw, cx + halfSpan + 140),
          chartBottom: Math.min(vh, cy + Math.round(vh * 0.36)),
          dragDistance: Math.max(120, Math.min(340, halfSpan * 1.45)),
        };
      }
    }

    // 2. Auto-detect largest visible <canvas> (IQ Option, Quotex, Stockity, Pocket Option, TradingView)
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let best = null;
    for (const c of canvases) {
      const r = c.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 140) {
        const area = r.width * r.height;
        if (!best || area > best.area) best = { el: c, r, area };
      }
    }

    if (best) {
      const r = best.r;
      // Avoid right-side order panel (CALL/PUT buttons) and top/bottom HUDs
      const leftBound = Math.max(20, Math.round(r.left + r.width * 0.18));
      const rightBound = Math.min(vw - 120, Math.round(r.left + r.width * 0.68));
      const safeWidth = Math.max(140, rightBound - leftBound);
      const centerX = Math.round(leftBound + safeWidth * 0.5);
      const centerY = Math.round(Math.max(70, Math.min(vh - 70, r.top + r.height * 0.48)));
      const dragDistance = Math.max(120, Math.min(360, Math.round(safeWidth * 0.62)));
      const hitEl = document.elementFromPoint(centerX, centerY) || best.el;
      return {
        target: hitEl,
        centerX,
        centerY,
        leftBound,
        rightBound,
        chartRight: Math.min(vw, Math.round(r.left + r.width)),
        chartBottom: Math.min(vh, Math.round(r.top + r.height)),
        dragDistance,
      };
    }

    // 3. Fallback central viewport zone
    const leftBound = Math.round(vw * 0.18);
    const rightBound = Math.round(vw * 0.68);
    const centerX = Math.round((leftBound + rightBound) / 2);
    const centerY = Math.round(vh * 0.48);
    const target = document.elementFromPoint(centerX, centerY) || document.body;
    return {
      target,
      centerX,
      centerY,
      leftBound,
      rightBound,
      chartRight: vw,
      chartBottom: vh,
      dragDistance: Math.max(120, Math.min(320, Math.round((rightBound - leftBound) * 0.6))),
    };
  }

  function emitDragEvent(target, type, x, y, buttons, movementX = 0, movementY = 0) {
    const screenX = Math.round((window.screenX || 0) + x);
    const screenY = Math.round((window.screenY || 0) + y);
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX,
      screenY,
      movementX,
      movementY,
      button: 0,
      buttons,
    };
    try {
      if (type.startsWith('pointer') && typeof PointerEvent === 'function') {
        target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      } else {
        target.dispatchEvent(new MouseEvent(type, base));
      }
    } catch {
      // ignore synthetic event error
    }
  }

  async function dragSegmentWhileHeld(target, fromX, fromY, toX, toY, durationMs, jitterSeed, turbo = true) {
    const steps = turbo ? 4 : Math.max(6, Math.min(10, Math.round(durationMs / 14)));
    const stepDelay = turbo ? 4 : Math.max(8, Math.round(durationMs / steps));
    let prevX = fromX;
    let prevY = fromY;

    for (let i = 1; i <= steps; i++) {
      if (exploreAbortFlag) {
        emitDragEvent(target, 'pointerup', prevX, prevY, 0, 0, 0);
        emitDragEvent(target, 'mouseup', prevX, prevY, 0, 0, 0);
        return { ok: false, x: prevX, y: prevY };
      }
      const t = i / steps;
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const nx = t === 1 ? toX : Math.round(fromX + (toX - fromX) * eased);
      const subtleArc = t === 1 ? 0 : Math.sin(t * Math.PI + jitterSeed * 0.15) * 1.2;
      const ny = t === 1 ? toY : Math.round(fromY + (toY - fromY) * eased + subtleArc);
      const mx = nx - prevX;
      const my = ny - prevY;
      prevX = nx;
      prevY = ny;
      moveExploreCursor(nx, ny, true);
      emitDragEvent(target, 'pointermove', nx, ny, 1, mx, my);
      emitDragEvent(target, 'mousemove', nx, ny, 1, mx, my);
      await waitMs(stepDelay);
    }
    return { ok: true, x: prevX, y: prevY };
  }

  async function performHoldAndReturnPeek(zone, startX, startY, peakOffsets, opts) {
    const turbo = !(opts && opts.turbo === false);
    const outMs = turbo ? 28 : 160;
    const holdMs = turbo ? 18 : 140;
    const returnMs = turbo ? 28 : 170;
    // Lock ONE exact canvas/chart target for the entire gesture so overlays/tooltips can never hijack the return drag!
    const lockedTarget = zone.target || document.elementFromPoint(startX, startY) || document.body;
    const jitterSeed = Math.random() * Math.PI * 2;

    moveExploreCursor(startX, startY, false);
    emitDragEvent(lockedTarget, 'pointerover', startX, startY, 0, 0, 0);
    emitDragEvent(lockedTarget, 'pointermove', startX, startY, 0, 0, 0);
    emitDragEvent(lockedTarget, 'mousemove', startX, startY, 0, 0, 0);
    if (!turbo) {
      await waitMs(4);
      if (exploreAbortFlag) return false;
    }

    // Single continuous press — NEVER release while inspecting history, so canvas INERTIA is ZERO!
    moveExploreCursor(startX, startY, true);
    emitDragEvent(lockedTarget, 'pointerdown', startX, startY, 1, 0, 0);
    emitDragEvent(lockedTarget, 'mousedown', startX, startY, 1, 0, 0);
    await waitMs(turbo ? 2 : 8);
    if (exploreAbortFlag) {
      emitDragEvent(lockedTarget, 'pointerup', startX, startY, 0, 0, 0);
      emitDragEvent(lockedTarget, 'mouseup', startX, startY, 0, 0, 0);
      return false;
    }

    let curX = startX;
    let curY = startY;
    for (let i = 0; i < peakOffsets.length; i++) {
      const targetX = peakOffsets[i];
      flashBannerToast('⚡ Varredura ultra rápida (' + (i + 1) + '/' + peakOffsets.length + ')...', '#38BDF8', 700);
      const seg = await dragSegmentWhileHeld(lockedTarget, curX, curY, targetX, startY, outMs, jitterSeed, turbo);
      if (!seg.ok) return false;
      curX = seg.x;
      curY = seg.y;
      await waitMs(holdMs);
      requestExploreFrameCapture();
      if (exploreAbortFlag) {
        emitDragEvent(lockedTarget, 'pointerup', curX, curY, 0, 0, 0);
        emitDragEvent(lockedTarget, 'mouseup', curX, curY, 0, 0, 0);
        return false;
      }
    }

    // Drag BACK while STILL holding the mouse button to the EXACT starting pixel (startX, startY) -> 0.000px drift!
    flashBannerToast('↩️ Retorno instantâneo para a vela recente...', '#10B981', 700);
    const back = await dragSegmentWhileHeld(lockedTarget, curX, curY, startX, startY, returnMs, jitterSeed, turbo);
    if (!back.ok) return false;

    // Brief settle while still held so the broker renders the exact live position with zero velocity before mouseup
    await waitMs(turbo ? 4 : 12);
    emitDragEvent(lockedTarget, 'pointerup', startX, startY, 0, 0, 0);
    emitDragEvent(lockedTarget, 'mouseup', startX, startY, 0, 0, 0);
    moveExploreCursor(startX, startY, false);
    return true;
  }

  function clickReturnToRealtimeButton(zone, opts) {
    if (!isTopFrame) return false;
    try {
      // 1. User-mapped "Voltar ao tempo real / >>" button (works even inside WebGL canvas brokers!)
      const mappedSel = opts && opts.liveBtnSelector ? String(opts.liveBtnSelector) : '';
      const mappedCoords = opts && opts.liveBtnCoords ? opts.liveBtnCoords : null;
      if (mappedSel || (mappedCoords && typeof mappedCoords.xPct === 'number')) {
        const hit = findTarget(mappedSel, mappedCoords);
        if (hit && !isInsideProtectedElement(hit.target, storedProtectedSelectors)) {
          dispatchRealClick(hit.target, hit.cx, hit.cy, hit.via);
          return true;
        }
      }

      const chartRight = typeof zone.chartRight === 'number' ? zone.chartRight : window.innerWidth;
      const chartBottom = typeof zone.chartBottom === 'number' ? zone.chartBottom : window.innerHeight;
      const btns = Array.from(
        document.querySelectorAll('button, [role="button"], a[aria-label], div[title], div[data-name]')
      );
      const realtimePattern =
        /(go[\s-]*to[\s-]*real[\s-]*time|scroll[\s-]*to[\s-]*real[\s-]*time|real[\s-]*time|tempo\s*real|ao\s*vivo|latest\s*candle|scroll[\s-]*to[\s-]*right|go[\s-]*to[\s-]*live|return[\s-]*to[\s-]*live|jump[\s-]*to[\s-]*(latest|current|live)|mais\s*recente|[uú]ltim[ao]\s*vela|auto[\s-]*scroll)/i;
      const arrowGlyphPattern = /^(»|>>|>\||››|⇥|→\|)$/;

      for (const btn of btns) {
        if (!btn || btn.nodeType !== 1) continue;
        if (isInsideProtectedElement(btn, storedProtectedSelectors)) continue;
        if (!isElementVisible(btn)) continue;
        const r = btn.getBoundingClientRect();
        if (r.width < 16 || r.height < 16 || r.width > 80 || r.height > 80) continue;

        const meta = [
          btn.getAttribute && btn.getAttribute('aria-label'),
          btn.getAttribute && btn.getAttribute('title'),
          btn.getAttribute && btn.getAttribute('data-testid'),
          btn.getAttribute && btn.getAttribute('data-name'),
          typeof btn.className === 'string' ? btn.className : '',
        ].filter(Boolean).join(' ');
        const text = String(btn.textContent || '').trim();

        const isExplicitRealtime = realtimePattern.test(meta) || realtimePattern.test(text);
        const inChartBottomRight =
          r.left >= chartRight - 180 &&
          r.left <= chartRight + 20 &&
          r.top >= chartBottom - 180 &&
          r.top <= chartBottom + 10;
        const isChartSnapArrow = inChartBottomRight && arrowGlyphPattern.test(text);

        if (isExplicitRealtime || isChartSnapArrow) {
          const cx = Math.round(r.left + r.width / 2);
          const cy = Math.round(r.top + r.height / 2);
          dispatchRealClick(btn, cx, cy, 'selector');
          return true;
        }
      }
    } catch {
      // ignore realtime button lookup error
    }
    return false;
  }

  function requestExploreFrameCapture() {
    try {
      void chrome.runtime.sendMessage({ type: 'LOXUS_EXPLORE_FRAME' }).catch(() => {});
    } catch {
      // ignore transient frame error
    }
  }

  async function exploreBrokerChart(opts) {
    if (!isTopFrame) return { ok: false, detail: 'Somente no frame principal.' };
    if (exploringChart) return { ok: true, detail: 'Exploração já em andamento.' };

    exploringChart = true;
    exploreAbortFlag = false;
    const sweeps = Math.max(1, Math.min(3, Number(opts && opts.sweeps) || 2));
    const turbo = !(opts && opts.turbo === false);
    const ignoreUserMouse = !(opts && opts.ignoreUserMouse === false);
    const finalSettleMs = turbo ? 8 : 90;
    const zone = resolveChartDragZone(opts);
    if (hudEl) {
      const exploreBtn = hudEl.querySelector('#lx-hud-explore');
      if (exploreBtn) {
        exploreBtn.textContent = 'Parar';
        exploreBtn.style.background = '#BE123C';
        exploreBtn.style.borderColor = '#FB7185';
      }
    }

    // Independent virtual cursor: by default NEVER stops when the user moves/clicks their real mouse!
    // Only stops on explicit ESC key (or HUD "Parar" button).
    const onUserInterrupt = (ev) => {
      if (!ev || !ev.isTrusted) return;
      if (ev.type === 'keydown' && ev.key !== 'Escape') return;
      if (ignoreUserMouse && (ev.type === 'pointerdown' || ev.type === 'touchstart')) return;
      if (hudEl && ev.target && hudEl.contains(ev.target)) return;
      stopChartExploration(
        ev.type === 'keydown'
          ? 'Exploração pausada via ESC.'
          : 'Exploração pausada — você assumiu o controle.'
      );
    };
    if (!ignoreUserMouse) {
      window.addEventListener('pointerdown', onUserInterrupt, true);
      window.addEventListener('touchstart', onUserInterrupt, true);
    }
    window.addEventListener('keydown', onUserInterrupt, true);

    try {
      flashBannerToast(turbo ? '⚡ Leitura ultra rápida...' : '👀 Lendo gráfico atual...', '#38BDF8', 700);
      moveExploreCursor(zone.centerX, zone.centerY, false);
      requestExploreFrameCapture();
      await waitMs(turbo ? 4 : 50);

      // Keep peek comfortably inside safe canvas bounds so broker clamping can never eat part of the return
      const safeDist = Math.max(90, Math.min(300, zone.dragDistance));
      const startX = Math.max(zone.leftBound, zone.centerX - Math.round(safeDist * 0.45));
      const maxX = Math.min(zone.rightBound, startX + safeDist);
      const span = Math.max(90, maxX - startX);
      const peakOffsets = [];
      for (let s = 1; s <= sweeps; s++) {
        peakOffsets.push(Math.round(startX + (span * s) / sweeps));
      }

      // Single continuous press-drag-peek-return-release gesture (zero inertia, exact 0px return!)
      const ok = await performHoldAndReturnPeek(zone, startX, zone.centerY, peakOffsets, opts);
      if (!ok || exploreAbortFlag) {
        return { ok: true, aborted: true, detail: 'Interrompido pelo usuário.' };
      }

      // If user mapped a "Voltar ao Tempo Real (>>)" button or broker shows one, click it to guarantee lock on live candle
      const snappedByButton = clickReturnToRealtimeButton(zone, opts);

      await waitMs(finalSettleMs);
      requestExploreFrameCapture();
      flashBannerToast('⚡ Exploração concluída — de volta na vela recente!', '#10B981', 1600);
      return {
        ok: true,
        snappedToLiveButton: snappedByButton,
        detail: snappedByButton
          ? 'Exploração concluída e travado na vela recente pelo botão da corretora.'
          : 'Exploração concluída sem soltar o arraste — voltou pixel-por-pixel na vela recente.',
      };
    } finally {
      window.removeEventListener('pointerdown', onUserInterrupt, true);
      window.removeEventListener('touchstart', onUserInterrupt, true);
      window.removeEventListener('keydown', onUserInterrupt, true);
      exploringChart = false;
      hideExploreCursor();
      if (hudEl) {
        const exploreBtn = hudEl.querySelector('#lx-hud-explore');
        if (exploreBtn) {
          exploreBtn.textContent = 'Explorar';
          exploreBtn.style.background = '#0C4A6E';
          exploreBtn.style.borderColor = 'rgba(56,189,248,0.45)';
        }
      }
    }
  }

  async function waitForButtonTarget(selector, coords, fallbackCoords, minWaitMs, maxWaitMs) {
    if (minWaitMs > 0) {
      await waitMs(minWaitMs);
    }
    const effectiveCoords = coords || fallbackCoords;
    // Ultra-fast 0ms check right after tab click!
    const immediate = findTarget(selector, effectiveCoords);
    if (immediate) return immediate;

    const timeoutMs = Math.max(80, maxWaitMs);
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let poll = null;
      let observer = null;
      const finish = (hit) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (poll) clearInterval(poll);
        if (observer) {
          try { observer.disconnect(); } catch {}
        }
        resolve(hit || findTarget(selector, effectiveCoords));
      };
      const check = () => {
        if (done) return;
        const hit = findTarget(selector, effectiveCoords);
        if (hit) finish(hit);
      };
      try {
        if (typeof MutationObserver === 'function' && document.documentElement) {
          observer = new MutationObserver(check);
          observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        }
      } catch {
        // fallback to tight interval polling
      }
      poll = setInterval(check, 4);
      timer = setTimeout(() => finish(null), timeoutMs);
    });
  }

  const LOXUS_PROTECTED_IDS = new Set([
    'loxus-vision-floating-hud',
    'loxus-vision-hud-root',
    'loxus-vision-pick-banner',
    'loxus-vision-highlight-box',
    'loxus-vision-explore-cursor',
  ]);
  const closedPopupCooldown = new WeakMap();
  let autoClosePopupsEnabled = true;
  let storedProtectedSelectors = [];
  let popupScanTimer = null;

  function isInsideProtectedElement(el, protectedSelectors) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.id && LOXUS_PROTECTED_IDS.has(cur.id)) return true;
      cur = cur.parentElement;
    }
    const list = Array.isArray(protectedSelectors) ? protectedSelectors : storedProtectedSelectors;
    for (const sel of list) {
      if (!sel) continue;
      try {
        const mapped = document.querySelector(sel);
        if (mapped && (mapped === el || mapped.contains(el) || (el.contains && el.contains(mapped)))) {
          return true;
        }
      } catch {
        // ignore invalid user selector
      }
    }
    return false;
  }

  function isLikelyOverlayContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'HTML' || tag === 'BODY' || tag === 'MAIN') return false;
    if (el.id && LOXUS_PROTECTED_IDS.has(el.id)) return false;
    const role = String((el.getAttribute && el.getAttribute('role')) || '').toLowerCase();
    const ariaModal = String((el.getAttribute && el.getAttribute('aria-modal')) || '').toLowerCase();
    if (role === 'dialog' || role === 'alertdialog' || ariaModal === 'true') return true;
    const hint = (String(el.id || '') + ' ' + String(typeof el.className === 'string' ? el.className : '')).toLowerCase();
    const hasOverlayHint = /\\b(modal|popup|pop-up|overlay|dialog|drawer|promo|banner|announcement|cookie|backdrop|lightbox|interstitial|toast-promo)\\b/.test(hint);
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (!style) return hasOverlayHint;
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const pos = style.position;
    const zIndex = Number(style.zIndex);
    if (hasOverlayHint && (pos === 'fixed' || pos === 'absolute' || !Number.isNaN(zIndex))) {
      return true;
    }
    if ((pos === 'fixed' || pos === 'absolute') && Number.isFinite(zIndex) && zIndex >= 50) {
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (r && r.width >= 120 && r.height >= 70) return true;
    }
    return false;
  }

  function isPopupCloseButton(btn) {
    if (!btn || btn.nodeType !== 1) return false;
    if (!isElementVisible(btn)) return false;
    const r = btn.getBoundingClientRect();
    if (r.width < 10 || r.height < 10 || r.width > 64 || r.height > 64) return false;
    const attrText = [
      btn.getAttribute && btn.getAttribute('aria-label'),
      btn.getAttribute && btn.getAttribute('title'),
      btn.getAttribute && btn.getAttribute('data-testid'),
      btn.getAttribute && btn.getAttribute('data-qa'),
    ].filter(Boolean).join(' ').toLowerCase();
    if (/\\b(close|fechar|dismiss|cancelar|cerrar|skip|pular)\\b/.test(attrText)) {
      return true;
    }
    const label = String(btn.textContent || '').trim();
    if (/^(×|✕|✖|✗|╳|X|x|Fechar|Close|Dismiss|Cerrar)$/.test(label)) {
      return true;
    }
    return false;
  }

  function closeBlockingPopups(protectedSelectors) {
    if (!isTopFrame) return { ok: true, closedCount: 0, detail: 'Somente frame principal.' };
    if (pickingFor) return { ok: true, closedCount: 0, detail: 'Mapeamento em andamento.' };
    const now = Date.now();
    const candidates = Array.from(
      document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal"], [class*="popup"], [class*="pop-up"], [class*="overlay"], [class*="promo"], [class*="banner"], [class*="announcement"], [class*="cookie"], [class*="lightbox"], [class*="interstitial"], div, section, aside'
      )
    );
    const seen = new Set();
    let closedCount = 0;

    for (const box of candidates) {
      if (closedCount >= 4) break;
      if (!isLikelyOverlayContainer(box)) continue;
      if (isInsideProtectedElement(box, protectedSelectors)) continue;

      const btns = Array.from(
        box.querySelectorAll('button, a, [role="button"], span, div')
      );
      for (const btn of btns) {
        if (seen.has(btn)) continue;
        seen.add(btn);
        if (isInsideProtectedElement(btn, protectedSelectors)) continue;
        const lastClicked = closedPopupCooldown.get(btn) || 0;
        if (now - lastClicked < 600) continue;
        if (!isPopupCloseButton(btn)) continue;

        const r = btn.getBoundingClientRect();
        const cx = Math.round(r.left + r.width / 2);
        const cy = Math.round(r.top + r.height / 2);
        closedPopupCooldown.set(btn, now);
        dispatchRealClick(btn, cx, cy, 'selector');
        closedCount++;
        break;
      }
    }

    if (closedCount > 0) {
      flashBannerToast('✕ ' + closedCount + ' popup(s) fechado(s) automaticamente', '#38BDF8', 1500);
    }
    return {
      ok: true,
      closedCount,
      detail: closedCount > 0 ? closedCount + ' popup(s) fechado(s).' : 'Nenhum popup encontrado.',
    };
  }

  function schedulePopupScan() {
    if (!isTopFrame || !autoClosePopupsEnabled || pickingFor) return;
    if (popupScanTimer) return;
    popupScanTimer = setTimeout(() => {
      popupScanTimer = null;
      if (autoClosePopupsEnabled && !pickingFor) {
        closeBlockingPopups(storedProtectedSelectors);
      }
    }, 1200);
  }

  if (isTopFrame) {
    try {
      chrome.storage.local.get(
        ['autoClosePopups', 'callSelector', 'putSelector', 'callTabSelector', 'putTabSelector'],
        (cfg) => {
          autoClosePopupsEnabled = !(cfg && cfg.autoClosePopups === false);
          storedProtectedSelectors = [
            cfg && cfg.callSelector,
            cfg && cfg.putSelector,
            cfg && cfg.callTabSelector,
            cfg && cfg.putTabSelector,
          ].filter(Boolean);
          if (autoClosePopupsEnabled) schedulePopupScan();
        }
      );
      if (chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          if (changes.autoClosePopups) {
            autoClosePopupsEnabled = changes.autoClosePopups.newValue !== false;
          }
          if (changes.callSelector || changes.putSelector || changes.callTabSelector || changes.putTabSelector) {
            chrome.storage.local.get(['callSelector', 'putSelector', 'callTabSelector', 'putTabSelector'], (cfg) => {
              storedProtectedSelectors = [
                cfg && cfg.callSelector,
                cfg && cfg.putSelector,
                cfg && cfg.callTabSelector,
                cfg && cfg.putTabSelector,
              ].filter(Boolean);
            });
          }
        });
      }
      if (typeof MutationObserver === 'function' && document.documentElement) {
        const popupObserver = new MutationObserver(() => {
          if (autoClosePopupsEnabled) schedulePopupScan();
        });
        popupObserver.observe(document.documentElement, { childList: true, subtree: true });
      }
      setInterval(() => {
        if (autoClosePopupsEnabled && !pickingFor && document.visibilityState === 'visible') {
          closeBlockingPopups(storedProtectedSelectors);
        }
      }, 1500);
    } catch {
      // ignore popup watcher init errors
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pickingFor) {
      pickingFor = null;
      if (highlightEl) highlightEl.style.display = 'none';
      if (pickBannerEl) pickBannerEl.style.display = 'none';
    }
  }, true);

  document.addEventListener('mousemove', (e) => {
    if (!pickingFor) return;
    if (pickBannerEl && pickBannerEl.contains(e.target)) return;
    const cfg = PICK_LABELS[pickingFor] || PICK_LABELS.CALL;
    const el = resolveInteractiveElement(e.target);
    if (!el || !el.getBoundingClientRect) return;
    const box = ensureHighlightBox();
    box.style.borderColor = cfg.color;
    box.style.display = 'block';

    if (isOversizedOrCanvasElement(el)) {
      // Canvas / full-screen broker (e.g. IQ Option): show crisp circular crosshair on the cursor!
      const size = 34;
      box.style.borderRadius = '9999px';
      box.style.borderWidth = '3px';
      box.style.background = 'radial-gradient(circle, ' + cfg.color + ' 0 3px, rgba(8,11,20,0.2) 4px 100%)';
      box.style.boxShadow = '0 0 12px ' + cfg.color;
      box.style.left = Math.round(e.clientX - size / 2) + 'px';
      box.style.top = Math.round(e.clientY - size / 2) + 'px';
      box.style.width = size + 'px';
      box.style.height = size + 'px';
      return;
    }

    const r = el.getBoundingClientRect();
    box.style.borderRadius = '6px';
    box.style.borderWidth = '2px';
    box.style.background = 'rgba(56, 189, 248, 0.15)';
    box.style.boxShadow = 'none';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
  }, true);

  document.addEventListener('click', (e) => {
    if (!pickingFor) return;
    if (pickBannerEl && pickBannerEl.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const mode = pickingFor;
    const cfg = PICK_LABELS[mode] || PICK_LABELS.CALL;
    pickingFor = null;
    if (highlightEl) highlightEl.style.display = 'none';

    const resolvedEl = resolveInteractiveElement(e.target);
    const isSurface = isOversizedOrCanvasElement(resolvedEl);
    const selector = isSurface ? '' : buildUniqueSelector(resolvedEl);
    const targetRect =
      resolvedEl && resolvedEl.getBoundingClientRect ? resolvedEl.getBoundingClientRect() : null;
    const xPct = Number((e.clientX / Math.max(1, window.innerWidth)).toFixed(4));
    const yPct = Number((e.clientY / Math.max(1, window.innerHeight)).toFixed(4));
    const coords = {
      xPct,
      yPct,
      ...(targetRect && targetRect.width > 0 && targetRect.height > 0
        ? {
            relX: Number(Math.max(0, Math.min(1, (e.clientX - targetRect.left) / targetRect.width)).toFixed(4)),
            relY: Number(Math.max(0, Math.min(1, (e.clientY - targetRect.top) / targetRect.height)).toFixed(4)),
            canvasOnly: isSurface,
            tagName: String(resolvedEl.tagName || '').toUpperCase(),
            surfaceSelector:
              isSurface && String(resolvedEl.tagName || '').toUpperCase() === 'CANVAS'
                ? buildSurfaceSelector(resolvedEl)
                : '',
          }
        : {}),
    };

    chrome.storage.local.set({
      [cfg.selKey]: selector,
      [cfg.coordKey]: coords,
    });
    flashRing(e.clientX, e.clientY, cfg.color);

    const pointTag = isSurface
      ? ' (ponto exato ' + Math.round(xPct * 100) + '%, ' + Math.round(yPct * 100) + '%)'
      : '';
    if (cfg.isTab) {
      const btnName = mode === 'CALL_TAB' ? 'CALL' : 'PUT';
      flashBannerToast(
        '✅ ' + cfg.label + ' salva' + pointTag + '! Agora abra essa aba e use Mapear ' + btnName + '.',
        cfg.color,
        4500
      );
    } else {
      flashBannerToast('✅ ' + cfg.label + ' salvo' + pointTag + '!', cfg.color, 3500);
    }
  }, true);

  function detectPlatformFromHost() {
    const h = String(location.hostname || '').toLowerCase();
    if (/stockity/.test(h)) return 'stockity_screen';
    if (/quotex|iqoption|exnova|pocketoption|binomo|olymptrade/.test(h)) return 'quotex_iq_screen';
    if (/tradingview/.test(h)) return 'tradingview_screen';
    if (/exness|metatrader|mql5/.test(h)) return 'exness_mt_screen';
    if (/puma/.test(h)) return 'puma_screen';
    if (/deriv/.test(h)) return 'deriv_feed';
    return 'universal_screen';
  }

  function parseTimeframeText(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s || s.length > 24) return null;
    if (/^(m1|1m|1\\s*min|1\\s*minuto|1\\s*minute|60\\s*s|60\\s*seg)$/.test(s)) return '1m';
    if (/^(m5|5m|5\\s*min|5\\s*minutos|5\\s*minutes|300\\s*s|300\\s*seg)$/.test(s)) return '5m';
    if (/^(m15|15m|15\\s*min|15\\s*minutos|15\\s*minutes|900\\s*s|900\\s*seg)$/.test(s)) return '15m';
    return null;
  }

  function parseAssetText(raw) {
    const s = String(raw || '').trim().replace(/\\s+/g, ' ');
    if (!s || s.length < 3 || s.length > 48) return null;
    const u = s.toUpperCase();
    // Exclude UI labels that look like words
    if (/^(CALL|PUT|BUY|SELL|COMPRAR|VENDER|ACIMA|ABAIXO|HIGH|LOW|SALDO|BALANCE|DEPOSIT|DEPOSITAR|DEMO|REAL|LOGIN|ENTRAR|TEMPO|TIME|VALOR|AMOUNT|PAYOUT|LUCRO|PROFIT)$/.test(u)) {
      return null;
    }
    // 1. Explicit OTC or broker composite index
    const otcMatch = u.match(/\\b([A-Z]{3}\\s*[/\\-]?\\s*[A-Z]{3})(?:\\s*\\(OTC\\)|\\s*-\\s*OTC|\\s+OTC\\b)/);
    if (otcMatch) return otcMatch[1].replace(/\\s+/g, ' ').trim() + ' (OTC)';
    const compMatch = u.match(/\\b(CRYPTO\\s*IDX|ASIA\\s*COMPOSITE(?:\\s*INDEX)?|EURO\\s*COMPOSITE(?:\\s*INDEX)?|COMMODITY\\s*COMPOSITE(?:\\s*INDEX)?|LATAM\\s*INDEX)\\b/);
    if (compMatch) return compMatch[1].trim();
    // 2. Deriv synthetics
    const vol1s = u.match(/VOLATILITY\\s*(10|25|50|75|100)\\s*\\(\\s*1S\\s*\\)/);
    if (vol1s) return '1HZ' + vol1s[1] + 'V';
    const vol = u.match(/VOLATILITY\\s*(10|25|50|75|100)\\b/);
    if (vol) return 'R_' + vol[1];
    const synth = u.match(/\\b(R_10|R_25|R_50|R_75|R_100|1HZ10V|1HZ25V|1HZ50V|1HZ75V|1HZ100V|BOOM\\s*1000|BOOM\\s*500|CRASH\\s*1000|CRASH\\s*500|STEP\\s*INDEX)\\b/);
    if (synth) return synth[1].replace(/\\s+/g, ' ').trim();
    // 3. Forex / Crypto / Metals pairs (EUR/USD, BTC/USDT, XAU/USD, USD-BRL, EURUSD)
    const pair = u.match(/\\b(EUR|USD|GBP|JPY|AUD|CAD|CHF|NZD|BRL|MXN|TRY|ZAR|XAU|XAG|XTI|XBR|BTC|ETH|SOL|XRP|BNB|ADA|DOGE|AVAX|LINK|LTC|DOT|MATIC|SHIB|PEPE|TRX|TON|SUI|NEAR|UNI|ARB|OP|BCH|ETC|XLM)\\s*[/\\-]?\\s*(USD|USDT|USDC|EUR|GBP|JPY|AUD|CAD|CHF|NZD|BRL|BTC)\\b/);
    if (pair && pair[1] !== pair[2]) {
      const baseAsset = pair[1] + '/' + pair[2];
      return /\\bOTC\\b/.test(u) ? baseAsset + ' (OTC)' : baseAsset;
    }
    // 4. Global indices, commodities & major stocks
    const known = u.match(/\\b(US30|NAS100|US100|NDX|NASDAQ|SPX500|SP500|US500|GER40|GER30|DE40|DAX|UK100|FTSE|FRA40|CAC40|JP225|NIKKEI|HK50|IBOV|BVSP|GOLD|OURO|SILVER|PRATA|USOIL|UKOIL|WTI|BRENT|NATGAS|COPPER|AAPL|MSFT|GOOGL|AMZN|TSLA|NVDA|META|NFLX|AMD|PETR4|VALE3|ITUB4|BBDC4|ABEV3|SPY|QQQ)\\b/);
    if (known) return /\\bOTC\\b/.test(u) ? known[1] + ' (OTC)' : known[1];
    return null;
  }

  function detectBrokerMarketContext() {
    let asset = null;
    let timeframe = null;

    // A) URL query parameters (fast & exact on TradingView, Deriv, Binance, Bybit, Exness)
    try {
      const params = new URLSearchParams(location.search || '');
      const urlSymbol = params.get('symbol') || params.get('pair') || params.get('asset') || params.get('ticker') || params.get('instrument');
      if (urlSymbol) asset = parseAssetText(decodeURIComponent(urlSymbol));
      const urlTf = params.get('interval') || params.get('timeframe') || params.get('tf') || params.get('resolution');
      if (urlTf) {
        const cleanTf = String(urlTf).toLowerCase();
        if (cleanTf === '1' || cleanTf === '1m' || cleanTf === 'm1' || cleanTf === '60') timeframe = '1m';
        else if (cleanTf === '5' || cleanTf === '5m' || cleanTf === 'm5' || cleanTf === '300') timeframe = '5m';
        else if (cleanTf === '15' || cleanTf === '15m' || cleanTf === 'm15' || cleanTf === '900') timeframe = '15m';
      }
    } catch {
      // ignore URL parse error
    }

    // B) Active DOM badges / attributes / toolbar buttons (top area first)
    const activeTfSelectors = [
      'button[aria-pressed="true"]',
      'button[aria-selected="true"]',
      '[role="tab"][aria-selected="true"]',
      '[data-active="true"]',
      '.active',
      '.selected',
      '.is-active',
    ];
    if (!timeframe) {
      for (const sel of activeTfSelectors) {
        const els = document.querySelectorAll(sel);
        for (let i = 0; i < Math.min(els.length, 40); i++) {
          const el = els[i];
          if (!el || !el.textContent) continue;
          const parsed = parseTimeframeText(el.textContent);
          if (parsed) {
            timeframe = parsed;
            break;
          }
        }
        if (timeframe) break;
      }
    }

    if (!asset) {
      const attrEls = document.querySelectorAll('[data-symbol], [data-asset], [data-pair], [data-testid*="asset" i], [data-testid*="symbol" i], [class*="asset-name" i], [class*="symbol" i], [class*="pair" i]');
      for (let i = 0; i < Math.min(attrEls.length, 30); i++) {
        const el = attrEls[i];
        const candidate =
          el.getAttribute('data-symbol') ||
          el.getAttribute('data-asset') ||
          el.getAttribute('data-pair') ||
          el.textContent;
        const parsed = parseAssetText(candidate);
        if (parsed) {
          asset = parsed;
          break;
        }
      }
    }

    // C) Page title fallback
    if (!asset && document.title) asset = parseAssetText(document.title);
    if (!timeframe && document.title) {
      const titleTf = String(document.title).match(/\\b(M1|M5|M15|1m|5m|15m)\\b/);
      if (titleTf) timeframe = parseTimeframeText(titleTf[1]);
    }

    // D) Visible compact header text scan for M1/M5/M15 buttons if still missing
    if (!timeframe) {
      const btns = document.querySelectorAll('button, [role="button"], span');
      for (let i = 0; i < Math.min(btns.length, 120); i++) {
        const el = btns[i];
        if (!el || !el.textContent) continue;
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!rect || rect.width === 0 || rect.height === 0 || rect.top > window.innerHeight * 0.92) continue;
        const parsed = parseTimeframeText(el.textContent);
        if (parsed) {
          timeframe = parsed;
          break;
        }
      }
    }

    return {
      ok: true,
      asset: asset || '',
      timeframe: timeframe || '',
      platform: detectPlatformFromHost(),
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'LOXUS_DETECT_CONTEXT' && isTopFrame) {
      sendResponse(detectBrokerMarketContext());
      return true;
    }

    if (msg && msg.type === 'LOXUS_VISION_HUD_UPDATE' && isTopFrame) {
      renderHud(msg.captureActive, msg.signalData);
      sendResponse({ ok: true });
      return true;
    }

    if (msg && msg.type === 'LOXUS_PICK_BUTTON') {
      const raw = String(msg.direction || 'CALL').toUpperCase();
      pickingFor = PICK_LABELS[raw] ? raw : 'CALL';
      const cfg = PICK_LABELS[pickingFor];
      showPickBanner(
        'Toque agora em: ' + cfg.label + ' na corretora',
        cfg.color,
        true
      );
      sendResponse({ ok: true });
      return true;
    }

    if (msg && msg.type === 'LOXUS_EXPLORE_CHART' && isTopFrame) {
      void exploreBrokerChart({
        chartAreaSelector: msg.chartAreaSelector || '',
        chartAreaCoords: msg.chartAreaCoords || null,
        liveBtnSelector: msg.liveBtnSelector || '',
        liveBtnCoords: msg.liveBtnCoords || null,
        sweeps: msg.sweeps || 2,
        turbo: msg.turbo !== false,
        ignoreUserMouse: msg.ignoreUserMouse !== false,
      }).then((res) => sendResponse(res));
      return true;
    }

    if (msg && msg.type === 'LOXUS_CLOSE_POPUPS' && isTopFrame) {
      const res = closeBlockingPopups(msg.protectedSelectors || storedProtectedSelectors);
      sendResponse(res);
      return true;
    }

    if (msg && msg.type === 'LOXUS_STOP_EXPLORE' && isTopFrame) {
      stopChartExploration('Exploração parada.');
      sendResponse({ ok: true });
      return true;
    }

    if (msg && msg.type === 'LOXUS_EXECUTE_CLICK') {
      const cmd = msg.command || {};
      const isCall = cmd.direction === 'CALL';
      const tabSelector = isCall ? (msg.overrideCallTabSelector || '') : (msg.overridePutTabSelector || '');
      const tabCoords = isCall ? (msg.callTabCoords || null) : (msg.putTabCoords || null);
      const btnSelector = isCall
        ? (msg.overrideCallSelector || cmd.callSelector || '')
        : (msg.overridePutSelector || cmd.putSelector || '');
      const btnCoords = isCall ? (msg.callCoords || null) : (msg.putCoords || null);
      const fallbackCmdCoords = {
        xPct: isCall ? cmd.callClickX : cmd.putClickX,
        yPct: isCall ? cmd.callClickY : cmd.putClickY,
      };
      const stepDelayMs = Number.isFinite(Number(msg.stepDelayMs))
        ? Math.max(0, Math.min(3000, Number(msg.stepDelayMs)))
        : 0;
      const clickProtected = Array.isArray(msg.protectedSelectors)
        ? msg.protectedSelectors
        : storedProtectedSelectors;
      const shouldAutoClose = msg.autoClosePopups !== false;

      const hasTabStep = Boolean(tabSelector || (tabCoords && typeof tabCoords.xPct === 'number'));

      (async () => {
        if (shouldAutoClose && isTopFrame) {
          const checkHit = hasTabStep
            ? findTarget(tabSelector, tabCoords)
            : findTarget(btnSelector, btnCoords || fallbackCmdCoords);
          if (checkHit && typeof document.elementFromPoint === 'function') {
            const topEl = document.elementFromPoint(checkHit.cx, checkHit.cy);
            let cur = topEl;
            let covered = false;
            while (cur && cur.nodeType === 1) {
              if (isLikelyOverlayContainer(cur) && !isInsideProtectedElement(cur, clickProtected)) {
                covered = true;
                break;
              }
              cur = cur.parentElement;
            }
            if (covered) {
              closeBlockingPopups(clickProtected);
            }
          }
        }
        if (hasTabStep) {
          const tabHit = findTarget(tabSelector, tabCoords);
          if (!tabHit) {
            if (isTopFrame) {
              sendResponse({
                ok: false,
                detail: 'Aba ' + cmd.direction + ' mapeada não encontrada na tela.',
              });
            }
            return;
          }
          // Step 1: dispatch tab click FIRST (0ms before visual cursor glide / ring repaint)
          dispatchRealClick(tabHit.target, tabHit.cx, tabHit.cy, tabHit.via);
          setTimeout(() => {
            showVirtualClickCursor(tabHit.cx, tabHit.cy, isCall ? '#0EA5E9' : '#F59E0B');
            flashRing(tabHit.cx, tabHit.cy, isCall ? '#0EA5E9' : '#F59E0B');
          }, 0);

          // Step 2: check IMMEDIATELY (0ms default) and click the final CALL/PUT button the instant it exists
          const btnHit =
            stepDelayMs === 0
              ? (findTarget(btnSelector, btnCoords || fallbackCmdCoords) ||
                  (await waitForButtonTarget(btnSelector, btnCoords, fallbackCmdCoords, 0, 1200)))
              : await waitForButtonTarget(btnSelector, btnCoords, fallbackCmdCoords, stepDelayMs, 1200);
          if (!btnHit) {
            sendResponse({
              ok: false,
              detail: 'Aba ' + cmd.direction + ' aberta, mas o botão ' + cmd.direction + ' não apareceu.',
            });
            return;
          }
          dispatchRealClick(btnHit.target, btnHit.cx, btnHit.cy, btnHit.via);
          setTimeout(() => {
            showVirtualClickCursor(btnHit.cx, btnHit.cy, isCall ? '#10B981' : '#EF4444');
            flashRing(btnHit.cx, btnHit.cy, isCall ? '#10B981' : '#EF4444');
          }, 0);
          sendResponse({
            ok: true,
            detail:
              (cmd.isTest ? '[TESTE] ' : '') +
              'Aba ' +
              cmd.direction +
              ' → Botão ' +
              cmd.direction +
              ' clicados (' +
              Math.round(btnHit.cx) +
              'x' +
              Math.round(btnHit.cy) +
              ').',
          });
          return;
        }

        // Single-step direct button click (0ms before visual cursor glide / ring repaint)
        const directHit = findTarget(btnSelector, btnCoords || fallbackCmdCoords);
        if (!directHit) {
          if (isTopFrame) {
            sendResponse({
              ok: false,
              detail: 'Nenhum elemento clicável encontrado para ' + cmd.direction + '.',
            });
          }
          return;
        }
        dispatchRealClick(directHit.target, directHit.cx, directHit.cy, directHit.via);
        setTimeout(() => {
          showVirtualClickCursor(directHit.cx, directHit.cy, isCall ? '#10B981' : '#EF4444');
          flashRing(directHit.cx, directHit.cy, isCall ? '#10B981' : '#EF4444');
        }, 0);
        sendResponse({
          ok: true,
          detail:
            (cmd.isTest ? '[TESTE] ' : '') +
            'Clique ' +
            cmd.direction +
            ' disparado em ' +
            Math.round(directHit.cx) +
            'x' +
            Math.round(directHit.cy) +
            ' (' +
            directHit.via +
            ').',
        });
      })().catch(() => {
        if (isTopFrame) {
          sendResponse({ ok: false, detail: 'Erro ao executar sequência de cliques na aba.' });
        }
      });

      return true;
    }
    return false;
  });
})();
`;

  const popupHtml = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>LOXUS VISION · Leitor & Ponte</title>
  <style>
    body { width: 336px; max-width: 100vw; margin: 0; padding: 14px; font-family: Inter, system-ui, sans-serif; background: #080B14; color: #F1F5F9; font-size: 12px; box-sizing: border-box; }
    h1 { margin: 0 0 8px; font-size: 14px; color: #38BDF8; }
    .section { margin-top: 10px; padding: 9px; border-radius: 10px; background: #0C1220; border: 1px solid #1E293B; }
    .section-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #94A3B8; margin-bottom: 6px; }
    .hint { font-size: 10px; color: #64748B; margin-bottom: 6px; line-height: 1.35; }
    label { display: flex; justify-content: space-between; align-items: center; margin-top: 7px; color: #94A3B8; font-size: 11px; gap: 6px; }
    .input-row { display: flex; gap: 4px; margin-top: 3px; }
    input { flex: 1; width: 100%; box-sizing: border-box; padding: 7px 8px; border-radius: 8px; border: 1px solid #334155; background: #080B14; color: #FFF; font-size: 11px; }
    .row { display: flex; gap: 6px; margin-top: 8px; }
    button { flex: 1; min-height: 36px; padding: 7px 8px; border: 0; border-radius: 8px; font-weight: 700; font-size: 11px; cursor: pointer; color: #FFF; }
    .btn-clear { flex: 0 0 32px; min-height: 30px; padding: 0; background: #1E293B; border: 1px solid #334155; color: #94A3B8; font-size: 13px; border-radius: 8px; }
    .btn-emerald { background: #059669; }
    .btn-amber { background: #D97706; }
    .btn-sky { background: #0284C7; }
    .btn-blue { background: #2563EB; }
    .btn-red { background: #E11D48; }
    .btn-dark { background: #1E293B; border: 1px solid #334155; }
    .badge { font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 4px; background: #1E293B; color: #94A3B8; }
    .badge-ok { background: rgba(16,185,129,0.2); color: #34D399; }
    #status { margin-top: 10px; color: #34D399; font-size: 11px; min-height: 16px; line-height: 1.4; }
  </style>
</head>
<body>
  <h1>LOXUS VISION · Leitor &amp; Ponte v2.1.7</h1>
  <div class="row" style="margin-top:4px;margin-bottom:6px;">
    <button id="openAgentPanel" class="btn-sky" type="button">Abrir Chat Agente LOXUS (Lateral)</button>
  </div>
  <div class="row" style="margin-top:4px;">
    <button id="startReadBtn" class="btn-emerald" type="button">Ler Esta Aba Agora</button>
    <button id="pauseReadBtn" class="btn-amber" type="button">Pausar</button>
  </div>

  <div class="section">
    <div class="section-title">1. Mapear Abas Separadas (Opcional)</div>
    <div class="hint">Se a corretora tiver uma aba CALL e uma aba PUT separadas, mapeie as abas abaixo. A extensão clica na aba primeiro e depois no botão!</div>
    <div class="row" style="margin-top:4px;">
      <button id="pickCallTab" class="btn-sky" type="button">Mapear Aba CALL</button>
      <button id="pickPutTab" class="btn-amber" type="button">Mapear Aba PUT</button>
    </div>
    <label>
      <span>Seletor Aba CALL</span>
      <span id="badgeCallTab" class="badge">Opcional</span>
    </label>
    <div class="input-row">
      <input id="callTabSelector" type="text" placeholder="Ex.: aba Alta/CALL (vazio = direto)" />
      <button id="clearCallTab" class="btn-clear" type="button" title="Limpar Aba CALL">×</button>
    </div>
    <label>
      <span>Seletor Aba PUT</span>
      <span id="badgePutTab" class="badge">Opcional</span>
    </label>
    <div class="input-row">
      <input id="putTabSelector" type="text" placeholder="Ex.: aba Baixa/PUT (vazio = direto)" />
      <button id="clearPutTab" class="btn-clear" type="button" title="Limpar Aba PUT">×</button>
    </div>
    <label>
      <span>Atraso Aba → Botão (ms · 0 = instantâneo)</span>
    </label>
    <div class="input-row">
      <input id="stepDelayMs" type="number" min="0" max="3000" step="10" value="0" />
    </div>
  </div>

  <div class="section">
    <div class="section-title">2. Mapear Botões CALL &amp; PUT</div>
    <div class="row" style="margin-top:4px;">
      <button id="pickCall" class="btn-emerald" type="button">Mapear CALL</button>
      <button id="pickPut" class="btn-red" type="button">Mapear PUT</button>
    </div>
    <label>
      <span>Seletor Botão CALL</span>
      <span id="badgeCall" class="badge">Pendente</span>
    </label>
    <div class="input-row">
      <input id="callSelector" type="text" placeholder="Use Mapear CALL na corretora" />
      <button id="clearCall" class="btn-clear" type="button" title="Limpar Botão CALL">×</button>
    </div>
    <label>
      <span>Seletor Botão PUT</span>
      <span id="badgePut" class="badge">Pendente</span>
    </label>
    <div class="input-row">
      <input id="putSelector" type="text" placeholder="Use Mapear PUT na corretora" />
      <button id="clearPut" class="btn-clear" type="button" title="Limpar Botão PUT">×</button>
    </div>
  </div>

  <div class="section">
    <div class="section-title">3. Acompanhar &amp; Explorar Gráfico</div>
    <div class="hint">Explora rápido ANTES de analisar (nunca atrasa o clique de entrada CALL/PUT). Continua operando mesmo se você mexer no mouse e fecha popups/anúncios com 'X'.</div>
    <div class="row" style="margin-top:4px;">
      <button id="exploreNowBtn" class="btn-sky" type="button">Explorar Gráfico Agora</button>
    </div>
    <div class="row" style="margin-top:6px;">
      <button id="pickChartArea" class="btn-dark" type="button">Mapear Área do Gráfico</button>
      <button id="clearChartArea" class="btn-clear" type="button" title="Limpar Área do Gráfico">×</button>
    </div>
    <div class="row" style="margin-top:6px;">
      <button id="pickLiveBtn" class="btn-dark" type="button">Mapear Botão Tempo Real (&raquo;)</button>
      <button id="clearLiveBtn" class="btn-clear" type="button" title="Limpar Botão Tempo Real">×</button>
    </div>
    <label style="margin-top:8px;">
      <span style="display:flex;align-items:center;gap:6px;">
        <input id="ignoreUserMouse" type="checkbox" checked style="width:auto;flex:0 0 auto;" />
        <span>Não parar se eu mexer no mouse</span>
      </span>
      <span class="badge badge-ok">Contínuo</span>
    </label>
    <label style="margin-top:6px;">
      <span style="display:flex;align-items:center;gap:6px;">
        <input id="autoClosePopups" type="checkbox" checked style="width:auto;flex:0 0 auto;" />
        <span>Fechar popups/anúncios com 'X' automaticamente</span>
      </span>
      <span class="badge badge-ok">Auto X</span>
    </label>
    <label style="margin-top:6px;">
      <span style="display:flex;align-items:center;gap:6px;">
        <input id="autoExploreEnabled" type="checkbox" checked style="width:auto;flex:0 0 auto;" />
        <span>Explorar rápido antes de analisar (contínuo)</span>
      </span>
      <span id="badgeChartArea" class="badge">Auto</span>
    </label>
    <label style="margin-top:6px;">
      <span style="display:flex;align-items:center;gap:6px;">
        <input id="preTradeExploreEnabled" type="checkbox" style="width:auto;flex:0 0 auto;" />
        <span>Explorar antes do clique (opcional — pode atrasar entrada)</span>
      </span>
      <span class="badge">Opcional</span>
    </label>
    <label>
      <span>Intervalo Auto-Explorar antes de analisar (seg)</span>
    </label>
    <div class="input-row">
      <input id="autoExploreIntervalSec" type="number" min="0" max="300" step="1" value="15" />
    </div>
  </div>

  <div class="section">
    <div class="section-title">Conexão LOXUS</div>
    <label style="margin-top:2px;"><span>URL do Servidor LOXUS</span></label>
    <div class="input-row">
      <input id="serverUrl" type="text" />
    </div>
    <label><span>Token da Ponte Local</span></label>
    <div class="input-row">
      <input id="bridgeToken" type="text" />
    </div>
  </div>

  <div class="row">
    <button id="pinTab" class="btn-dark" type="button">Fixar Aba Atual</button>
    <button id="saveBtn" class="btn-blue" type="button">Salvar</button>
  </div>
  <div id="status"></div>
  <script src="popup.js"></script>
</body>
</html>
`;

  const popupJs = `const DEFAULT_SERVER = ${JSON.stringify(cleanServerUrl)};
const DEFAULT_TOKEN = ${JSON.stringify(params.bridgeToken)};

function setBadge(id, hasValue, emptyLabel) {
  const el = document.getElementById(id);
  if (!el) return;
  if (hasValue) {
    el.textContent = 'OK';
    el.className = 'badge badge-ok';
  } else {
    el.textContent = emptyLabel;
    el.className = 'badge';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const s = await chrome.storage.local.get([
    'serverUrl',
    'bridgeToken',
    'callSelector',
    'putSelector',
    'callTabSelector',
    'putTabSelector',
    'callCoords',
    'putCoords',
    'callTabCoords',
    'putTabCoords',
    'chartAreaSelector',
    'chartAreaCoords',
    'liveBtnSelector',
    'liveBtnCoords',
    'autoExploreEnabled',
    'autoExploreIntervalSec',
    'preTradeExploreEnabled',
    'autoClosePopups',
    'ignoreUserMouse',
    'stepDelayMs',
    'v18UltraClickMigrated',
    'v20ZeroEntryDelayMigrated',
  ]);

  document.getElementById('serverUrl').value = s.serverUrl || DEFAULT_SERVER;
  document.getElementById('bridgeToken').value = s.bridgeToken || DEFAULT_TOKEN;
  document.getElementById('callSelector').value = s.callSelector || '';
  document.getElementById('putSelector').value = s.putSelector || '';
  document.getElementById('callTabSelector').value = s.callTabSelector || '';
  document.getElementById('putTabSelector').value = s.putTabSelector || '';
  document.getElementById('stepDelayMs').value = String(
    s.v18UltraClickMigrated && Number.isFinite(Number(s.stepDelayMs)) ? Number(s.stepDelayMs) : 0
  );
  const migratedV20 = Boolean(s.v20ZeroEntryDelayMigrated);
  document.getElementById('ignoreUserMouse').checked = s.ignoreUserMouse !== false;
  document.getElementById('autoClosePopups').checked = migratedV20 ? s.autoClosePopups !== false : true;
  document.getElementById('preTradeExploreEnabled').checked = migratedV20 ? Boolean(s.preTradeExploreEnabled) : false;
  document.getElementById('autoExploreEnabled').checked = migratedV20 ? s.autoExploreEnabled !== false : true;
  document.getElementById('autoExploreIntervalSec').value = String(
    migratedV20 && Number.isFinite(Number(s.autoExploreIntervalSec)) ? Math.max(0, Number(s.autoExploreIntervalSec)) : 15
  );

  const storedCoords = {
    callTabCoords: s.callTabCoords || null,
    putTabCoords: s.putTabCoords || null,
    callCoords: s.callCoords || null,
    putCoords: s.putCoords || null,
    chartAreaCoords: s.chartAreaCoords || null,
    liveBtnCoords: s.liveBtnCoords || null,
  };

  const applyCoordPlaceholder = (inputId, coord, defaultPlaceholder) => {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    if (!inp.value.trim() && coord && typeof coord.xPct === 'number' && typeof coord.yPct === 'number') {
      inp.placeholder =
        'Ponto exato (' + Math.round(coord.xPct * 100) + '%, ' + Math.round(coord.yPct * 100) + '%) — Canvas';
    } else {
      inp.placeholder = defaultPlaceholder;
    }
  };

  const refreshBadges = () => {
    const callTabVal = document.getElementById('callTabSelector').value.trim();
    const putTabVal = document.getElementById('putTabSelector').value.trim();
    const callVal = document.getElementById('callSelector').value.trim();
    const putVal = document.getElementById('putSelector').value.trim();
    setBadge('badgeCallTab', Boolean(callTabVal || storedCoords.callTabCoords), 'Opcional');
    setBadge('badgePutTab', Boolean(putTabVal || storedCoords.putTabCoords), 'Opcional');
    setBadge('badgeCall', Boolean(callVal || storedCoords.callCoords), 'Pendente');
    setBadge('badgePut', Boolean(putVal || storedCoords.putCoords), 'Pendente');
    setBadge('badgeChartArea', Boolean(storedCoords.chartAreaCoords), 'Auto');
    applyCoordPlaceholder('callTabSelector', storedCoords.callTabCoords, 'Ex.: aba Alta/CALL (vazio = direto)');
    applyCoordPlaceholder('putTabSelector', storedCoords.putTabCoords, 'Ex.: aba Baixa/PUT (vazio = direto)');
    applyCoordPlaceholder('callSelector', storedCoords.callCoords, 'Use Mapear CALL na corretora');
    applyCoordPlaceholder('putSelector', storedCoords.putCoords, 'Use Mapear PUT na corretora');
  };
  refreshBadges();

  const setStatus = (msg) => {
    document.getElementById('status').textContent = msg;
  };

  const persistCurrentInputs = async () => {
    const rawDelay = Number(document.getElementById('stepDelayMs').value);
    const stepDelayMs = Number.isFinite(rawDelay)
      ? Math.max(0, Math.min(3000, Math.round(rawDelay)))
      : 0;
    const rawExploreSec = Number(document.getElementById('autoExploreIntervalSec').value);
    const autoExploreIntervalSec = Number.isFinite(rawExploreSec)
      ? Math.max(0, Math.min(300, Math.round(rawExploreSec)))
      : 15;
    await chrome.storage.local.set({
      serverUrl: document.getElementById('serverUrl').value.trim() || DEFAULT_SERVER,
      bridgeToken: document.getElementById('bridgeToken').value.trim() || DEFAULT_TOKEN,
      callSelector: document.getElementById('callSelector').value.trim(),
      putSelector: document.getElementById('putSelector').value.trim(),
      callTabSelector: document.getElementById('callTabSelector').value.trim(),
      putTabSelector: document.getElementById('putTabSelector').value.trim(),
      ignoreUserMouse: document.getElementById('ignoreUserMouse').checked,
      autoClosePopups: document.getElementById('autoClosePopups').checked,
      preTradeExploreEnabled: document.getElementById('preTradeExploreEnabled').checked,
      autoExploreEnabled: document.getElementById('autoExploreEnabled').checked,
      autoExploreIntervalSec,
      stepDelayMs,
      v18UltraClickMigrated: true,
      v20ZeroEntryDelayMigrated: true,
      bridgeEnabled: true,
      hudHidden: false,
    });
    refreshBadges();
  };

  const bindClear = (btnId, selInputId, selKey, coordKey, label) => {
    document.getElementById(btnId).addEventListener('click', async () => {
      document.getElementById(selInputId).value = '';
      storedCoords[coordKey] = null;
      await chrome.storage.local.set({ [selKey]: '', [coordKey]: null });
      refreshBadges();
      setStatus(label + ' removido.');
    });
  };
  bindClear('clearCallTab', 'callTabSelector', 'callTabSelector', 'callTabCoords', 'Mapeamento da Aba CALL');
  bindClear('clearPutTab', 'putTabSelector', 'putTabSelector', 'putTabCoords', 'Mapeamento da Aba PUT');
  bindClear('clearCall', 'callSelector', 'callSelector', 'callCoords', 'Mapeamento do Botão CALL');
  bindClear('clearPut', 'putSelector', 'putSelector', 'putCoords', 'Mapeamento do Botão PUT');

  document.getElementById('saveBtn').addEventListener('click', async () => {
    await persistCurrentInputs();
    setStatus('Configuração salva e ponte ativada.');
  });

  document.getElementById('startReadBtn').addEventListener('click', async () => {
    await persistCurrentInputs();
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) {
      await chrome.storage.local.set({ targetTabId: tab.id });
    }
    const res = await chrome.runtime.sendMessage({
      type: 'LOXUS_TOGGLE_CAPTURE',
      action: 'start',
      tabId: tab && tab.id ? tab.id : undefined,
    });
    if (res && res.ok) {
      setStatus('Leitura contínua iniciada nesta aba!');
      setTimeout(() => window.close(), 350);
    } else {
      setStatus('Ponte iniciada — volte ao LOXUS VISION ou recarregue a aba.');
    }
  });

  document.getElementById('pauseReadBtn').addEventListener('click', async () => {
    await persistCurrentInputs();
    await chrome.runtime.sendMessage({ type: 'LOXUS_TOGGLE_CAPTURE', action: 'pause' });
    setStatus('Leitura pausada.');
  });

  document.getElementById('pinTab').addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) {
      await chrome.storage.local.set({ targetTabId: tab.id });
      setStatus('Aba da corretora fixada com sucesso.');
    }
  });

  const startPick = async (dir, humanLabel) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      setStatus('Abra a aba da corretora primeiro.');
      return;
    }
    await persistCurrentInputs();
    await chrome.storage.local.set({ targetTabId: tab.id });
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'LOXUS_PICK_BUTTON', direction: dir });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['content.js'],
      });
      await chrome.tabs.sendMessage(tab.id, { type: 'LOXUS_PICK_BUTTON', direction: dir });
    }
    setStatus('Toque agora em ' + humanLabel + ' na tela da corretora.');
    window.close();
  };

  document.getElementById('clearChartArea').addEventListener('click', async () => {
    storedCoords.chartAreaCoords = null;
    await chrome.storage.local.set({ chartAreaSelector: '', chartAreaCoords: null });
    refreshBadges();
    setStatus('Área do gráfico voltou para detecção automática.');
  });

  document.getElementById('clearLiveBtn').addEventListener('click', async () => {
    storedCoords.liveBtnCoords = null;
    await chrome.storage.local.set({ liveBtnSelector: '', liveBtnCoords: null });
    refreshBadges();
    setStatus('Botão Tempo Real voltou para detecção automática.');
  });

  document.getElementById('exploreNowBtn').addEventListener('click', async () => {
    await persistCurrentInputs();
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      setStatus('Abra a aba da corretora primeiro.');
      return;
    }
    await chrome.storage.local.set({ targetTabId: tab.id });
    setStatus('Explorando gráfico na aba da corretora...');
    void chrome.runtime.sendMessage({
      type: 'LOXUS_EXPLORE_TRIGGER',
      tabId: tab.id,
      sweeps: 2,
      turbo: true,
    });
    setTimeout(() => window.close(), 250);
  });

  document.getElementById('openAgentPanel').addEventListener('click', async () => {
    await persistCurrentInputs();
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try {
      if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function' && tab && typeof tab.windowId === 'number') {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        window.close();
        return;
      }
    } catch {
      // fallback to compact tab
    }
    chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') });
    window.close();
  });

  document.getElementById('pickCallTab').addEventListener('click', () => startPick('CALL_TAB', 'Aba CALL'));
  document.getElementById('pickPutTab').addEventListener('click', () => startPick('PUT_TAB', 'Aba PUT'));
  document.getElementById('pickCall').addEventListener('click', () => startPick('CALL', 'botão CALL'));
  document.getElementById('pickPut').addEventListener('click', () => startPick('PUT', 'botão PUT'));
  document.getElementById('pickChartArea').addEventListener('click', () => startPick('CHART_AREA', 'área central do gráfico'));
  document.getElementById('pickLiveBtn').addEventListener('click', () => startPick('LIVE_BTN', 'botão Voltar ao Tempo Real (>>)'));
});
`;

  const sidepanelHtml = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Agente LOXUS</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; background: #080B14; color: #F1F5F9; font-family: Inter, system-ui, sans-serif; font-size: 12px; display: flex; flex-direction: column; }
    header { padding: 10px 12px; border-bottom: 1px solid #1E293B; background: #0B1020; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-size: 13px; font-weight: 800; color: #F8FAFC; }
    .sub { font-size: 10px; color: #34D399; }
    .ctx { padding: 6px 12px; border-bottom: 1px solid #1E293B; background: #0F1629; font-size: 10px; color: #94A3B8; display: flex; justify-content: space-between; gap: 6px; }
    #messages { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .msg { max-width: 94%; padding: 8px 10px; border-radius: 10px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; font-size: 11px; }
    .msg-user { align-self: flex-end; background: rgba(2,132,199,0.28); border: 1px solid rgba(56,189,248,0.45); color: #F0F9FF; }
    .msg-agent { align-self: flex-start; background: #11182C; border: 1px solid #1E293B; color: #E2E8F0; }
    .confirm-card { align-self: flex-start; width: 94%; border: 1px solid rgba(245,158,11,0.5); background: rgba(245,158,11,0.1); border-radius: 10px; padding: 9px; font-size: 11px; }
    .confirm-title { font-weight: 700; color: #FDE68A; margin-bottom: 3px; }
    .confirm-coords { font-family: ui-monospace, monospace; font-size: 10px; color: #CBD5E1; margin-bottom: 7px; }
    .btn-row { display: flex; gap: 6px; }
    button { border: 0; border-radius: 8px; padding: 7px 10px; font-weight: 700; font-size: 11px; cursor: pointer; color: #FFF; }
    .btn-ok { flex: 1; background: #059669; }
    .btn-cancel { flex: 1; background: #334155; }
    .chips { padding: 6px 10px 4px; border-top: 1px solid #1E293B; display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { background: #0F172A; border: 1px solid #334155; color: #CBD5E1; font-size: 10px; padding: 4px 7px; border-radius: 6px; }
    footer { padding: 8px 10px 10px; border-top: 1px solid #1E293B; background: #080B14; display: flex; gap: 6px; align-items: flex-end; }
    textarea { flex: 1; resize: none; min-height: 40px; max-height: 96px; border-radius: 8px; border: 1px solid #334155; background: #020617; color: #FFF; padding: 7px 9px; font-size: 11px; font-family: inherit; }
    .btn-send { background: #0284C7; min-height: 40px; padding: 0 12px; }
    .btn-clear { background: #1E293B; border: 1px solid #334155; padding: 4px 8px; font-size: 10px; }
    .chk-row { padding: 0 12px 6px; font-size: 10px; color: #94A3B8; display: flex; align-items: center; gap: 6px; }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="title">Agente LOXUS</div>
      <div id="agentState" class="sub">● Modo de Espera</div>
    </div>
    <button id="clearBtn" class="btn-clear" type="button">Limpar</button>
  </header>
  <div class="ctx">
    <span id="ctxAsset">Aguardando...</span>
    <span id="ctxCoords"></span>
  </div>
  <div id="messages"></div>
  <div class="chips">
    <button class="chip" type="button" data-cmd="Analisar gráfico atual desta aba">Analisar aba atual</button>
    <button class="chip" type="button" data-cmd="Explorar gráfico">Explorar gráfico</button>
    <button class="chip" type="button" data-cmd="Fechar popups com X">Fechar popups (X)</button>
    <button class="chip" type="button" data-cmd="Verificar confluência e pontos críticos">Confluência</button>
  </div>
  <label class="chk-row">
    <input id="attachTabChk" type="checkbox" checked />
    <span>Anexar print da aba da corretora ao analisar</span>
  </label>
  <footer>
    <textarea id="chatInput" rows="2" placeholder="Envie um comando ao Agente LOXUS..."></textarea>
    <button id="sendBtn" class="btn-send" type="button">Enviar</button>
  </footer>
  <script src="sidepanel.js"></script>
</body>
</html>
`;

  const sidepanelJs = `const DEFAULT_SERVER = ${JSON.stringify(cleanServerUrl)};
const DEFAULT_TOKEN = ${JSON.stringify(params.bridgeToken)};
const WELCOME_TEXT = 'Agente LOXUS em MODO DE ESPERA.\\n\\nAguardando ordem explícita. Nenhuma ação, clique ou alteração será feita sem sua confirmação direta neste chat.';
const history = [];
let busy = false;

async function getCfg() {
  const s = await chrome.storage.local.get(['serverUrl', 'bridgeToken', 'callCoords', 'putCoords']);
  return {
    serverUrl: String(s.serverUrl || DEFAULT_SERVER).replace(/\\/+$/, ''),
    bridgeToken: String(s.bridgeToken || DEFAULT_TOKEN).trim(),
    callCoords: s.callCoords || null,
    putCoords: s.putCoords || null,
  };
}

function addMsg(role, text, pendingAction) {
  const wrap = document.getElementById('messages');
  const div = document.createElement('div');
  div.className = 'msg ' + (role === 'user' ? 'msg-user' : 'msg-agent');
  div.textContent = text;
  wrap.appendChild(div);

  if (pendingAction) {
    const card = document.createElement('div');
    card.className = 'confirm-card';
    const title = document.createElement('div');
    title.className = 'confirm-title';
    title.textContent = 'Confirmação obrigatória: ' + pendingAction.label;
    const coords = document.createElement('div');
    coords.className = 'confirm-coords';
    coords.textContent = pendingAction.coordinatesLabel;
    const row = document.createElement('div');
    row.className = 'btn-row';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-ok';
    okBtn.textContent = 'Confirmar';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-cancel';
    cancelBtn.textContent = 'Cancelar';

    okBtn.addEventListener('click', async () => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      if (pendingAction.type === 'EXPLORE_CHART') {
        row.textContent = 'Explorando gráfico na aba da corretora...';
        try {
          const exploreRes = await chrome.runtime.sendMessage({ type: 'LOXUS_EXPLORE_TRIGGER', sweeps: 1, turbo: true });
          if (exploreRes && exploreRes.ok) {
            row.textContent = '✅ ' + (exploreRes.detail || 'Exploração concluída na aba da corretora.');
          } else {
            row.textContent = '⚠️ ' + ((exploreRes && exploreRes.detail) || 'Nenhuma aba de corretora encontrada.');
          }
        } catch {
          row.textContent = '⚠️ Falha ao enviar exploração para a aba da corretora.';
        }
        return;
      }
      if (pendingAction.type === 'CLOSE_POPUPS') {
        row.textContent = "Procurando e fechando popups com 'X'...";
        try {
          const closeRes = await chrome.runtime.sendMessage({ type: 'LOXUS_CLOSE_POPUPS_TRIGGER' });
          if (closeRes && closeRes.ok) {
            row.textContent = '✅ ' + (closeRes.detail || (closeRes.closedCount + ' popup(s) fechado(s).'));
          } else {
            row.textContent = '⚠️ ' + ((closeRes && closeRes.detail) || 'Não foi possível verificar popups.');
          }
        } catch {
          row.textContent = '⚠️ Falha ao fechar popups na aba da corretora.';
        }
        return;
      }
      if (pendingAction.type === 'START_CONTINUOUS' || pendingAction.type === 'STOP_CONTINUOUS') {
        const enableCont = pendingAction.type === 'START_CONTINUOUS';
        try {
          await chrome.runtime.sendMessage({ type: 'LOXUS_SET_CONTINUOUS_TRIGGER', enabled: enableCont });
          const cfg = await getCfg();
          const r = await fetch(cfg.serverUrl + '/api/agent-loxus/confirm-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-loxus-bridge-token': cfg.bridgeToken },
            body: JSON.stringify({ actionType: pendingAction.type }),
          });
          const j = await r.json();
          row.textContent = (j.ok ? '✅ ' : '⚠️ ') + (j.detail || 'Modo contínuo atualizado.');
        } catch {
          row.textContent = '⚠️ Falha ao atualizar modo contínuo.';
        }
        return;
      }
      try {
        const cfg = await getCfg();
        const r = await fetch(cfg.serverUrl + '/api/agent-loxus/confirm-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-loxus-bridge-token': cfg.bridgeToken },
          body: JSON.stringify({ actionType: pendingAction.type }),
        });
        const j = await r.json();
        row.textContent = (j.ok ? '✅ ' : '⚠️ ') + (j.detail || 'Processado.');
      } catch (e) {
        row.textContent = '⚠️ Falha ao confirmar ação.';
      }
    });

    cancelBtn.addEventListener('click', () => {
      row.textContent = 'Cancelado. Voltando ao modo de espera.';
    });

    row.appendChild(okBtn);
    row.appendChild(cancelBtn);
    card.appendChild(title);
    card.appendChild(coords);
    card.appendChild(row);
    wrap.appendChild(card);
  }

  wrap.scrollTop = wrap.scrollHeight;
}

async function captureBrokerTabReliable() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'LOXUS_GET_BROKER_FRAME' });
    if (res && typeof res === 'object') return res;
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function refreshCtx() {
  try {
    const cfg = await getCfg();
    const r = await fetch(cfg.serverUrl + '/api/agent-loxus/status', {
      headers: { 'x-loxus-bridge-token': cfg.bridgeToken },
    });
    if (!r.ok) return;
    const j = await r.json();
    document.getElementById('ctxAsset').textContent = (j.asset || 'Ativo') + ' · ' + (j.timeframe || '1m');
    const cStr = cfg.callCoords ? 'C:' + Math.round(cfg.callCoords.xPct * 100) + '%' : '';
    const pStr = cfg.putCoords ? 'P:' + Math.round(cfg.putCoords.xPct * 100) + '%' : '';
    document.getElementById('ctxCoords').textContent = [cStr, pStr].filter(Boolean).join(' ') || 'Sem mapa';
  } catch {
    // ignore status polling error
  }
}

async function sendCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text || busy) return;
  busy = true;
  document.getElementById('agentState').textContent = '● Lendo aba...';
  addMsg('user', text);
  history.push({ role: 'user', text });

  try {
    const cfg = await getCfg();
    const shouldAttach = document.getElementById('attachTabChk').checked;
    const snap = shouldAttach ? await captureBrokerTabReliable() : { ok: false };
    if (snap && snap.tabTitle) {
      document.getElementById('ctxAsset').textContent = String(snap.tabTitle).slice(0, 28);
    }

    document.getElementById('agentState').textContent = '● Analisando...';
    const r = await fetch(cfg.serverUrl + '/api/agent-loxus/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-loxus-bridge-token': cfg.bridgeToken },
      body: JSON.stringify({
        message: text,
        imageBase64: snap && snap.ok ? snap.dataUrl : undefined,
        useLiveFrame: true,
        brokerTabTitle: snap && snap.tabTitle ? snap.tabTitle : undefined,
        brokerTabUrl: snap && snap.tabUrl ? snap.tabUrl : undefined,
        history: history.slice(-8),
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      addMsg('agent', 'Erro: ' + (j && j.error ? j.error : 'Falha HTTP ' + r.status));
    } else {
      history.push({ role: 'agent', text: j.reply });
      addMsg('agent', j.reply, j.pendingAction);
    }
  } catch (e) {
    addMsg('agent', 'Erro de conexão com o servidor LOXUS.');
  } finally {
    busy = false;
    document.getElementById('agentState').textContent = '● Modo de Espera';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  addMsg('agent', WELCOME_TEXT);
  void refreshCtx();
  setInterval(refreshCtx, 12000);

  const inp = document.getElementById('chatInput');
  document.getElementById('sendBtn').addEventListener('click', () => {
    const v = inp.value;
    inp.value = '';
    void sendCommand(v);
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const v = inp.value;
      inp.value = '';
      void sendCommand(v);
    }
  });
  document.getElementById('clearBtn').addEventListener('click', () => {
    document.getElementById('messages').innerHTML = '';
    history.length = 0;
    addMsg('agent', WELCOME_TEXT);
  });
  document.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => void sendCommand(btn.getAttribute('data-cmd') || ''));
  });
});
`;

  const zipBlob = createStoredZip([
    { name: 'manifest.json', content: manifestJson },
    { name: 'background.js', content: backgroundJs },
    { name: 'content.js', content: contentJs },
    { name: 'popup.html', content: popupHtml },
    { name: 'index.html', content: popupHtml },
    { name: 'popup.js', content: popupJs },
    { name: 'sidepanel.html', content: sidepanelHtml },
    { name: 'sidepanel.js', content: sidepanelJs },
  ]);
  triggerFileDownload(zipBlob, 'loxus-vision-extensao-gratis.zip');
}

export function downloadFreePythonClickerScript(params: {
  serverUrl: string;
  bridgeToken: string;
}) {
  const cleanServerUrl = params.serverUrl.replace(/\/+$/, '');
  const script = `#!/usr/bin/env python3
"""
LOXUS VISION - Executor Local 100% Gratis (Sem API de Corretora)
Funciona em qualquer app ou site aberto no seu PC (Stockity, Quotex, IQ Option,
Exness, MetaTrader 4/5, TradingView, Binance).
Requisito gratuito: pip install pyautogui
"""
from collections import deque
import datetime
import http.client
import json
import time
import urllib.parse

try:
    import pyautogui
except ImportError:
    print("Instale o pyautogui gratuitamente executando: pip install pyautogui")
    raise SystemExit(1)

SERVER_URL = ${JSON.stringify(cleanServerUrl)}
BRIDGE_TOKEN = ${JSON.stringify(params.bridgeToken)}

_parsed = urllib.parse.urlparse(SERVER_URL)
_is_https = _parsed.scheme == "https"
_host = _parsed.hostname or "localhost"
_port = _parsed.port or (443 if _is_https else 80)
_base_path = _parsed.path.rstrip("/")
_conn = None

def _get_conn():
    global _conn
    if _conn is None:
        _conn = http.client.HTTPSConnection(_host, _port, timeout=6) if _is_https else http.client.HTTPConnection(_host, _port, timeout=6)
    return _conn

def _reset_conn():
    global _conn
    if _conn is not None:
        try:
            _conn.close()
        except Exception:
            pass
        _conn = None

pyautogui.FAILSAFE = True
handled_ids = set()
handled_order = deque(maxlen=500)

print("=== LOXUS VISION Ponte Desktop Gratis Iniciada (Controla Mouse Real do PC) ===")
print(f"Servidor: {SERVER_URL} (HTTP Keep-Alive ativo)")
print("Mova o mouse para o canto superior esquerdo a qualquer momento para interromper (FAILSAFE).")

def _http_request(method, path, body=None, headers=None):
    full_path = _base_path + path
    hdrs = {"x-loxus-bridge-token": BRIDGE_TOKEN, "Connection": "keep-alive"}
    if headers:
        hdrs.update(headers)
    for attempt in range(2):
        conn = _get_conn()
        try:
            conn.request(method, full_path, body=body, headers=hdrs)
            resp = conn.getresponse()
            raw = resp.read()
            if resp.status >= 400:
                raise RuntimeError(f"HTTP {resp.status}")
            return json.loads(raw.decode("utf-8"))
        except Exception:
            _reset_conn()
            if attempt == 1:
                raise

def api_get(path):
    return _http_request("GET", path)

def api_post(path, payload):
    data = json.dumps(payload).encode("utf-8")
    return _http_request("POST", path, body=data, headers={"Content-Type": "application/json"})

while True:
    try:
        res = api_get("/api/vision/bridge/pending")
        server_offset_sec = 0.0
        if res.get("serverTime"):
            try:
                srv_str = str(res["serverTime"]).replace("Z", "+00:00")
                server_offset_sec = datetime.datetime.fromisoformat(srv_str).timestamp() - time.time()
            except Exception:
                pass
        cmd = res.get("command")
        if cmd and cmd.get("id") and cmd["id"] not in handled_ids:
            cmd_id = cmd["id"]
            if len(handled_order) == handled_order.maxlen:
                handled_ids.discard(handled_order[0])
            handled_order.append(cmd_id)
            handled_ids.add(cmd_id)
            sw, sh = pyautogui.size()
            action = cmd.get("action") or "CLICK"
            if action == "EXPLORE_CHART":
                sweeps = max(1, min(3, int(cmd.get("sweeps", 2))))
                cx, cy = int(sw * 0.45), int(sh * 0.48)
                dist = max(140, min(340, int(sw * 0.22)))
                print(f"[EXPLORAR] {sweeps} varredura(s) ultra rapida em gesto continuo ({cx}x{cy})")
                pyautogui.moveTo(cx, cy, duration=0.01)
                pyautogui.mouseDown(button="left")
                try:
                    for s in range(1, sweeps + 1):
                        tx = cx + int((dist * s) / sweeps)
                        pyautogui.moveTo(tx, cy, duration=0.06)
                        time.sleep(0.04)
                    # Volta instantaneamente ao pixel inicial sem soltar o botao (zero inercia!)
                    pyautogui.moveTo(cx, cy, duration=0.06)
                    time.sleep(0.02)
                finally:
                    pyautogui.mouseUp(button="left")
                api_post("/api/vision/bridge/ack", {
                    "commandId": cmd_id,
                    "status": "executed",
                    "detail": f"Exploracao ultra rapida concluida sem soltar o mouse ({sweeps} etapa(s)).",
                })
            elif action in ("CLOSE_POPUPS", "SET_CONTINUOUS"):
                print(f"[INFO] Comando {action} disponivel apenas na extensao do navegador (ignorado no mouse desktop).")
                api_post("/api/vision/bridge/ack", {
                    "commandId": cmd_id,
                    "status": "executed",
                    "detail": f"Comando {action} ignorado com seguranca pelo script desktop.",
                })
            elif action in ("CLICK", "TRADE", "CALL", "PUT") and cmd.get("direction") in ("CALL", "PUT"):
                if not cmd.get("isTest") and cmd.get("expiresAt"):
                    try:
                        exp_str = str(cmd["expiresAt"]).replace("Z", "+00:00")
                        exp_ts = datetime.datetime.fromisoformat(exp_str).timestamp()
                        if (time.time() + server_offset_sec) > exp_ts:
                            print("[BLOQUEADO] Sinal expirado antes do clique — entrada tardia evitada.")
                            api_post("/api/vision/bridge/ack", {
                                "commandId": cmd_id,
                                "status": "failed",
                                "detail": "Sinal expirado antes do clique desktop — entrada tardia bloqueada.",
                            })
                            continue
                    except Exception:
                        pass
                direction = cmd["direction"]
                px = cmd.get("callClickX", 0.9) if direction == "CALL" else cmd.get("putClickX", 0.9)
                py = cmd.get("callClickY", 0.42) if direction == "CALL" else cmd.get("putClickY", 0.54)
                tx = max(1, min(sw - 2, int(sw * float(px))))
                ty = max(1, min(sh - 2, int(sh * float(py))))
                print(f"[SINAL] {direction} ({cmd.get('asset')}) -> Clicando em {tx}x{ty}")
                pyautogui.click(tx, ty)
                api_post("/api/vision/bridge/ack", {
                    "commandId": cmd_id,
                    "status": "executed",
                    "detail": f"Clique desktop {direction} executado em {tx}x{ty}.",
                })
            else:
                print(f"[IGNORADO] Acao desconhecida '{action}' — nenhum clique executado por seguranca.")
                api_post("/api/vision/bridge/ack", {
                    "commandId": cmd_id,
                    "status": "failed",
                    "detail": f"Acao desconhecida '{action}' ignorada com seguranca pelo script desktop.",
                })
    except Exception as e:
        msg = str(e)
        if "HTTP 401" in msg or "HTTP 403" in msg:
            print(f"Erro {msg}: verifique se o Token da Ponte foi atualizado.")
        else:
            print(f"Reconectando ({msg})...")
        time.sleep(1.0)
    time.sleep(0.02)
`;

  const blob = new Blob([script], { type: 'text/x-python;charset=utf-8' });
  triggerFileDownload(blob, 'loxus_vision_clicker_gratis.py');
}
