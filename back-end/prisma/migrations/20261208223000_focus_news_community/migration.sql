-- Remove half-baked earnings polls tables/column to focus Community Hub strictly on News & Fundamental Discussion
DROP INDEX IF EXISTS "posts_prediction_poll_id_key";
ALTER TABLE "posts" DROP COLUMN IF EXISTS "prediction_poll_id";

DROP TABLE IF EXISTS "community_earnings_votes";
DROP TABLE IF EXISTS "community_earnings_polls";

-- Add index to accelerate news feed queries by doc_type and published_date
CREATE INDEX IF NOT EXISTS "idx_knowledge_doc_type_pub"
    ON "knowledge_documents"("doc_type", "published_date" DESC, "id" DESC);
