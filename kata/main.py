from __future__ import annotations

import asyncio
import logging
import os
import socket
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from kata import EDITION, __version__
from kata.api import (
    admin_router,
    agent_router,
    kata_router,
    network_router,
    sub_router,
    user_router,
)
from kata.api.admin_api import ensure_defaults
from kata.config import settings
from kata.core import singbox
from kata.core.autoboot import auto_bootstrap, learn_panel_origin
from kata.core.mux import start_mux
from kata.core.xray import refresh_local_config
from kata.db import SessionLocal, init_db
from kata.scheduler import scheduler_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("kata")

WEB_DIR = Path(__file__).resolve().parent.parent / "web"

_last_origin: tuple[str, int, str] | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await asyncio.to_thread(singbox.ensure_started)
    async with SessionLocal() as session:
        await ensure_defaults(session)
        await auto_bootstrap(session)
        await refresh_local_config(session)
    task = asyncio.create_task(scheduler_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        singbox.stop_runtime()


def create_app() -> FastAPI:
    app = FastAPI(
        title="KATA Panel",
        description=f"{EDITION} — control plane for KataBump free plan",
        version=__version__,
        lifespan=lifespan,
        docs_url="/api/docs" if settings.debug else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.debug else None,
    )

    @app.middleware("http")
    async def learn_origin(request, call_next):
        global _last_origin
        host_header = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        scheme = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip().lower()
        port_header = request.headers.get("x-forwarded-port") or ""
        host = host_header.strip()
        port: int | None = None
        if host.startswith("["):
            if "]:" in host:
                host, _, port_text = host[1:].partition("]:")
                port = int(port_text) if port_text.isdigit() else None
            else:
                host = host.strip("[]")
        elif host.count(":") == 1:
            host, _, port_text = host.partition(":")
            port = int(port_text) if port_text.isdigit() else None
        if port is None and port_header.isdigit():
            port = int(port_header)
        if port is None:
            port = 443 if scheme == "https" else 80
        key = (host.lower(), port, scheme)
        if host and key != _last_origin:
            _last_origin = key
            try:
                async with SessionLocal() as session:
                    await learn_panel_origin(session, host, port, scheme)
            except Exception:  # noqa: BLE001 - never break requests because of origin learning
                logger.exception("panel origin learning failed")
            finally:
                _last_origin = None
        return await call_next(request)

    app.include_router(admin_router)
    app.include_router(network_router)
    app.include_router(user_router)
    app.include_router(kata_router)
    app.include_router(sub_router)
    app.include_router(agent_router)

    @app.get("/health")
    async def health():
        return {
            "status": "ok",
            "version": __version__,
            "edition": EDITION,
            "local_core": settings.local_core_enabled,
            "scanner": settings.scanner_enabled,
        }

    @app.get("/healthz")
    async def healthz():
        return {"status": "ok"}

    if WEB_DIR.exists():
        app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")

    return app


app = create_app()


def _bind_socket(host: str, port: int) -> socket.socket:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(256)
    sock.setblocking(False)
    return sock


async def _serve() -> None:
    import uvicorn

    # The panel HTTP server always stays on loopback.  The public port is owned
    # by the TCP multiplexer, which also forwards proxy paths to sing-box.
    internal_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    internal_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    internal_sock.bind(("127.0.0.1", 0))
    internal_sock.listen(256)
    internal_sock.setblocking(False)
    internal_port = internal_sock.getsockname()[1]
    try:
        mux_server = await start_mux(settings.host, settings.port, internal_port)
    except OSError as exc:
        internal_sock.close()
        raise SystemExit(f"[kata] cannot listen on {settings.host}:{settings.port} ({exc})") from None
    config = uvicorn.Config(
        "kata.main:app",
        host="127.0.0.1",
        port=internal_port,
        proxy_headers=settings.trusted_proxy_headers,
        forwarded_allow_ips="*" if settings.trusted_proxy_headers else "127.0.0.1",
        log_level="debug" if settings.debug else "info",
        access_log=False,
        server_header=False,
        timeout_keep_alive=10,
        limit_concurrency=64,
        backlog=256,
    )
    server = uvicorn.Server(config)
    logger.info(
        "KATA Panel %s (%s) listening on %s:%s — data=%s",
        __version__, EDITION, settings.host, settings.port, settings.data_dir,
    )
    try:
        await server.serve(sockets=[internal_sock])
    finally:
        mux_server.close()
        await mux_server.wait_closed()


def run() -> None:
    asyncio.run(_serve())


if __name__ == "__main__":
    run()
