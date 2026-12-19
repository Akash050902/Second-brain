import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { deleteAuthorRule } from "@/lib/categories/service";

const uuidSchema = z.string().uuid();

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid rule id" }, { status: 400 });
  }

  try {
    await deleteAuthorRule(id);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete rule" },
      { status: 400 }
    );
  }
}
