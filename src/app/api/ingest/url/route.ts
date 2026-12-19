import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { resolveAndIngestUrls } from "@/lib/platforms/resolver";

const urlSaveSchema = z.object({
  url: z.string().trim().url().optional(),
  urls: z.array(z.string().trim().url()).min(1).max(25).optional(),
  saved_collection: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(5000).optional().nullable(),
  downloadMedia: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = urlSaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid URL payload" },
      { status: 400 }
    );
  }

  const targetUrls = [
    ...(parsed.data.url ? [parsed.data.url] : []),
    ...(parsed.data.urls ?? []),
  ];

  if (targetUrls.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one valid http(s) url or urls array." },
      { status: 400 }
    );
  }

  try {
    const result = await resolveAndIngestUrls({
      urls: targetUrls,
      savedCollection: parsed.data.saved_collection,
      notes: parsed.data.notes,
      downloadMedia: parsed.data.downloadMedia ?? true,
    });
    return NextResponse.json(result, {
      status: result.ingest.inserted > 0 ? 201 : 200,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to save URL(s).",
      },
      { status: 500 }
    );
  }
}
