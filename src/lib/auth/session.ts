import "server-only";
import crypto from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { getServerEnv } from "@/lib/env";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

export const LEGACY_SESSION_COOKIE_NAME = "sb_private_session";
export const SYNTHETIC_EMAIL_DOMAIN = "users.secondbrain.app";

export interface AuthenticatedSession {
  user: User;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,31}$/.test(username);
}

export function usernameToSyntheticEmail(username: string): string {
  return `${username}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function deriveInternalAuthPassword(username: string): string {
  const env = getServerEnv();
  const secret = env.appSessionSecret || env.supabaseServiceRoleKey;
  if (!secret) {
    throw new Error("Server secret missing for username session derivation.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`sb_username_v1:${username}`, "utf8")
    .digest("base64url");
}

export function getUserDisplayName(user: User | null | undefined): string {
  if (!user) return "";
  const metaUsername =
    typeof user.user_metadata?.username === "string"
      ? user.user_metadata.username.trim()
      : "";
  if (metaUsername) return metaUsername;

  const metaName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  if (metaName) return metaName;

  const email = user.email ?? "";
  if (email.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)) {
    return email.slice(0, -(SYNTHETIC_EMAIL_DOMAIN.length + 1));
  }
  return email;
}

export async function getAuthenticatedUser(): Promise<User | null> {
  await io();
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) {
      return null;
    }
    return user;
  } catch {
    return null;
  }
}

export async function isSessionAuthenticated(): Promise<boolean> {
  const user = await getAuthenticatedUser();
  return user !== null;
}

export async function claimLegacyDataIfFirstUser(
  userId: string
): Promise<boolean> {
  if (!userId) return false;
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc("claim_legacy_unclaimed_data", {
      target_user_id: userId,
    });
    if (error) {
      return false;
    }
    return Boolean(data);
  } catch {
    return false;
  }
}

export async function clearLegacySessionCookie(): Promise<void> {
  try {
    const cookieStore = await cookies();
    cookieStore.delete(LEGACY_SESSION_COOKIE_NAME);
  } catch {
    // ignore outside mutable cookie contexts
  }
}
