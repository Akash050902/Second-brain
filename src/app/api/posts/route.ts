import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limitParam = Number(request.nextUrl.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(1, Math.trunc(limitParam)), 500)
    : 100;

  const supabase = await createSupabaseServerClient();
  const [postsRes, catsRes] = await Promise.all([
    supabase
      .from("posts")
      .select(
        "id, shortcode, source_platform, url, author_handle, caption, post_type, saved_collection, status, error, posted_at, created_at, media(id, kind, position, processing_status, storage_path, error), analysis(title, content_type), post_categories(category_id, assigned_by, category:categories(id, name, parent_id))",
        { count: "exact" }
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase
      .from("categories")
      .select("id, name, parent_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
  ]);

  if (postsRes.error) {
    return NextResponse.json(
      { error: postsRes.error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({
    posts: postsRes.data ?? [],
    total: postsRes.count ?? 0,
    categories: catsRes.data ?? [],
  });
}
