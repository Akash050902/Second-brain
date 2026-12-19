import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { askSecondBrain } from "@/lib/rag/assistant";

export const maxDuration = 60;

const askPayloadSchema = z.object({
  sessionId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1, "Question is required").max(2000),
  limit: z.number().int().min(1).max(20).optional(),
  scopeFilters: z
    .object({
      categoryId: z.string().uuid().nullable().optional(),
      postType: z.enum(["image", "carousel", "reel"]).nullable().optional(),
      sourcePlatform: z.string().trim().max(40).nullable().optional(),
      favouritesOnly: z.boolean().optional(),
    })
    .optional(),
});

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = askPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid question payload" },
      { status: 400 }
    );
  }

  try {
    const result = await askSecondBrain({
      sessionId: parsed.data.sessionId,
      message: parsed.data.message,
      scopeFilters: parsed.data.scopeFilters,
      limit: parsed.data.limit,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate RAG answer.";
    const status = message.includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
