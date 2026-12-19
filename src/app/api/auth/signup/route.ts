import { NextRequest, NextResponse } from "next/server";
import { handleUsernameAuthRequest } from "@/lib/auth/username-auth";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  return handleUsernameAuthRequest(body);
}
