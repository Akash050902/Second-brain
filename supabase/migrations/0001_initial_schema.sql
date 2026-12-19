-- Second Brain (Part 1) — Initial Database Schema
-- Target: Supabase PostgreSQL with pgvector

-- =============================================================================
-- 1. Extensions
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- =============================================================================
-- 2. Shared Helper Functions
-- =============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 3. Core Tables
-- =============================================================================

-- 3.1 posts
CREATE TABLE IF NOT EXISTS public.posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shortcode TEXT UNIQUE,
  source_platform TEXT NOT NULL DEFAULT 'instagram',
  url TEXT NOT NULL,
  author_handle TEXT,
  caption TEXT,
  post_type TEXT CHECK (post_type IS NULL OR post_type IN ('image', 'carousel', 'reel')),
  posted_at TIMESTAMPTZ,
  saved_collection TEXT,
  status TEXT NOT NULL DEFAULT 'captured'
    CHECK (status IN ('captured', 'downloaded', 'analyzed', 'organized', 'failed', 'needs_detail')),
  error TEXT,
  notes TEXT,
  is_favourite BOOLEAN NOT NULL DEFAULT false,
  content_hash TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_vector TSVECTOR,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_posts_status ON public.posts (status);
CREATE INDEX IF NOT EXISTS idx_posts_post_type ON public.posts (post_type);
CREATE INDEX IF NOT EXISTS idx_posts_author_handle ON public.posts (author_handle);
CREATE INDEX IF NOT EXISTS idx_posts_is_favourite ON public.posts (is_favourite) WHERE is_favourite = true;
CREATE INDEX IF NOT EXISTS idx_posts_created_at ON public.posts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_url ON public.posts (url);
CREATE INDEX IF NOT EXISTS idx_posts_search_vector ON public.posts USING GIN (search_vector);

CREATE OR REPLACE FUNCTION public.posts_update_search_vector()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', COALESCE(NEW.author_handle, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(NEW.saved_collection, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(NEW.caption, '')), 'C') ||
    setweight(to_tsvector('english', COALESCE(NEW.notes, '')), 'D');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_posts_search_vector ON public.posts;
CREATE TRIGGER trg_posts_search_vector
  BEFORE INSERT OR UPDATE OF author_handle, saved_collection, caption, notes
  ON public.posts
  FOR EACH ROW
  EXECUTE FUNCTION public.posts_update_search_vector();

DROP TRIGGER IF EXISTS trg_posts_updated_at ON public.posts;
CREATE TRIGGER trg_posts_updated_at
  BEFORE UPDATE ON public.posts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.2 media
CREATE TABLE IF NOT EXISTS public.media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'thumbnail')),
  source_url TEXT,
  storage_path TEXT,
  mime_type TEXT,
  file_size BIGINT,
  position INTEGER NOT NULL DEFAULT 0,
  processing_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'downloaded', 'analyzed', 'cleaned', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_post_id_position ON public.media (post_id, position);
CREATE INDEX IF NOT EXISTS idx_media_processing_status ON public.media (processing_status);

-- 3.3 analysis
CREATE TABLE IF NOT EXISTS public.analysis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL UNIQUE REFERENCES public.posts(id) ON DELETE CASCADE,
  title TEXT,
  summary TEXT,
  full_description TEXT,
  transcript TEXT,
  on_screen_text TEXT,
  key_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  entities JSONB NOT NULL DEFAULT '[]'::jsonb,
  topics TEXT[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  content_type TEXT,
  model_used TEXT,
  analysis_version INTEGER NOT NULL DEFAULT 1,
  input_tokens INTEGER,
  output_tokens INTEGER,
  processing_cost NUMERIC(12, 6),
  processing_duration_ms INTEGER,
  search_vector TSVECTOR,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_analysis_content_type ON public.analysis (content_type);
CREATE INDEX IF NOT EXISTS idx_analysis_topics ON public.analysis USING GIN (topics);
CREATE INDEX IF NOT EXISTS idx_analysis_tags ON public.analysis USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_analysis_search_vector ON public.analysis USING GIN (search_vector);

CREATE OR REPLACE FUNCTION public.analysis_update_search_vector()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', COALESCE(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(array_to_string(NEW.topics, ' '), '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(array_to_string(NEW.tags, ' '), '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(NEW.summary, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(NEW.full_description, '')), 'C') ||
    setweight(to_tsvector('english', COALESCE(NEW.transcript, '')), 'C') ||
    setweight(to_tsvector('english', COALESCE(NEW.on_screen_text, '')), 'C');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_analysis_search_vector ON public.analysis;
CREATE TRIGGER trg_analysis_search_vector
  BEFORE INSERT OR UPDATE OF title, summary, full_description, transcript, on_screen_text, topics, tags
  ON public.analysis
  FOR EACH ROW
  EXECUTE FUNCTION public.analysis_update_search_vector();

DROP TRIGGER IF EXISTS trg_analysis_updated_at ON public.analysis;
CREATE TRIGGER trg_analysis_updated_at
  BEFORE UPDATE ON public.analysis
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.4 categories
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  user_edited BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_unique_name_parent
  ON public.categories (lower(name), COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON public.categories (parent_id);

-- 3.5 post_categories
CREATE TABLE IF NOT EXISTS public.post_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL CHECK (assigned_by IN ('ai', 'user', 'rule')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_post_categories_post_id ON public.post_categories (post_id);
CREATE INDEX IF NOT EXISTS idx_post_categories_category_id ON public.post_categories (category_id);

-- Ensure manual user category assignments cannot be overwritten by AI or rules
CREATE OR REPLACE FUNCTION public.protect_user_category_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.assigned_by = 'user' AND NEW.assigned_by <> 'user' THEN
    RAISE EXCEPTION 'Manual user category assignment cannot be overwritten by %', NEW.assigned_by;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_category_assignment ON public.post_categories;
CREATE TRIGGER trg_protect_user_category_assignment
  BEFORE UPDATE ON public.post_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_user_category_assignment();

-- 3.6 jobs
CREATE TABLE IF NOT EXISTS public.jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID REFERENCES public.posts(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prevent duplicate active jobs for the same post and job type
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_unique_active_per_post
  ON public.jobs (post_id, type)
  WHERE post_id IS NOT NULL AND status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_jobs_status_created_at ON public.jobs (status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_jobs_post_id ON public.jobs (post_id);

-- 3.7 category_rules
CREATE TABLE IF NOT EXISTS public.category_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_type TEXT NOT NULL CHECK (match_type IN ('author')),
  match_value TEXT NOT NULL,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_type, match_value, category_id)
);

CREATE INDEX IF NOT EXISTS idx_category_rules_lookup
  ON public.category_rules (match_type, lower(match_value));

-- =============================================================================
-- 4. Security, Logging & Part 2 Extensibility Tables
-- =============================================================================

-- 4.1 Pairing tokens for Chrome extension (server stores SHA-256 hash only)
CREATE TABLE IF NOT EXISTS public.pairing_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL DEFAULT 'Chrome Extension',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pairing_tokens_active
  ON public.pairing_tokens (token_hash)
  WHERE revoked_at IS NULL;

-- 4.2 Extensible notes table (User & AI notes for future features)
CREATE TABLE IF NOT EXISTS public.notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID REFERENCES public.posts(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('user', 'ai')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notes_post_id ON public.notes (post_id);

DROP TRIGGER IF EXISTS trg_notes_updated_at ON public.notes;
CREATE TRIGGER trg_notes_updated_at
  BEFORE UPDATE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 4.3 Schema-ready RAG / pgvector chunks table (NOT populated in Part 1)
CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  source_field TEXT NOT NULL,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  embedding vector(1536),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, source_field, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_post_id ON public.knowledge_chunks (post_id);

-- 4.4 Sync & worker activity log
CREATE TABLE IF NOT EXISTS public.sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL CHECK (source IN ('extension', 'import', 'worker', 'system')),
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_created_at ON public.sync_logs (created_at DESC);

-- =============================================================================
-- 5. Full-Text Search Helper (Keyword Search across Posts + Analysis)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.search_library_posts(query_text TEXT, max_results INTEGER DEFAULT 50)
RETURNS TABLE (
  post_id UUID,
  rank REAL
)
LANGUAGE sql
STABLE
AS $$
  WITH q AS (
    SELECT websearch_to_tsquery('english', query_text) AS tsq
  )
  SELECT
    p.id AS post_id,
    (
      COALESCE(ts_rank_cd(p.search_vector, q.tsq), 0) * 0.6 +
      COALESCE(ts_rank_cd(a.search_vector, q.tsq), 0) * 1.4
    )::REAL AS rank
  FROM public.posts p
  CROSS JOIN q
  LEFT JOIN public.analysis a ON a.post_id = p.id
  WHERE
    (p.search_vector @@ q.tsq) OR
    (a.search_vector @@ q.tsq)
  ORDER BY rank DESC, p.created_at DESC
  LIMIT max_results;
$$;

-- =============================================================================
-- 6. Row Level Security (Single-User Private Deployment)
-- =============================================================================
-- All server-side routes use the Supabase service_role key after verifying
-- the private app session. Anon has zero direct database privileges.

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pairing_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

-- =============================================================================
-- 7. Private Media Storage Bucket (Supabase Storage)
-- =============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit)
    VALUES ('media', 'media', false, 104857600) -- 100 MB per object
    ON CONFLICT (id) DO NOTHING;
  END IF;
END;
$$;
