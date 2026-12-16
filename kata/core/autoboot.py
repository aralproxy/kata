"""Zero-touch bootstrap for KATA Panel on KataBump.

First boot creates:
  - the owner account (KATA_OWNER_USERNAME / KATA_OWNER_PASSWORD, or a random
    password printed once in the container console and stored in
    data/initial_credentials.txt)
  - the "Kata Default" group with 12 ready-made configs (data only; nothing is
    executed inside the KataBump container)
  - one base host per config using the @node placeholder, so links follow the
    external node you bind the inbound to
  - one sample user with a working subscription path once a node is bound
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

AUTO_ADDRESS = "@node"

_DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
_SKIP_HOSTS = {
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
    "::1",
}

DEFAULT_INBOUNDS: tuple[dict[str, str | int], ...] = (
    {"tag": "kata-vless-ws", "protocol": "vless", "port": 10001, "network": "ws", "prefix": "/ws/", "remark": "⚡ KATA VLESS WS", "fingerprint": "chrome"},
    {"tag": "kata-vless-ws-2", "protocol": "vless", "port": 10002, "network": "ws", "prefix": "/stream/", "remark": "🚀 KATA VLESS WS 2", "fingerprint": "firefox"},
    {"tag": "kata-trojan-ws", "protocol": "trojan", "port": 10003, "network": "ws", "prefix": "/live/", "remark": "🔥 KATA Trojan WS", "fingerprint": "safari"},
    {"tag": "kata-vmess-ws", "protocol": "vmess", "port": 10004, "network": "ws", "prefix": "/gw/", "remark": "💎 KATA VMess WS", "fingerprint": "edge"},
    {"tag": "kata-vless-hu", "protocol": "vless", "port": 10005, "network": "httpupgrade", "prefix": "/cdn/", "remark": "🌙 KATA VLESS HTTPUpgrade", "fingerprint": "ios"},
    {"tag": "kata-vless-xhttp", "protocol": "vless", "port": 10006, "network": "xhttp", "prefix": "/xh/", "remark": "⚡ KATA VLESS XHTTP", "fingerprint": "chrome"},
    {"tag": "kata-vmess-hu", "protocol": "vmess", "port": 10007, "network": "httpupgrade", "prefix": "/vh/", "remark": "💎 KATA VMess HTTPUpgrade", "fingerprint": "firefox"},
    {"tag": "kata-vmess-xhttp", "protocol": "vmess", "port": 10008, "network": "xhttp", "prefix": "/vx/", "remark": "💎 KATA VMess XHTTP", "fingerprint": "edge"},
    {"tag": "kata-trojan-hu", "protocol": "trojan", "port": 10009, "network": "httpupgrade", "prefix": "/th/", "remark": "🔥 KATA Trojan HTTPUpgrade", "fingerprint": "safari"},
    {"tag": "kata-trojan-xhttp", "protocol": "trojan", "port": 10010, "network": "xhttp", "prefix": "/tx/", "remark": "🔥 KATA Trojan XHTTP", "fingerprint": "ios"},
    {"tag": "kata-vless-ws-3", "protocol": "vless", "port": 10011, "network": "ws", "prefix": "/edge/", "remark": "🌊 KATA VLESS WS 3", "fingerprint": "chrome"},
    {"tag": "kata-vless-hu-2", "protocol": "vless", "port": 10012, "network": "httpupgrade", "prefix": "/static/", "remark": "🌙 KATA VLESS HTTPUpgrade 2", "fingerprint": "firefox"},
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
    network = str(spec["network"])
    path = f"{spec['prefix']}{uuid.uuid4()}"
    stream: dict = {"network": network, "security": "none", "sockopt": {"tcpNoDelay": True}}
    if network == "ws":
        stream["wsSettings"] = {"path": path, "heartbeatPeriod": 30}
    elif network == "httpupgrade":
        stream["httpupgradeSettings"] = {"path": path}
    elif network == "xhttp":
        stream["xhttpSettings"] = {"path": path, "mode": "auto"}
    blob: dict = {}
    if spec["protocol"] == "vless":
        blob["decryption"] = "none"
    return Inbound(
        tag=str(spec["tag"]),
        protocol=str(spec["protocol"]),
        listen="127.0.0.1",
        port=port,
        network=network,
        security="none",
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

    base_port = int(os.getenv("KATA_LOCAL_PROXY_PORT", "10001"))
    for index, spec in enumerate(DEFAULT_INBOUNDS):
        inbound = existing.get(str(spec["tag"]))
        if inbound is None:
            inbound = _build_default_inbound(spec, base_port + index)
            session.add(inbound)
            await session.flush()
            created.append(str(spec["tag"]))
        if inbound.id not in group_inbound_ids:
            await session.execute(insert(kata_group_inbounds).values(group_id=group.id, inbound_id=inbound.id))
            group_inbound_ids.add(inbound.id)

        has_host = (
            await session.execute(select(Host.id).where(Host.inbound_id == inbound.id).limit(1))
        ).first()
        if has_host is None:
            session.add(
                Host(
                    inbound_id=inbound.id,
                    remark=str(spec["remark"]),
                    address=AUTO_ADDRESS,
                    port=443,
                    sni=AUTO_ADDRESS,
                    host_header=AUTO_ADDRESS,
                    path=_inbound_path(inbound),
                    security="tls",
                    alpn="http/1.1",
                    fingerprint=str(spec["fingerprint"]),
                    priority=0,
                )
            )
            created.append(f"{spec['tag']}-host")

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
        generated = not bool(env_password)
        password = env_password or secrets.token_urlsafe(9)
        owner = Admin(username=username, password_hash=hash_password(password), role="owner")
        session.add(owner)
        await session.commit()
        await session.refresh(owner)
        if generated:
            creds_path = settings.data_dir / "initial_credentials.txt"
            try:
                creds_path.write_text(
                    f"KATA Panel initial owner credentials\nusername: {username}\npassword: {password}\n"
                    "Change this password from Settings after the first login.\n",
                    encoding="utf-8",
                )
                os.chmod(creds_path, 0o600)
            except OSError:
                pass
            logger.warning(
                "Auto-created owner '%s' with generated password: %s (also saved to %s). Change it in Settings.",
                username, password, creds_path,
            )
            if settings.auto_login:
                await set_setting(session, "login_hint", f"{username} / {password}")
        else:
            logger.info("Auto-created owner '%s' from KATA_OWNER_PASSWORD.", username)

    panel_host = detect_env_domain()
    if panel_host and not await get_setting(session, "panel_host", None):
        await set_setting(session, "panel_host", panel_host)
        await set_setting(session, "panel_scheme", "https")
        await set_setting(session, "panel_port", 443)

    owner_row = (await session.execute(select(Admin).order_by(Admin.id).limit(1))).scalar_one_or_none()
    if owner_row is not None:
        await _seed_content(session, owner_row)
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
