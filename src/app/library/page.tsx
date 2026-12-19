import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { LibraryBrowser } from "@/components/library-browser";
import { LoginGate } from "@/components/login-gate";
import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { isAdminUser } from "@/lib/auth/admin";
import {
  claimLegacyDataIfFirstUser,
  getAuthenticatedUser,
  getUserDisplayName,
} from "@/lib/auth/session";
import {
  listAuthorRules,
  listCategoriesWithCounts,
} from "@/lib/categories/service";
import { fetchLibraryOverview } from "@/lib/library/queries";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

async function LibraryPageGate({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; manage?: string }>;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return <LoginGate />;
  }

  const sp = await searchParams;
  const initialCategoryId = sp.category?.trim() || null;
  const initialManageCategories = sp.manage === "1" || sp.manage === "true";

  const supabase = await createSupabaseServerClient();
  const displayName = getUserDisplayName(user);
  const admin = isAdminUser(user);

  const health = await checkDatabaseHealth(supabase);
  if (!health.multiUserSchemaReady) {
    const sql = await readMultiUserMigrationSql();
    return (
      <AppShell
        title="Database Setup Required"
        subtitle="Apply multi-user SQL migration 0003 to enable isolated workspaces"
        badgeText="Setup · Migration 0003"
        userEmail={displayName}
        isAdmin={admin}
      >
        <MigrationRequiredPanel sql={sql} errorDetail={health.multiUserError} />
      </AppShell>
    );
  }

  await claimLegacyDataIfFirstUser(user.id);

  const scoped = { supabase, userId: user.id };
  const [data, fullCategories, rules, analyzedRes, organizedRes] =
    await Promise.all([
      fetchLibraryOverview(
        {
          categoryId: initialCategoryId ?? undefined,
        },
        scoped
      ),
      listCategoriesWithCounts(scoped),
      listAuthorRules(scoped),
      supabase
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("status", "analyzed"),
      supabase
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("status", "organized"),
    ]);

  return (
    <LibraryBrowser
      initialPosts={data.posts}
      initialCounts={data.counts}
      initialCategories={data.categories}
      initialFullCategories={fullCategories}
      initialRules={rules}
      analyzedCount={analyzedRes.count ?? 0}
      organizedCount={organizedRes.count ?? 0}
      initialCategoryId={initialCategoryId}
      initialManageCategories={initialManageCategories}
      userEmail={displayName}
      isAdmin={admin}
    />
  );
}

export default function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; manage?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-zinc-50 text-xs text-zinc-500">
          Loading All Saves &amp; Categories...
        </div>
      }
    >
      <LibraryPageGate searchParams={searchParams} />
    </Suspense>
  );
}
