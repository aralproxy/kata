"""KataBump-specific endpoints: runtime quotas, renewal countdown, export."""

from __future__ import annotations

import os
import resource
import shutil
import time
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kata import EDITION, __version__
from kata.api.admin_api import audit
from kata.api.deps import get_current_admin, require_owner, require_staff
from kata.config import settings
from kata.core.xray import collect_config_for_node, config_version, refresh_local_config
from kata.db import Admin, Inbound, Node, get_session, get_setting, set_setting, utcnow

router = APIRouter(prefix="/api")

_STARTED_AT = time.time()
_SKIP_DIRS = {".git", ".reference", "__pycache__", "node_modules", ".pytest_cache"}


def _process_rss_mb() -> float:
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("VmRSS:"):
                    return round(int(line.split()[1]) / 1024, 1)
    except (OSError, ValueError, IndexError):
        pass
    try:
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(rss / 1024, 1)
    except (OSError, ValueError):
        return 0.0


def _dir_size_mb(root: Path, max_entries: int = 30000) -> float:
    total = 0
    seen = 0
    if not root.exists():
        return 0.0
    stack = [root]
    while stack and seen < max_entries:
        current = stack.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    seen += 1
                    if seen >= max_entries:
                        break
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if entry.name not in _SKIP_DIRS and entry.name != ".venv":
                                stack.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return round(total / (1024 * 1024), 1)


async def _renew_at(session: AsyncSession):
    raw = await get_setting(session, "renew_at", None)
    from kata.api.serialize import parse_dt

    try:
        value = parse_dt(str(raw)) if raw else None
    except ValueError:
        value = None
    if value is None:
        value = utcnow() + timedelta(days=settings.renew_days)
        await set_setting(session, "renew_at", value.isoformat())
    return value


async def runtime_snapshot(session: AsyncSession, request: Request | None = None) -> dict[str, Any]:
    now = utcnow()
    renew_at = await _renew_at(session)
    remaining = max(0, int((renew_at - now).total_seconds()))
    total_window = max(1, settings.renew_days * 86400)
    rss = _process_rss_mb()
    disk_used = _dir_size_mb(Path.cwd())
    disk_data = _dir_size_mb(settings.data_dir)
    try:
        usage = shutil.disk_usage(settings.data_dir)
        disk_free = round(usage.free / (1024 * 1024), 1)
    except OSError:
        disk_free = 0.0

    panel_host = str(await get_setting(session, "panel_host", "") or "")
    panel_port = await get_setting(session, "panel_port", settings.port)
    panel_scheme = str(await get_setting(session, "panel_scheme", "http") or "http")
    public_url = ""
    if request is not None:
        public_url = str(request.base_url).rstrip("/")
    elif panel_host:
        suffix = "" if (panel_scheme == "http" and int(panel_port or 80) == 80) or (
            panel_scheme == "https" and int(panel_port or 443) == 443
        ) else f":{panel_port}"
        public_url = f"{panel_scheme}://{panel_host}{suffix}"

    from kata.core.singbox import runtime_info

    return {
        "edition": EDITION,
        "version": __version__,
        "core": runtime_info(),
        "plan": {
            "name": settings.plan_name,
            "ram_mb": settings.plan_ram_mb,
            "disk_mb": settings.plan_disk_mb,
            "cpu_percent": settings.plan_cpu_percent,
            "renew_days": settings.renew_days,
            "max_locations": settings.max_locations,
            "local_core": settings.local_core_enabled,
            "scanner": settings.scanner_enabled,
            "tunnel": False,
        },
        "usage": {
            "rss_mb": rss,
            "rss_percent": round(min(100, rss / settings.plan_ram_mb * 100), 1),
            "disk_used_mb": disk_used,
            "disk_data_mb": disk_data,
            "disk_percent": round(min(100, disk_used / settings.plan_disk_mb * 100), 1),
            "disk_free_mb": disk_free,
            "uptime_seconds": int(time.time() - _STARTED_AT),
        },
        "renewal": {
            "renew_at": renew_at.isoformat(),
            "remaining_seconds": remaining,
            "percent": round(min(100, (1 - remaining / total_window) * 100), 1) if remaining else 100,
            "overdue": remaining <= 0,
            "warning": remaining <= 86400,
        },
        "network": {
            "panel_url": public_url,
            "panel_host": panel_host or (request.url.hostname if request else "") or "",
            "panel_port": int(panel_port or settings.port),
            "listen_host": settings.host,
            "listen_port": settings.port,
            "proxy_address": panel_host or await get_setting(session, "server_address", settings.default_server_address),
        },
        "notes": [
            "KataBump free plan: 308 MB RAM, 716 MB disk, 25% CPU, renew every 4 days.",
            "A local sing-box core runs inside the container and serves configs on the public port.",
            "Protocols: VLESS WS/HTTPUpgrade/gRPC, VMess WS, Trojan WS, Hysteria2, ShadowTLS+VLESS, Shadowsocks, SOCKS5, HTTP proxy.",
        ],
    }


@router.get("/runtime")
async def runtime(
    request: Request,
    _: Admin = Depends(get_current_admin),
    session: AsyncSession = Depends(get_session),
):
    return await runtime_snapshot(session, request)


@router.post("/runtime/renew")
async def mark_renewed(
    request: Request,
    actor: Admin = Depends(require_owner),
    session: AsyncSession = Depends(get_session),
):
    new_value = utcnow() + timedelta(days=settings.renew_days)
    await set_setting(session, "renew_at", new_value.isoformat())
    await audit(session, actor.id, "runtime.renew", new_value.date().isoformat())
    await session.commit()
    return await runtime_snapshot(session, request)


@router.get("/core/config")
async def export_core_config(
    node_id: int | None = Query(default=None, ge=1),
    _: Admin = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
):
    config = await collect_config_for_node(session, node_id)
    return {
        "version": config_version(config),
        "node_id": node_id,
        "note": "Generated for an external Xray node. Not executed on KataBump.",
        "config": config,
    }


@router.get("/nodes/{node_id}/edge")
async def node_edge_config(
    node_id: int,
    _: Admin = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
):
    """Return a ready-to-edit nginx edge config for the external node.

    The panel never terminates TLS or proxies traffic on KataBump.  This text is
    pasted into nginx on the owner's VPS so port 443/TLS routes the random
    WebSocket/HTTPUpgrade/XHTTP paths to the local Xray ports.
    """
    from kata.core.autoboot import _inbound_path

    node = await session.get(Node, node_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Node not found")
    rows = list(
        (
            await session.execute(
                select(Inbound)
                .where(Inbound.node_id == node_id, Inbound.is_disabled.is_(False))
                .order_by(Inbound.id)
            )
        )
        .scalars()
        .unique()
        .all()
    )
    lines = [
        f"# KATA Panel — nginx edge config for node: {node.name} ({node.address})",
        "# Put this file in /etc/nginx/conf.d/kata-node.conf on YOUR VPS (not on KataBump),",
        "# set the real domain and certificate paths, then run: nginx -t && systemctl reload nginx",
        "# Xray itself is started by the node agent on local ports 10001+ (loopback/LAN only).",
        "server {",
        "    listen 443 ssl http2;",
        "    server_name YOUR_NODE_DOMAIN;",
        "    ssl_certificate     /etc/letsencrypt/live/YOUR_NODE_DOMAIN/fullchain.pem;",
        "    ssl_certificate_key /etc/letsencrypt/live/YOUR_NODE_DOMAIN/privkey.pem;",
        "    ssl_protocols TLSv1.2 TLSv1.3;",
        "",
    ]
    if not rows:
        lines.append("    # No enabled inbound is bound to this node yet.")
    for inbound in rows:
        network = str((inbound.stream_settings or {}).get("network") or inbound.network or "").lower()
        if network not in {"ws", "httpupgrade", "xhttp"}:
            continue
        path = _inbound_path(inbound) or "/"
        lines.extend(
            [
                f"    # {inbound.tag} · {inbound.protocol}/{network} -> 127.0.0.1:{inbound.port}",
                f"    location ^~ {path} {{",
                f"        proxy_pass http://127.0.0.1:{inbound.port};",
                "        proxy_http_version 1.1;",
                "        proxy_set_header Upgrade $http_upgrade;",
                '        proxy_set_header Connection "upgrade";',
                "        proxy_set_header Host $host;",
                "        proxy_set_header X-Real-IP $remote_addr;",
                "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
                "        proxy_buffering off;",
                "        proxy_request_buffering off;",
                "        proxy_read_timeout 3600s;",
                "        proxy_send_timeout 3600s;",
                "    }",
                "",
            ]
        )
    lines.extend(
        [
            "    location / {",
            "        return 404;",
            "    }",
            "}",
            "",
        ]
    )
    return PlainTextResponse("\n".join(lines), media_type="text/plain; charset=utf-8")


@router.post("/core/refresh")
async def refresh_core(
    actor: Admin = Depends(require_staff),
    session: AsyncSession = Depends(get_session),
):
    changed = await refresh_local_config(session)
    await audit(session, actor.id, "core.refresh")
    await session.commit()
    return {"ok": True, "changed": changed}
