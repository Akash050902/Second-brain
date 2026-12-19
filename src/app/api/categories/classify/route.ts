import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { classifyAnalyzedPosts } from "@/lib/categories/service";

export const maxDuration = 60;

const classifySchema = z.object({
  postIds: z.array(z.string().uuid()).max(100).optional(),
  includeAlreadyOrganized: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = classifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid classify request" },
      { status: 400 }
    );
  }

  try {
    const summary = await classifyAnalyzedPosts(parsed.data);
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to classify analyzed posts.",
      },
      { status: 400 }
    );
  }
}
