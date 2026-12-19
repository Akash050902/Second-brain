import "server-only";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type {
  ChatCitation,
  ChatMessageRow,
  ChatScopeFilters,
  ChatSessionRow,
  SuggestedNextStep,
} from "@/lib/types/database";

export function deriveSessionTitleFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  if (!clean) return "New Conversation";
  if (clean.length <= 64) return clean;
  return `${clean.slice(0, 61).trimEnd()}…`;
}

export async function listChatSessions(
  limit = 30,
  scope?: ScopedDbContext
): Promise<ChatSessionRow[]> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("chat_sessions")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(Math.min(Math.max(1, limit), 100));

  if (error) {
    throw new Error(`Failed to list chat sessions: ${error.message}`);
  }
  return (data ?? []) as ChatSessionRow[];
}

export async function createChatSession(
  params?: {
    title?: string;
    scopeFilters?: ChatScopeFilters;
  },
  scope?: ScopedDbContext
): Promise<ChatSessionRow> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("chat_sessions")
    .insert({
      user_id: userId,
      title: (params?.title ?? "").trim() || "New Conversation",
      scope_filters: params?.scopeFilters ?? {},
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create chat session");
  }
  return data as ChatSessionRow;
}

export async function getChatSessionWithMessages(
  sessionId: string,
  scope?: ScopedDbContext
): Promise<{
  session: ChatSessionRow;
  messages: ChatMessageRow[];
} | null> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const [sessRes, msgRes] = await Promise.all([
    supabase
      .from("chat_sessions")
      .select("*")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("chat_messages")
      .select("*")
      .eq("session_id", sessionId)
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
  ]);

  if (sessRes.error) {
    throw new Error(`Failed to load chat session: ${sessRes.error.message}`);
  }
  if (!sessRes.data) return null;
  if (msgRes.error) {
    throw new Error(`Failed to load chat messages: ${msgRes.error.message}`);
  }

  return {
    session: sessRes.data as ChatSessionRow,
    messages: (msgRes.data ?? []) as ChatMessageRow[],
  };
}

export async function updateChatSession(
  sessionId: string,
  patch: { title?: string; scopeFilters?: ChatScopeFilters },
  scope?: ScopedDbContext
): Promise<ChatSessionRow> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const updateObj: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    updateObj.title = patch.title.trim() || "Untitled Conversation";
  }
  if (patch.scopeFilters !== undefined) {
    updateObj.scope_filters = patch.scopeFilters;
  }

  const { data, error } = await supabase
    .from("chat_sessions")
    .update(updateObj)
    .eq("id", sessionId)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update chat session");
  }
  return data as ChatSessionRow;
}

export async function deleteChatSession(
  sessionId: string,
  scope?: ScopedDbContext
): Promise<void> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { error } = await supabase
    .from("chat_sessions")
    .delete()
    .eq("id", sessionId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Failed to delete chat session: ${error.message}`);
  }
}

export async function insertChatMessage(
  params: {
    sessionId: string;
    role: "user" | "assistant" | "system";
    content: string;
    citations?: ChatCitation[];
    suggestedNextSteps?: SuggestedNextStep[];
    retrievalMetadata?: Record<string, unknown>;
    modelUsed?: string | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    processingCost?: number | null;
    processingDurationMs?: number | null;
  },
  scope?: ScopedDbContext
): Promise<ChatMessageRow> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("chat_messages")
    .insert({
      user_id: userId,
      session_id: params.sessionId,
      role: params.role,
      content: params.content,
      citations: params.citations ?? [],
      suggested_next_steps: params.suggestedNextSteps ?? [],
      retrieval_metadata: params.retrievalMetadata ?? {},
      model_used: params.modelUsed ?? null,
      input_tokens: params.inputTokens ?? null,
      output_tokens: params.outputTokens ?? null,
      processing_cost: params.processingCost ?? null,
      processing_duration_ms: params.processingDurationMs ?? null,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to save chat message");
  }
  return data as ChatMessageRow;
}
