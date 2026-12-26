"""100%-Free World-Data Hub adapters (`ai-engine` owns Core PG ETL; `SAG` reads Core PG read-only).

Zero paid APIs, strict SSRF host allowlist, explicit `source_health` reporting (zero silent pass).
"""

from app.infrastructure.external_api.world_data.base import (
    ALLOWED_WORLD_DATA_HOSTS,
    AdapterFetchResult,
    assert_allowed_url,
)

__all__ = [
    "ALLOWED_WORLD_DATA_HOSTS",
    "AdapterFetchResult",
    "assert_allowed_url",
]
