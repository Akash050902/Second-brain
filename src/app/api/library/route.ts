import { NextRequest, NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { fetchLibraryOverview } from "@/lib/library/queries";

export async function GET(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const q = sp.get("q") ?? undefined;
  const categoryId = sp.get("categoryId") ?? undefined;
  const rawType = sp.get("postType");
  const postType =
    rawType === "image" || rawType === "carousel" || rawType === "reel"
      ? rawType
      : undefined;
  const sourcePlatform = sp.get("sourcePlatform")?.trim().toLowerCase() || undefined;
  const rawView = sp.get("view");
  const view =
    rawView === "needs_analysis" ||
    rawView === "failed" ||
    rawView === "favourites"
      ? rawView
      : "all";
  const limitParam = Number(sp.get("limit") ?? "120");
  const limit = Number.isFinite(limitParam) ? limitParam : 120;

  try {
    const data = await fetchLibraryOverview({
      q,
      categoryId,
      postType,
      sourcePlatform,
      view,
      limit,
    });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load library" },
      { status: 500 }
    );
  }
}
