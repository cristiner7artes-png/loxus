# LOXUS VISION — Serviço Python + FastAPI + OpenCV

Microserviço opcional de visão computacional em Python (`cv2` + `numpy`) compatível com o servidor principal LOXUS AI.

## Execução Local

```bash
cd vision-backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8081
```

Em seguida, configure no `.env` do servidor principal:

```env
PYTHON_VISION_URL="http://localhost:8081"
```

Quando `PYTHON_VISION_URL` estiver definido, o servidor Node delegará automaticamente a extração OpenCV de cada frame para este microserviço, mantendo fallback automático para o extrator em memória caso o serviço Python esteja offline.
