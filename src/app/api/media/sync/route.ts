import { NextRequest, NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { getMediaCounts, syncPendingMediaBatch } from "@/lib/media/storage";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let limit = 20;
  try {
    const body = (await request.json().catch(() => ({}))) as { limit?: number };
    if (typeof body.limit === "number" && Number.isFinite(body.limit)) {
      limit = Math.min(Math.max(1, Math.trunc(body.limit)), 100);
    }
  } catch {
    // use default limit
  }

  try {
    const summary = await syncPendingMediaBatch(limit);
    const counts = await getMediaCounts();
    return NextResponse.json({ ...summary, counts });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Media sync failed" },
      { status: 500 }
    );
  }
}
