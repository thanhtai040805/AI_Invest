"""SAG Operations & Disaster Recovery CLI Tool (Phase 11 Hardening).

Provides unified operational access for:
1. Rebuilding Qdrant search index from PostgreSQL source of truth
2. Rolling back blue-green Knowledge Routing Tree candidates
3. Inspecting route decision cache and operational metrics

Strictly adheres to Ponytail principles: minimal code, stdlib argparse,
direct reuse of existing rebuild_service and tree_rollback_service.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path
from typing import Any

_APP_ROOT = Path(__file__).resolve().parent.parent
if str(_APP_ROOT) not in sys.path:
    sys.path.insert(0, str(_APP_ROOT))

from sag_api.core.config import settings  # noqa: E402
from sag_api.core.db import SessionLocal  # noqa: E402
from sag_api.core.logging import get_logger  # noqa: E402

log = get_logger("sag_ops")


async def run_rebuild_qdrant(project_id: str) -> bool:
    """Rebuild Qdrant search index for an entire project from PostgreSQL."""
    from sag_api.sag.engine_manager import EngineManager
    from sag_api.services.rebuild_service import rebuild_search_index_for_project

    if not project_id or not project_id.strip():
        print(json.dumps({"status": "error", "message": "project_id cannot be empty"}), file=sys.stderr)
        return False

    log.info("Starting Qdrant search index rebuild for project_id=%s", project_id)
    engine_manager = EngineManager(settings)
    client = await engine_manager.get_search_unit_qdrant_client()
    embedder = await engine_manager.get_sag_embedding()

    try:
        async with SessionLocal() as session:
            result = await rebuild_search_index_for_project(
                session,
                project_id=project_id,
                qdrant_client=client,
                embedder=embedder,
            )
            print(json.dumps({"status": "success", "result": result}, indent=2))
            return True
    except Exception as error:
        log.error("Rebuild failed: %s", error)
        print(json.dumps({"status": "error", "message": str(error)}), file=sys.stderr)
        return False
    finally:
        if hasattr(client, "aclose"):
            await client.aclose()


async def run_rollback_tree(project_id: str, target_tree_version: str) -> bool:
    """Rollback blue-green routing tree candidate for a project."""
    from sag_api.sag.engine_manager import EngineManager
    from sag_api.services.tree_rollback_service import rollback_tree_candidate

    if not project_id or not project_id.strip():
        print(json.dumps({"status": "error", "message": "project_id cannot be empty"}), file=sys.stderr)
        return False
    if not target_tree_version or not target_tree_version.strip():
        print(json.dumps({"status": "error", "message": "target_tree_version cannot be empty"}), file=sys.stderr)
        return False

    log.info(
        "Executing tree rollback for project_id=%s target_version=%s",
        project_id,
        target_tree_version or "auto-previous",
    )
    engine_manager = EngineManager(settings)
    client = await engine_manager.get_search_unit_qdrant_client()

    try:
        result = await rollback_tree_candidate(
            project_id,
            target_tree_version=target_tree_version,
            qdrant_client=client,
        )
        data = {
            "status": "success",
            "project_id": result.project_id,
            "active_slot": result.active_slot,
            "active_tree_version": result.active_tree_version,
            "active_search_epoch": result.active_search_epoch,
            "retained_previous_tree_version": result.retained_previous_tree_version,
        }
        print(json.dumps(data, indent=2))
        return True
    except Exception as error:
        log.error("Tree rollback failed: %s", error)
        print(json.dumps({"status": "error", "message": str(error)}), file=sys.stderr)
        return False
    finally:
        if hasattr(client, "aclose"):
            await client.aclose()


def run_cache_status() -> None:
    """Display status of route decision cache."""
    from sag_api.services.route_cache_service import route_decision_cache

    status = {
        "scope": "cli_process",
        "enabled": settings.search_route_decision_cache_enabled or route_decision_cache.enabled,
        "current_entries": len(route_decision_cache),
        "max_entries": route_decision_cache.max_entries,
    }
    print(json.dumps(status, indent=2))


async def run_rebuild_foundation_graph(
    *,
    tickers: list[str] | None = None,
    rebuild_all: bool = False,
    tenant_id: str | None = None,
    dry_run: bool = False,
    session_factory: Any = None,
) -> dict[str, Any]:
    """Rebuild KnowledgeUnit epistemic profiles + foundation graph edges (`0` OCR, `0` embedding, `0` LLM).

    Reuses stored `KnowledgeUnit.features_json["dense"]` vectors so no external API calls occur.
    When `dry_run=True`, computes before/after edge counts inside a rolled-back transaction (0 DB writes).
    """
    from sqlalchemy import func, select

    from sag_api.db.models import Document, DocumentVersion, KnowledgeGraphBuild, KnowledgeUnitEdge
    from sag_api.services.knowledge_service import (
        build_financial_knowledge_config,
        persist_project_foundation_graph,
        rebuild_knowledge_version,
    )

    if not rebuild_all and not tickers:
        raise ValueError("Must specify either --tickers or --all")

    normalized_tickers = sorted({t.strip().upper() for t in (tickers or []) if t and t.strip()})
    sf = session_factory if session_factory is not None else SessionLocal
    cfg = build_financial_knowledge_config()

    async with sf() as discover_session:
        stmt = (
            select(Document.tenant_id, Document.project_id)
            .join(DocumentVersion, DocumentVersion.document_id == Document.id)
            .where(
                Document.is_active.is_(True),
                DocumentVersion.search_status.in_(("READY", "SEARCH_READY")),
            )
            .distinct()
            .order_by(Document.tenant_id, Document.project_id)
        )
        if tenant_id:
            stmt = stmt.where(Document.tenant_id == tenant_id.strip())
        if normalized_tickers:
            stmt = stmt.where(Document.project_id.in_(normalized_tickers))
        targets = [(str(tid), str(pid)) for tid, pid in (await discover_session.execute(stmt)).all() if tid and pid]

    reports: list[dict[str, Any]] = []
    for tid, pid in targets:
        async with sf() as session:
            edges_before = int(
                await session.scalar(
                    select(func.count())
                    .select_from(KnowledgeUnitEdge)
                    .join(KnowledgeGraphBuild, KnowledgeGraphBuild.id == KnowledgeUnitEdge.build_id)
                    .where(
                        KnowledgeGraphBuild.tenant_id == tid,
                        KnowledgeGraphBuild.project_id == pid,
                    )
                )
                or 0
            )
            ver_ids = list(
                (
                    await session.scalars(
                        select(DocumentVersion.id)
                        .join(Document, Document.id == DocumentVersion.document_id)
                        .where(
                            Document.tenant_id == tid,
                            Document.project_id == pid,
                            Document.is_active.is_(True),
                            DocumentVersion.search_status.in_(("READY", "SEARCH_READY")),
                        )
                        .order_by(DocumentVersion.id)
                    )
                ).all()
            )
            units_rebuilt = 0
            versions_rebuilt = 0
            for vid in ver_ids:
                units = await rebuild_knowledge_version(session, str(vid), cfg)
                ver_row = await session.get(DocumentVersion, str(vid))
                if ver_row is not None:
                    ver_row.knowledge_status = "DATA_READY"
                units_rebuilt += len(units)
                versions_rebuilt += 1
            await session.flush()

            build = await persist_project_foundation_graph(
                session,
                tenant_id=tid,
                project_id=pid,
                config=cfg,
            )
            build_id = str(build.id) if build is not None else None
            edges_after = (
                int(
                    await session.scalar(
                        select(func.count())
                        .select_from(KnowledgeUnitEdge)
                        .where(KnowledgeUnitEdge.build_id == build_id)
                    )
                    or 0
                )
                if build_id is not None
                else 0
            )

            if dry_run:
                await session.rollback()
            else:
                await session.commit()

            reports.append(
                {
                    "tenant_id": tid,
                    "project_id": pid,
                    "versions_rebuilt": versions_rebuilt,
                    "units_rebuilt": units_rebuilt,
                    "edges_before": edges_before,
                    "edges_after": edges_after,
                    "build_id": build_id,
                    "dry_run": dry_run,
                }
            )

    return {
        "status": "success",
        "dry_run": dry_run,
        "projects_processed": len(reports),
        "total_edges_before": sum(r["edges_before"] for r in reports),
        "total_edges_after": sum(r["edges_after"] for r in reports),
        "projects": reports,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="SAG Operations & Disaster Recovery CLI Tool")
    subparsers = parser.add_subparsers(dest="command", required=True)

    rebuild_parser = subparsers.add_parser("rebuild-qdrant", help="Rebuild Qdrant search index from PostgreSQL")
    rebuild_parser.add_argument("--project-id", required=True, help="Target project ID")

    rollback_parser = subparsers.add_parser(
        "rollback-tree", help="Rollback active routing tree to retained previous version"
    )
    rollback_parser.add_argument("--project-id", required=True, help="Target project ID")
    rollback_parser.add_argument("--target-version", required=True, help="Exact retained tree version to restore")

    subparsers.add_parser("cache-status", help="Inspect this CLI process's in-memory route decision cache")

    fg_parser = subparsers.add_parser(
        "rebuild-foundation-graph",
        help="Rebuild KnowledgeUnit epistemic profiles and foundation graph edges (0 OCR, 0 embedding, 0 LLM)",
    )
    scope_group = fg_parser.add_mutually_exclusive_group(required=True)
    scope_group.add_argument("--tickers", nargs="+", help="One or more ticker symbols (space or comma separated)")
    scope_group.add_argument("--all", action="store_true", dest="rebuild_all", help="Rebuild all active tickers")
    fg_parser.add_argument("--tenant-id", default=None, help="Optional tenant ID filter")
    fg_parser.add_argument("--dry-run", action="store_true", help="Compute edge deltas without committing DB writes")

    args = parser.parse_args()

    success = True
    if args.command == "rebuild-qdrant":
        success = asyncio.run(run_rebuild_qdrant(args.project_id))
    elif args.command == "rollback-tree":
        success = asyncio.run(run_rollback_tree(args.project_id, args.target_version))
    elif args.command == "cache-status":
        run_cache_status()
    elif args.command == "rebuild-foundation-graph":
        flat_tickers: list[str] = []
        for item in args.tickers or []:
            flat_tickers.extend(part.strip() for part in str(item).split(",") if part.strip())
        result = asyncio.run(
            run_rebuild_foundation_graph(
                tickers=flat_tickers or None,
                rebuild_all=bool(args.rebuild_all),
                tenant_id=args.tenant_id,
                dry_run=bool(args.dry_run),
            )
        )
        print(json.dumps(result, indent=2, ensure_ascii=False))

    if not success:
        sys.exit(1)


if __name__ == "__main__":
    main()
