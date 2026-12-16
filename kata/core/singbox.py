"""Local sing-box runtime for KATA Panel on KataBump.

The panel runs one small sing-box core inside the container.  WebSocket /
HTTPUpgrade / gRPC / SOCKS / HTTP / Shadowsocks / ShadowTLS inbounds listen on
loopback ports and are reached through the public-port TCP multiplexer in
``kata.core.mux``.  Hysteria2 binds the public port over UDP directly.

The protocol set and connection method follow Parham Confing (panel-vps):
plain ws/httpupgrade/grpc paths on the public port, Hysteria2 with a
self-signed certificate, ShadowTLS+VLESS, Shadowsocks, SOCKS5 and HTTP proxy.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import platform
import secrets
import shutil
import subprocess
import tarfile
import threading
import urllib.request
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kata.config import settings
from kata.core.status import effective_status
from kata.db import Inbound, User, utcnow

logger = logging.getLogger("kata.singbox")

ROOT = Path(__file__).resolve().parent.parent.parent
ASSETS_DIR = ROOT / "assets"
BIN_DIR = settings.data_dir / "bin"
BIN_PATH = BIN_DIR / "sing-box"
CONFIG_PATH = settings.data_dir / "sing-box.json"
LOG_PATH = settings.data_dir / "sing-box.log"
SINGBOX_VERSION = os.getenv("KATA_SINGBOX_VERSION", "1.11.15")

DEFAULT_PATH_WS = "/kata-ws"
DEFAULT_PATH_HU = "/kata-hu"
DEFAULT_GRPC = "kata-grpc"
HY2_SNI = "www.google.com"
SHADOWTLS_SNI = "www.microsoft.com"

_lock = threading.Lock()
_proc: subprocess.Popen | None = None
_last_version: str | None = None
_bin_path: Path | None = None
_bin_checked = False
_last_error: str | None = None


def _arch() -> str:
    machine = platform.machine().lower()
    return {
        "x86_64": "amd64",
        "amd64": "amd64",
        "aarch64": "arm64",
        "arm64": "arm64",
        "armv7l": "armv7",
        "armv6l": "armv6",
    }.get(machine, "amd64")


def binary_path() -> Path | None:
    override = (os.getenv("KATA_SINGBOX_BINARY") or "").strip()
    if override and Path(override).exists():
        return Path(override)
    if BIN_PATH.exists() and BIN_PATH.stat().st_size > 1_000_000:
        return BIN_PATH
    return None


def ensure_binary() -> Path | None:
    """Download sing-box once into data/bin and return its path."""
    global _bin_path, _bin_checked
    with _lock:
        if _bin_path and _bin_path.exists():
            return _bin_path
        found = binary_path()
        if found is not None:
            _bin_path = found
            _bin_checked = True
            return found
        if _bin_checked:
            return None
    try:
        BIN_DIR.mkdir(parents=True, exist_ok=True)
        arch = _arch()
        name = f"sing-box-{SINGBOX_VERSION}-linux-{arch}.tar.gz"
        url = os.getenv(
            "KATA_SINGBOX_URL",
            f"https://github.com/SagerNet/sing-box/releases/download/v{SINGBOX_VERSION}/{name}",
        )
        archive = BIN_DIR / name
        logger.info("downloading sing-box %s (%s) ...", SINGBOX_VERSION, arch)
        req = urllib.request.Request(url, headers={"User-Agent": "kata-panel"})
        with urllib.request.urlopen(req, timeout=120) as resp, open(archive, "wb") as out:
            shutil.copyfileobj(resp, out)
        tmp = BIN_DIR / "sing-box.tmp"
        with tarfile.open(archive, "r:gz") as tar:
            member = None
            for item in tar.getmembers():
                if item.isfile() and (item.name == "sing-box" or item.name.endswith("/sing-box")):
                    member = item
                    break
            if member is None:
                raise RuntimeError("sing-box binary not found in archive")
            src = tar.extractfile(member)
            if src is None:
                raise RuntimeError("sing-box binary not readable")
            with open(tmp, "wb") as out:
                shutil.copyfileobj(src, out)
        tmp.chmod(0o755)
        os.replace(tmp, BIN_PATH)
        try:
            archive.unlink()
        except OSError:
            pass
        with _lock:
            _bin_path = BIN_PATH
            _bin_checked = True
        logger.info("sing-box installed at %s", BIN_PATH)
        return BIN_PATH
    except Exception as exc:  # noqa: BLE001
        logger.warning("sing-box download failed: %s", exc)
        with _lock:
            _bin_checked = True
        return binary_path()


def _cert_paths() -> tuple[str, str]:
    crt = ASSETS_DIR / "tls.crt"
    key = ASSETS_DIR / "tls.key"
    if crt.exists() and key.exists():
        return str(crt), str(key)
    crt.parent.mkdir(parents=True, exist_ok=True)
    if shutil.which("openssl"):
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(key), "-out", str(crt), "-days", "3650",
                "-subj", f"/CN={HY2_SNI}",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=30,
            check=False,
        )
    return str(crt), str(key)


def _network(inbound: Inbound) -> str:
    stream = inbound.stream_settings or {}
    return str(stream.get("network") or inbound.network or "tcp").lower()


def _path(inbound: Inbound) -> str:
    stream = inbound.stream_settings or {}
    net = _network(inbound)
    if net == "ws":
        return str((stream.get("wsSettings") or {}).get("path") or DEFAULT_PATH_WS)
    if net == "httpupgrade":
        return str((stream.get("httpupgradeSettings") or {}).get("path") or DEFAULT_PATH_HU)
    if net == "grpc":
        return str((stream.get("grpcSettings") or {}).get("serviceName") or DEFAULT_GRPC)
    return "/"


def _transport(inbound: Inbound) -> dict[str, Any] | None:
    net = _network(inbound)
    path = _path(inbound)
    if net == "ws":
        return {
            "type": "ws",
            "path": path,
            "max_early_data": 2560,
            "early_data_header_name": "Sec-WebSocket-Protocol",
        }
    if net == "httpupgrade":
        return {"type": "httpupgrade", "path": path}
    if net == "grpc":
        return {"type": "grpc", "service_name": path}
    return None


def _stls_password(creds: dict[str, Any]) -> str:
    return str(creds.get("stls_password") or creds.get("password") or creds.get("uuid") or "")


def _ss_password(inbound: Inbound) -> str:
    blob = inbound.settings or {}
    pwd = str(blob.get("password") or "").strip()
    if pwd:
        return pwd
    pwd = secrets.token_urlsafe(18)
    blob["password"] = pwd
    inbound.settings = blob
    return pwd


def _build_inbounds(
    inbound: Inbound, users: list[User]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Return (sing-box inbounds, routing hints) for one panel inbound."""
    proto = inbound.protocol.lower()
    net = _network(inbound)
    blob = inbound.settings or {}
    stream = inbound.stream_settings or {}
    entries: list[dict[str, Any]] = []
    route: dict[str, Any] = {}
    name = inbound.tag

    def user_name(user: User) -> str:
        return user.username

    if proto in {"vless", "vmess", "trojan"}:
        items: list[dict[str, Any]] = []
        for user in users:
            creds = user.credentials or {}
            if proto == "vless":
                items.append({"name": user_name(user), "uuid": creds.get("uuid"), "flow": ""})
            elif proto == "vmess":
                items.append({"name": user_name(user), "uuid": creds.get("uuid"), "alterId": 0})
            else:
                items.append({"name": user_name(user), "password": creds.get("password")})
        entry: dict[str, Any] = {
            "type": proto,
            "tag": name,
            "listen": "127.0.0.1",
            "listen_port": int(inbound.port),
            "users": items,
        }
        transport = _transport(inbound)
        if transport:
            entry["transport"] = transport
        entries.append(entry)
        if net in {"ws", "httpupgrade"}:
            route["path"] = _path(inbound)
        elif net == "grpc":
            route["grpc"] = True
    elif proto == "shadowsocks":
        entries.append(
            {
                "type": "shadowsocks",
                "tag": name,
                "listen": "127.0.0.1",
                "listen_port": int(inbound.port),
                "method": str(blob.get("method") or "aes-256-gcm"),
                "password": _ss_password(inbound),
            }
        )
        route["ss"] = True
    elif proto == "hysteria2":
        crt, key = _cert_paths()
        sni = str(blob.get("sni") or HY2_SNI)
        obfs_pwd = str(blob.get("obfs_password") or "").strip()
        if not obfs_pwd:
            obfs_pwd = secrets.token_hex(8)
            blob["obfs_password"] = obfs_pwd
            inbound.settings = blob
        entry = {
            "type": "hysteria2",
            "tag": name,
            "listen": "0.0.0.0",
            "listen_port": int(settings.port),
            "users": [
                {"name": u.username, "password": (u.credentials or {}).get("password")}
                for u in users
            ],
            "tls": {
                "enabled": True,
                "server_name": sni,
                "alpn": ["h3"],
                "certificate_path": crt,
                "key_path": key,
            },
            "obfs": {"type": "salamander", "password": obfs_pwd},
            "masquerade": {
                "type": "proxy",
                "url": "https://www.gstatic.com",
                "rewrite_host": True,
            },
            "ignore_client_bandwidth": False,
        }
        entries.append(entry)
        route["udp"] = True
    elif proto == "shadowtls":
        sni = str(blob.get("sni") or SHADOWTLS_SNI)
        detour_tag = f"{name}-vless"
        entries.append(
            {
                "type": "shadowtls",
                "tag": name,
                "listen": "127.0.0.1",
                "listen_port": int(inbound.port),
                "version": 3,
                "users": [
                    {"name": u.username, "password": _stls_password(u.credentials or {})}
                    for u in users
                ],
                "handshake": {"server": sni, "server_port": 443},
                "strict_mode": True,
                "detour": detour_tag,
            }
        )
        entries.append(
            {
                "type": "vless",
                "tag": detour_tag,
                "listen": "127.0.0.1",
                "listen_port": 0,
                "users": [
                    {
                        "name": u.username,
                        "uuid": (u.credentials or {}).get("uuid"),
                        "flow": "",
                    }
                    for u in users
                ],
            }
        )
        route["shadowtls"] = True
    elif proto == "socks":
        entries.append(
            {
                "type": "socks",
                "tag": name,
                "listen": "127.0.0.1",
                "listen_port": int(inbound.port),
                "users": [
                    {
                        "username": u.username,
                        "password": (u.credentials or {}).get("password"),
                    }
                    for u in users
                ],
            }
        )
        route["socks"] = True
    elif proto == "http":
        entries.append(
            {
                "type": "http",
                "tag": name,
                "listen": "127.0.0.1",
                "listen_port": int(inbound.port),
                "users": [
                    {
                        "username": u.username,
                        "password": (u.credentials or {}).get("password"),
                    }
                    for u in users
                ],
            }
        )
        route["http"] = True
    return entries, route


def _build_config_data(
    inbounds: list[Inbound], users: list[User], users_by_inbound: dict[int, list[User]]
) -> tuple[dict[str, Any], dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    routes: dict[str, Any] = {
        "ws": {},
        "grpc": None,
        "socks": None,
        "http": None,
        "shadowtls": None,
        "ss": None,
    }
    for inbound in inbounds:
        if inbound.is_disabled:
            continue
        if inbound.node_id is not None:
            # Bound to an external node; the local core leaves it to that node.
            continue
        built, route = _build_inbounds(inbound, users_by_inbound.get(inbound.id, []))
        entries.extend(built)
        port = int(inbound.port)
        if route.get("path"):
            routes["ws"][str(route["path"])] = port
        if route.get("grpc"):
            routes["grpc"] = port
        if route.get("socks"):
            routes["socks"] = port
        if route.get("http"):
            routes["http"] = port
        if route.get("shadowtls"):
            routes["shadowtls"] = port
        if route.get("ss"):
            routes["ss"] = port

    config = {
        "log": {"level": "warn", "timestamp": True},
        "inbounds": entries,
        "outbounds": [
            {"type": "direct", "tag": "direct"},
        ],
    }
    return config, routes


async def collect_local_data(session: AsyncSession) -> tuple[dict[str, Any], dict[str, Any]]:
    inbounds = list(
        (
            await session.execute(
                select(Inbound)
                .where(Inbound.is_disabled.is_(False), Inbound.node_id.is_(None))
                .order_by(Inbound.id)
            )
        )
        .scalars()
        .unique()
        .all()
    )
    users = list((await session.execute(select(User))).scalars().unique().all())
    now = utcnow()
    users_by_inbound: dict[int, list[User]] = {}
    for inbound in inbounds:
        group_ids = {g.id for g in (inbound.groups or []) if not g.is_disabled}
        selected: list[User] = []
        if group_ids:
            for user in users:
                if effective_status(user, now) != "active":
                    continue
                if group_ids.intersection({g.id for g in user.groups if not g.is_disabled}):
                    selected.append(user)
        users_by_inbound[inbound.id] = selected
    config, routes = _build_config_data(inbounds, users, users_by_inbound)
    return config, routes


def _check_config(bin_path: Path, config: dict[str, Any]) -> tuple[bool, str]:
    tmp = CONFIG_PATH.with_suffix(".check.json")
    try:
        tmp.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
        res = subprocess.run(
            [str(bin_path), "check", "-c", str(tmp)],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
        if res.returncode == 0:
            return True, ""
        return False, (res.stderr or res.stdout or "").strip()[:500]
    except (OSError, subprocess.SubprocessError) as exc:
        return False, str(exc)
    finally:
        try:
            tmp.unlink()
        except OSError:
            pass


def _stop_proc() -> None:
    global _proc
    if _proc is not None and _proc.poll() is None:
        _proc.terminate()
        try:
            _proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            _proc.kill()
    _proc = None


def apply_runtime(config: dict[str, Any], routes: dict[str, Any]) -> bool:
    """Write config, restart sing-box when it changed, and refresh mux routes."""
    global _proc, _last_version, _last_error
    from kata.core import mux

    mux.set_routes(routes)
    bin_path = binary_path() or (None if _bin_checked else ensure_binary())
    if bin_path is None:
        _last_error = "sing-box binary is not available"
        return False
    with _lock:
        raw = json.dumps(config, sort_keys=True, ensure_ascii=False).encode()
        version = hashlib.sha256(raw).hexdigest()[:16]
        alive = _proc is not None and _proc.poll() is None
        if version == _last_version and alive:
            return False
        ok, error = _check_config(bin_path, config)
        if not ok:
            _last_error = f"sing-box check failed: {error}"
            logger.error(_last_error)
            return False
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        CONFIG_PATH.write_text(json.dumps(config, indent=2, ensure_ascii=False), encoding="utf-8")
        _stop_proc()
        try:
            log_handle = open(LOG_PATH, "a", encoding="utf-8")
            _proc = subprocess.Popen(
                [str(bin_path), "run", "-c", str(CONFIG_PATH)],
                stdout=log_handle,
                stderr=log_handle,
                stdin=subprocess.DEVNULL,
            )
            log_handle.close()
            _last_version = version
            _last_error = None
            logger.info("sing-box started (pid=%s, inbounds=%s)", _proc.pid, len(config.get("inbounds") or []))
            return True
        except OSError as exc:
            _last_error = f"cannot start sing-box: {exc}"
            logger.error(_last_error)
            return False


async def refresh_runtime(session: AsyncSession) -> bool:
    try:
        config, routes = await collect_local_data(session)
        return await asyncio.to_thread(apply_runtime, config, routes)
    except Exception:  # noqa: BLE001
        logger.exception("local core refresh failed")
        return False


def ensure_started() -> None:
    """Blocking warm-up used once at startup (downloads the binary)."""
    ensure_binary()


def stop_runtime() -> None:
    with _lock:
        _stop_proc()


def runtime_info() -> dict[str, Any]:
    alive = _proc is not None and _proc.poll() is None
    return {
        "engine": "sing-box",
        "version": SINGBOX_VERSION,
        "installed": binary_path() is not None,
        "running": alive,
        "inbounds": len(json.loads(CONFIG_PATH.read_text(encoding="utf-8")).get("inbounds", []))
        if CONFIG_PATH.exists()
        else 0,
        "error": _last_error,
    }


__all__ = [
    "apply_runtime",
    "binary_path",
    "collect_local_data",
    "ensure_binary",
    "ensure_started",
    "refresh_runtime",
    "runtime_info",
    "stop_runtime",
]
