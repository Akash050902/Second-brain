import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import {
  createAuthorRule,
  listAuthorRules,
} from "@/lib/categories/service";

const createRuleSchema = z.object({
  authorHandle: z.string().trim().min(1).max(100),
  categoryId: z.string().uuid(),
});

export async function GET() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rules = await listAuthorRules();
    return NextResponse.json({ rules });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load rules" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createRuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid rule input" },
      { status: 400 }
    );
  }

  try {
    const result = await createAuthorRule(
      parsed.data.authorHandle,
      parsed.data.categoryId
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create rule" },
      { status: 400 }
    );
  }
}
