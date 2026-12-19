import { extractInstagramShortcode } from "@/lib/ingest/schema";
import type { PostType } from "@/lib/types/database";

export interface ParsedExportPost {
  url: string;
  shortcode: string | null;
  author_handle: string | null;
  caption: string | null;
  post_type: PostType | null;
  saved_at: string | null;
  saved_collection: string | null;
  is_complete: boolean;
  raw_source: string;
}

export interface ExportParseIssue {
  sourceFile: string;
  recordIndex: number;
  kind: "skipped" | "failed";
  reason: string;
}

export interface ParseExportResult {
  records: ParsedExportPost[];
  inFileDuplicates: number;
  skipped: number;
  failed: number;
  issues: ExportParseIssue[];
  recognizedStructure: boolean;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseTimestampToIso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Handle Unix seconds vs milliseconds
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value.trim());
    if (Number.isFinite(numeric) && numeric > 0) {
      const ms = numeric < 1e12 ? numeric * 1000 : numeric;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const parsed = Date.parse(value.trim());
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}

function normalizeAuthor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^@+/, "");
  if (!trimmed || trimmed.includes(" ") || trimmed.length > 100) {
    return null;
  }
  return trimmed;
}

function inferPostTypeFromUrl(url: string): PostType | null {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.includes("/reel/") || pathname.includes("/reels/")) {
      return "reel";
    }
    return null;
  } catch {
    return null;
  }
}

function isLikelyInstagramPostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes("instagram.com")) {
      return true; // Allow valid external saved links if ever present
    }
    return /^\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+/.test(
      parsed.pathname
    );
  } catch {
    return false;
  }
}

/**
 * Fix Meta's classic UTF-8-as-Latin1 mojibake when present in older exports,
 * safely leaving normal UTF-8 strings untouched.
 */
function decodeMetaText(raw: string): string {
  // Only attempt if suspicious Latin-1 mojibake markers exist
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/.test(raw)) {
    return raw;
  }
  try {
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0) & 0xff);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    return raw;
  }
}

function extractFromMetaEntry(
  entry: JsonObject,
  fallbackCollection: string | null
): {
  url: string | null;
  rawUrlCandidate: string | null;
  author: string | null;
  caption: string | null;
  savedAt: string | null;
  collection: string | null;
} {
  let rawUrlCandidate: string | null = null;
  let author: string | null = null;
  let caption: string | null = null;
  let savedAt: string | null = null;
  let collection: string | null = fallbackCollection;

  // 1. Direct string fields (flat or semi-flat variations)
  for (const key of ["href", "url", "link", "permalink", "uri"]) {
    if (typeof entry[key] === "string" && entry[key].trim()) {
      rawUrlCandidate = entry[key].trim();
      break;
    }
  }

  for (const key of ["author", "author_handle", "username", "owner"]) {
    if (typeof entry[key] === "string") {
      author = normalizeAuthor(decodeMetaText(entry[key]));
      if (author) break;
    }
  }

  if (typeof entry.caption === "string" && entry.caption.trim()) {
    caption = decodeMetaText(entry.caption.trim());
  }

  for (const key of ["collection", "saved_collection", "collection_name"]) {
    if (typeof entry[key] === "string" && entry[key].trim()) {
      collection = decodeMetaText(entry[key].trim());
      break;
    }
  }

  for (const key of ["timestamp", "saved_at", "created_at", "date"]) {
    if (entry[key] !== undefined && entry[key] !== null) {
      savedAt = parseTimestampToIso(entry[key]);
      if (savedAt) break;
    }
  }

  // In Meta exports, `title` on saved_posts is usually the author's handle
  if (!author && typeof entry.title === "string" && entry.title.trim()) {
    author = normalizeAuthor(decodeMetaText(entry.title));
  }

  // 2. `string_map_data` structure (common Meta Accounts Center format)
  if (isObject(entry.string_map_data)) {
    for (const [mapKey, mapVal] of Object.entries(entry.string_map_data)) {
      if (!isObject(mapVal)) continue;
      const lowerKey = mapKey.toLowerCase();

      if (typeof mapVal.href === "string" && mapVal.href.trim() && !rawUrlCandidate) {
        rawUrlCandidate = mapVal.href.trim();
      }
      if (
        !rawUrlCandidate &&
        typeof mapVal.value === "string" &&
        /^https?:\/\//i.test(mapVal.value.trim())
      ) {
        rawUrlCandidate = mapVal.value.trim();
      }

      if (!savedAt && mapVal.timestamp !== undefined) {
        savedAt = parseTimestampToIso(mapVal.timestamp);
      }
      if (!savedAt && typeof mapVal.value === "string" && (lowerKey.includes("time") || lowerKey.includes("saved"))) {
        savedAt = parseTimestampToIso(mapVal.value);
      }

      if (
        !author &&
        typeof mapVal.value === "string" &&
        (lowerKey.includes("shared by") || lowerKey.includes("author") || lowerKey.includes("creator"))
      ) {
        author = normalizeAuthor(decodeMetaText(mapVal.value));
      }

      if (
        !collection &&
        typeof mapVal.value === "string" &&
        (lowerKey === "name" || lowerKey.includes("collection"))
      ) {
        collection = decodeMetaText(mapVal.value.trim()) || null;
      }

      if (
        !caption &&
        typeof mapVal.value === "string" &&
        lowerKey.includes("caption")
      ) {
        caption = decodeMetaText(mapVal.value.trim()) || null;
      }
    }
  }

  // 3. `string_list_data` structure
  if (Array.isArray(entry.string_list_data)) {
    for (const item of entry.string_list_data) {
      if (!isObject(item)) continue;
      if (!rawUrlCandidate && typeof item.href === "string" && item.href.trim()) {
        rawUrlCandidate = item.href.trim();
      }
      if (
        !rawUrlCandidate &&
        typeof item.value === "string" &&
        /^https?:\/\//i.test(item.value.trim())
      ) {
        rawUrlCandidate = item.value.trim();
      }
      if (!savedAt && item.timestamp !== undefined) {
        savedAt = parseTimestampToIso(item.timestamp);
      }
      if (!author && typeof item.value === "string" && !/^https?:\/\//i.test(item.value)) {
        author = normalizeAuthor(decodeMetaText(item.value));
      }
    }
  }

  // 4. `label_values` structure (newer Meta Accounts Center exports)
  if (Array.isArray(entry.label_values)) {
    for (const lv of entry.label_values) {
      if (!isObject(lv)) continue;
      const label = typeof lv.label === "string" ? lv.label.toLowerCase() : "";
      const val = typeof lv.value === "string" ? lv.value.trim() : null;
      const href = typeof lv.href === "string" ? lv.href.trim() : null;

      if (!rawUrlCandidate && href) rawUrlCandidate = href;
      if (!rawUrlCandidate && val && /^https?:\/\//i.test(val)) {
        rawUrlCandidate = val;
      }
      if (!savedAt && lv.timestamp_value !== undefined) {
        savedAt = parseTimestampToIso(lv.timestamp_value);
      }
      if (!author && val && (label.includes("author") || label.includes("owner") || label.includes("username"))) {
        author = normalizeAuthor(decodeMetaText(val));
      }
      if (!collection && val && label.includes("collection")) {
        collection = decodeMetaText(val) || null;
      }
      if (!caption && val && label.includes("caption")) {
        caption = decodeMetaText(val) || null;
      }
    }
  }

  const normalizedUrl = rawUrlCandidate ? normalizeHttpUrl(rawUrlCandidate) : null;

  return {
    url: normalizedUrl,
    rawUrlCandidate,
    author,
    caption,
    savedAt,
    collection,
  };
}

function getCollectionName(obj: JsonObject): string | null {
  for (const key of ["name", "collection_name", "title"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) {
      return decodeMetaText(obj[key].trim());
    }
  }
  if (isObject(obj.string_map_data) && isObject(obj.string_map_data.Name)) {
    const val = obj.string_map_data.Name.value;
    if (typeof val === "string" && val.trim()) {
      return decodeMetaText(val.trim());
    }
  }
  return null;
}

function extractEntryList(
  root: unknown
): {
  recognized: boolean;
  entries: Array<{ entry: JsonObject; collection: string | null }>;
} {
  const entries: Array<{ entry: JsonObject; collection: string | null }> = [];

  if (Array.isArray(root)) {
    for (const item of root) {
      if (!isObject(item)) continue;
      // Could be an array of collection wrappers: [{ name, items: [...] }]
      if (Array.isArray(item.items) || Array.isArray(item.saved_saved_media)) {
        const colName = getCollectionName(item);
        const nested = Array.isArray(item.items)
          ? item.items
          : (item.saved_saved_media as unknown[]);
        for (const sub of nested) {
          if (isObject(sub)) {
            entries.push({ entry: sub, collection: colName });
          }
        }
      } else {
        entries.push({ entry: item, collection: null });
      }
    }
    return { recognized: root.length === 0 || entries.length > 0, entries };
  }

  if (!isObject(root)) {
    return { recognized: false, entries: [] };
  }

  let recognized = false;

  // Known Meta saved posts wrapper keys
  for (const key of ["saved_saved_media", "saved_posts", "posts", "items"]) {
    if (Array.isArray(root[key])) {
      recognized = true;
      for (const item of root[key] as unknown[]) {
        if (isObject(item)) {
          entries.push({ entry: item, collection: null });
        }
      }
    }
  }

  // Known Meta saved collections wrapper keys
  for (const key of ["saved_saved_collections", "saved_collections", "collections"]) {
    if (Array.isArray(root[key])) {
      recognized = true;
      for (const item of root[key] as unknown[]) {
        if (!isObject(item)) continue;
        if (Array.isArray(item.items) || Array.isArray(item.saved_saved_media)) {
          const colName = getCollectionName(item);
          const nested = Array.isArray(item.items)
            ? item.items
            : (item.saved_saved_media as unknown[]);
          for (const sub of nested) {
            if (isObject(sub)) {
              entries.push({ entry: sub, collection: colName });
            }
          }
        } else {
          // Flat membership record inside saved_saved_collections
          entries.push({ entry: item, collection: null });
        }
      }
    }
  }

  return { recognized, entries };
}

export function parseInstagramExportFiles(
  files: Array<{ name: string; parsedJson: unknown }>
): ParseExportResult {
  const byKey = new Map<string, ParsedExportPost>();
  const issues: ExportParseIssue[] = [];
  let inFileDuplicates = 0;
  let skipped = 0;
  let failed = 0;
  let recognizedStructure = false;

  for (const file of files) {
    const extracted = extractEntryList(file.parsedJson);
    if (extracted.recognized) {
      recognizedStructure = true;
    }

    extracted.entries.forEach(({ entry, collection }, idx) => {
      const data = extractFromMetaEntry(entry, collection);

      // Pure collection header row without any post link (e.g. "Name" only in saved_saved_collections)
      if (!data.rawUrlCandidate) {
        if (data.collection && !("href" in entry) && !("url" in entry)) {
          skipped += 1;
          issues.push({
            sourceFile: file.name,
            recordIndex: idx,
            kind: "skipped",
            reason: `Collection metadata wrapper "${data.collection}" without a post URL.`,
          });
          return;
        }
        failed += 1;
        issues.push({
          sourceFile: file.name,
          recordIndex: idx,
          kind: "failed",
          reason: "Missing post URL / href in record.",
        });
        return;
      }

      if (!data.url) {
        failed += 1;
        issues.push({
          sourceFile: file.name,
          recordIndex: idx,
          kind: "failed",
          reason: `Invalid URL "${data.rawUrlCandidate.slice(0, 80)}".`,
        });
        return;
      }

      if (!isLikelyInstagramPostUrl(data.url)) {
        skipped += 1;
        issues.push({
          sourceFile: file.name,
          recordIndex: idx,
          kind: "skipped",
          reason: `Non-post Instagram link skipped (${data.url}).`,
        });
        return;
      }

      const shortcode = extractInstagramShortcode(data.url);
      const dedupeKey = shortcode ?? data.url;
      const postType = inferPostTypeFromUrl(data.url);

      const existing = byKey.get(dedupeKey);
      if (existing) {
        inFileDuplicates += 1;
        // Enrich missing fields when merging saved_posts.json + saved_collections.json
        if (!existing.saved_collection && data.collection) {
          existing.saved_collection = data.collection;
        }
        if (!existing.author_handle && data.author) {
          existing.author_handle = data.author;
        }
        if (!existing.saved_at && data.savedAt) {
          existing.saved_at = data.savedAt;
        }
        if (!existing.caption && data.caption) {
          existing.caption = data.caption;
        }
        return;
      }

      byKey.set(dedupeKey, {
        url: data.url,
        shortcode,
        author_handle: data.author,
        caption: data.caption,
        post_type: postType,
        saved_at: data.savedAt,
        saved_collection: data.collection,
        is_complete: Boolean(data.caption && postType),
        raw_source: file.name,
      });
    });
  }

  return {
    records: Array.from(byKey.values()),
    inFileDuplicates,
    skipped,
    failed,
    issues,
    recognizedStructure,
  };
}
