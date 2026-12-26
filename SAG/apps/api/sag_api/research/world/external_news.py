"""PIT-Locked, SSRF-Safe External News & Policy Events reader (`external_news` tool).

Combines:
1. Core PG `policy_events` (US Federal Register trade remedies, strictly `published_at <= as_of_date`).
2. Google News RSS (VI and/or EN) with strict `pubDate <= as_of_date` fail-closed PIT filtering.

Security & Epistemic Invariants:
- Fixed HTTPS domain allowlist (`news.google.com`, `www.federalregister.gov`); redirects disabled.
- Rejects XML DTD/ENTITY declarations before parsing.
- Returns ONLY headline, source, publication date, and short snippet (never full articles).
- Tagged `[NEWS-n]` (low-tier external evidence; NEVER allowed as numeric inputs to `[CALC-n]`).
"""

from __future__ import annotations

import asyncio
import email.utils
import html
import logging
import re
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from typing import Any, Literal
from urllib.parse import urlencode, urlparse

import httpx

logger = logging.getLogger(__name__)

ALLOWED_EXTERNAL_NEWS_HOSTS: frozenset[str] = frozenset(
    {
        "news.google.com",
        "www.federalregister.gov",
    }
)

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_XML_UNSAFE_DECL_RE = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


def assert_allowed_news_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError(f"Disallowed URL scheme in external_news: {parsed.scheme!r}")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_EXTERNAL_NEWS_HOSTS:
        raise ValueError(f"Disallowed host in external_news: {host!r}")
    return url


def _clean_snippet(raw: str, *, max_chars: int = 220) -> str:
    txt = html.unescape(_HTML_TAG_RE.sub(" ", raw or ""))
    txt = re.sub(r"\s+", " ", txt).strip()
    if len(txt) > max_chars:
        return txt[: max_chars - 3].rstrip() + "..."
    return txt


def parse_google_news_rss_pit(
    xml_text: str,
    *,
    as_of_date: date,
    max_items: int = 6,
) -> list[dict[str, Any]]:
    """Parse Google News RSS XML strictly filtering `pubDate <= as_of_date` (fail-closed on missing/future dates)."""
    raw = (xml_text or "").strip()
    if not raw or _XML_UNSAFE_DECL_RE.search(raw):
        return []
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        logger.warning("external_news RSS parse error: %s", exc)
        return []

    items_out: list[dict[str, Any]] = []
    for item in root.findall(".//item"):
        title = _clean_snippet(item.findtext("title") or "", max_chars=180)
        pub_raw = (item.findtext("pubDate") or "").strip()
        link = (item.findtext("link") or "").strip()
        desc = _clean_snippet(item.findtext("description") or "", max_chars=220)
        source_el = item.find("source")
        source_name = (source_el.text or "").strip() if source_el is not None else "Google News"

        if not title or not pub_raw:
            continue
        try:
            pub_dt = email.utils.parsedate_to_datetime(pub_raw)
            pub_d = pub_dt.date()
        except (TypeError, ValueError):
            continue

        # Strict PIT gate (G4 = 0%): drop ANY item published after `as_of_date`!
        if pub_d > as_of_date:
            continue

        items_out.append(
            {
                "title": title,
                "source": source_name or "Google News",
                "published_date": pub_d.isoformat(),
                "snippet": desc,
                "url": link,
                "origin": "google_news_rss",
            }
        )
        if len(items_out) >= max_items:
            break
    return items_out


async def fetch_google_news_rss(
    query: str,
    *,
    as_of_date: date,
    lang: Literal["vi", "en", "both"] = "vi",
    max_items: int = 5,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Fetch PIT-locked Google News RSS search results over fixed allowlisted HTTPS host."""
    clean_q = " ".join((query or "").split()).strip()
    if not clean_q:
        return []

    # Google News `before:YYYY-MM-DD` is exclusive of the boundary date; pass `as_of_date + 1 day`
    # and enforce exact `pub_d <= as_of_date` fail-closed inside `parse_google_news_rss_pit`.
    before_str = (as_of_date + timedelta(days=1)).isoformat()
    q_with_pit = f"{clean_q} before:{before_str}"

    locales: list[tuple[str, str, str]] = []
    if lang in ("vi", "both"):
        locales.append(("vi", "VN", "VN:vi"))
    if lang in ("en", "both"):
        locales.append(("en-US", "US", "US:en"))

    owns_client = client is None
    http = client or httpx.AsyncClient(
        timeout=httpx.Timeout(8.0),
        headers={"User-Agent": "AIInvest-ResearchNews/1.0"},
        follow_redirects=False,
    )
    collected: list[dict[str, Any]] = []
    seen_titles: set[str] = set()
    try:
        async def _fetch_locale(hl: str, gl: str, ceid: str) -> list[dict[str, Any]]:
            qs = urlencode({"q": q_with_pit, "hl": hl, "gl": gl, "ceid": ceid})
            url = assert_allowed_news_url(f"https://news.google.com/rss/search?{qs}")
            try:
                resp = await http.get(url)
                if resp.status_code != 200:
                    logger.warning("external_news Google News RSS (%s) HTTP %s", hl, resp.status_code)
                    return []
                return parse_google_news_rss_pit(
                    resp.text,
                    as_of_date=as_of_date,
                    max_items=max_items,
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("external_news Google News RSS (%s) failed: %s", hl, exc)
                return []

        per_locale = await asyncio.gather(*(_fetch_locale(hl, gl, ceid) for hl, gl, ceid in locales))
        for parsed in per_locale:
            for row in parsed:
                tkey = row["title"].casefold()
                if tkey not in seen_titles:
                    seen_titles.add(tkey)
                    collected.append(row)
        return collected[:max_items]
    finally:
        if owns_client:
            await http.aclose()
