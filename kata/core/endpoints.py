from __future__ import annotations

import base64
from typing import Any

from kata.config import settings
from kata.core.links import Endpoint
from kata.db import Host, Inbound, User

_AUTO = {"@auto", "@node"}


def _stream(inbound: Inbound) -> dict[str, Any]:
    return inbound.stream_settings or {}


def _network(inbound: Inbound) -> str:
    stream = _stream(inbound)
    return str(stream.get("network") or inbound.network or "tcp").lower()


def _security(inbound: Inbound, host: Host | None) -> str:
    if host is not None and host.security:
        return host.security.lower()
    stream = _stream(inbound)
    return str(stream.get("security") or inbound.security or "none").lower()


def _is_auto(value: str | None) -> bool:
    return value is None or value == "" or value in _AUTO


def _transport_values(inbound: Inbound, host: Host | None) -> dict[str, str | None]:
    stream = _stream(inbound)
    network = _network(inbound)
    security = _security(inbound, host)
    sni = host.sni if host and host.sni and host.sni not in _AUTO else None
    host_header = host.host_header if host and host.host_header and host.host_header not in _AUTO else None
    path = host.path if host and host.path else None
    service_name = None
    if network == "ws":
        ws = stream.get("wsSettings") or {}
        path = path or ws.get("path") or "/"
        host_header = host_header or (ws.get("headers") or {}).get("Host")
        if not sni:
            sni = host_header
    elif network == "grpc":
        service_name = path or (stream.get("grpcSettings") or {}).get("serviceName") or ""
        path = None
    elif network == "xhttp":
        xhttp = stream.get("xhttpSettings") or {}
        path = path or xhttp.get("path") or "/"
        host_header = host_header or xhttp.get("host")
    elif network == "httpupgrade":
        hu = stream.get("httpupgradeSettings") or {}
        path = path or hu.get("path") or "/"
        host_header = host_header or hu.get("host")
    elif network in {"h2", "http"}:
        h2 = stream.get("httpSettings") or {}
        path = path or h2.get("path") or "/"
        if not host_header:
            hosts = h2.get("host") or []
            host_header = hosts[0] if isinstance(hosts, list) and hosts else None
    tls_settings = stream.get("tlsSettings") or {}
    reality = stream.get("realitySettings") or {}
    if security == "reality":
        sni = sni or reality.get("serverName")
    elif security == "tls":
        sni = sni or tls_settings.get("serverName")
    return {
        "sni": sni,
        "host": host_header,
        "path": path,
        "service_name": service_name,
        "alpn": host.alpn if host and host.alpn else None,
        "fingerprint": (host.fingerprint if host and host.fingerprint else None)
        or reality.get("fingerprint")
        or tls_settings.get("fingerprint"),
        "reality_public_key": reality.get("publicKey"),
        "reality_short_id": reality.get("shortId"),
    }


def _resolve_address(value: str | None, default_address: str, node_address: str | None = None) -> str | None:
    if value is None or value == "":
        return None
    if value in _AUTO:
        return node_address or default_address
    return value


def build_endpoints(
    user: User,
    inbounds: list[Inbound],
    server_address: str | None = None,
    public_host: str | None = None,
    public_port: int | None = None,
) -> list[Endpoint]:
    default_address = public_host or server_address or settings.default_server_address
    port_default = int(public_port or settings.port)
    creds = user.credentials or {}
    endpoints: list[Endpoint] = []
    for inbound in inbounds:
        if inbound.is_disabled:
            continue
        proto = inbound.protocol.lower()
        active_hosts = [h for h in (inbound.hosts or []) if not h.is_disabled]
        node_address = inbound.node.address if inbound.node is not None else None
        base_address = node_address or default_address
        rows: list[Host | None] = (
            sorted(active_hosts, key=lambda h: (h.priority, h.id)) if active_hosts else [None]
        )
        blob = inbound.settings or {}
        network = _network(inbound)
        if proto == "hysteria2":
            network = "udp"
        elif proto in {"shadowtls", "socks", "http", "shadowsocks"}:
            network = "tcp"
        for host in rows:
            details = _transport_values(inbound, host)
            address = (
                _resolve_address(host.address, default_address, node_address)
                if host is not None
                else base_address
            )
            host_port = host.port if host is not None and host.port else 0
            port = int(host_port or port_default)
            security = _security(inbound, host)
            sni = details["sni"]
            if sni in _AUTO:
                sni = default_address
            uuid = creds.get("uuid")
            password = None
            username = None
            method = None
            flow = None
            flow_map = blob.get("flow") if isinstance(blob.get("flow"), dict) else None
            if flow_map and user.id is not None:
                flow = flow_map.get(str(user.id))
            if not flow:
                flow = blob.get("user_flow") or None
            obfs = None
            obfs_password = None
            service_name = details["service_name"]
            path = details["path"]

            if proto == "trojan":
                password = creds.get("password")
            elif proto == "shadowsocks":
                method = str(blob.get("method") or "aes-256-gcm").lower()
                password = str(blob.get("password") or "")
                security = "none"
                uuid = None
            elif proto == "hysteria2":
                security = "tls"
                network = "udp"
                password = creds.get("password")
                obfs = "salamander"
                obfs_password = str(blob.get("obfs_password") or "")
                sni = str(blob.get("sni") or settings.hy2_sni)
                uuid = None
                path = None
                service_name = None
            elif proto == "shadowtls":
                security = "tls"
                network = "tcp"
                password = str(creds.get("stls_password") or creds.get("password") or "")
                sni = str(blob.get("sni") or settings.shadowtls_sni)
                path = None
                service_name = None
                obfs = None
            elif proto == "socks" or proto == "http":
                security = "none"
                network = "tcp"
                username = user.username
                password = creds.get("password")
                uuid = None
                path = None
                service_name = None
            endpoints.append(
                Endpoint(
                    remark=(host.remark if host else None) or inbound.remark or inbound.tag,
                    address=address,
                    port=port,
                    protocol=proto,
                    network=network,
                    security=security,
                    uuid=uuid,
                    username=username,
                    password=password,
                    method=method,
                    sni=sni,
                    host=details["host"],
                    path=path,
                    service_name=service_name,
                    flow=flow,
                    alpn=details["alpn"],
                    fingerprint=details["fingerprint"],
                    reality_public_key=details["reality_public_key"],
                    reality_short_id=details["reality_short_id"],
                    obfs=obfs,
                    obfs_password=obfs_password,
                )
            )
    return endpoints


def encode_links(endpoints: list[Endpoint]) -> str:
    from kata.core.links import build_link

    links = [link for link in (build_link(ep) for ep in endpoints) if link]
    return base64.b64encode("\n".join(links).encode()).decode()
