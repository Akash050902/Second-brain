import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  ingestPostItemSchema,
  type IngestPostInput,
} from "@/lib/ingest/schema";
import { ingestPostsBatch, type IngestItemError } from "@/lib/ingest/service";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { posts?: unknown[]; diagOnly?: boolean; message?: string }
    | Record<string, unknown>
    | null;

  if (body && (body as { diagOnly?: boolean }).diagOnly === true) {
    const msg =
      typeof (body as { message?: unknown }).message === "string"
        ? (body as { message: string }).message.slice(0, 500)
        : "Empty mobile sync diagnostics";
    console.warn(`[mobile-sync-diag] user=${user.id} ${msg}`);
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.from("sync_logs").insert({
        user_id: user.id,
        source: "extension",
        event_type: "mobile_diag",
        message: msg,
        details: { diagOnly: true },
      });
    } catch {
      // non-fatal
    }
    return NextResponse.json({ ok: true, logged: true });
  }

  const rawItems =
    body && Array.isArray((body as { posts?: unknown[] }).posts)
      ? ((body as { posts: unknown[] }).posts).slice(0, 100)
      : body
        ? [body]
        : [];

  if (rawItems.length === 0) {
    return NextResponse.json(
      { error: "No posts provided in mobile sync payload." },
      { status: 400 }
    );
  }

  const validItems: IngestPostInput[] = [];
  const validationErrors: IngestItemError[] = [];

  rawItems.forEach((raw, index) => {
    const parsed = ingestPostItemSchema.safeParse(raw);
    if (parsed.success) {
      validItems.push(parsed.data);
      return;
    }
    const url =
      raw && typeof raw === "object" && "url" in raw && typeof raw.url === "string"
        ? raw.url
        : "";
    validationErrors.push({
      index,
      url,
      reason: parsed.error.issues
        .slice(0, 2)
        .map((issue) => `${issue.path.join(".") || "item"}: ${issue.message}`)
        .join("; "),
    });
  });

  if (validItems.length === 0) {
    return NextResponse.json(
      {
        error: "Mobile sync payload validation failed",
        issues: validationErrors.slice(0, 10),
      },
      { status: 400 }
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    const result = await ingestPostsBatch(validItems, "extension", {
      supabase,
      userId: user.id,
    });
    console.info(
      `[mobile-sync] user=${user.id} raw=${rawItems.length} valid=${validItems.length} inserted=${result.inserted} updated=${result.updated_existing ?? 0} dup=${result.skipped_duplicates} failed=${result.failed + validationErrors.length}`
    );
    return NextResponse.json({
      ...result,
      total: rawItems.length,
      failed: result.failed + validationErrors.length,
      errors: [...validationErrors, ...result.errors],
    });
  } catch (err) {
    console.error("[mobile-sync] failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Mobile sync failed" },
      { status: 500 }
    );
  }
}
