import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import {
  deleteChatSession,
  getChatSessionWithMessages,
  updateChatSession,
} from "@/lib/rag/sessions";

const uuidSchema = z.string().uuid();

const patchSessionSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopeFilters: z
    .object({
      categoryId: z.string().uuid().nullable().optional(),
      postType: z.enum(["image", "carousel", "reel"]).nullable().optional(),
      sourcePlatform: z.string().trim().max(40).nullable().optional(),
      favouritesOnly: z.boolean().optional(),
    })
    .optional(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid session id" }, { status: 400 });
  }

  try {
    const data = await getChatSessionWithMessages(id);
    if (!data) {
      return NextResponse.json(
        { error: "Chat session not found" },
        { status: 404 }
      );
    }
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to load chat session.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid session id" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid session update" },
      { status: 400 }
    );
  }

  try {
    const session = await updateChatSession(id, parsed.data);
    return NextResponse.json({ session });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update chat session.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid session id" }, { status: 400 });
  }

  try {
    await deleteChatSession(id);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete chat session.",
      },
      { status: 500 }
    );
  }
}
