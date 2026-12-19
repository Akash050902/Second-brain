import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  enqueueSamplePosts,
  processPendingAnalysisJobs,
  recoverStaleRunningJobs,
} from "@/lib/jobs/analysis-worker";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let limit = 20;
  let concurrency = 2;
  let enqueueOnly = false;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      limit?: number;
      concurrency?: number;
      enqueueOnly?: boolean;
    };
    if (typeof body.limit === "number") {
      limit = Math.min(Math.max(1, Math.trunc(body.limit)), 20);
    }
    if (typeof body.concurrency === "number") {
      concurrency = Math.min(Math.max(1, Math.trunc(body.concurrency)), 3);
    }
    if (typeof body.enqueueOnly === "boolean") {
      enqueueOnly = body.enqueueOnly;
    }
  } catch {
    // defaults
  }

  try {
    const supabase = await createSupabaseServerClient();
    const scoped = { supabase, userId: user.id };
    await recoverStaleRunningJobs(2, scoped);
    const sample = await enqueueSamplePosts(limit, scoped);

    if (enqueueOnly) {
      return NextResponse.json({
        selected: sample.selected,
        enqueued: sample.enqueued,
        postIds: sample.postIds,
      });
    }

    const run = await processPendingAnalysisJobs({
      concurrency,
      maxJobs: limit,
      postIdsFilter: sample.postIds.length > 0 ? sample.postIds : undefined,
      userId: user.id,
    });

    return NextResponse.json({
      selected: sample.selected,
      enqueued: sample.enqueued,
      ...run,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sample analysis run failed" },
      { status: 500 }
    );
  }
}
