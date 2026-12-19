import { NextResponse } from "next/server";
import { getAuthenticatedUser, getUserDisplayName } from "@/lib/auth/session";
import { getEnvStatus } from "@/lib/env";
import {
  checkDatabaseHealth,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ ok: true, authenticated: false });
  }

  const envStatus = getEnvStatus();
  const userClient = await createSupabaseServerClient();
  const database = await checkDatabaseHealth(userClient);

  return NextResponse.json({
    ok: true,
    authenticated: true,
    user: {
      id: user.id,
      username: getUserDisplayName(user),
      email: user.email ?? null,
    },
    env: envStatus,
    database,
  });
}
