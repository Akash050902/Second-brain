import { NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { cleanupMediaStorage, getMediaCounts } from "@/lib/media/storage";

export async function POST() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const summary = await cleanupMediaStorage();
    const counts = await getMediaCounts();
    return NextResponse.json({ ...summary, counts });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Storage cleanup failed" },
      { status: 500 }
    );
  }
}
