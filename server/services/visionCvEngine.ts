import { PNG } from 'pngjs';
import type {
  Candle,
  VisionCalibration,
  VisionCvExtractionResult,
  VisionDetectedCandle,
} from '../../src/types/loxus.ts';

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

function parseHexToRgb(hex: string, fallback: RgbColor): RgbColor {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return fallback;
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function detectHorizontalClusters(values: number[], tolerancePx: number): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const lastCluster = clusters[clusters.length - 1];
    if (sorted[i] - lastCluster[lastCluster.length - 1] <= tolerancePx) {
      lastCluster.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters
    .filter((c) => c.length >= 2)
    .sort((a, b) => b.length - a.length)
    .slice(0, 3)
    .map((c) => Math.round(c.reduce((sum, v) => sum + v, 0) / c.length));
}

export async function tryPythonOpenCvService(
  base64Png: string,
  calibration: VisionCalibration
): Promise<VisionCvExtractionResult | null> {
  const pythonUrl = process.env.PYTHON_VISION_URL?.trim();
  if (!pythonUrl) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1200);
  try {
    const endpoint = `${pythonUrl.replace(/\/+$/, '')}/cv/extract-candles`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: base64Png,
        calibration: {
          platformSource: calibration.platformSource,
          roiX: calibration.roiX,
          roiY: calibration.roiY,
          roiW: calibration.roiW,
          roiH: calibration.roiH,
          bullishHex: calibration.bullishHex,
          bearishHex: calibration.bearishHex,
          colorTolerance: calibration.colorTolerance,
          timeframe: calibration.timeframe,
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as VisionCvExtractionResult;
    if (typeof data?.readingAvailable === 'boolean' && Array.isArray(data?.normalizedSeries)) {
      return {
        ...data,
        engineUsed: 'python-opencv',
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function extractCandlesFromPngFrame(
  imageDataOrBase64: string,
  calibration: VisionCalibration
): Promise<VisionCvExtractionResult> {
  const cleaned = imageDataOrBase64
    .replace(/^data:image\/png(?:;[^;,]+)*;base64,/i, '')
    .trim();

  if (!cleaned) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: frame PNG vazio recebido.',
      frameWidth: 0,
      frameHeight: 0,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  // Optional delegation to external Python FastAPI + OpenCV service if configured
  const pythonResult = await tryPythonOpenCvService(cleaned, calibration);
  if (pythonResult) {
    return pythonResult;
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(cleaned, 'base64');
  } catch {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: imagem base64 inválida.',
      frameWidth: 0,
      frameHeight: 0,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  if (buffer.length < 24 || buffer.length > 8 * 1024 * 1024) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: tamanho de imagem fora dos limites suportados.',
      frameWidth: 0,
      frameHeight: 0,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  const pngSignature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== pngSignature) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: formato de captura não é PNG válido.',
      frameWidth: 0,
      frameHeight: 0,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  let png: PNG;
  try {
    png = PNG.sync.read(buffer);
  } catch {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: falha ao decodificar pixels da captura.',
      frameWidth: 0,
      frameHeight: 0,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  if (png.width < 120 || png.height < 120 || png.width > 3840 || png.height > 3840) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: resolução da janela capturada insuficiente ou excedente.',
      frameWidth: png.width,
      frameHeight: png.height,
      roiPixels: { x: 0, y: 0, w: 0, h: 0 },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 0,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  const orientationDetected: 'landscape' | 'portrait' =
    png.height > png.width ? 'portrait' : 'landscape';

  const bullRgb = parseHexToRgb(calibration.bullishHex, { r: 15, g: 175, b: 89 });
  const bearRgb = parseHexToRgb(calibration.bearishHex, { r: 246, g: 70, b: 93 });
  const bullHsv = rgbToHsv(bullRgb.r, bullRgb.g, bullRgb.b);
  const bearHsv = rgbToHsv(bearRgb.r, bearRgb.g, bearRgb.b);
  const tolerance = Number.isFinite(calibration.colorTolerance)
    ? Math.max(0, Math.min(120, Math.round(calibration.colorTolerance)))
    : 60;

  const isUniversalBrokerMode = calibration.platformSource !== 'deriv_feed';

  const effectiveTol = Math.max(4, tolerance);
  const maxEuclidean = (effectiveTol * 1.45) ** 2;
  const hueMax = Math.max(12, Math.min(28, tolerance * 0.4));
  const bullR = bullRgb.r;
  const bullG = bullRgb.g;
  const bullB = bullRgb.b;
  const bearR = bearRgb.r;
  const bearG = bearRgb.g;
  const bearB = bearRgb.b;
  const bullH = bullHsv.h;
  const bearH = bearHsv.h;
  const allowHsvFallback = tolerance > 4;
  const allowUniversalHue = isUniversalBrokerMode && tolerance > 4;

  interface ColSegment {
    startX: number;
    endX: number;
    bullTotal: number;
    bearTotal: number;
  }

  const scanRoi = (roiRect: { x: number; y: number; w: number; h: number }) => {
    const { x: sRx, y: sRy, w: sRw, h: sRh } = roiRect;
    const colBull = new Int32Array(sRw);
    const colBear = new Int32Array(sRw);
    const mask = new Uint8Array(sRw * sRh);
    const overlayFlags = new Uint8Array(sRw); // bit 1 = yellow, bit 2 = cyan, bit 4 = violet
    const pngData = png.data;
    const pngStride = png.width << 2;

    for (let y = 0; y < sRh; y++) {
      const rowOffset = (sRy + y) * pngStride + (sRx << 2);
      const maskRowOffset = y * sRw;

      for (let x = 0; x < sRw; x++) {
        const idx = rowOffset + (x << 2);
        const a = pngData[idx + 3];
        if (a < 64) continue;
        const r = pngData[idx];
        const g = pngData[idx + 1];
        const b = pngData[idx + 2];

        const dr1 = r - bullR;
        const dg1 = g - bullG;
        const db1 = b - bullB;
        const bullDistSq = dr1 * dr1 + dg1 * dg1 + db1 * db1;

        const dr2 = r - bearR;
        const dg2 = g - bearG;
        const db2 = b - bearB;
        const bearDistSq = dr2 * dr2 + dg2 * dg2 + db2 * db2;

        const max255 = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const min255 = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const d255 = max255 - min255;

        // Fast-exit background dark/gray pixels that are neither Euclidean hits nor saturated colors
        if (bullDistSq > maxEuclidean && bearDistSq > maxEuclidean) {
          if (max255 < 62 || d255 === 0 || d255 * 10 < max255 * 3) {
            continue;
          }
        }

        let bullHit = bullDistSq <= maxEuclidean;
        let bearHit = bearDistSq <= maxEuclidean;
        let bullScore = bullHit ? Math.sqrt(bullDistSq) : 1e9;
        let bearScore = bearHit ? Math.sqrt(bearDistSq) : 1e9;

        // Compute HSV scalars at most once per non-background pixel when needed
        let h = -1;
        let s = 0;
        let v = 0;
        if ((!bullHit || !bearHit) && allowHsvFallback && max255 >= 62 && d255 > 0) {
          v = max255 / 255;
          s = d255 / max255;
          if (s >= 0.3 && v >= 0.24) {
            if (max255 === r) h = ((g - b) / d255 + (g < b ? 6 : 0)) * 60;
            else if (max255 === g) h = ((b - r) / d255 + 2) * 60;
            else h = ((r - g) / d255 + 4) * 60;

            if (!bullHit) {
              const dH = Math.abs(h - bullH);
              const hueDist = dH > 180 ? 360 - dH : dH;
              if (hueDist <= hueMax) {
                bullHit = true;
                bullScore = Math.sqrt(bullDistSq) + hueDist * 1.5;
              }
            }
            if (!bearHit) {
              const dH = Math.abs(h - bearH);
              const hueDist = dH > 180 ? 360 - dH : dH;
              if (hueDist <= hueMax) {
                bearHit = true;
                bearScore = Math.sqrt(bearDistSq) + hueDist * 1.5;
              }
            }
          }
        }

        let cls: 0 | 1 | 2 = 0;
        if (bullHit && bearHit) {
          cls = bullScore < bearScore ? 1 : bearScore < bullScore ? 2 : 0;
        } else if (bullHit) {
          cls = 1;
        } else if (bearHit) {
          cls = 2;
        } else if (allowUniversalHue && max255 >= 72 && d255 > 0) {
          if (h < 0) {
            v = max255 / 255;
            s = d255 / max255;
            if (max255 === r) h = ((g - b) / d255 + (g < b ? 6 : 0)) * 60;
            else if (max255 === g) h = ((b - r) / d255 + 2) * 60;
            else h = ((r - g) / d255 + 4) * 60;
          }
          if (s >= 0.36 && v >= 0.28) {
            if (h >= 105 && h <= 155 && g > r + 18 && g > b + 8) cls = 1;
            else if ((h <= 25 || h >= 335) && r > g + 18 && r > b + 8) cls = 2;
          }
        }

        if (cls === 1) {
          mask[maskRowOffset + x] = 1;
          colBull[x]++;
        } else if (cls === 2) {
          mask[maskRowOffset + x] = 2;
          colBear[x]++;
        } else if (max255 >= 115 && d255 > 0) {
          if (h < 0) {
            v = max255 / 255;
            s = d255 / max255;
            if (s >= 0.45 && v >= 0.45) {
              if (max255 === r) h = ((g - b) / d255 + (g < b ? 6 : 0)) * 60;
              else if (max255 === g) h = ((b - r) / d255 + 2) * 60;
              else h = ((r - g) / d255 + 4) * 60;
            }
          }
          if (s >= 0.45 && v >= 0.45 && h >= 0) {
            if (h >= 38 && h <= 66) overlayFlags[x] |= 1;
            else if (h >= 175 && h <= 215) overlayFlags[x] |= 2;
            else if (h >= 255 && h <= 300) overlayFlags[x] |= 4;
          }
        }
      }
    }

    let yellowOverlayCols = 0;
    let cyanOverlayCols = 0;
    let violetOverlayCols = 0;
    for (let x = 0; x < sRw; x++) {
      const f = overlayFlags[x];
      if (f === 0) continue;
      if (f & 1) yellowOverlayCols++;
      if (f & 2) cyanOverlayCols++;
      if (f & 4) violetOverlayCols++;
    }

    const segments: ColSegment[] = [];
    let active: ColSegment | null = null;
    // Cap minColPixels at 8 so tall mobile / 4K screenshots never drop smaller Dojis or short candles
    const minColPixels = Math.max(3, Math.min(8, Math.floor(sRh * 0.01)));

    for (let x = 0; x < sRw; x++) {
      const bHits = colBull[x];
      const rHits = colBear[x];
      const total = bHits + rHits;
      if (total >= minColPixels) {
        if (!active) {
          active = { startX: x, endX: x, bullTotal: bHits, bearTotal: rHits };
        } else {
          // Split immediately if an adjacent candle of the opposite color touches with 0px gap
          const prevBullDom = active.bullTotal > active.bearTotal * 1.4;
          const prevBearDom = active.bearTotal > active.bullTotal * 1.4;
          const colBearFlip = prevBullDom && rHits > bHits * 1.4 && rHits >= minColPixels;
          const colBullFlip = prevBearDom && bHits > rHits * 1.4 && bHits >= minColPixels;
          if (colBearFlip || colBullFlip) {
            segments.push(active);
            active = { startX: x, endX: x, bullTotal: bHits, bearTotal: rHits };
          } else {
            active.endX = x;
            active.bullTotal += bHits;
            active.bearTotal += rHits;
          }
        }
      } else if (active) {
        // Strict split on empty column so neighboring candles spaced 1px apart never merge
        segments.push(active);
        active = null;
      }
    }
    if (active) segments.push(active);

    const maxCandleWidth = Math.max(
      12,
      Math.floor(sRw * (orientationDetected === 'portrait' ? 0.14 : 0.085))
    );
    const minCandleWidth = 2;
    const minThinDojiMass = Math.max(10, Math.floor(sRh * 0.08));
    const rawValid = segments.filter((seg) => {
      const width = seg.endX - seg.startX + 1;
      const totalMass = seg.bullTotal + seg.bearTotal;
      if (width === 1 && totalMass >= minThinDojiMass) return true;
      return width >= minCandleWidth && width <= maxCandleWidth;
    });

    // Reject UI buttons / sidebars / payout badges that are much wider than median candle width
    let validSegments = rawValid;
    if (rawValid.length >= 6) {
      const widths = rawValid
        .map((s) => s.endX - s.startX + 1)
        .sort((a, b) => a - b);
      const medianWidth = widths[Math.floor(widths.length / 2)];
      const outlierMax = Math.max(6, Math.ceil(medianWidth * 2.1));
      validSegments = rawValid.filter((seg) => {
        const w = seg.endX - seg.startX + 1;
        return w <= outlierMax;
      });
    }

    return {
      rx: sRx,
      ry: sRy,
      rw: sRw,
      rh: sRh,
      mask,
      validSegments,
      yellowOverlayCols,
      cyanOverlayCols,
      violetOverlayCols,
    };
  };

  const safeRoiX = Number.isFinite(calibration.roiX) ? Math.max(0, Math.min(0.95, calibration.roiX)) : 0.03;
  const safeRoiY = Number.isFinite(calibration.roiY) ? Math.max(0, Math.min(0.95, calibration.roiY)) : 0.08;
  const safeRoiW = Number.isFinite(calibration.roiW) ? Math.max(0.05, Math.min(1 - safeRoiX, calibration.roiW)) : 0.85;
  const safeRoiH = Number.isFinite(calibration.roiH) ? Math.max(0.05, Math.min(1 - safeRoiY, calibration.roiH)) : 0.82;

  const primaryRx = Math.max(0, Math.min(png.width - 60, Math.floor(safeRoiX * png.width)));
  const primaryRy = Math.max(0, Math.min(png.height - 60, Math.floor(safeRoiY * png.height)));
  const primaryRw = Math.max(60, Math.min(png.width - primaryRx, Math.floor(safeRoiW * png.width)));
  const primaryRh = Math.max(60, Math.min(png.height - primaryRy, Math.floor(safeRoiH * png.height)));

  let bestScan = scanRoi({ x: primaryRx, y: primaryRy, w: primaryRw, h: primaryRh });

  // Auto-fallback to expanded multi-broker chart ROI while keeping clear of right-side CALL/PUT buttons on landscape
  if (bestScan.validSegments.length < 8 && isUniversalBrokerMode) {
    const rightKeepClear = orientationDetected === 'landscape' ? 0.84 : 0.94;
    const fbRx = Math.floor(png.width * 0.03);
    const fbRy = Math.floor(png.height * 0.08);
    const fbRw = Math.max(60, Math.min(png.width - fbRx, Math.floor(png.width * (rightKeepClear - 0.03))));
    const fbRh = Math.max(60, Math.min(png.height - fbRy, Math.floor(png.height * 0.80)));
    const fallbackScan = scanRoi({ x: fbRx, y: fbRy, w: fbRw, h: fbRh });
    if (fallbackScan.validSegments.length > bestScan.validSegments.length) {
      bestScan = fallbackScan;
    }
    if (bestScan.validSegments.length < 8) {
      const fullRightLimit = orientationDetected === 'landscape' ? 0.86 : 0.98;
      const fullRx = Math.floor(png.width * 0.01);
      const fullRy = Math.floor(png.height * 0.02);
      const fullRw = Math.max(60, Math.min(png.width - fullRx, Math.floor(png.width * (fullRightLimit - 0.01))));
      const fullRh = Math.max(60, Math.min(png.height - fullRy, Math.floor(png.height * 0.94)));
      const fullScan = scanRoi({ x: fullRx, y: fullRy, w: fullRw, h: fullRh });
      if (fullScan.validSegments.length > bestScan.validSegments.length) {
        bestScan = fullScan;
      }
    }
  }

  const {
    rx,
    ry,
    rw,
    rh,
    mask,
    validSegments,
    yellowOverlayCols,
    cyanOverlayCols,
    violetOverlayCols,
  } = bestScan;

  const visibleOverlaysDetected: string[] = [];
  if (yellowOverlayCols >= rw * 0.18) {
    visibleOverlaysDetected.push('Linha de Média / Tendência visível (Amarela)');
  }
  if (cyanOverlayCols >= rw * 0.18) {
    visibleOverlaysDetected.push('Linha de Indicador / Banda visível (Ciano)');
  }
  if (violetOverlayCols >= rw * 0.18) {
    visibleOverlaysDetected.push('Linha de Média / Canal visível (Roxa)');
  }

  if (validSegments.length < 8) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: `Leitura indisponível: apenas ${validSegments.length} candle(s) detectado(s) na região analisada (mínimo 8 necessários). Garanta que o gráfico de candles esteja visível ou ajuste as cores.`,
      frameWidth: png.width,
      frameHeight: png.height,
      roiPixels: { x: rx, y: ry, w: rw, h: rh },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: Math.round((validSegments.length / 8) * 35),
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  const detectedCandles: VisionDetectedCandle[] = [];
  const priceScaleTop = 100;

  let prevIsBull = false;
  validSegments.forEach((seg, idx) => {
    const isBull =
      seg.bullTotal === seg.bearTotal
        ? !prevIsBull
        : seg.bullTotal > seg.bearTotal;
    prevIsBull = isBull;
    const targetMaskVal = isBull ? 1 : 2;
    const segWidth = seg.endX - seg.startX + 1;

    const rowHits = new Int32Array(rh);
    for (let y = 0; y < rh; y++) {
      let hits = 0;
      for (let x = seg.startX; x <= seg.endX; x++) {
        if (mask[y * rw + x] === targetMaskVal) hits++;
      }
      if (segWidth === 1 && hits === 1) {
        const cx = seg.startX;
        for (let lx = cx - 1; lx >= Math.max(0, cx - 6); lx--) {
          if (mask[y * rw + lx] === targetMaskVal) hits++;
          else break;
        }
        for (let rx2 = cx + 1; rx2 <= Math.min(rw - 1, cx + 6); rx2++) {
          if (mask[y * rw + rx2] === targetMaskVal) hits++;
          else break;
        }
      }
      rowHits[y] = hits;
    }

    // Group vertically contiguous candle pixels (bridging <=2px AA gaps) so bottom volume bars,
    // top header pills, or sub-chart oscillators never stretch the candle's high/low!
    interface YBand {
      top: number;
      bottom: number;
      mass: number;
      maxHits: number;
    }
    const yBands: YBand[] = [];
    let curBand: YBand | null = null;
    let yGap = 0;
    for (let y = 0; y < rh; y++) {
      const h = rowHits[y];
      if (h > 0) {
        if (!curBand) {
          curBand = { top: y, bottom: y, mass: h, maxHits: h };
        } else {
          curBand.bottom = y;
          curBand.mass += h;
          if (h > curBand.maxHits) curBand.maxHits = h;
        }
        yGap = 0;
      } else if (curBand) {
        yGap++;
        if (yGap > 2) {
          yBands.push(curBand);
          curBand = null;
          yGap = 0;
        }
      }
    }
    if (curBand) yBands.push(curBand);

    // Filter out tiny stray 1-3px indicator crossings and pick the true candlestick band
    const validBands = yBands.filter((b) => b.bottom - b.top + 1 >= 3);
    if (validBands.length === 0) return;

    // If multiple vertical bands exist, ignore bottom-edge volume histogram bars AND top-edge UI tooltip/header pills
    const edgeFilteredBands =
      validBands.length > 1
        ? validBands.filter(
            (b) =>
              !(b.bottom >= rh - 2 && b.bottom - b.top + 1 <= rh * 0.14) &&
              !(b.top <= 4 && b.bottom - b.top + 1 <= rh * 0.12)
          )
        : validBands;
    const candidateBands = edgeFilteredBands.length > 0 ? edgeFilteredBands : validBands;
    candidateBands.sort((a, b) => b.mass - a.mass);
    const primaryBand = candidateBands[0];

    const wickTopPx = primaryBand.top;
    const wickBottomPx = primaryBand.bottom;
    if (wickBottomPx <= wickTopPx) return;

    // Separate body vs 1px-2px wicks using actual peak row width inside the candle band
    const maxHits = Math.max(1, primaryBand.maxHits);
    const bodyThreshold =
      maxHits >= 4 ? Math.max(2, Math.ceil(maxHits * 0.58)) : maxHits >= 2 ? 2 : 1;

    // Find longest contiguous vertical body run (avoids stretching body across stray thick spots)
    let bestBodyTop = -1;
    let bestBodyBottom = -1;
    let bestBodyLen = 0;
    let runTop = -1;
    let runBottom = -1;
    let runGap = 0;
    for (let y = wickTopPx; y <= wickBottomPx; y++) {
      if (rowHits[y] >= bodyThreshold) {
        if (runTop === -1) runTop = y;
        runBottom = y;
        runGap = 0;
      } else if (runTop !== -1) {
        runGap++;
        if (runGap > 1) {
          const len = runBottom - runTop + 1;
          if (len > bestBodyLen) {
            bestBodyLen = len;
            bestBodyTop = runTop;
            bestBodyBottom = runBottom;
          }
          runTop = -1;
          runBottom = -1;
          runGap = 0;
        }
      }
    }
    if (runTop !== -1) {
      const len = runBottom - runTop + 1;
      if (len > bestBodyLen) {
        bestBodyLen = len;
        bestBodyTop = runTop;
        bestBodyBottom = runBottom;
      }
    }

    let bodyTopPx = bestBodyTop;
    let bodyBottomPx = bestBodyBottom;
    let isTrueDoji = false;
    const bandHeight = wickBottomPx - wickTopPx + 1;
    if (bodyBottomPx < bodyTopPx || bodyTopPx < 0) {
      // Genuine thin Doji / horizontal bar fallback: neutral centered body
      const mid = Math.floor((wickTopPx + wickBottomPx) / 2);
      bodyTopPx = mid;
      bodyBottomPx = mid;
      isTrueDoji = true;
    } else if (bestBodyLen <= 2 && bandHeight >= 8) {
      // Cross-shaped Doji with long wicks and 1-2px body: keep centered neutral open===close
      const mid = Math.round((bodyTopPx + bodyBottomPx) / 2);
      bodyTopPx = mid;
      bodyBottomPx = mid;
      isTrueDoji = true;
    }

    // Reject solid price-axis label tags near the far-right edge (e.g. "1.08425")
    // and flat solid UI pills/buttons/tooltips (e.g. "-0.07%" or "Comprar") anywhere inside the ROI
    const fillRatio = primaryBand.mass / Math.max(1, segWidth * bandHeight);
    const centerFrac = (rx + Math.round((seg.startX + seg.endX) / 2)) / Math.max(1, png.width);
    if (centerFrac >= 0.88 && segWidth >= 10 && bandHeight <= segWidth * 2.2 && fillRatio >= 0.82) {
      return;
    }
    const isTopOrBottomEdgePill =
      (wickTopPx <= 6 || wickBottomPx >= rh - 6) &&
      segWidth >= 10 &&
      bandHeight <= Math.max(24, rh * 0.08) &&
      fillRatio >= 0.72;
    const isFlatUiButton =
      segWidth >= 16 && bandHeight <= segWidth * 0.72 && fillRatio >= 0.74;
    if (isTopOrBottomEdgePill || isFlatUiButton) {
      return;
    }

    // Convert pixel Y to normalized relative price (higher Y pixel = lower price)
    const highPrice = priceScaleTop * (1 - wickTopPx / rh);
    const lowPrice = priceScaleTop * (1 - wickBottomPx / rh);
    const bodyTopPrice = priceScaleTop * (1 - bodyTopPx / rh);
    const bodyBottomPrice = priceScaleTop * (1 - bodyBottomPx / rh);

    const open = isTrueDoji ? bodyTopPrice : isBull ? bodyBottomPrice : bodyTopPrice;
    const close = isTrueDoji ? bodyTopPrice : isBull ? bodyTopPrice : bodyBottomPrice;

    detectedCandles.push({
      index: idx,
      color: isBull ? 'bullish' : 'bearish',
      open: Number(open.toFixed(4)),
      high: Number(Math.max(highPrice, open, close).toFixed(4)),
      low: Number(Math.min(lowPrice, open, close).toFixed(4)),
      close: Number(close.toFixed(4)),
      bodyTopPx: ry + bodyTopPx,
      bodyBottomPx: ry + bodyBottomPx,
      wickTopPx: ry + wickTopPx,
      wickBottomPx: ry + wickBottomPx,
      centerX: rx + Math.round((seg.startX + seg.endX) / 2),
      widthPx: segWidth,
    });
  });

  if (detectedCandles.length < 8) {
    return {
      readingAvailable: false,
      engineUsed: 'node-pngjs-cv',
      reason: 'Leitura indisponível: estrutura geométrica insuficiente dos candles detectados.',
      frameWidth: png.width,
      frameHeight: png.height,
      roiPixels: { x: rx, y: ry, w: rw, h: rh },
      candles: [],
      normalizedSeries: [],
      supportLevelsPx: [],
      resistanceLevelsPx: [],
      sequencesDetected: [],
      qualityScore: 20,
      bullishCount: 0,
      bearishCount: 0,
    };
  }

  const tfSec =
    calibration.timeframe === '15m' ? 900 : calibration.timeframe === '5m' ? 300 : 60;
  const nowSec = Math.floor(Date.now() / 1000);
  const normalizedSeries: Candle[] = detectedCandles.map((c, i) => ({
    time: nowSec - (detectedCandles.length - 1 - i) * tfSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.widthPx * Math.max(1, Math.abs(c.bodyBottomPx - c.bodyTopPx)),
  }));

  const supportLevelsPx = detectHorizontalClusters(
    detectedCandles.map((c) => c.wickBottomPx),
    Math.max(4, Math.round(rh * 0.025))
  );
  const resistanceLevelsPx = detectHorizontalClusters(
    detectedCandles.map((c) => c.wickTopPx),
    Math.max(4, Math.round(rh * 0.025))
  );

  // Sequence detection
  const sequencesDetected: string[] = [];
  let bullRun = 0;
  let bearRun = 0;
  for (let i = detectedCandles.length - 1; i >= 0; i--) {
    if (detectedCandles[i].color === 'bullish') {
      if (bearRun > 0) break;
      bullRun++;
    } else {
      if (bullRun > 0) break;
      bearRun++;
    }
  }
  if (bullRun >= 3) sequencesDetected.push(`Sequência de ${bullRun} candles de alta`);
  if (bearRun >= 3) sequencesDetected.push(`Sequência de ${bearRun} candles de baixa`);

  const bullishCount = detectedCandles.filter((c) => c.color === 'bullish').length;
  const bearishCount = detectedCandles.length - bullishCount;
  const qualityScore = Math.min(
    100,
    Math.round(50 + Math.min(detectedCandles.length, 40) * 1.25)
  );

  return {
    readingAvailable: true,
    engineUsed: 'node-pngjs-cv',
    reason: `${detectedCandles.length} candles validados por visão computacional (${orientationDetected === 'portrait' ? 'Mobile/Portrait' : 'Desktop/Landscape'}).`,
    frameWidth: png.width,
    frameHeight: png.height,
    roiPixels: { x: rx, y: ry, w: rw, h: rh },
    candles: detectedCandles,
    normalizedSeries,
    supportLevelsPx,
    resistanceLevelsPx,
    sequencesDetected,
    visibleOverlaysDetected,
    orientationDetected,
    qualityScore,
    bullishCount,
    bearishCount,
  };
}
