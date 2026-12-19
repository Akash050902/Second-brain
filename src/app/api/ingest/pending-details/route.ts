import { NextRequest } from "next/server";
import {
  authorizeIngestRequest,
  buildIngestCorsHeaders,
  jsonWithIngestCors,
} from "@/lib/ingest/http";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export async function OPTIONS(request: NextRequest) {
  return new Response(null, {
    status: 204,
    headers: buildIngestCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const auth = await authorizeIngestRequest(request);
  if (!auth.ok) return auth.response;

  const limitParam = Number(request.nextUrl.searchParams.get("limit") ?? "25");
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(1, Math.trunc(limitParam)), 100)
    : 25;

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("posts")
    .select("id, shortcode, url, post_type, status, metadata")
    .eq("user_id", auth.userId)
    .in("status", ["captured", "downloaded", "needs_detail"])
    .order("created_at", { ascending: true })
    .limit(limit * 4);

  if (error) {
    return jsonWithIngestCors(
      request,
      { error: error.message },
      { status: 500 }
    );
  }

  const pending = (data ?? [])
    .filter((row) => {
      if (row.status === "needs_detail") return true;
      const meta = (row.metadata as Record<string, unknown> | null) ?? {};
      return meta.capture_pass !== 2;
    })
    .slice(0, limit)
    .map((row) => ({
      id: row.id,
      shortcode: row.shortcode,
      url: row.url,
      post_type: row.post_type,
      status: row.status,
    }));

  return jsonWithIngestCors(
    request,
    { posts: pending },
    {
      status: 200,
      headers: {
        "X-RateLimit-Remaining": String(auth.rate.remaining),
      },
    }
  );
}
