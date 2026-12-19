import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import {
  retrieveHybridKnowledge,
  type RetrievalMode,
} from "@/lib/rag/retrieval";
import type { PostType } from "@/lib/types/database";

const searchPayloadSchema = z.object({
  query: z.string().trim().min(1, "Search query is required").max(500),
  limit: z.number().int().min(1).max(40).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  postType: z.enum(["image", "carousel", "reel"]).nullable().optional(),
  sourcePlatform: z.string().trim().max(40).nullable().optional(),
  favouritesOnly: z.boolean().optional(),
  authorHandle: z.string().trim().max(100).nullable().optional(),
  mode: z.enum(["hybrid", "semantic", "keyword"]).optional(),
  minSimilarity: z.number().min(0).max(1).optional(),
});

export async function GET(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const query = (sp.get("q") ?? sp.get("query") ?? "").trim();
  if (!query) {
    return NextResponse.json(
      { error: "Query parameter q is required" },
      { status: 400 }
    );
  }

  const rawType = sp.get("postType");
  const postType: PostType | null =
    rawType === "image" || rawType === "carousel" || rawType === "reel"
      ? rawType
      : null;

  const rawMode = sp.get("mode");
  const mode: RetrievalMode =
    rawMode === "semantic" || rawMode === "keyword" ? rawMode : "hybrid";

  const categoryId = sp.get("categoryId")?.trim() || null;
  if (categoryId && !z.string().uuid().safeParse(categoryId).success) {
    return NextResponse.json({ error: "Invalid categoryId" }, { status: 400 });
  }

  const limitParam = Number(sp.get("limit") ?? "12");
  const limit = Number.isFinite(limitParam) ? limitParam : 12;

  try {
    const result = await retrieveHybridKnowledge({
      query,
      limit,
      categoryId,
      postType,
      sourcePlatform: sp.get("sourcePlatform")?.trim().toLowerCase() || null,
      favouritesOnly: sp.get("favouritesOnly") === "true",
      authorHandle: sp.get("authorHandle")?.trim() || null,
      mode,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to run hybrid retrieval.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = searchPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid search request" },
      { status: 400 }
    );
  }

  try {
    const result = await retrieveHybridKnowledge(parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to run hybrid retrieval.",
      },
      { status: 500 }
    );
  }
}
