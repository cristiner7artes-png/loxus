import base64
import time
from typing import Any, Dict, List, Tuple
import cv2
import numpy as np


def _hex_to_bgr(hex_color: str, fallback: Tuple[int, int, int]) -> Tuple[int, int, int]:
    clean = (hex_color or "").strip().lstrip("#")
    if len(clean) == 6:
        try:
            r = int(clean[0:2], 16)
            g = int(clean[2:4], 16)
            b = int(clean[4:6], 16)
            return (b, g, r)
        except ValueError:
            return fallback
    return fallback


def _build_color_mask(roi_bgr: np.ndarray, target_bgr: Tuple[int, int, int], tolerance: int) -> np.ndarray:
    lower_bgr = np.clip(np.array(target_bgr, dtype=np.int16) - int(tolerance * 1.35), 0, 255).astype(np.uint8)
    upper_bgr = np.clip(np.array(target_bgr, dtype=np.int16) + int(tolerance * 1.35), 0, 255).astype(np.uint8)
    mask_bgr = cv2.inRange(roi_bgr, lower_bgr, upper_bgr)

    hsv = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2HSV)
    target_hsv = cv2.cvtColor(np.uint8([[list(target_bgr)]]), cv2.COLOR_BGR2HSV)[0][0]
    h = int(target_hsv[0])
    h_tol = max(10, int(tolerance * 0.35))
    h_low = (h - h_tol) % 180
    h_high = (h + h_tol) % 180

    if h_low <= h_high:
        mask_hsv = cv2.inRange(hsv, np.array([h_low, 55, 45]), np.array([h_high, 255, 255]))
    else:
        m1 = cv2.inRange(hsv, np.array([0, 55, 45]), np.array([h_high, 255, 255]))
        m2 = cv2.inRange(hsv, np.array([h_low, 55, 45]), np.array([179, 255, 255]))
        mask_hsv = cv2.bitwise_or(m1, m2)

    combined = cv2.bitwise_or(mask_bgr, mask_hsv)
    kernel = np.ones((2, 2), np.uint8)
    return cv2.morphologyEx(combined, cv2.MORPH_CLOSE, kernel)


def _detect_visible_overlays(roi_bgr: np.ndarray) -> List[str]:
    hsv = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2HSV)
    total_px = max(1, roi_bgr.shape[0] * roi_bgr.shape[1])
    min_trace_px = max(14, int(total_px * 0.0005))

    overlays: List[str] = []
    yellow_mask = cv2.inRange(hsv, np.array([20, 90, 90]), np.array([34, 255, 255]))
    cyan_mask = cv2.inRange(hsv, np.array([85, 85, 90]), np.array([108, 255, 255]))
    violet_mask = cv2.inRange(hsv, np.array([128, 70, 80]), np.array([158, 255, 255]))

    if int(np.count_nonzero(yellow_mask)) >= min_trace_px:
        overlays.append("Linha indicadora amarela visível")
    if int(np.count_nonzero(cyan_mask)) >= min_trace_px:
        overlays.append("Linha/banda ciano visível")
    if int(np.count_nonzero(violet_mask)) >= min_trace_px:
        overlays.append("Linha indicadora violeta visível")
    return overlays


def extract_candles_opencv(image_base64: str, calibration: Dict[str, Any]) -> Dict[str, Any]:
    cleaned = image_base64.split(",", 1)[-1].strip()
    try:
        raw = base64.b64decode(cleaned)
        arr = np.frombuffer(raw, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except Exception:
        frame = None

    if frame is None or frame.shape[0] < 120 or frame.shape[1] < 120:
        return {
            "readingAvailable": False,
            "engineUsed": "python-opencv",
            "reason": "Leitura indisponível: falha ao decodificar quadro PNG no OpenCV.",
            "frameWidth": 0,
            "frameHeight": 0,
            "roiPixels": {"x": 0, "y": 0, "w": 0, "h": 0},
            "candles": [],
            "normalizedSeries": [],
            "supportLevelsPx": [],
            "resistanceLevelsPx": [],
            "sequencesDetected": [],
            "visibleOverlaysDetected": [],
            "orientationDetected": "landscape",
            "qualityScore": 0,
            "bullishCount": 0,
            "bearishCount": 0,
        }

    h_img, w_img = frame.shape[:2]
    orientation = "portrait" if h_img > w_img else "landscape"
    rx = max(0, min(w_img - 60, int(float(calibration.get("roiX", 0.06)) * w_img)))
    ry = max(0, min(h_img - 60, int(float(calibration.get("roiY", 0.12)) * h_img)))
    rw = max(60, min(w_img - rx, int(float(calibration.get("roiW", 0.78)) * w_img)))
    rh = max(60, min(h_img - ry, int(float(calibration.get("roiH", 0.72)) * h_img)))

    roi = frame[ry:ry + rh, rx:rx + rw]
    tol = max(0, min(120, int(calibration.get("colorTolerance", 58))))
    platform_source = str(calibration.get("platformSource", "stockity_screen"))
    tf_raw = str(calibration.get("timeframe", "1m")).strip().lower()
    tf_seconds = 900 if tf_raw == "15m" else (300 if tf_raw == "5m" else 60)

    bull_mask = _build_color_mask(roi, _hex_to_bgr(calibration.get("bullishHex", "#0FAF59"), (89, 175, 15)), tol)
    bear_mask = _build_color_mask(roi, _hex_to_bgr(calibration.get("bearishHex", "#F6465D"), (93, 70, 246)), tol)

    if platform_source == "stockity_screen":
        stockity_bull = _build_color_mask(roi, (89, 175, 15), tol)
        stockity_bear = _build_color_mask(roi, (93, 70, 246), tol)
        bull_mask = cv2.bitwise_or(bull_mask, stockity_bull)
        bear_mask = cv2.bitwise_or(bear_mask, stockity_bear)

    overlays_detected = _detect_visible_overlays(roi)

    col_bull = np.count_nonzero(bull_mask, axis=0)
    col_bear = np.count_nonzero(bear_mask, axis=0)
    min_col = max(3, int(rh * 0.015))
    active_cols = (col_bull + col_bear) >= min_col

    segments: List[Tuple[int, int]] = []
    start = None
    gap = 0
    for x in range(rw):
        if active_cols[x]:
            if start is None:
                start = x
            gap = 0
        elif start is not None:
            gap += 1
            if gap > 1:
                segments.append((start, x - 2))
                start = None
                gap = 0
    if start is not None:
        segments.append((start, rw - 1))

    max_w = max(12, int(rw * (0.20 if orientation == "portrait" else 0.14)))
    valid = [s for s in segments if 2 <= (s[1] - s[0] + 1) <= max_w]

    if len(valid) < 8:
        return {
            "readingAvailable": False,
            "engineUsed": "python-opencv",
            "reason": f"Leitura indisponível: apenas {len(valid)} candle(s) detectado(s) no ROI OpenCV (mínimo 8).",
            "frameWidth": int(w_img),
            "frameHeight": int(h_img),
            "roiPixels": {"x": rx, "y": ry, "w": rw, "h": rh},
            "candles": [],
            "normalizedSeries": [],
            "supportLevelsPx": [],
            "resistanceLevelsPx": [],
            "sequencesDetected": [],
            "visibleOverlaysDetected": overlays_detected,
            "orientationDetected": orientation,
            "qualityScore": int((len(valid) / 8) * 35),
            "bullishCount": 0,
            "bearishCount": 0,
        }

    candles = []
    series = []
    now_sec = int(time.time())
    for idx, (x1, x2) in enumerate(valid):
        b_cnt = int(np.sum(col_bull[x1:x2 + 1]))
        r_cnt = int(np.sum(col_bear[x1:x2 + 1]))
        is_bull = b_cnt >= r_cnt
        sub = (bull_mask if is_bull else bear_mask)[:, x1:x2 + 1]
        row_hits = np.count_nonzero(sub, axis=1)
        ys = np.where(row_hits > 0)[0]
        if len(ys) < 2:
            continue
        wick_top, wick_bot = int(ys[0]), int(ys[-1])
        seg_w = x2 - x1 + 1
        body_thresh = max(2, int(np.ceil(seg_w * 0.45))) if seg_w >= 4 else 1
        body_ys = np.where(row_hits >= body_thresh)[0]
        if len(body_ys) > 0:
            body_top, body_bot = int(body_ys[0]), int(body_ys[-1])
        else:
            body_top, body_bot = wick_top, wick_bot

        high_p = 100.0 * (1.0 - wick_top / rh)
        low_p = 100.0 * (1.0 - wick_bot / rh)
        b_top_p = 100.0 * (1.0 - body_top / rh)
        b_bot_p = 100.0 * (1.0 - body_bot / rh)
        open_p = b_bot_p if is_bull else b_top_p
        close_p = b_top_p if is_bull else b_bot_p

        candles.append({
            "index": idx,
            "color": "bullish" if is_bull else "bearish",
            "open": round(open_p, 4),
            "high": round(max(high_p, open_p, close_p), 4),
            "low": round(min(low_p, open_p, close_p), 4),
            "close": round(close_p, 4),
            "bodyTopPx": ry + body_top,
            "bodyBottomPx": ry + body_bot,
            "wickTopPx": ry + wick_top,
            "wickBottomPx": ry + wick_bot,
            "centerX": rx + (x1 + x2) // 2,
            "widthPx": seg_w,
        })
        series.append({
            "time": now_sec,
            "open": round(open_p, 4),
            "high": round(max(high_p, open_p, close_p), 4),
            "low": round(min(low_p, open_p, close_p), 4),
            "close": round(close_p, 4),
            "volume": seg_w * max(1, abs(body_bot - body_top)),
        })

    total_series = len(series)
    for s_idx, item in enumerate(series):
        item["time"] = now_sec - (total_series - 1 - s_idx) * tf_seconds

    bull_total = sum(1 for c in candles if c["color"] == "bullish")
    return {
        "readingAvailable": len(candles) >= 8,
        "engineUsed": "python-opencv",
        "reason": f"{len(candles)} candles validados via OpenCV HSV + morfologia ({orientation}).",
        "frameWidth": int(w_img),
        "frameHeight": int(h_img),
        "roiPixels": {"x": rx, "y": ry, "w": rw, "h": rh},
        "candles": candles,
        "normalizedSeries": series,
        "supportLevelsPx": [],
        "resistanceLevelsPx": [],
        "sequencesDetected": [],
        "visibleOverlaysDetected": overlays_detected,
        "orientationDetected": orientation,
        "qualityScore": min(100, 50 + min(len(candles), 40)),
        "bullishCount": bull_total,
        "bearishCount": len(candles) - bull_total,
    }
