-- Community Social v2: Bookmarks & Interactive Poll Votes (additive, zero breaking changes)

CREATE TABLE IF NOT EXISTS "community_bookmarks" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "post_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "community_bookmarks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "community_bookmarks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "community_bookmarks_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_bookmarks_user_post" ON "community_bookmarks"("user_id", "post_id");
CREATE INDEX IF NOT EXISTS "idx_comm_bookmarks_user_created" ON "community_bookmarks"("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "community_poll_votes" (
  "id" TEXT NOT NULL,
  "post_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "option_id" VARCHAR(32) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "community_poll_votes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "community_poll_votes_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "community_poll_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_poll_votes_post_user" ON "community_poll_votes"("post_id", "user_id");
CREATE INDEX IF NOT EXISTS "idx_comm_poll_votes_post" ON "community_poll_votes"("post_id");
