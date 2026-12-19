import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { createChatSession, listChatSessions } from "@/lib/rag/sessions";

const scopeSchema = z
  .object({
    categoryId: z.string().uuid().nullable().optional(),
    postType: z.enum(["image", "carousel", "reel"]).nullable().optional(),
    sourcePlatform: z.string().trim().max(40).nullable().optional(),
    favouritesOnly: z.boolean().optional(),
  })
  .optional();

const createSessionSchema = z.object({
  title: z.string().trim().max(120).optional(),
  scopeFilters: scopeSchema,
});

export async function GET(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limitParam = Number(
    request.nextUrl.searchParams.get("limit") ?? "30"
  );
  const limit = Number.isFinite(limitParam) ? limitParam : 30;

  try {
    const sessions = await listChatSessions(limit);
    return NextResponse.json({ sessions });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to list chat sessions.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = createSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid session payload" },
      { status: 400 }
    );
  }

  try {
    const session = await createChatSession(parsed.data);
    return NextResponse.json({ session }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create chat session.",
      },
      { status: 500 }
    );
  }
}
