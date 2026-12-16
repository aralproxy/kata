"""Public-port TCP multiplexer for the KATA local core.

The panel and the local sing-box inbounds share one public TCP port:

  * HTTP/2 preface        -> VLESS gRPC inbound
  * TLS ClientHello       -> ShadowTLS inbound
  * SOCKS5 greeting (0x05)-> SOCKS5 inbound
  * HTTP proxy requests   -> HTTP proxy inbound
  * WS/HTTPUpgrade paths  -> matching sing-box inbound
  * other HTTP requests   -> the panel (uvicorn on a loopback port)
  * anything else         -> Shadowsocks inbound

Hysteria2 uses UDP on the same public port, handled by sing-box itself.
"""

from __future__ import annotations

import asyncio
import logging

logger = logging.getLogger("kata.mux")

_HTTP_METHODS = (b"GET ", b"POST ", b"PUT ", b"HEAD ", b"OPTIONS ", b"DELETE ", b"PATCH ", b"TRACE ", b"CONNECT ")
_DEFAULT_ROUTES = {"ws": {}, "grpc": None, "socks": None, "http": None, "shadowtls": None, "ss": None}
_routes: dict = dict(_DEFAULT_ROUTES)
_internal_port: int | None = None


def set_routes(routes: dict) -> None:
    global _routes
    merged = dict(_DEFAULT_ROUTES)
    merged.update(routes or {})
    merged["ws"] = dict(merged.get("ws") or {})
    _routes = merged


def _is_http(data: bytes) -> bool:
    return data.startswith(_HTTP_METHODS)


def _choose_port(chunk: bytes) -> int | None:
    if chunk.startswith(b"PRI * HTTP/2.0\r\n"):
        return _routes.get("grpc")
    if len(chunk) >= 3 and chunk[0] == 0x16 and chunk[1] == 0x03:
        return _routes.get("shadowtls")
    if chunk[:1] == b"\x05":
        return _routes.get("socks")
    if _is_http(chunk):
        line = chunk.split(b"\r\n", 1)[0].decode("latin1", "ignore")
        parts = line.split(" ")
        method = parts[0].upper() if parts else ""
        target = parts[1] if len(parts) > 1 else "/"
        if method == "CONNECT" or target.startswith("http://") or target.startswith("https://"):
            return _routes.get("http")
        path = target.split("?", 1)[0]
        ws_routes: dict = _routes.get("ws") or {}
        matches = [key for key in ws_routes if key and path.startswith(key)]
        if matches:
            return ws_routes[max(matches, key=len)]
        return _internal_port
    return _routes.get("ss")


async def _close(writer: asyncio.StreamWriter) -> None:
    try:
        writer.close()
    except Exception:  # noqa: BLE001
        pass


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:  # noqa: BLE001
        pass


async def _handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        try:
            chunk = await asyncio.wait_for(reader.read(4096), timeout=15)
        except (asyncio.TimeoutError, ConnectionError):
            await _close(writer)
            return
        if not chunk:
            await _close(writer)
            return
        if _is_http(chunk) or chunk.startswith(b"PRI * HTTP/2.0\r\n"):
            buf = chunk
            # Read the full HTTP header block so the path is known.
            while b"\r\n\r\n" not in buf and len(buf) < 32768:
                try:
                    more = await asyncio.wait_for(reader.read(4096), timeout=15)
                except (asyncio.TimeoutError, ConnectionError):
                    break
                if not more:
                    break
                buf += more
            chunk = buf
        port = _choose_port(chunk)
        if not port:
            writer.write(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            await _close(writer)
            return
        try:
            up_reader, up_writer = await asyncio.open_connection("127.0.0.1", int(port))
        except OSError:
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            await _close(writer)
            return
        up_writer.write(chunk)
        await up_writer.drain()
        tasks = [
            asyncio.create_task(_pipe(reader, up_writer)),
            asyncio.create_task(_pipe(up_reader, writer)),
        ]
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        await _close(up_writer)
        await _close(writer)
    except Exception:  # noqa: BLE001
        await _close(writer)


async def start_mux(host: str, port: int, internal_port: int) -> asyncio.AbstractServer:
    global _internal_port
    _internal_port = internal_port
    server = await asyncio.start_server(_handle, host, port, reuse_address=True, backlog=512)
    logger.info("TCP mux listening on %s:%s (panel on 127.0.0.1:%s)", host, port, internal_port)
    return server


__all__ = ["set_routes", "start_mux"]
