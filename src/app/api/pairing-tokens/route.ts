import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { createPairingToken, listPairingTokens } from "@/lib/auth/pairing";

const createTokenSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  revokeExisting: z.boolean().optional(),
});

export async function GET() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const tokens = await listPairingTokens();
    return NextResponse.json({ tokens });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list tokens" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = createTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  try {
    const result = await createPairingToken({
      label: parsed.data.label,
      revokeExisting: parsed.data.revokeExisting ?? false,
    });

    // Plaintext token is returned exactly once upon creation and never logged.
    return NextResponse.json(
      {
        token: result.token,
        record: result.record,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create token" },
      { status: 500 }
    );
  }
}
