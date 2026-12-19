import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";
import { getEmbeddingStats, syncEmbeddingsBatch } from "@/lib/rag/indexing";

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

const syncBodySchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  forceReindex: z.boolean().optional(),
  postId: z.string().uuid().optional(),
});

export async function GET() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const stats = await getEmbeddingStats();
    return NextResponse.json({ stats });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to load embedding statistics.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const authorized =
    isWorkerSecretAuthorized(request) || (await isSessionAuthenticated());

  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = syncBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid sync request" },
      { status: 400 }
    );
  }

  try {
    const summary = await syncEmbeddingsBatch({
      limit: parsed.data.limit ?? 25,
      forceReindex: parsed.data.forceReindex ?? false,
      postId: parsed.data.postId,
    });
    const stats = await getEmbeddingStats();

    return NextResponse.json({
      summary,
      stats,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to sync embeddings.",
      },
      { status: 500 }
    );
  }
}
