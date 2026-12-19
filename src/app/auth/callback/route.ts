import { NextRequest, NextResponse } from "next/server";
import { claimLegacyDataIfFirstUser } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const nextPath = request.nextUrl.searchParams.get("next") || "/";
  const safeNext = nextPath.startsWith("/") ? nextPath : "/";

  if (code) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase.auth.exchangeCodeForSession(code);
      if (data.user) {
        await claimLegacyDataIfFirstUser(data.user.id);
      }
    } catch {
      // Redirect cleanly to home where LoginGate displays if exchange failed
    }
  }

  return NextResponse.redirect(new URL(safeNext, request.url));
}
