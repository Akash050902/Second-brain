import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { PairingTokenManager } from "@/components/pairing-token-manager";
import { ProtectedPage } from "@/components/protected-page";
import { SettingsConsole } from "@/components/settings-console";
import { listPairingTokens } from "@/lib/auth/pairing";
import { claimLegacyDataIfFirstUser } from "@/lib/auth/session";
import { getSettingsOverviewStats } from "@/lib/settings/overview";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  resolveScopedDb,
} from "@/lib/supabase/server";

async function SettingsContent() {
  const scoped = await resolveScopedDb();
  const health = await checkDatabaseHealth(scoped.supabase);
  if (!health.multiUserSchemaReady) {
    const sql = await readMultiUserMigrationSql();
    return (
      <MigrationRequiredPanel sql={sql} errorDetail={health.multiUserError} />
    );
  }

  await claimLegacyDataIfFirstUser(scoped.userId);

  const [tokens, overview] = await Promise.all([
    listPairingTokens(scoped),
    getSettingsOverviewStats(scoped),
  ]);

  return (
    <div className="space-y-6">
      <PairingTokenManager initialTokens={tokens} />
      <SettingsConsole initialOverview={overview} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <ProtectedPage
      title="Settings"
      subtitle="Pairing tokens, Gemini diagnostics, storage & cost overview, exports & privacy"
    >
      <SettingsContent />
    </ProtectedPage>
  );
}
