import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { enqueueSamplePosts } from "@/lib/jobs/analysis-worker";
import { indexPostKnowledgeChunks } from "@/lib/rag/indexing";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const saveAiNoteSchema = z.object({
  action_type: z.literal("save_ai_note"),
  postId: z.string().uuid(),
  content: z.string().trim().min(1).max(10_000).optional(),
  messageId: z.string().uuid().optional(),
});

const openCategorySchema = z.object({
  action_type: z.literal("open_category_filter"),
  categoryId: z.string().uuid(),
});

const queueUnanalyzedSchema = z.object({
  action_type: z.literal("queue_unanalyzed_posts"),
  limit: z.number().int().min(1).max(20).optional(),
});

const exportCitedSchema = z.object({
  action_type: z.literal("export_cited_posts"),
  postIds: z.array(z.string().uuid()).min(1).max(100),
  format: z.enum(["json", "csv"]).optional(),
});

const chatActionSchema = z.discriminatedUnion("action_type", [
  saveAiNoteSchema,
  openCategorySchema,
  queueUnanalyzedSchema,
  exportCitedSchema,
]);

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = chatActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid action payload" },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const payload = parsed.data;

  try {
    if (payload.action_type === "save_ai_note") {
      let noteContent = payload.content?.trim() ?? "";
      if (!noteContent && payload.messageId) {
        const { data: msgRow } = await supabase
          .from("chat_messages")
          .select("content")
          .eq("id", payload.messageId)
          .eq("user_id", user.id)
          .maybeSingle();
        noteContent = ((msgRow?.content as string | undefined) ?? "").trim();
      }
      if (!noteContent) {
        return NextResponse.json(
          { error: "Note content or messageId is required." },
          { status: 400 }
        );
      }

      const { data: postExists } = await supabase
        .from("posts")
        .select("id")
        .eq("id", payload.postId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!postExists) {
        return NextResponse.json({ error: "Post not found" }, { status: 404 });
      }

      const { data: note, error: noteErr } = await supabase
        .from("notes")
        .insert({
          user_id: user.id,
          post_id: payload.postId,
          author_type: "ai",
          content: noteContent.slice(0, 8000),
        })
        .select("*")
        .single();

      if (noteErr || !note) {
        throw new Error(noteErr?.message ?? "Failed to save AI note");
      }

      // Re-index chunks best-effort so the AI note is searchable in future RAG queries
      await indexPostKnowledgeChunks(payload.postId, {
        scope: { supabase, userId: user.id },
      }).catch(() => null);

      await supabase.from("sync_logs").insert({
        user_id: user.id,
        source: "assistant",
        event_type: "save_ai_note",
        message: `Saved AI takeaway note on post ${payload.postId}.`,
        details: { postId: payload.postId, noteId: note.id },
      });

      return NextResponse.json({
        ok: true,
        action_type: payload.action_type,
        note,
        message: "Saved takeaway to AI notes and updated vector index.",
      });
    }

    if (payload.action_type === "open_category_filter") {
      const { data: cat } = await supabase
        .from("categories")
        .select("id, name")
        .eq("id", payload.categoryId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!cat) {
        return NextResponse.json(
          { error: "Category not found" },
          { status: 404 }
        );
      }

      return NextResponse.json({
        ok: true,
        action_type: payload.action_type,
        redirectUrl: `/library?category=${cat.id}`,
        message: `Opening category "${cat.name}".`,
      });
    }

    if (payload.action_type === "queue_unanalyzed_posts") {
      const queued = await enqueueSamplePosts(payload.limit ?? 20, {
        supabase,
        userId: user.id,
      });
      await supabase.from("sync_logs").insert({
        user_id: user.id,
        source: "assistant",
        event_type: "queue_unanalyzed_posts",
        message: `Queued ${queued.enqueued} unanalyzed post(s) from assistant suggestion.`,
        details: queued,
      });

      return NextResponse.json({
        ok: true,
        action_type: payload.action_type,
        ...queued,
        redirectUrl: "/sync",
        message:
          queued.enqueued > 0
            ? `Queued ${queued.enqueued} unanalyzed post(s). Open Sync & Jobs to run analysis.`
            : "All eligible posts are already queued or analyzed.",
      });
    }

    // export_cited_posts
    const format = payload.format ?? "csv";
    const downloadUrl = `/api/export?format=${format}&ids=${encodeURIComponent(
      payload.postIds.join(",")
    )}`;
    return NextResponse.json({
      ok: true,
      action_type: payload.action_type,
      downloadUrl,
      message: `Prepared ${format.toUpperCase()} export for ${payload.postIds.length} cited post(s).`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to execute action.",
      },
      { status: 500 }
    );
  }
}
