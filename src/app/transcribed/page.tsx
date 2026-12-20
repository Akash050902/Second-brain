import { ProtectedPage } from "@/components/protected-page";
import { MigrationRequiredPanel } from "@/components/migration-required-panel";
import { TranscribedViewer } from "@/components/transcribed-viewer";
import { fetchLibraryOverview } from "@/lib/library/queries";
import { readMultiUserMigrationSql } from "@/lib/supabase/migration-hint";
import {
  checkDatabaseHealth,
  resolveScopedDb,
} from "@/lib/supabase/server";

async function TranscribedContent() {
  const scoped = await resolveScopedDb();
  const database = await checkDatabaseHealth(scoped.supabase);

  if (!database.multiUserSchemaReady) {
    const sql = await readMultiUserMigrationSql();
    return (
      <MigrationRequiredPanel
        sql={sql}
        errorDetail={database.multiUserError}
      />
    );
  }

  const { posts, categories } = await fetchLibraryOverview(
    { limit: 350 },
    scoped
  );

  return <TranscribedViewer initialPosts={posts} categories={categories} />;
}

export default function TranscribedPage() {
  return (
    <ProtectedPage
      title="Transcribed Posts"
      subtitle="Dedicated AI transcript, OCR, caption, author & category reader"
      fullWidth
    >
      <TranscribedContent />
    </ProtectedPage>
  );
}
