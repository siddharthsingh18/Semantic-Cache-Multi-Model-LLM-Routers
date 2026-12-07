# syntax=docker/dockerfile:1

FROM node:20-alpine AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build


FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /build

RUN python -m venv /opt/venv

COPY pyproject.toml README.md ./
COPY gateway ./gateway

RUN /opt/venv/bin/pip install --upgrade pip \
    && /opt/venv/bin/pip install ".[redis]"


FROM python:3.12-slim AS runtime

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

RUN groupadd --system gateway \
    && useradd --system --gid gateway --create-home --home-dir /home/gateway gateway \
    && mkdir -p /app/state \
    && chown -R gateway:gateway /app

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY --from=frontend-builder --chown=gateway:gateway /frontend/dist ./frontend/dist
COPY --chown=gateway:gateway server.py config.json ./
COPY --chown=gateway:gateway gateway ./gateway
COPY --chown=gateway:gateway domains ./domains
COPY --chown=gateway:gateway data/questions.json ./data/questions.json
COPY --chown=gateway:gateway models ./models

USER gateway

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=2).read()"]

# Bind to 0.0.0.0 strictly inside the container runtime; server.py stays on 127.0.0.1 outside Docker.
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
