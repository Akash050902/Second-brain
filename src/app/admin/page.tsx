import { Suspense } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { AdminDashboard } from "@/components/admin-dashboard";
import { AppShell } from "@/components/app-shell";
import { LoginGate } from "@/components/login-gate";
import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { getAdminUsersOverview } from "@/lib/admin/users";
import { isAdminUser } from "@/lib/auth/admin";
import {
  claimLegacyDataIfFirstUser,
  getAuthenticatedUser,
  getUserDisplayName,
} from "@/lib/auth/session";
import { getEnvStatus } from "@/lib/env";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

async function AdminGate() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return <LoginGate />;
  }

  const displayName = getUserDisplayName(user);
  const isAdmin = isAdminUser(user);
  if (!isAdmin) {
    const env = getEnvStatus();
    return (
      <AppShell
        title="Admin Panel"
        subtitle="Restricted platform overview"
        userEmail={displayName}
        isAdmin={false}
      >
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 max-w-lg space-y-3">
          <div className="flex items-center gap-2.5 text-zinc-900">
            <ShieldAlert className="h-5 w-5 text-amber-600" />
            <h2 className="text-sm font-semibold">Admin Access Restricted</h2>
          </div>
          <p className="text-xs text-zinc-600 leading-relaxed">
            {env.adminUsernamesConfigured || env.adminEmailsConfigured
              ? "Your account does not have administrator privileges to view platform-wide user metrics."
              : "No admin usernames are configured yet. Add ADMIN_USERNAMES=your-username to .env.local and restart the server."}
          </p>
          <div>
            <Link
              href="/"
              className="inline-flex items-center rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800"
            >
              Back to Ask AI
            </Link>
          </div>
        </div>
      </AppShell>
    );
  }

  const supabase = await createSupabaseServerClient();
  const health = await checkDatabaseHealth(supabase);
  if (!health.multiUserSchemaReady) {
    const sql = await readMultiUserMigrationSql();
    return (
      <AppShell
        title="Database Setup Required"
        subtitle="Apply multi-user SQL migration 0003 before opening the Admin Panel"
        badgeText="Setup · Migration 0003"
        userEmail={displayName}
        isAdmin
      >
        <MigrationRequiredPanel sql={sql} errorDetail={health.multiUserError} />
      </AppShell>
    );
  }

  await claimLegacyDataIfFirstUser(user.id);
  const overview = await getAdminUsersOverview();

  return (
    <AppShell
      title="Admin Panel"
      subtitle="Registered accounts, active user windows (24h / 7d / 30d), and aggregate usage"
      badgeText="Admin · Users"
      userEmail={displayName}
      isAdmin
    >
      <AdminDashboard initialData={overview} />
    </AppShell>
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-zinc-50 text-xs text-zinc-500">
          Loading Admin Panel...
        </div>
      }
    >
      <AdminGate />
    </Suspense>
  );
}
