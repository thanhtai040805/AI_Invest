-- Additive secondary indexes for `knowledge_unit_edges` hot-path 2-hop PPR and edge signal lookups.
-- Safe to apply on existing deployments without table rewrites or destructive changes.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_knowledge_unit_edges_source_target
    ON knowledge_unit_edges (source_unit_id, target_unit_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_unit_edges_target
    ON knowledge_unit_edges (target_unit_id);

COMMIT;
