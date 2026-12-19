import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const format = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "json";
  const rawIds = (request.nextUrl.searchParams.get("ids") ?? "").trim();
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const filterIds = rawIds
    ? Array.from(
        new Set(
          rawIds
            .split(",")
            .map((s) => s.trim())
            .filter((s) => uuidRegex.test(s))
        )
      ).slice(0, 100)
    : [];

  const supabase = await createSupabaseServerClient();

  let postsQuery = supabase
    .from("posts")
    .select(
      "id, shortcode, source_platform, url, author_handle, caption, post_type, posted_at, saved_collection, status, error, notes, is_favourite, created_at, updated_at, media(id, kind, source_url, storage_path, mime_type, file_size, position, processing_status, error), analysis(title, summary, full_description, transcript, on_screen_text, key_points, entities, topics, tags, content_type, model_used, input_tokens, output_tokens, processing_cost, processing_duration_ms), post_categories(assigned_by, category:categories(id, name, parent_id))"
    )
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (filterIds.length > 0) {
    postsQuery = postsQuery.in("id", filterIds);
  }

  const [postsRes, categoriesRes, rulesRes] = await Promise.all([
    postsQuery,
    supabase
      .from("categories")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("category_rules")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
  ]);

  if (postsRes.error) {
    return NextResponse.json({ error: postsRes.error.message }, { status: 500 });
  }

  const posts = postsRes.data ?? [];
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (format === "json") {
    const payload = {
      exported_at: new Date().toISOString(),
      post_count: posts.length,
      categories: categoriesRes.data ?? [],
      category_rules: rulesRes.data ?? [],
      posts,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="second-brain-export-${dateStamp}.json"`,
      },
    });
  }

  // CSV export
  const headers = [
    "id",
    "shortcode",
    "source_platform",
    "url",
    "author_handle",
    "post_type",
    "status",
    "is_favourite",
    "saved_collection",
    "categories",
    "ai_title",
    "content_type",
    "ai_summary",
    "full_description",
    "transcript",
    "on_screen_text",
    "topics",
    "tags",
    "caption",
    "notes",
    "posted_at",
    "created_at",
  ];

  const lines = [headers.join(",")];

  for (const row of posts) {
    const analysis = Array.isArray(row.analysis)
      ? row.analysis[0]
      : row.analysis;

    const postCats = ((row.post_categories ?? []) as Array<{
      category: { name: string } | { name: string }[] | null;
    }>)
      .map((pc) => {
        const c = Array.isArray(pc.category) ? pc.category[0] : pc.category;
        return c?.name;
      })
      .filter(Boolean)
      .join("; ");

    const values = [
      row.id,
      row.shortcode,
      row.source_platform,
      row.url,
      row.author_handle,
      row.post_type,
      row.status,
      row.is_favourite,
      row.saved_collection,
      postCats,
      analysis?.title,
      analysis?.content_type,
      analysis?.summary,
      analysis?.full_description,
      analysis?.transcript,
      analysis?.on_screen_text,
      Array.isArray(analysis?.topics) ? analysis.topics.join("; ") : "",
      Array.isArray(analysis?.tags) ? analysis.tags.join("; ") : "",
      row.caption,
      row.notes,
      row.posted_at,
      row.created_at,
    ];

    lines.push(values.map(csvEscape).join(","));
  }

  return new NextResponse(lines.join("\r\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="second-brain-export-${dateStamp}.csv"`,
    },
  });
}
