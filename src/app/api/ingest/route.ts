import { NextRequest } from "next/server";
import {
  authorizeIngestRequest,
  buildIngestCorsHeaders,
  jsonWithIngestCors,
  readBoundedJsonBody,
} from "@/lib/ingest/http";
import { ingestPayloadSchema } from "@/lib/ingest/schema";
import { ingestPostsBatch } from "@/lib/ingest/service";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export async function OPTIONS(request: NextRequest) {
  return new Response(null, {
    status: 204,
    headers: buildIngestCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
  const auth = await authorizeIngestRequest(request);
  if (!auth.ok) return auth.response;

  const bodyResult = await readBoundedJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const validated = ingestPayloadSchema.safeParse(bodyResult.data);
  if (!validated.success) {
    return jsonWithIngestCors(
      request,
      {
        error: "Payload validation failed",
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
    const result = await ingestPostsBatch(items, "extension", {
      supabase: createSupabaseAdminClient(),
      userId: auth.userId,
    });
    return jsonWithIngestCors(request, result, {
      status: 200,
      headers: {
        "X-RateLimit-Remaining": String(auth.rate.remaining),
      },
    });
  } catch (err) {
    return jsonWithIngestCors(
      request,
      {
        error: err instanceof Error ? err.message : "Ingestion failed",
      },
      { status: 500 }
    );
  }
}
