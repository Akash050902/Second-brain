import "server-only";
import type { User } from "@supabase/supabase-js";
import { getUserDisplayName, normalizeUsername } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";

export function isAdminUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const { adminEmails, adminUsernames } = getServerEnv();

  if (
    user.email &&
    adminEmails.length > 0 &&
    adminEmails.includes(user.email.trim().toLowerCase())
  ) {
    return true;
  }

  const displayName = normalizeUsername(getUserDisplayName(user));
  if (
    displayName &&
    adminUsernames.length > 0 &&
    adminUsernames.includes(displayName)
  ) {
    return true;
  }

  return false;
}
