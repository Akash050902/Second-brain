import { NextResponse } from "next/server";
import { clearLegacySessionCookie } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // ignore signout error if not signed in
  }
  await clearLegacySessionCookie();
  return NextResponse.json({ authenticated: false });
}
