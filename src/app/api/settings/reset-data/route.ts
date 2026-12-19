import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

const CONFIRMATION_PHRASE = "DELETE ALL MY DATA";

const resetSchema = z.object({
  confirmation: z.string(),
  revokePairingTokens: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = resetSchema.safeParse(body);
  if (!parsed.success || parsed.data.confirmation.trim() !== CONFIRMATION_PHRASE) {
    return NextResponse.json(
      {
        error: `Explicit confirmation required. Type "${CONFIRMATION_PHRASE}" to proceed.`,
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const storageClient = createSupabaseAdminClient().storage;

  try {
    // 1. Collect ONLY this user's stored media paths and remove them from Storage
    const { data: userMedia } = await supabase
      .from("media")
      .select("storage_path")
      .eq("user_id", user.id)
      .not("storage_path", "is", null);

    const pathsToRemove = Array.from(
      new Set(
        (userMedia ?? [])
          .map((m) => m.storage_path as string | null)
          .filter((p): p is string => Boolean(p))
      )
    );

    for (let i = 0; i < pathsToRemove.length; i += 100) {
      await storageClient
        .from("media")
        .remove(pathsToRemove.slice(i, i + 100));
    }

    // 2. Delete ONLY this user's database records (RLS + explicit user_id filter)
    await supabase.from("posts").delete().eq("user_id", user.id);
    await supabase.from("category_rules").delete().eq("user_id", user.id);
    await supabase.from("categories").delete().eq("user_id", user.id);
    await supabase.from("sync_logs").delete().eq("user_id", user.id);
    await supabase.from("chat_sessions").delete().eq("user_id", user.id);

    if (parsed.data.revokePairingTokens) {
      await supabase.from("pairing_tokens").delete().eq("user_id", user.id);
    }

    return NextResponse.json({
      deleted: true,
      removedStorageFiles: pathsToRemove.length,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete user data.",
      },
      { status: 500 }
    );
  }
}
