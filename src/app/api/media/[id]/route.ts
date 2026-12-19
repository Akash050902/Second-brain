import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

const idSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid media id" }, { status: 400 });
  }

  // Enforce per-user ownership via user-scoped RLS query first
  const userSupabase = await createSupabaseServerClient();
  const { data: media, error } = await userSupabase
    .from("media")
    .select("storage_path, mime_type")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !media?.storage_path) {
    return NextResponse.json(
      { error: "Stored media not found" },
      { status: 404 }
    );
  }

  const adminStorage = createSupabaseAdminClient().storage;
  const { data: blob, error: downloadErr } = await adminStorage
    .from("media")
    .download(media.storage_path as string);

  if (downloadErr || !blob) {
    return NextResponse.json(
      { error: downloadErr?.message ?? "Failed to read stored media" },
      { status: 500 }
    );
  }

  const arrayBuffer = await blob.arrayBuffer();
  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      "Content-Type":
        (media.mime_type as string | null) ??
        blob.type ??
        "application/octet-stream",
      "Cache-Control": "private, max-age=300",
    },
  });
}
