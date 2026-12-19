import "server-only";
import type { User } from "@supabase/supabase-js";
import { getUserDisplayName, SYNTHETIC_EMAIL_DOMAIN } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export interface AdminUserMetrics {
  id: string;
  username: string;
  email: string;
  isSyntheticEmail: boolean;
  fullName: string | null;
  emailVerified: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  lastActiveAt: string;
  isActive24h: boolean;
  isActive7d: boolean;
  isActive30d: boolean;
  postsCount: number;
  analyzedPostsCount: number;
  categoriesCount: number;
  chatSessionsCount: number;
  estimatedCostUsd: number;
}

export interface AdminUsersOverview {
  generatedAt: string;
  summary: {
    totalUsers: number;
    verifiedUsers: number;
    active24h: number;
    active7d: number;
    active30d: number;
    usersWithSaves: number;
    usersWithChats: number;
    totalPosts: number;
    totalChatSessions: number;
    totalEstimatedCostUsd: number;
  };
  users: AdminUserMetrics[];
}

function maxIsoDate(candidates: Array<string | null | undefined>): string {
  let bestTs = 0;
  let bestIso = "";
  for (const val of candidates) {
    if (!val) continue;
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > bestTs) {
      bestTs = ms;
      bestIso = val;
    }
  }
  return bestIso || new Date(0).toISOString();
}

export async function getAdminUsersOverview(): Promise<AdminUsersOverview> {
  const supabase = createSupabaseAdminClient();

  // 1. Load all Supabase Auth users (paginated)
  const authUsers: User[] = [];
  let page = 1;
  const perPage = 200;
  while (page <= 20) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }
    const batch = data?.users ?? [];
    authUsers.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }

  // 2. Aggregate per-user activity & usage from Postgres (no user content exposed)
  const [postsRes, catsRes, sessionsRes, analysisRes] = await Promise.all([
    supabase.from("posts").select("user_id, status, created_at"),
    supabase.from("categories").select("user_id"),
    supabase.from("chat_sessions").select("user_id, updated_at"),
    supabase.from("analysis").select("user_id, processing_cost"),
  ]);

  const postsCountByUser = new Map<string, number>();
  const analyzedCountByUser = new Map<string, number>();
  const lastPostAtByUser = new Map<string, string>();
  let totalPosts = 0;

  for (const row of postsRes.data ?? []) {
    const uid = row.user_id as string | null;
    if (!uid) continue;
    totalPosts += 1;
    postsCountByUser.set(uid, (postsCountByUser.get(uid) ?? 0) + 1);
    if (row.status === "analyzed" || row.status === "organized") {
      analyzedCountByUser.set(uid, (analyzedCountByUser.get(uid) ?? 0) + 1);
    }
    const prev = lastPostAtByUser.get(uid);
    const cur = row.created_at as string;
    if (!prev || cur > prev) {
      lastPostAtByUser.set(uid, cur);
    }
  }

  const catsCountByUser = new Map<string, number>();
  for (const row of catsRes.data ?? []) {
    const uid = row.user_id as string | null;
    if (!uid) continue;
    catsCountByUser.set(uid, (catsCountByUser.get(uid) ?? 0) + 1);
  }

  const chatsCountByUser = new Map<string, number>();
  const lastChatAtByUser = new Map<string, string>();
  let totalChatSessions = 0;
  for (const row of sessionsRes.data ?? []) {
    const uid = row.user_id as string | null;
    if (!uid) continue;
    totalChatSessions += 1;
    chatsCountByUser.set(uid, (chatsCountByUser.get(uid) ?? 0) + 1);
    const prev = lastChatAtByUser.get(uid);
    const cur = row.updated_at as string;
    if (!prev || cur > prev) {
      lastChatAtByUser.set(uid, cur);
    }
  }

  const costByUser = new Map<string, number>();
  let totalEstimatedCostUsd = 0;
  for (const row of analysisRes.data ?? []) {
    const uid = row.user_id as string | null;
    const cost = Number(row.processing_cost ?? 0);
    if (!Number.isFinite(cost)) continue;
    totalEstimatedCostUsd += cost;
    if (uid) {
      costByUser.set(uid, (costByUser.get(uid) ?? 0) + cost);
    }
  }

  const nowMs = Date.now();
  const ms24h = 24 * 60 * 60 * 1000;
  const ms7d = 7 * ms24h;
  const ms30d = 30 * ms24h;

  let verifiedUsers = 0;
  let active24h = 0;
  let active7d = 0;
  let active30d = 0;
  let usersWithSaves = 0;
  let usersWithChats = 0;

  const users: AdminUserMetrics[] = authUsers.map((u) => {
    const postsCount = postsCountByUser.get(u.id) ?? 0;
    const analyzedPostsCount = analyzedCountByUser.get(u.id) ?? 0;
    const categoriesCount = catsCountByUser.get(u.id) ?? 0;
    const chatSessionsCount = chatsCountByUser.get(u.id) ?? 0;
    const estimatedCostUsd = Number((costByUser.get(u.id) ?? 0).toFixed(6));

    const lastActiveAt = maxIsoDate([
      u.last_sign_in_at,
      lastPostAtByUser.get(u.id),
      lastChatAtByUser.get(u.id),
      u.created_at,
    ]);
    const activeAgeMs = nowMs - Date.parse(lastActiveAt);

    const isActive24h = activeAgeMs <= ms24h;
    const isActive7d = activeAgeMs <= ms7d;
    const isActive30d = activeAgeMs <= ms30d;
    const emailVerified = Boolean(u.email_confirmed_at);

    if (emailVerified) verifiedUsers += 1;
    if (isActive24h) active24h += 1;
    if (isActive7d) active7d += 1;
    if (isActive30d) active30d += 1;
    if (postsCount > 0) usersWithSaves += 1;
    if (chatSessionsCount > 0) usersWithChats += 1;

    const email = u.email ?? "";
    const isSyntheticEmail = email.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`);
    const username = getUserDisplayName(u) || email || u.id.slice(0, 8);
    const fullName =
      typeof u.user_metadata?.full_name === "string" &&
      u.user_metadata.full_name.trim()
        ? u.user_metadata.full_name.trim()
        : null;

    return {
      id: u.id,
      username,
      email: email || "(no email)",
      isSyntheticEmail,
      fullName,
      emailVerified,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at ?? null,
      lastActiveAt,
      isActive24h,
      isActive7d,
      isActive30d,
      postsCount,
      analyzedPostsCount,
      categoriesCount,
      chatSessionsCount,
      estimatedCostUsd,
    };
  });

  users.sort(
    (a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt)
  );

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      totalUsers: users.length,
      verifiedUsers,
      active24h,
      active7d,
      active30d,
      usersWithSaves,
      usersWithChats,
      totalPosts,
      totalChatSessions,
      totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
    },
    users,
  };
}
