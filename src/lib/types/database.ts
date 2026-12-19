export type PostPlatform = "instagram" | string;

export type PostType = "image" | "carousel" | "reel";

export type PostStatus =
  | "captured"
  | "downloaded"
  | "analyzed"
  | "organized"
  | "failed"
  | "needs_detail";

export type MediaKind = "image" | "video" | "thumbnail";

export type MediaProcessingStatus =
  | "pending"
  | "downloaded"
  | "analyzed"
  | "cleaned"
  | "failed";

export type AssignedBy = "ai" | "user" | "rule";

export type JobStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type ContentType =
  | "recipe"
  | "tutorial"
  | "travel"
  | "opinion"
  | "product"
  | "inspiration"
  | "other";

export interface PostRow {
  id: string;
  shortcode: string | null;
  source_platform: PostPlatform;
  url: string;
  author_handle: string | null;
  caption: string | null;
  post_type: PostType | null;
  posted_at: string | null;
  saved_collection: string | null;
  status: PostStatus;
  error: string | null;
  notes: string | null;
  is_favourite: boolean;
  content_hash: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MediaRow {
  id: string;
  post_id: string;
  kind: MediaKind;
  source_url: string | null;
  storage_path: string | null;
  mime_type: string | null;
  file_size: number | null;
  position: number;
  processing_status: MediaProcessingStatus;
  error: string | null;
  created_at: string;
}

export interface AnalysisRow {
  id: string;
  post_id: string;
  title: string | null;
  summary: string | null;
  full_description: string | null;
  transcript: string | null;
  on_screen_text: string | null;
  key_points: string[];
  entities: Array<Record<string, unknown> | string>;
  topics: string[];
  tags: string[];
  content_type: ContentType | string | null;
  model_used: string | null;
  analysis_version: number;
  input_tokens: number | null;
  output_tokens: number | null;
  processing_cost: number | null;
  processing_duration_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  description: string | null;
  parent_id: string | null;
  user_edited: boolean;
  created_at: string;
}

export interface PostCategoryRow {
  id: string;
  post_id: string;
  category_id: string;
  assigned_by: AssignedBy;
  created_at: string;
}

export interface JobRow {
  id: string;
  post_id: string | null;
  type: string;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  payload: Record<string, unknown>;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface CategoryRuleRow {
  id: string;
  match_type: "author";
  match_value: string;
  category_id: string;
  created_at: string;
}

export interface PairingTokenRow {
  id: string;
  label: string;
  token_hash: string;
  token_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface SyncLogRow {
  id: string;
  source: "extension" | "import" | "worker" | "system" | "assistant";
  event_type: string;
  message: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface NoteRow {
  id: string;
  post_id: string | null;
  author_type: "user" | "ai";
  content: string;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeChunkRow {
  id: string;
  post_id: string;
  source_field: string;
  chunk_index: number;
  content: string;
  embedding_model: string | null;
  content_hash: string | null;
  token_count: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type PostRelationType =
  | "similar"
  | "follow_up"
  | "contradicts"
  | "same_topic"
  | "user_linked";

export interface PostRelationRow {
  id: string;
  source_post_id: string;
  target_post_id: string;
  relation_type: PostRelationType;
  score: number | null;
  created_by: "ai" | "user";
  notes: string | null;
  created_at: string;
}

export interface ChatScopeFilters {
  categoryId?: string | null;
  postType?: PostType | null;
  sourcePlatform?: string | null;
  favouritesOnly?: boolean;
}

export interface ChatCitation {
  post_id: string;
  shortcode: string | null;
  url: string;
  title: string | null;
  author_handle: string | null;
  post_type: PostType | null;
  source_fields: string[];
  snippet: string | null;
  similarity: number | null;
}

export type SuggestedActionType =
  | "save_ai_note"
  | "open_category_filter"
  | "queue_unanalyzed_posts"
  | "export_cited_posts";

export interface SuggestedNextStep {
  id: string;
  kind: "prompt" | "action";
  label: string;
  prompt?: string;
  action_type?: SuggestedActionType;
  action_payload?: Record<string, unknown>;
  reason?: string;
}

export interface ChatSessionRow {
  id: string;
  title: string;
  scope_filters: ChatScopeFilters;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRow {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  citations: ChatCitation[];
  suggested_next_steps: SuggestedNextStep[];
  retrieval_metadata: Record<string, unknown>;
  model_used: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  processing_cost: number | null;
  processing_duration_ms: number | null;
  created_at: string;
}
