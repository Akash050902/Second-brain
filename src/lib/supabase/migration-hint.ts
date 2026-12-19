import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

export async function readMultiUserMigrationSql(): Promise<string> {
  try {
    const filePath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "0003_multi_user_auth_and_rls.sql"
    );
    return await fs.readFile(filePath, "utf8");
  } catch {
    return "-- Run supabase/migrations/0003_multi_user_auth_and_rls.sql in Supabase SQL Editor.";
  }
}
