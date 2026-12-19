-- Second Brain — Multi-User Auth, Per-User Isolation & Row Level Security
-- Target: Supabase PostgreSQL (Email/Password Auth via auth.users)

-- =============================================================================
-- 1. Add user_id Ownership Columns (DEFAULT auth.uid()) to All Core & Part 2 Tables
-- =============================================================================
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.media
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.analysis
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.post_categories
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.category_rules
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.pairing_tokens
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.knowledge_chunks
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.sync_logs
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.post_relations
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.chat_sessions
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();

-- =============================================================================
-- 2. Per-User Indexes & Scoped Uniqueness Constraints
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_posts_user_created_at ON public.posts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_user_status ON public.posts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_media_user_id ON public.media (user_id);
CREATE INDEX IF NOT EXISTS idx_analysis_user_id ON public.analysis (user_id);
CREATE INDEX IF NOT EXISTS idx_categories_user_id ON public.categories (user_id);
CREATE INDEX IF NOT EXISTS idx_post_categories_user_id ON public.post_categories (user_id);
CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON public.jobs (user_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_category_rules_user_id ON public.category_rules (user_id);
CREATE INDEX IF NOT EXISTS idx_pairing_tokens_user_id ON public.pairing_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_notes_user_id ON public.notes (user_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_user_id ON public.knowledge_chunks (user_id, post_id);
CREATE INDEX IF NOT EXISTS idx_sync_logs_user_created_at ON public.sync_logs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_post_relations_user_id ON public.post_relations (user_id);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated_at ON public.chat_sessions (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_user_session ON public.chat_messages (user_id, session_id, created_at ASC);

-- Replace global shortcode uniqueness with per-user shortcode uniqueness
-- Non-partial UNIQUE constraint allows multiple NULL shortcodes per user and supports PostgREST onConflict="user_id,shortcode"
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'posts_shortcode_key'
      AND conrelid = 'public.posts'::regclass
  ) THEN
    ALTER TABLE public.posts DROP CONSTRAINT posts_shortcode_key;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'posts_user_shortcode_unique'
      AND conrelid = 'public.posts'::regclass
  ) THEN
    ALTER TABLE public.posts
      ADD CONSTRAINT posts_user_shortcode_unique UNIQUE (user_id, shortcode);
  END IF;
END;
$$;

-- Replace global category name uniqueness with per-user uniqueness
DROP INDEX IF EXISTS public.idx_categories_unique_name_parent;
CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_unique_name_parent
  ON public.categories (
    user_id,
    lower(name),
    COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

-- =============================================================================
-- 3. User-Scoped Search & Vector Retrieval RPCs
-- =============================================================================
DROP FUNCTION IF EXISTS public.search_library_posts(TEXT, INTEGER);
CREATE OR REPLACE FUNCTION public.search_library_posts(
  query_text TEXT,
  max_results INTEGER DEFAULT 50,
  target_user_id UUID DEFAULT auth.uid()
)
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
    p.user_id = COALESCE(target_user_id, auth.uid())
    AND (
      (p.search_vector @@ q.tsq) OR
      (a.search_vector @@ q.tsq)
    )
  ORDER BY rank DESC, p.created_at DESC
  LIMIT max_results;
$$;

DROP FUNCTION IF EXISTS public.match_knowledge_chunks(vector(1536), INTEGER, REAL, UUID, TEXT, BOOLEAN);
CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  query_embedding vector(1536),
  match_count INTEGER DEFAULT 24,
  min_similarity REAL DEFAULT 0.2,
  filter_category_id UUID DEFAULT NULL,
  filter_post_type TEXT DEFAULT NULL,
  filter_favourites_only BOOLEAN DEFAULT false,
  target_user_id UUID DEFAULT auth.uid()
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
    AND kc.user_id = COALESCE(target_user_id, auth.uid())
    AND p.user_id = COALESCE(target_user_id, auth.uid())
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
-- 4. One-Time Legacy Data Claim Helper for First Registered Account
-- =============================================================================
CREATE OR REPLACE FUNCTION public.claim_legacy_unclaimed_data(target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  already_claimed BOOLEAN;
  has_unclaimed BOOLEAN;
BEGIN
  IF target_user_id IS NULL THEN
    RETURN false;
  END IF;

  -- Serialize first-user claim across concurrent requests
  PERFORM pg_advisory_xact_lock(948271645);

  SELECT (
    EXISTS (SELECT 1 FROM public.posts WHERE user_id IS NOT NULL) OR
    EXISTS (SELECT 1 FROM public.categories WHERE user_id IS NOT NULL) OR
    EXISTS (SELECT 1 FROM public.chat_sessions WHERE user_id IS NOT NULL) OR
    EXISTS (SELECT 1 FROM public.pairing_tokens WHERE user_id IS NOT NULL)
  ) INTO already_claimed;

  IF already_claimed THEN
    RETURN false;
  END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.posts WHERE user_id IS NULL) OR
    EXISTS (SELECT 1 FROM public.categories WHERE user_id IS NULL) OR
    EXISTS (SELECT 1 FROM public.chat_sessions WHERE user_id IS NULL) OR
    EXISTS (SELECT 1 FROM public.pairing_tokens WHERE user_id IS NULL) OR
    EXISTS (SELECT 1 FROM public.sync_logs WHERE user_id IS NULL)
  ) INTO has_unclaimed;

  IF NOT has_unclaimed THEN
    RETURN false;
  END IF;

  UPDATE public.posts SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.media SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.analysis SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.categories SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.post_categories SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.jobs SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.category_rules SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.pairing_tokens SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.notes SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.knowledge_chunks SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.sync_logs SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.post_relations SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.chat_sessions SET user_id = target_user_id WHERE user_id IS NULL;
  UPDATE public.chat_messages SET user_id = target_user_id WHERE user_id IS NULL;

  RETURN true;
END;
$$;

-- =============================================================================
-- 5. Strict Per-User Row Level Security & Role Grants
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'posts',
    'media',
    'analysis',
    'categories',
    'post_categories',
    'jobs',
    'category_rules',
    'pairing_tokens',
    'notes',
    'knowledge_chunks',
    'sync_logs',
    'post_relations',
    'chat_sessions',
    'chat_messages'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Users manage own ' || tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())',
      'Users manage own ' || tbl,
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', tbl);
  END LOOP;
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_library_posts(TEXT, INTEGER, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.match_knowledge_chunks(vector(1536), INTEGER, REAL, UUID, TEXT, BOOLEAN, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_legacy_unclaimed_data(UUID) TO service_role;
