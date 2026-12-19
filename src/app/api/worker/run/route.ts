import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";
import { processPendingAnalysisJobs } from "@/lib/jobs/analysis-worker";

export const maxDuration = 60;

function isWorkerSecretAuthorized(request: NextRequest): boolean {
  const { workerSecret } = getServerEnv();
  if (!workerSecret || workerSecret.length < 32) return false;

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    return false;
  }

  const candidate = authHeader.slice(7).trim();
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(workerSecret, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const secretAuth = isWorkerSecretAuthorized(request);
  const user = secretAuth ? null : await getAuthenticatedUser();

  if (!secretAuth && !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let concurrency = 2;
  let maxJobs = 20;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      concurrency?: number;
      maxJobs?: number;
    };
    if (typeof body.concurrency === "number") {
      concurrency = Math.min(Math.max(1, Math.trunc(body.concurrency)), 3);
    }
    if (typeof body.maxJobs === "number") {
      maxJobs = Math.min(Math.max(1, Math.trunc(body.maxJobs)), 50);
    }
  } catch {
    // use defaults
  }

  try {
    const summary = await processPendingAnalysisJobs({
      concurrency,
      maxJobs,
      userId: user?.id,
    });
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Worker execution failed" },
      { status: 500 }
    );
  }
}
