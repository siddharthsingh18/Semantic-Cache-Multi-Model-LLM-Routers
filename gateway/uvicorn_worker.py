"""Custom Uvicorn worker class pinning uvloop + httptools for Gunicorn multi-worker deployments."""

from __future__ import annotations

from uvicorn.workers import UvicornWorker


class GatewayUvicornWorker(UvicornWorker):
    """UvicornWorker configured with uvloop event loop and httptools HTTP parser."""

    CONFIG_KWARGS = {"loop": "uvloop", "http": "httptools"}
