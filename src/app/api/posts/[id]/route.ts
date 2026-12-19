import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { fetchHydratedPostsByIds } from "@/lib/library/queries";
import { indexPostKnowledgeChunks } from "@/lib/rag/indexing";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const uuidSchema = z.string().uuid();

const patchPostSchema = z.object({
  notes: z.string().max(20000).nullable().optional(),
  is_favourite: z.boolean().optional(),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid post id" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (request.nextUrl.searchParams.get("hydrated") === "1") {
    const map = await fetchHydratedPostsByIds([id], {
      supabase,
      userId: user.id,
    });
    const card = map.get(id);
    if (!card) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }
    return NextResponse.json({ post: card });
  }

  const { data, error } = await supabase
    .from("posts")
    .select(
      "*, media(*), analysis(*), post_categories(category_id, assigned_by, category:categories(id, name, parent_id))"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }

  return NextResponse.json({ post: data });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid post id" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid post update" },
      { status: 400 }
    );
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;
  if (parsed.data.is_favourite !== undefined) {
    patch.is_favourite = parsed.data.is_favourite;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: "No fields provided to update" },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("posts")
    .update(patch)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id, notes, is_favourite, updated_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Re-index knowledge chunks when user notes change (best-effort, non-blocking for Part 1)
  if (parsed.data.notes !== undefined) {
    await indexPostKnowledgeChunks(id, {
      scope: { supabase, userId: user.id },
    }).catch(() => null);
  }

  return NextResponse.json({ post: data });
}
