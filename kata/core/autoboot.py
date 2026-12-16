"""Zero-touch bootstrap for KATA Panel on KataBump.

First boot creates:
  - the owner account (KATA_OWNER_USERNAME / KATA_OWNER_PASSWORD; both default
    to "admin")
  - the "Kata Default" group with the local sing-box configs (VLESS WS,
    VMess WS, VLESS HTTPUpgrade, VLESS gRPC, Trojan WS, Hysteria2, ShadowTLS,
    Shadowsocks, SOCKS5 and HTTP proxy)
  - one public-port host per config using the @auto placeholder (the address
    and port people open the panel with)
  - one sample user with a working subscription path
  - the 4-day renewal window
"""

from __future__ import annotations

import ipaddress
import logging
import os
import re
import secrets
import uuid
from datetime import timedelta
from urllib.parse import urlsplit

from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from kata.config import settings
from kata.core.status import new_credentials
from kata.db import (
    Admin,
    Group,
    Host,
    Inbound,
    User,
    kata_group_inbounds,
    get_setting,
    set_setting,
    utcnow,
)
from kata.security import hash_password

logger = logging.getLogger("kata.autoboot")

AUTO_ADDRESS = "@auto"
DEFAULTS_SCHEMA = 2

_DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
_SKIP_HOSTS = {
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
    "::1",
}

DEFAULT_INBOUNDS: tuple[dict[str, str | int], ...] = (
    {"tag": "kata-vless-ws", "protocol": "vless", "port": 10001, "network": "ws", "prefix": "/kata-ws/", "remark": "⚡ KATA VLESS WS"},
    {"tag": "kata-vmess-ws", "protocol": "vmess", "port": 10002, "network": "ws", "prefix": "/kata-vmess/", "remark": "💎 KATA VMess WS"},
    {"tag": "kata-vless-hu", "protocol": "vless", "port": 10003, "network": "httpupgrade", "prefix": "/kata-hu/", "remark": "🌙 KATA VLESS HTTPUpgrade"},
    {"tag": "kata-vless-grpc", "protocol": "vless", "port": 10004, "network": "grpc", "prefix": "kata-grpc-", "remark": "🚀 KATA VLESS gRPC"},
    {"tag": "kata-trojan-ws", "protocol": "trojan", "port": 10005, "network": "ws", "prefix": "/kata-trojan/", "remark": "🔥 KATA Trojan WS"},
    {"tag": "kata-hysteria2", "protocol": "hysteria2", "port": 0, "network": "udp", "prefix": "", "remark": "⚡ KATA Hysteria2"},
    {"tag": "kata-shadowtls", "protocol": "shadowtls", "port": 10007, "network": "tcp", "prefix": "", "remark": "🛡 KATA ShadowTLS + VLESS"},
    {"tag": "kata-shadowsocks", "protocol": "shadowsocks", "port": 10008, "network": "tcp", "prefix": "", "remark": "💠 KATA Shadowsocks"},
    {"tag": "kata-socks", "protocol": "socks", "port": 10009, "network": "tcp", "prefix": "", "remark": "🧦 KATA SOCKS5"},
    {"tag": "kata-http", "protocol": "http", "port": 10010, "network": "tcp", "prefix": "", "remark": "🌐 KATA HTTP Proxy"},
)


def valid_public_host(raw: str | None) -> str:
    """Return a normalized public hostname/IP, or an empty string."""
    value = (raw or "").strip().lower()
    if not value:
        return ""
    if "://" in value:
        value = (urlsplit(value).hostname or "").lower()
        if not value:
            return ""
    if value.startswith("["):
        value = value[1:].split("]", 1)[0]
    elif value.count(":") == 1:
        value = value.split(":", 1)[0]
    value = value.rstrip(".")
    if not value:
        return ""
    try:
        ip = ipaddress.ip_address(value)
        if str(ip) in _SKIP_HOSTS or ip.is_loopback or ip.is_unspecified:
            return ""
        return str(ip)
    except ValueError:
        pass
    if not _DOMAIN_RE.match(value):
        return ""
    if value in _SKIP_HOSTS or value.endswith(".railway.internal") or value.endswith(".local"):
        return ""
    return value


def detect_env_domain() -> str:
    """Public panel domain from environment, if the platform gives one."""
    for name in ("KATA_PUBLIC_DOMAIN", "PUBLIC_DOMAIN", "SERVER_HOSTNAME"):
        host = valid_public_host(os.getenv(name))
        if host:
            return host
    return ""


def detect_env_address() -> str:
    """Default proxy address from environment (not the panel host)."""
    for name in ("KATA_SERVER_ADDRESS", "KATA_PROXY_ADDRESS"):
        host = valid_public_host(os.getenv(name))
        if host:
            return host
    return ""


async def learn_panel_origin(session: AsyncSession, raw_host: str | None, port: int, scheme: str) -> bool:
    """Remember the address people use to open this panel (for runtime display)."""
    host = valid_public_host(raw_host)
    if not host or not (0 < int(port) < 65536):
        return False
    changed = False
    if str(await get_setting(session, "panel_host", "") or "") != host:
        await set_setting(session, "panel_host", host)
        changed = True
    if int(await get_setting(session, "panel_port", 0) or 0) != int(port):
        await set_setting(session, "panel_port", int(port))
        changed = True
    if str(await get_setting(session, "panel_scheme", "") or "") != scheme:
        await set_setting(session, "panel_scheme", scheme)
        changed = True
    if changed:
        logger.info("panel origin learned: %s://%s:%s", scheme, host, port)
    return changed


def _inbound_path(inbound: Inbound) -> str:
    stream = inbound.stream_settings or {}
    network = str(stream.get("network") or inbound.network or "").lower()
    if network == "ws":
        return str((stream.get("wsSettings") or {}).get("path") or "/")
    if network == "httpupgrade":
        return str((stream.get("httpupgradeSettings") or {}).get("path") or "/")
    if network == "xhttp":
        return str((stream.get("xhttpSettings") or {}).get("path") or "/")
    return str((stream.get("wsSettings") or {}).get("path") or "/")


def _build_default_inbound(spec: dict[str, str | int], port: int) -> Inbound:
    protocol = str(spec["protocol"])
    network = str(spec["network"])
    stream: dict = {"network": network, "security": "none", "sockopt": {"tcpNoDelay": True}}
    blob: dict = {}
    if network == "ws":
        path = f"{spec['prefix']}{uuid.uuid4().hex[:12]}"
        stream["wsSettings"] = {"path": path}
    elif network == "httpupgrade":
        path = f"{spec['prefix']}{uuid.uuid4().hex[:12]}"
        stream["httpupgradeSettings"] = {"path": path}
    elif network == "grpc":
        stream["grpcSettings"] = {"serviceName": f"{spec['prefix']}{uuid.uuid4().hex[:8]}"}
    if protocol == "vless":
        blob["decryption"] = "none"
    elif protocol == "hysteria2":
        stream["security"] = "tls"
        blob["sni"] = settings.hy2_sni
        blob["obfs_password"] = secrets.token_hex(8)
    elif protocol == "shadowtls":
        blob["sni"] = settings.shadowtls_sni
    elif protocol == "shadowsocks":
        blob["method"] = "aes-256-gcm"
        blob["password"] = secrets.token_urlsafe(18)
    return Inbound(
        tag=str(spec["tag"]),
        protocol=protocol,
        listen="127.0.0.1",
        port=port,
        network=network,
        security="tls" if protocol == "hysteria2" else "none",
        remark=str(spec["remark"]),
        settings=blob,
        stream_settings=stream,
        sniffing={"enabled": True, "destOverride": ["http", "tls", "quic"], "routeOnly": True},
    )


async def _seed_content(session: AsyncSession, owner: Admin) -> None:
    created: list[str] = []

    group = (await session.execute(select(Group).order_by(Group.id).limit(1))).scalar_one_or_none()
    if group is None:
        group = Group(name="Kata Default", description="گروه پیش‌فرض که خودکار ساخته شد")
        session.add(group)
        await session.flush()
        created.append("group")

    group_inbound_ids = set(
        (
            await session.execute(
                select(kata_group_inbounds.c.inbound_id).where(kata_group_inbounds.c.group_id == group.id)
            )
        )
        .scalars()
        .all()
    )
    existing = {
        inbound.tag: inbound
        for inbound in (await session.execute(select(Inbound))).scalars().unique().all()
    }

    # Upgrade older default inbounds/hosts to the local-core layout once.
    schema = int(await get_setting(session, "defaults_schema", 0) or 0)
    if schema < DEFAULTS_SCHEMA and existing:
        seed_ids = {inb.id for tag, inb in existing.items() if tag in {str(s["tag"]) for s in DEFAULT_INBOUNDS}}
        for index, spec in enumerate(DEFAULT_INBOUNDS):
            inbound = existing.get(str(spec["tag"]))
            if inbound is None:
                continue
            port = int(spec["port"]) if int(spec["port"]) else settings.port
            fresh = _build_default_inbound(spec, port)
            inbound.protocol = fresh.protocol
            inbound.listen = fresh.listen
            inbound.port = fresh.port
            inbound.network = fresh.network
            inbound.security = fresh.security
            inbound.settings = fresh.settings
            inbound.stream_settings = fresh.stream_settings
            inbound.node_id = None
            session.add(inbound)
        old_hosts = list((await session.execute(select(Host))).scalars().unique().all())
        for host in old_hosts:
            managed = bool(host.auto_key) and (host.auto_key.startswith("base:") or host.auto_key.startswith("loc:"))
            legacy_seed = (
                not host.auto_key
                and host.inbound_id in seed_ids
                and int(host.port or 0) == 443
                and str(host.security or "").lower() == "tls"
            )
            if managed or legacy_seed:
                await session.delete(host)
        await session.flush()

    base_port = int(os.getenv("KATA_LOCAL_PROXY_PORT", "10001"))
    for index, spec in enumerate(DEFAULT_INBOUNDS):
        inbound = existing.get(str(spec["tag"]))
        if inbound is None:
            port = int(spec["port"]) if int(spec["port"]) else settings.port
            inbound = _build_default_inbound(spec, port or (base_port + index))
            session.add(inbound)
            await session.flush()
            created.append(str(spec["tag"]))
        if inbound.id not in group_inbound_ids:
            await session.execute(insert(kata_group_inbounds).values(group_id=group.id, inbound_id=inbound.id))
            group_inbound_ids.add(inbound.id)

    from kata.core.locations import sync_location_hosts

    synced = await sync_location_hosts(session)
    if synced.get("created") or synced.get("deleted"):
        created.append(f"hosts+{synced['created']}-{synced['deleted']}")

    first_username = (os.getenv("KATA_FIRST_USER") or "kata_user1").strip() or "kata_user1"
    user = (await session.execute(select(User).order_by(User.id).limit(1))).scalar_one_or_none()
    if user is None:
        user = User(
            username=first_username,
            credentials=new_credentials(),
            status="active",
            data_limit=None,
            used_traffic=0,
            expire_at=utcnow() + timedelta(days=30),
            note="کاربر نمونه که خودکار ساخته شد",
            admin_id=owner.id,
        )
        user.groups.append(group)
        session.add(user)
        created.append("user")

    if await get_setting(session, "renew_at", None) is None:
        await set_setting(session, "renew_at", (utcnow() + timedelta(days=settings.renew_days)).isoformat())

    await session.commit()
    if created:
        logger.info("auto-seeded defaults: %s", ", ".join(created))


async def auto_bootstrap(session: AsyncSession) -> None:
    """Idempotent first-boot setup. Safe to call on every start."""
    if not settings.auto_setup:
        return

    owner = (await session.execute(select(Admin).order_by(Admin.id).limit(1))).scalar_one_or_none()
    if owner is None:
        username = (os.getenv("KATA_OWNER_USERNAME") or "admin").strip() or "admin"
        env_password = (os.getenv("KATA_OWNER_PASSWORD") or "").strip()
        password = env_password or "admin"
        owner = Admin(username=username, password_hash=hash_password(password), role="owner")
        session.add(owner)
        await session.commit()
        await session.refresh(owner)
        if env_password:
            logger.info("Auto-created owner '%s' from KATA_OWNER_PASSWORD.", username)
        else:
            logger.warning(
                "Auto-created owner '%s' with default password 'admin'. Change it in Settings.",
                username,
            )
            if settings.auto_login:
                await set_setting(session, "login_hint", f"{username} / {password}")

    panel_host = detect_env_domain()
    if panel_host and not await get_setting(session, "panel_host", None):
        await set_setting(session, "panel_host", panel_host)
        await set_setting(session, "panel_scheme", "https")
        await set_setting(session, "panel_port", 443)

    owner_row = (await session.execute(select(Admin).order_by(Admin.id).limit(1))).scalar_one_or_none()
    if owner_row is not None:
        await _seed_content(session, owner_row)
    await set_setting(session, "defaults_schema", DEFAULTS_SCHEMA)
    await set_setting(session, "bootstrapped", True)


__all__ = [
    "AUTO_ADDRESS",
    "DEFAULT_INBOUNDS",
    "auto_bootstrap",
    "detect_env_address",
    "detect_env_domain",
    "learn_panel_origin",
    "valid_public_host",
]
