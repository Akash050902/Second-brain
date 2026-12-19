import { NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { proposeCategoriesFromLibrary } from "@/lib/categories/service";

export const maxDuration = 60;

export async function POST() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await proposeCategoriesFromLibrary();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to propose categories.",
      },
      { status: 400 }
    );
  }
}
