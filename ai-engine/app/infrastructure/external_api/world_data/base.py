"""Shared primitives & SSRF host allowlist for 100%-free World-Data Hub adapters."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import urlparse

import httpx

SourceHealthStatus = Literal["OK", "DEGRADED", "SKIPPED", "ERROR"]

ALLOWED_WORLD_DATA_HOSTS: frozenset[str] = frozenset(
    {
        "api.db.nomics.world",
        "api.stlouisfed.org",
        "scanner.tradingview.com",
        "stock2.finance.sina.com.cn",
        "comtradeapi.un.org",
        "www.federalregister.gov",
    }
)

DEFAULT_USER_AGENT = "AIInvest-WorldDataHub/1.0 (+https://aiinvest.vn)"


def assert_allowed_url(url: str) -> str:
    """Enforce strict HTTPS + fixed host allowlist (SSRF defense-in-depth)."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError(f"Disallowed URL scheme for world_data adapter: {parsed.scheme!r}")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_WORLD_DATA_HOSTS:
        raise ValueError(f"Disallowed host for world_data adapter: {host!r}")
    return url


def build_http_client(timeout: float = 15.0) -> httpx.Client:
    return httpx.Client(
        timeout=httpx.Timeout(timeout),
        headers={"User-Agent": DEFAULT_USER_AGENT},
        follow_redirects=False,
    )


@dataclass
class AdapterFetchResult:
    source: str
    status: SourceHealthStatus
    rows: list[dict[str, Any]] = field(default_factory=list)
    extra_rows: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    error: str | None = None
    detail: dict[str, Any] = field(default_factory=dict)

    def to_health_dict(self) -> dict[str, Any]:
        extra_counts = {k: len(v) for k, v in self.extra_rows.items()}
        return {
            "source": self.source,
            "status": self.status,
            "rows": len(self.rows),
            **({"extra_rows": extra_counts} if extra_counts else {}),
            **({"error": self.error} if self.error else {}),
            **({"detail": self.detail} if self.detail else {}),
        }
