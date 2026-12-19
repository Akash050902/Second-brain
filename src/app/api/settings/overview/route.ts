import { NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { getSettingsOverviewStats } from "@/lib/settings/overview";

export async function GET() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const stats = await getSettingsOverviewStats();
    return NextResponse.json(stats);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load overview" },
      { status: 500 }
    );
  }
}
