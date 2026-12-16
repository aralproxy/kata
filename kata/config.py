from __future__ import annotations

import os
import secrets
from pathlib import Path

from dotenv import load_dotenv  # type: ignore

load_dotenv()


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _first_port() -> int:
    """Pick the public port KataBump injects, newest panels use SERVER_PORT."""
    for name in ("SERVER_PORT", "PORT", "ALLOCATION_PORT", "NODE_PORT", "KATA_PORT"):
        raw = (os.getenv(name) or "").strip()
        if raw.isdigit():
            port = int(raw)
            if 0 < port < 65536:
                return port
    return 3000


def _first_env(*names: str) -> str:
    for name in names:
        value = (os.getenv(name) or "").strip()
        if value:
            return value
    return ""


class Settings:
    def __init__(self) -> None:
        self.app_name: str = os.getenv("KATA_APP_NAME", "KATA")
        self.host: str = os.getenv("HOST", "0.0.0.0")
        self.port: int = _first_port()

        # Katabump containers are not persistent volumes.  ``./data`` lives in
        # /home/container and survives restarts, not a rebuild of the server.
        self.data_dir: Path = Path(os.getenv("KATA_DATA_DIR", "./data")).expanduser().resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)

        self.trusted_proxy_headers: bool = _env_bool("TRUSTED_PROXY_HEADERS", False)
        self.debug: bool = _env_bool("DEBUG", False)
        self.jwt_ttl_hours: int = int(os.getenv("KATA_JWT_TTL_HOURS", "24"))
        self.scheduler_interval: int = max(10, int(os.getenv("KATA_SCHEDULER_INTERVAL", "30")))
        self.sub_path_prefix: str = os.getenv("KATA_SUB_PATH_PREFIX", "/sub")
        self.default_server_address: str = _first_env("KATA_SERVER_ADDRESS", "KATA_PROXY_ADDRESS") or "127.0.0.1"
        self.public_domain: str = _first_env("KATA_PUBLIC_DOMAIN", "PUBLIC_DOMAIN")
        self.default_sub_title: str = os.getenv("KATA_SUB_TITLE", "KATA Subscription")
        self.default_support_url: str = os.getenv("KATA_SUPPORT_URL", "")
        self.default_update_interval_hours: int = int(os.getenv("KATA_SUB_UPDATE_INTERVAL_HOURS", "12"))
        self.auto_setup: bool = _env_bool("KATA_AUTO_SETUP", True)
        self.auto_login: bool = _env_bool("KATA_AUTO_LOGIN", False)

        # --- KataBump free plan facts (documented at docs.katabump.com) -------
        self.plan_name: str = "Free"
        self.plan_ram_mb: int = 308
        self.plan_disk_mb: int = 716
        self.plan_cpu_percent: int = 25
        self.renew_days: int = max(1, int(os.getenv("KATA_RENEW_DAYS", "4")))
        self.max_locations: int = 128

        # Local sing-box core runs inside the container (control + proxy).
        self.local_core_enabled: bool = True
        self.scanner_enabled: bool = False
        self.hy2_sni: str = os.getenv("KATA_HY2_SNI", "www.google.com")
        self.shadowtls_sni: str = os.getenv("KATA_SHADOWTLS_SNI", "www.microsoft.com")

        self.xray_config_path: Path = self.data_dir / "kata_core_config.json"
        self.database_url: str = self._resolve_database_url()
        self.secret_key: str = self._resolve_secret()

    def _resolve_database_url(self) -> str:
        raw = os.getenv("KATA_DATABASE_URL", "").strip()
        if raw:
            if raw.startswith("sqlite:///"):
                raw = "sqlite+aiosqlite:///" + raw[len("sqlite:///"):]
            elif not raw.startswith("sqlite+aiosqlite:///"):
                raw = f"sqlite+aiosqlite:///{self.data_dir / 'kata.db'}"
            return raw
        return f"sqlite+aiosqlite:///{self.data_dir / 'kata.db'}"

    def _resolve_secret(self) -> str:
        env_secret = os.getenv("KATA_SECRET_KEY", "").strip()
        if env_secret:
            return env_secret
        path = self.data_dir / "secret.key"
        if path.exists():
            value = path.read_text().strip()
            if value:
                return value
        value = secrets.token_urlsafe(48)
        path.write_text(value)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        return value

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


settings = Settings()
