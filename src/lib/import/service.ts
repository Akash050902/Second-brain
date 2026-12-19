import "server-only";
import crypto from "node:crypto";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import {
  parseInstagramExportFiles,
  type ExportParseIssue,
} from "@/lib/import/instagram-export";
import {
  isLikelyInstagramJson,
  parseMultiPlatformExportFiles,
} from "@/lib/import/multi-platform-export";

export interface ImportSummary {
  total_parsed: number;
  imported: number;
  needs_detail_count: number;
  skipped: number;
  duplicated: number;
  failed: number;
  issues: ExportParseIssue[];
}

function computeContentHash(input: {
  shortcode: string | null;
  url: string;
  caption: string | null;
  author_handle: string | null;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        input.shortcode ?? "",
        input.url,
        input.caption ?? "",
        input.author_handle ?? "",
      ]),
      "utf8"
    )
    .digest("hex");
}

export async function importInstagramExportFiles(
  files: Array<{ name: string; parsedJson: unknown }>,
  scope?: ScopedDbContext
): Promise<ImportSummary> {
  const parsed = parseInstagramExportFiles(files);

  if (!parsed.recognizedStructure) {
    throw new Error(
      "Unrecognized Instagram export structure. Expected a JSON array or an object containing saved_saved_media, saved_posts, saved_saved_collections, or saved_collections."
    );
  }

  const { supabase, userId } = await resolveScopedDb(scope);
  const issues = [...parsed.issues];
  let duplicated = parsed.inFileDuplicates;
  let imported = 0;
  let needsDetailCount = 0;
  let failed = parsed.failed;

  if (parsed.records.length === 0) {
    return {
      total_parsed: 0,
      imported: 0,
      needs_detail_count: 0,
      skipped: parsed.skipped,
      duplicated,
      failed,
      issues: issues.slice(0, 50),
    };
  }

  // Deduplicate against existing database records (by shortcode and by URL)
  const candidateShortcodes = parsed.records
    .map((r) => r.shortcode)
    .filter((s): s is string => Boolean(s));
  const candidateUrls = parsed.records.map((r) => r.url);

  const existingShortcodes = new Set<string>();
  const existingUrls = new Set<string>();

  for (let i = 0; i < candidateShortcodes.length; i += 200) {
    const chunk = candidateShortcodes.slice(i, i + 200);
    const { data, error } = await supabase
      .from("posts")
      .select("shortcode")
      .eq("user_id", userId)
      .in("shortcode", chunk);
    if (error) {
      throw new Error(`Database deduplication check failed: ${error.message}`);
    }
    for (const row of data ?? []) {
      if (row.shortcode) existingShortcodes.add(row.shortcode as string);
    }
  }

  for (let i = 0; i < candidateUrls.length; i += 200) {
    const chunk = candidateUrls.slice(i, i + 200);
    const { data, error } = await supabase
      .from("posts")
      .select("url")
      .eq("user_id", userId)
      .in("url", chunk);
    if (error) {
      throw new Error(`Database URL deduplication check failed: ${error.message}`);
    }
    for (const row of data ?? []) {
      if (row.url) existingUrls.add(row.url as string);
    }
  }

  const newRows: Array<{
    user_id: string;
    shortcode: string | null;
    source_platform: string;
    url: string;
    author_handle: string | null;
    caption: string | null;
    post_type: "image" | "carousel" | "reel" | null;
    posted_at: string | null;
    saved_collection: string | null;
    status: "captured" | "needs_detail";
    content_hash: string;
    metadata: Record<string, unknown>;
  }> = [];

  for (const record of parsed.records) {
    if (
      (record.shortcode && existingShortcodes.has(record.shortcode)) ||
      existingUrls.has(record.url)
    ) {
      duplicated += 1;
      continue;
    }

    const status = record.is_complete ? "captured" : "needs_detail";
    if (status === "needs_detail") {
      needsDetailCount += 1;
    }

    newRows.push({
      user_id: userId,
      shortcode: record.shortcode,
      source_platform: "instagram",
      url: record.url,
      author_handle: record.author_handle,
      caption: record.caption,
      post_type: record.post_type,
      posted_at: null,
      saved_collection: record.saved_collection,
      status,
      content_hash: computeContentHash(record),
      metadata: {
        import_source: "instagram_json_export",
        import_file: record.raw_source,
        saved_at: record.saved_at,
        imported_at: new Date().toISOString(),
      },
    });
  }

  // Insert in chunks of 100
  for (let i = 0; i < newRows.length; i += 100) {
    const chunk = newRows.slice(i, i + 100);
    const { data: insertedRows, error: insertError } = await supabase
      .from("posts")
      .upsert(chunk, { onConflict: "user_id,shortcode", ignoreDuplicates: true })
      .select("id");

    if (insertError) {
      failed += chunk.length;
      issues.push({
        sourceFile: "database",
        recordIndex: i,
        kind: "failed",
        reason: `Insert batch failed: ${insertError.message}`,
      });
      continue;
    }

    const actuallyInserted = insertedRows?.length ?? 0;
    imported += actuallyInserted;
    if (actuallyInserted < chunk.length) {
      duplicated += chunk.length - actuallyInserted;
    }
  }

  await supabase.from("sync_logs").insert({
    user_id: userId,
    source: "import",
    event_type: "json_import",
    message: `Imported ${imported} post(s) from JSON export (${needsDetailCount} needs_detail, ${duplicated} duplicated, ${parsed.skipped} skipped, ${failed} failed).`,
    details: {
      files: files.map((f) => f.name),
      total_parsed: parsed.records.length,
      imported,
      needs_detail_count: needsDetailCount,
      skipped: parsed.skipped,
      duplicated,
      failed,
    },
  });

  return {
    total_parsed: parsed.records.length,
    imported,
    needs_detail_count: needsDetailCount,
    skipped: parsed.skipped,
    duplicated,
    failed,
    issues: issues.slice(0, 50),
  };
}

export async function importMixedExportFiles(
  files: Array<{ name: string; rawText: string }>,
  scope?: ScopedDbContext
): Promise<ImportSummary> {
  const scopedDb = await resolveScopedDb(scope);
  const { supabase, userId } = scopedDb;
  const igFiles: Array<{ name: string; parsedJson: unknown }> = [];
  const otherFiles: Array<{ name: string; rawText: string }> = [];

  for (const f of files) {
    if (f.name.toLowerCase().endsWith(".json")) {
      try {
        const parsedJson = JSON.parse(f.rawText) as unknown;
        if (isLikelyInstagramJson(parsedJson)) {
          igFiles.push({ name: f.name, parsedJson });
          continue;
        }
      } catch {
        // Let multi-platform parser record malformed JSON issue
      }
    }
    otherFiles.push(f);
  }

  const summaries: ImportSummary[] = [];
  if (igFiles.length > 0) {
    summaries.push(await importInstagramExportFiles(igFiles, scopedDb));
  }

  if (otherFiles.length > 0) {
    const parsed = parseMultiPlatformExportFiles(otherFiles);
    if (!parsed.recognized && igFiles.length === 0) {
      throw new Error(
        "Unrecognized export file format. Supported: Instagram JSON, YouTube Takeout CSV/JSON, Reddit saved_posts.csv, X (Twitter) bookmarks.js/like.js, LinkedIn Saved/Shares CSV, or a .txt list of URLs."
      );
    }

    const issues = [...parsed.issues];
    let duplicated = parsed.inFileDuplicates;
    let imported = 0;
    let needsDetailCount = 0;
    let failed = parsed.failed;

    if (parsed.records.length > 0) {
      const candidateShortcodes = parsed.records.map((r) => r.shortcode);
      const candidateUrls = parsed.records.map((r) => r.url);

      const existingShortcodes = new Set<string>();
      const existingUrls = new Set<string>();

      for (let i = 0; i < candidateShortcodes.length; i += 200) {
        const { data } = await supabase
          .from("posts")
          .select("shortcode")
          .eq("user_id", userId)
          .in("shortcode", candidateShortcodes.slice(i, i + 200));
        for (const row of data ?? []) {
          if (row.shortcode) existingShortcodes.add(row.shortcode as string);
        }
      }

      for (let i = 0; i < candidateUrls.length; i += 200) {
        const { data } = await supabase
          .from("posts")
          .select("url")
          .eq("user_id", userId)
          .in("url", candidateUrls.slice(i, i + 200));
        for (const row of data ?? []) {
          if (row.url) existingUrls.add(row.url as string);
        }
      }

      const thumbByShortcode = new Map<string, string>();
      const newRows: Array<{
        user_id: string;
        shortcode: string;
        source_platform: string;
        url: string;
        author_handle: string | null;
        caption: string | null;
        post_type: "image" | "carousel" | "reel" | null;
        posted_at: string | null;
        saved_collection: string | null;
        status: "captured" | "needs_detail";
        content_hash: string;
        metadata: Record<string, unknown>;
      }> = [];

      for (const rec of parsed.records) {
        if (existingShortcodes.has(rec.shortcode) || existingUrls.has(rec.url)) {
          duplicated++;
          continue;
        }
        const status = rec.is_complete ? "captured" : "needs_detail";
        if (status === "needs_detail") needsDetailCount++;
        if (rec.thumbnail_url) thumbByShortcode.set(rec.shortcode, rec.thumbnail_url);

        newRows.push({
          user_id: userId,
          shortcode: rec.shortcode,
          source_platform: rec.source_platform,
          url: rec.url,
          author_handle: rec.author_handle,
          caption: rec.caption,
          post_type: rec.post_type,
          posted_at: rec.posted_at,
          saved_collection: rec.saved_collection,
          status,
          content_hash: computeContentHash(rec),
          metadata: {
            ...rec.metadata,
            import_file: rec.raw_source,
            imported_at: new Date().toISOString(),
          },
        });
      }

      for (let i = 0; i < newRows.length; i += 100) {
        const chunk = newRows.slice(i, i + 100);
        const { data: insertedRows, error: insertError } = await supabase
          .from("posts")
          .upsert(chunk, { onConflict: "user_id,shortcode", ignoreDuplicates: true })
          .select("id, shortcode");

        if (insertError) {
          failed += chunk.length;
          issues.push({
            sourceFile: "database",
            recordIndex: i,
            kind: "failed",
            reason: `Insert batch failed: ${insertError.message}`,
          });
          continue;
        }

        const insertedList = (insertedRows ?? []) as Array<{
          id: string;
          shortcode: string | null;
        }>;
        imported += insertedList.length;
        if (insertedList.length < chunk.length) {
          duplicated += chunk.length - insertedList.length;
        }

        const mediaInserts = insertedList
          .map((row) => {
            const thumb = row.shortcode ? thumbByShortcode.get(row.shortcode) : null;
            if (!thumb) return null;
            return {
              user_id: userId,
              post_id: row.id,
              kind: "thumbnail",
              source_url: thumb,
              position: 0,
              processing_status: "pending",
            };
          })
          .filter((m): m is NonNullable<typeof m> => m !== null);

        if (mediaInserts.length > 0) {
          await supabase.from("media").insert(mediaInserts);
        }
      }

      await supabase.from("sync_logs").insert({
        user_id: userId,
        source: "import",
        event_type: "multi_platform_import",
        message: `Imported ${imported} multi-platform item(s) (${needsDetailCount} needs_detail, ${duplicated} duplicated, ${parsed.skipped} skipped, ${failed} failed).`,
        details: {
          files: otherFiles.map((f) => f.name),
          total_parsed: parsed.records.length,
          imported,
          needs_detail_count: needsDetailCount,
          skipped: parsed.skipped,
          duplicated,
          failed,
        },
      });
    }

    summaries.push({
      total_parsed: parsed.records.length,
      imported,
      needs_detail_count: needsDetailCount,
      skipped: parsed.skipped,
      duplicated,
      failed,
      issues: issues.slice(0, 50),
    });
  }

  return summaries.reduce<ImportSummary>(
    (acc, cur) => ({
      total_parsed: acc.total_parsed + cur.total_parsed,
      imported: acc.imported + cur.imported,
      needs_detail_count: acc.needs_detail_count + cur.needs_detail_count,
      skipped: acc.skipped + cur.skipped,
      duplicated: acc.duplicated + cur.duplicated,
      failed: acc.failed + cur.failed,
      issues: [...acc.issues, ...cur.issues].slice(0, 50),
    }),
    {
      total_parsed: 0,
      imported: 0,
      needs_detail_count: 0,
      skipped: 0,
      duplicated: 0,
      failed: 0,
      issues: [],
    }
  );
}
