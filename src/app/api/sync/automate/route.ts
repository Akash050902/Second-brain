import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { autoOrganizeLibraryStep } from "@/lib/categories/service";
import {
  enqueueAllEligiblePosts,
  processPendingAnalysisJobs,
} from "@/lib/jobs/analysis-worker";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const automateRequestSchema = z.object({
  action: z.enum(["start", "step", "organize"]),
  concurrency: z.number().int().min(1).max(3).optional(),
  maxJobs: z.number().int().min(1).max(10).optional(),
  batchLimit: z.number().int().min(1).max(60).optional(),
  retryFailed: z.boolean().optional(),
});

async function getPipelineSnapshot(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string
) {
  const [
    totalRes,
    eligibleRes,
    analyzedRes,
    organizedRes,
    failedRes,
    pendingJobsRes,
    runningJobsRes,
    categoriesRes,
  ] = await Promise.all([
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("status", ["captured", "downloaded", "needs_detail"]),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "analyzed"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "organized"),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "failed"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("type", "analyze_post")
      .eq("status", "pending"),
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("type", "analyze_post")
      .eq("status", "running"),
    supabase
      .from("categories")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
  ]);

  return {
    totalPosts: totalRes.count ?? 0,
    eligiblePosts: eligibleRes.count ?? 0,
    analyzedPosts: analyzedRes.count ?? 0,
    organizedPosts: organizedRes.count ?? 0,
    failedPosts: failedRes.count ?? 0,
    pendingJobs: pendingJobsRes.count ?? 0,
    runningJobs: runningJobsRes.count ?? 0,
    categoriesCount: categoriesRes.count ?? 0,
  };
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = automateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const scope = { supabase, userId: user.id };
  const { action } = parsed.data;

  try {
    if (action === "start") {
      const queued = await enqueueAllEligiblePosts({
        retryFailed: Boolean(parsed.data.retryFailed),
        scope,
      });
      const counts = await getPipelineSnapshot(supabase, user.id);
      return NextResponse.json({ ok: true, action, queued, counts });
    }

    if (action === "step") {
      const concurrency = parsed.data.concurrency ?? 3;
      const maxJobs = parsed.data.maxJobs ?? 6;
      const runSummary = await processPendingAnalysisJobs({
        concurrency,
        maxJobs,
        userId: user.id,
      });
      const counts = await getPipelineSnapshot(supabase, user.id);
      return NextResponse.json({ ok: true, action, runSummary, counts });
    }

    const organizeResult = await autoOrganizeLibraryStep({
      batchLimit: parsed.data.batchLimit ?? 30,
      scope,
    });
    const counts = await getPipelineSnapshot(supabase, user.id);
    return NextResponse.json({ ok: true, action, organizeResult, counts });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Automated sync pipeline failed.",
      },
      { status: 500 }
    );
  }
}
