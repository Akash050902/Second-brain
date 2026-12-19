import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { AssistantWorkspace } from "@/components/assistant-workspace";
import { LoginGate } from "@/components/login-gate";
import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { isAdminUser } from "@/lib/auth/admin";
import {
  claimLegacyDataIfFirstUser,
  getAuthenticatedUser,
  getUserDisplayName,
} from "@/lib/auth/session";
import { fetchLibraryOverview } from "@/lib/library/queries";
import { getEmbeddingStats } from "@/lib/rag/indexing";
import {
  getChatSessionWithMessages,
  listChatSessions,
} from "@/lib/rag/sessions";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

async function HomeAssistantGate({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; category?: string }>;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return <LoginGate />;
  }

  const sp = await searchParams;
  const requestedSessionId = sp.session?.trim() || null;
  const initialCategoryId = sp.category?.trim() || null;
  const userClient = await createSupabaseServerClient();
  const displayName = getUserDisplayName(user);
  const admin = isAdminUser(user);

  const health = await checkDatabaseHealth(userClient);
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

  const scoped = { supabase: userClient, userId: user.id };
  const [library, embeddingStats, sessions] = await Promise.all([
    fetchLibraryOverview({ limit: 1 }, scoped),
    getEmbeddingStats(scoped).catch(() => null),
    listChatSessions(30, scoped).catch(() => []),
  ]);

  const targetSessionId =
    requestedSessionId && sessions.some((s) => s.id === requestedSessionId)
      ? requestedSessionId
      : null;

  const loadedSession = targetSessionId
    ? await getChatSessionWithMessages(targetSessionId, scoped).catch(() => null)
    : null;

  return (
    <AssistantWorkspace
      initialSessions={sessions}
      initialActiveSession={loadedSession?.session ?? null}
      initialMessages={loadedSession?.messages ?? []}
      categories={library.categories}
      libraryCounts={library.counts}
      embeddingStats={embeddingStats}
      part2SchemaReady={health.part2SchemaReady}
      multiUserSchemaReady={health.multiUserSchemaReady}
      userEmail={displayName}
      isAdmin={admin}
      initialCategoryId={initialCategoryId}
    />
  );
}

export default function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; category?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-zinc-50 text-xs text-zinc-500">
          Loading Personal AI Assistant...
        </div>
      }
    >
      <HomeAssistantGate searchParams={searchParams} />
    </Suspense>
  );
}
