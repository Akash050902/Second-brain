import type { ExportParseIssue } from "@/lib/import/instagram-export";
import { parsePlatformUrl } from "@/lib/platforms/url-parser";

export interface MultiPlatformImportRecord {
  shortcode: string;
  source_platform: string;
  url: string;
  author_handle: string | null;
  caption: string | null;
  post_type: "image" | "carousel" | "reel" | null;
  posted_at: string | null;
  saved_collection: string | null;
  thumbnail_url: string | null;
  is_complete: boolean;
  raw_source: string;
  metadata: Record<string, unknown>;
}

export interface MultiPlatformParseResult {
  recognized: boolean;
  records: MultiPlatformImportRecord[];
  skipped: number;
  inFileDuplicates: number;
  failed: number;
  issues: ExportParseIssue[];
}

function parseCsvRows(rawCsv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const text = rawCsv.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function safeIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function parseTwitterJsText(rawText: string): unknown | null {
  const stripped = rawText
    .trim()
    .replace(/^window\.YTD\.[A-Za-z0-9_]+\.part\d+\s*=\s*/, "")
    .replace(/;\s*$/, "");
  try {
    return JSON.parse(stripped) as unknown;
  } catch {
    return null;
  }
}

export function isLikelyInstagramJson(parsedJson: unknown): boolean {
  if (Array.isArray(parsedJson)) {
    const first = parsedJson[0] as Record<string, unknown> | undefined;
    if (!first || typeof first !== "object") return false;
    return (
      "string_map_data" in first ||
      "string_list_data" in first ||
      "media_list_data" in first
    );
  }
  if (parsedJson && typeof parsedJson === "object") {
    const obj = parsedJson as Record<string, unknown>;
    return (
      "saved_saved_media" in obj ||
      "saved_posts" in obj ||
      "saved_saved_collections" in obj ||
      "saved_collections" in obj
    );
  }
  return false;
}

export function parseMultiPlatformExportFiles(
  files: Array<{ name: string; rawText: string }>
): MultiPlatformParseResult {
  const records: MultiPlatformImportRecord[] = [];
  const issues: ExportParseIssue[] = [];
  const seenKeys = new Set<string>();
  let recognized = false;
  let skipped = 0;
  let inFileDuplicates = 0;
  let failed = 0;

  const pushRecord = (
    rec: MultiPlatformImportRecord,
    sourceFile: string,
    recordIndex: number
  ) => {
    const key = `${rec.shortcode}|${rec.url}`;
    if (seenKeys.has(key) || seenKeys.has(rec.shortcode)) {
      inFileDuplicates++;
      return;
    }
    seenKeys.add(key);
    seenKeys.add(rec.shortcode);
    if (!rec.url.startsWith("http")) {
      failed++;
      issues.push({
        sourceFile,
        recordIndex,
        kind: "failed",
        reason: "Missing valid HTTP(S) URL",
      });
      return;
    }
    records.push(rec);
  };

  for (const file of files) {
    const lowerName = file.name.toLowerCase();
    const raw = file.rawText.trim();
    if (!raw) {
      skipped++;
      continue;
    }

    // 1. X / Twitter .js or .json archive (bookmarks.js, like.js)
    if (
      lowerName.endsWith(".js") ||
      (lowerName.endsWith(".json") && raw.includes("window.YTD."))
    ) {
      const parsed = parseTwitterJsText(raw);
      if (Array.isArray(parsed)) {
        recognized = true;
        parsed.forEach((entry, idx) => {
          if (!entry || typeof entry !== "object") {
            skipped++;
            return;
          }
          const eObj = entry as Record<string, unknown>;
          const inner = (eObj.bookmark ?? eObj.like ?? eObj.tweet ?? eObj) as Record<
            string,
            unknown
          >;
          const tweetId =
            typeof inner.tweetId === "string"
              ? inner.tweetId
              : typeof inner.id_str === "string"
              ? inner.id_str
              : null;
          const expandedUrl =
            typeof inner.expandedUrl === "string"
              ? inner.expandedUrl
              : typeof inner.url === "string"
              ? inner.url
              : tweetId
              ? `https://x.com/i/status/${tweetId}`
              : null;

          if (!expandedUrl) {
            skipped++;
            return;
          }
          const parsedUrl = parsePlatformUrl(expandedUrl);
          if (!parsedUrl) {
            failed++;
            return;
          }
          const caption =
            typeof inner.fullText === "string"
              ? inner.fullText.trim()
              : typeof inner.full_text === "string"
              ? inner.full_text.trim()
              : null;

          pushRecord(
            {
              shortcode: tweetId ? `x_${tweetId}` : parsedUrl.shortcode,
              source_platform: "x",
              url: parsedUrl.canonicalUrl,
              author_handle: parsedUrl.authorHandle,
              caption: caption || null,
              post_type: null,
              posted_at: safeIsoDate(inner.createdAt),
              saved_collection: "X Archive",
              thumbnail_url: null,
              is_complete: Boolean(caption),
              raw_source: file.name,
              metadata: {
                import_source: "x_archive",
                tweet_id: tweetId,
              },
            },
            file.name,
            idx
          );
        });
        continue;
      }
    }

    // 2. JSON files (YouTube Google Takeout watch-history / activity or generic JSON array)
    if (lowerName.endsWith(".json")) {
      let json: unknown;
      try {
        json = JSON.parse(raw) as unknown;
      } catch (err) {
        failed++;
        issues.push({
          sourceFile: file.name,
          recordIndex: 0,
          kind: "failed",
          reason: `Malformed JSON: ${
            err instanceof Error ? err.message : "parse error"
          }`,
        });
        continue;
      }

      if (Array.isArray(json)) {
        const items = json as Array<Record<string, unknown>>;
        const hasTakeoutShape = items.some(
          (it) =>
            it &&
            typeof it === "object" &&
            ("titleUrl" in it || "url" in it || "link" in it || "permalink" in it)
        );
        if (hasTakeoutShape) {
          recognized = true;
          items.forEach((it, idx) => {
            if (!it || typeof it !== "object") {
              skipped++;
              return;
            }
            const rawUrl =
              (it.titleUrl as string | undefined) ??
              (it.url as string | undefined) ??
              (it.link as string | undefined) ??
              (it.permalink as string | undefined);
            if (typeof rawUrl !== "string" || !rawUrl.trim()) {
              skipped++;
              return;
            }
            const parsedUrl = parsePlatformUrl(rawUrl.trim());
            if (!parsedUrl) {
              failed++;
              return;
            }

            const rawTitle =
              typeof it.title === "string"
                ? it.title.replace(/^Watched\s+/i, "").trim()
                : null;
            const subtitles = Array.isArray(it.subtitles)
              ? (it.subtitles as Array<{ name?: string }>)
              : [];
            const channelName = subtitles[0]?.name?.trim() || null;
            const ytId = parsedUrl.metadata.youtube_video_id as
              | string
              | undefined;

            pushRecord(
              {
                shortcode: parsedUrl.shortcode,
                source_platform: parsedUrl.platform,
                url: parsedUrl.canonicalUrl,
                author_handle: channelName ?? parsedUrl.authorHandle,
                caption: rawTitle,
                post_type: parsedUrl.postType,
                posted_at: safeIsoDate(it.time ?? it.created_at ?? it.date),
                saved_collection: parsedUrl.savedCollection,
                thumbnail_url: ytId
                  ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
                  : null,
                is_complete: Boolean(rawTitle),
                raw_source: file.name,
                metadata: {
                  ...parsedUrl.metadata,
                  import_source: `${parsedUrl.platform}_json_export`,
                },
              },
              file.name,
              idx
            );
          });
          continue;
        }
      }
    }

    // 3. CSV exports (YouTube playlists, Reddit saved_posts.csv, LinkedIn Saved Items / Shares)
    if (lowerName.endsWith(".csv")) {
      const rows = parseCsvRows(raw);
      if (rows.length >= 2) {
        const headers = rows[0]!.map((h) => h.trim().toLowerCase());
        const idxOf = (...names: string[]) =>
          headers.findIndex((h) => names.includes(h));

        const videoIdCol = idxOf("video id", "video_id");
        const createdCol = idxOf(
          "playlist video creation timestamp",
          "timestamp",
          "date",
          "created_at",
          "created"
        );
        const urlCol = idxOf("url", "link", "sharelink", "permalink");
        const titleCol = idxOf("title", "name", "subject");
        const bodyCol = idxOf(
          "sharecommentary",
          "selftext",
          "body",
          "commentary",
          "description",
          "caption"
        );
        const authorCol = idxOf("author", "author_handle", "channel", "creator");
        const subredditCol = idxOf("subreddit");

        if (videoIdCol >= 0 || urlCol >= 0) {
          recognized = true;
          const collectionLabel = file.name.replace(/\.csv$/i, "").replace(/[-_]+/g, " ");

          for (let r = 1; r < rows.length; r++) {
            const cols = rows[r]!;
            let rawUrl = urlCol >= 0 ? (cols[urlCol] ?? "").trim() : "";
            const ytId = videoIdCol >= 0 ? (cols[videoIdCol] ?? "").trim() : "";

            if (!rawUrl && ytId) {
              rawUrl = `https://www.youtube.com/watch?v=${ytId}`;
            }
            if (!rawUrl) {
              skipped++;
              continue;
            }
            if (rawUrl.startsWith("/r/")) {
              rawUrl = `https://www.reddit.com${rawUrl}`;
            }

            const parsedUrl = parsePlatformUrl(rawUrl);
            if (!parsedUrl) {
              failed++;
              issues.push({
                sourceFile: file.name,
                recordIndex: r,
                kind: "failed",
                reason: `Invalid URL "${rawUrl}"`,
              });
              continue;
            }

            const titleVal = titleCol >= 0 ? (cols[titleCol] ?? "").trim() : "";
            const bodyVal = bodyCol >= 0 ? (cols[bodyCol] ?? "").trim() : "";
            const caption = [titleVal, bodyVal].filter(Boolean).join("\n\n") || null;
            const authorVal =
              authorCol >= 0 ? (cols[authorCol] ?? "").trim() : "";
            const subVal =
              subredditCol >= 0 ? (cols[subredditCol] ?? "").trim() : "";
            const resolvedYtId = parsedUrl.metadata.youtube_video_id as
              | string
              | undefined;

            pushRecord(
              {
                shortcode: parsedUrl.shortcode,
                source_platform: parsedUrl.platform,
                url: parsedUrl.canonicalUrl,
                author_handle: authorVal || parsedUrl.authorHandle,
                caption,
                post_type: parsedUrl.postType,
                posted_at:
                  createdCol >= 0 ? safeIsoDate(cols[createdCol]) : null,
                saved_collection: subVal
                  ? `r/${subVal}`
                  : parsedUrl.savedCollection ?? collectionLabel,
                thumbnail_url: resolvedYtId
                  ? `https://i.ytimg.com/vi/${resolvedYtId}/hqdefault.jpg`
                  : null,
                is_complete: Boolean(caption),
                raw_source: file.name,
                metadata: {
                  ...parsedUrl.metadata,
                  import_source: `${parsedUrl.platform}_csv_export`,
                },
              },
              file.name,
              r
            );
          }
          continue;
        }
      }
    }

    // 4. Plain URL list (.txt or fallback lines of URLs)
    if (lowerName.endsWith(".txt")) {
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const urlLines = lines.filter((l) => /^https?:\/\//i.test(l));
      if (urlLines.length > 0) {
        recognized = true;
        urlLines.forEach((u, idx) => {
          const parsedUrl = parsePlatformUrl(u);
          if (!parsedUrl) {
            failed++;
            return;
          }
          const ytId = parsedUrl.metadata.youtube_video_id as string | undefined;
          pushRecord(
            {
              shortcode: parsedUrl.shortcode,
              source_platform: parsedUrl.platform,
              url: parsedUrl.canonicalUrl,
              author_handle: parsedUrl.authorHandle,
              caption: null,
              post_type: parsedUrl.postType,
              posted_at: null,
              saved_collection: parsedUrl.savedCollection,
              thumbnail_url: ytId
                ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
                : null,
              is_complete: false,
              raw_source: file.name,
              metadata: {
                ...parsedUrl.metadata,
                import_source: "url_list_txt",
              },
            },
            file.name,
            idx
          );
        });
      }
    }
  }

  return {
    recognized,
    records,
    skipped,
    inFileDuplicates,
    failed,
    issues,
  };
}
