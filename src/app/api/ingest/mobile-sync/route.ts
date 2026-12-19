import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { ingestPayloadSchema } from "@/lib/ingest/schema";
import { ingestPostsBatch } from "@/lib/ingest/service";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const validated = ingestPayloadSchema.safeParse(body);
  if (!validated.success) {
    return NextResponse.json(
      {
        error: "Mobile sync payload validation failed",
        issues: validated.error.issues.slice(0, 10).map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const items = "posts" in validated.data ? validated.data.posts : [validated.data];

  try {
    const supabase = await createSupabaseServerClient();
    const result = await ingestPostsBatch(items, "extension", {
      supabase,
      userId: user.id,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Mobile sync failed" },
      { status: 500 }
    );
  }
}
