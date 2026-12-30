from typing import Any, Dict
from fastapi import FastAPI
from pydantic import BaseModel
from cv_candles import extract_candles_opencv

app = FastAPI(title="LOXUS VISION OpenCV Microservice", version="1.1.0")


class CalibrationPayload(BaseModel):
    platformSource: str = "stockity_screen"
    roiX: float = 0.06
    roiY: float = 0.12
    roiW: float = 0.78
    roiH: float = 0.72
    bullishHex: str = "#0FAF59"
    bearishHex: str = "#F6465D"
    colorTolerance: int = 58
    timeframe: str = "1m"


class ExtractRequest(BaseModel):
    imageBase64: str
    calibration: CalibrationPayload = CalibrationPayload()


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True, "engine": "python-opencv", "stockitySupported": True}


@app.post("/cv/extract-candles")
def extract_candles(req: ExtractRequest) -> Dict[str, Any]:
    return extract_candles_opencv(req.imageBase64, req.calibration.model_dump())
