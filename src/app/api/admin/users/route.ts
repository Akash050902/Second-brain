import { NextResponse } from "next/server";
import { getAdminUsersOverview } from "@/lib/admin/users";
import { isAdminUser } from "@/lib/auth/admin";
import { getAuthenticatedUser } from "@/lib/auth/session";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isAdminUser(user)) {
    return NextResponse.json(
      { error: "Forbidden: Admin privileges required" },
      { status: 403 }
    );
  }

  try {
    const overview = await getAdminUsersOverview();
    return NextResponse.json(overview);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to load admin user metrics",
      },
      { status: 500 }
    );
  }
}
