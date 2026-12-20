import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  processPendingAnalysisJobs,
  retryFailedAnalysisJobs,
} from "@/lib/jobs/analysis-worker";

const retrySchema = z.object({
  postId: z.string().uuid().optional(),
  concurrency: z.number().int().min(1).max(3).optional(),
});

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = retrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid retry request" },
      { status: 400 }
    );
  }

  try {
    const { retried } = await retryFailedAnalysisJobs(parsed.data.postId);
    if (retried === 0) {
      return NextResponse.json({
        retried: 0,
        processed: 0,
        succeeded: 0,
        failed: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalEstimatedCostUsd: 0,
        results: [],
      });
    }

    const summary = await processPendingAnalysisJobs({
      concurrency: parsed.data.concurrency ?? 1,
      maxJobs: Math.max(retried, 1),
      postIdsFilter: parsed.data.postId ? [parsed.data.postId] : undefined,
      userId: user.id,
    });

    return NextResponse.json({ retried, ...summary });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Retry failed" },
      { status: 500 }
    );
  }
}
