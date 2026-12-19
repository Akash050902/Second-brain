import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { approveCategoryHierarchy } from "@/lib/categories/service";

const approveSchema = z.object({
  categories: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(250).optional(),
        user_edited: z.boolean().optional(),
        subcategories: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(80),
              description: z.string().trim().max(250).optional(),
              user_edited: z.boolean().optional(),
            })
          )
          .default([]),
      })
    )
    .min(1, "At least one category is required"),
  replaceExisting: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid category tree" },
      { status: 400 }
    );
  }

  try {
    const result = await approveCategoryHierarchy(parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to approve categories" },
      { status: 400 }
    );
  }
}
