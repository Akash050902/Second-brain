import { after, NextRequest } from "next/server";
import {
  authorizeIngestRequest,
  buildIngestCorsHeaders,
  jsonWithIngestCors,
  readBoundedJsonBody,
} from "@/lib/ingest/http";
import {
  ingestDetailsPayloadSchema,
  processPass2Details,
} from "@/lib/ingest/details";
import { downloadAndStoreMediaForPost } from "@/lib/media/storage";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const maxDuration = 60;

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

  const validated = ingestDetailsPayloadSchema.safeParse(bodyResult.data);
  if (!validated.success) {
    return jsonWithIngestCors(
      request,
      {
        error: "Detail payload validation failed",
        issues: validated.error.issues.slice(0, 10).map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const items =
    "details" in validated.data ? validated.data.details : [validated.data];

  try {
    const scopedAdmin = {
      supabase: createSupabaseAdminClient(),
      userId: auth.userId,
    };
    const result = await processPass2Details(items, {
      deferMediaDownload: true,
      scope: scopedAdmin,
    });

    if (result.deferred_post_ids.length > 0) {
      const postIds = [...result.deferred_post_ids];
      after(async () => {
        const concurrency = 3;
        for (let i = 0; i < postIds.length; i += concurrency) {
          const slice = postIds.slice(i, i + concurrency);
          await Promise.allSettled(
            slice.map((postId) => downloadAndStoreMediaForPost(postId, scopedAdmin))
          );
        }
      });
    }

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
        error: err instanceof Error ? err.message : "Detail ingestion failed",
      },
      { status: 500 }
    );
  }
}
