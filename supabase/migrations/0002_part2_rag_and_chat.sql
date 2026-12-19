-- Second Brain (Part 2) — RAG Vector Search, Knowledge Relations & Chat Sessions
-- Target: Supabase PostgreSQL with pgvector

-- =============================================================================
-- 1. Extend knowledge_chunks for Idempotent Embeddings & Chunk Keyword Search
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE public.knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_model TEXT,
  ADD COLUMN IF NOT EXISTS content_hash TEXT,
  ADD COLUMN IF NOT EXISTS token_count INTEGER,
  ADD COLUMN IF NOT EXISTS search_vector TSVECTOR;

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_source_field
  ON public.knowledge_chunks (post_id, source_field);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_search_vector
  ON public.knowledge_chunks USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding_hnsw
  ON public.knowledge_chunks
  USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE OR REPLACE FUNCTION public.knowledge_chunks_update_search_vector()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector := to_tsvector('english', COALESCE(NEW.content, ''));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_knowledge_chunks_search_vector ON public.knowledge_chunks;
CREATE TRIGGER trg_knowledge_chunks_search_vector
  BEFORE INSERT OR UPDATE OF content
  ON public.knowledge_chunks
  FOR EACH ROW
  EXECUTE FUNCTION public.knowledge_chunks_update_search_vector();

-- Backfill search_vector for any pre-existing rows
UPDATE public.knowledge_chunks
SET search_vector = to_tsvector('english', COALESCE(content, ''))
WHERE search_vector IS NULL;

-- =============================================================================
-- 2. Vector Similarity & Filtered Retrieval RPC
-- =============================================================================
CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  query_embedding vector(1536),
  match_count INTEGER DEFAULT 24,
  min_similarity REAL DEFAULT 0.2,
  filter_category_id UUID DEFAULT NULL,
  filter_post_type TEXT DEFAULT NULL,
  filter_favourites_only BOOLEAN DEFAULT false
)
RETURNS TABLE (
  chunk_id UUID,
  post_id UUID,
  source_field TEXT,
  chunk_index INTEGER,
  content TEXT,
  metadata JSONB,
  similarity REAL
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    kc.id AS chunk_id,
    kc.post_id,
    kc.source_field,
    kc.chunk_index,
    kc.content,
    kc.metadata,
    (1 - (kc.embedding <=> query_embedding))::REAL AS similarity
  FROM public.knowledge_chunks kc
  INNER JOIN public.posts p ON p.id = kc.post_id
  WHERE kc.embedding IS NOT NULL
    AND (1 - (kc.embedding <=> query_embedding)) >= min_similarity
    AND (filter_post_type IS NULL OR p.post_type = filter_post_type)
    AND (NOT filter_favourites_only OR p.is_favourite = true)
    AND (
      filter_category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.post_categories pc
        LEFT JOIN public.categories c ON c.id = pc.category_id
        WHERE pc.post_id = p.id
          AND (pc.category_id = filter_category_id OR c.parent_id = filter_category_id)
      )
    )
  ORDER BY kc.embedding <=> query_embedding ASC
  LIMIT GREATEST(1, LEAST(match_count, 100));
$$;

-- =============================================================================
-- 3. Knowledge Relationships Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.post_relations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  target_post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL
    CHECK (relation_type IN ('similar', 'follow_up', 'contradicts', 'same_topic', 'user_linked')),
  score REAL,
  created_by TEXT NOT NULL DEFAULT 'ai' CHECK (created_by IN ('ai', 'user')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_post_id, target_post_id, relation_type),
  CHECK (source_post_id <> target_post_id)
);

CREATE INDEX IF NOT EXISTS idx_post_relations_source ON public.post_relations (source_post_id);
CREATE INDEX IF NOT EXISTS idx_post_relations_target ON public.post_relations (target_post_id);

-- =============================================================================
-- 4. Conversational Assistant Sessions & Messages
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL DEFAULT 'New Conversation',
  scope_filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at
  ON public.chat_sessions (updated_at DESC);

DROP TRIGGER IF EXISTS trg_chat_sessions_updated_at ON public.chat_sessions;
CREATE TRIGGER trg_chat_sessions_updated_at
  BEFORE UPDATE ON public.chat_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_next_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  retrieval_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  processing_cost NUMERIC(12, 6),
  processing_duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session_created
  ON public.chat_messages (session_id, created_at ASC);

CREATE OR REPLACE FUNCTION public.touch_chat_session_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.chat_sessions
  SET updated_at = now()
  WHERE id = NEW.session_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chat_messages_touch_session ON public.chat_messages;
CREATE TRIGGER trg_chat_messages_touch_session
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_chat_session_updated_at();

-- =============================================================================
-- 5. Allow Assistant Events in sync_logs
-- =============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sync_logs_source_check'
      AND conrelid = 'public.sync_logs'::regclass
  ) THEN
    ALTER TABLE public.sync_logs DROP CONSTRAINT sync_logs_source_check;
  END IF;

  ALTER TABLE public.sync_logs
    ADD CONSTRAINT sync_logs_source_check
    CHECK (source IN ('extension', 'import', 'worker', 'system', 'assistant'));
END;
$$;

-- =============================================================================
-- 6. Row Level Security & Explicit Role Grants (Single-User Private Deployment)
-- =============================================================================
ALTER TABLE public.post_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

GRANT ALL ON TABLE public.post_relations TO service_role;
GRANT ALL ON TABLE public.chat_sessions TO service_role;
GRANT ALL ON TABLE public.chat_messages TO service_role;
GRANT ALL ON TABLE public.knowledge_chunks TO service_role;
GRANT EXECUTE ON FUNCTION public.match_knowledge_chunks(vector(1536), INTEGER, REAL, UUID, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.touch_chat_session_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.knowledge_chunks_update_search_vector() TO service_role;
