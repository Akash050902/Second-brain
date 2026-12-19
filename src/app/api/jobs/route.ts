import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { recoverStaleRunningJobs } from "@/lib/jobs/analysis-worker";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  await recoverStaleRunningJobs(2, { supabase, userId: user.id });

  const [
    pendingRes,
    runningRes,
    completedRes,
    failedRes,
    recentJobsRes,
    analysesRes,
  ] = await Promise.all([
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "pending"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "running"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "completed"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "failed"),
    supabase
      .from("jobs")
      .select(
        "id, post_id, type, status, attempts, last_error, started_at, completed_at, created_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("analysis")
      .select(
        "id, post_id, title, summary, content_type, model_used, input_tokens, output_tokens, processing_cost, processing_duration_ms, transcript, on_screen_text, key_points, tags, created_at, post:posts(shortcode, url, post_type, author_handle)"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  const analyses = analysesRes.data ?? [];
  const totalEstimatedCostUsd = Number(
    analyses
      .reduce((sum, a) => sum + Number(a.processing_cost ?? 0), 0)
      .toFixed(6)
  );

  return NextResponse.json({
    counts: {
      pending: pendingRes.count ?? 0,
      running: runningRes.count ?? 0,
      completed: completedRes.count ?? 0,
      failed: failedRes.count ?? 0,
    },
    totalEstimatedCostUsd,
    jobs: recentJobsRes.data ?? [],
    analyses,
  });
}
