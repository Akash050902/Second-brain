import "server-only";
import { createHash } from "crypto";
import type { AnalysisRow, NoteRow, PostRow } from "@/lib/types/database";

export interface KnowledgeChunkDraft {
  source_field:
    | "overview"
    | "description"
    | "transcript"
    | "on_screen_text"
    | "caption"
    | "notes";
  chunk_index: number;
  content: string;
  content_hash: string;
  token_count: number;
  metadata: Record<string, unknown>;
}

const MAX_CHUNK_CHARS = 1200;
const CHUNK_OVERLAP_CHARS = 160;

function normalizeWhitespace(input: string): string {
  return input.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

/**
 * Splits long text into overlapping chunks along paragraph/sentence/word boundaries.
 */
export function splitTextIntoChunks(
  rawText: string,
  prefix = "",
  maxChars = MAX_CHUNK_CHARS,
  overlapChars = CHUNK_OVERLAP_CHARS
): string[] {
  const text = normalizeWhitespace(rawText);
  if (!text) return [];

  const bodyBudget = Math.max(300, maxChars - prefix.length);
  if (text.length <= bodyBudget) {
    return [prefix ? `${prefix}\n${text}` : text];
  }

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let end = Math.min(cursor + bodyBudget, text.length);

    if (end < text.length) {
      const slice = text.slice(cursor, end);
      const paraBreak = slice.lastIndexOf("\n\n");
      const sentenceBreak = Math.max(
        slice.lastIndexOf(". "),
        slice.lastIndexOf("! "),
        slice.lastIndexOf("? "),
        slice.lastIndexOf("\n")
      );
      const wordBreak = slice.lastIndexOf(" ");

      const minCut = Math.floor(bodyBudget * 0.45);
      if (paraBreak >= minCut) {
        end = cursor + paraBreak + 2;
      } else if (sentenceBreak >= minCut) {
        end = cursor + sentenceBreak + 1;
      } else if (wordBreak >= minCut) {
        end = cursor + wordBreak + 1;
      }
    }

    const piece = text.slice(cursor, end).trim();
    if (piece) {
      chunks.push(prefix ? `${prefix}\n${piece}` : piece);
    }

    if (end >= text.length) break;
    cursor = Math.max(cursor + 1, end - overlapChars);
  }

  return chunks;
}

export function hashChunkContent(
  embeddingModel: string,
  sourceField: string,
  chunkIndex: number,
  content: string
): string {
  return createHash("sha256")
    .update(`${embeddingModel}\n${sourceField}\n${chunkIndex}\n${content}`)
    .digest("hex");
}

function formatEntities(entities: AnalysisRow["entities"] | undefined): string {
  if (!Array.isArray(entities) || entities.length === 0) return "";
  return entities
    .map((e) => {
      if (typeof e === "string") return e;
      if (e && typeof e === "object") {
        const name = (e as { name?: unknown }).name;
        const type = (e as { type?: unknown }).type;
        if (typeof name === "string") {
          return typeof type === "string" ? `${name} (${type})` : name;
        }
        return JSON.stringify(e);
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}

export function buildPostKnowledgeChunks(params: {
  post: Pick<
    PostRow,
    | "id"
    | "shortcode"
    | "source_platform"
    | "url"
    | "author_handle"
    | "caption"
    | "post_type"
    | "saved_collection"
    | "notes"
  >;
  analysis: Pick<
    AnalysisRow,
    | "title"
    | "summary"
    | "full_description"
    | "transcript"
    | "on_screen_text"
    | "key_points"
    | "entities"
    | "topics"
    | "tags"
    | "content_type"
  > | null;
  noteRows: Array<Pick<NoteRow, "author_type" | "content">>;
  categoryNames: string[];
  embeddingModel: string;
}): KnowledgeChunkDraft[] {
  const { post, analysis, noteRows, categoryNames, embeddingModel } = params;

  const headerParts = [
    post.author_handle ? `@${post.author_handle}` : null,
    post.post_type ? post.post_type : null,
    analysis?.title ? `Title: ${analysis.title}` : null,
    categoryNames.length > 0 ? `Categories: ${categoryNames.join(", ")}` : null,
  ].filter(Boolean);
  const contextPrefix =
    headerParts.length > 0 ? `[${headerParts.join(" | ")}]` : "";

  const sharedMetadata: Record<string, unknown> = {
    shortcode: post.shortcode,
    author_handle: post.author_handle,
    post_type: post.post_type,
    title: analysis?.title ?? null,
    content_type: analysis?.content_type ?? null,
    categories: categoryNames,
  };

  const drafts: KnowledgeChunkDraft[] = [];
  const pushSection = (
    sourceField: KnowledgeChunkDraft["source_field"],
    rawText: string,
    usePrefix: boolean
  ) => {
    const pieces = splitTextIntoChunks(
      rawText,
      usePrefix ? contextPrefix : ""
    );
    pieces.forEach((content, chunkIndex) => {
      drafts.push({
        source_field: sourceField,
        chunk_index: chunkIndex,
        content,
        content_hash: hashChunkContent(
          embeddingModel,
          sourceField,
          chunkIndex,
          content
        ),
        token_count: Math.max(1, Math.ceil(content.length / 4)),
        metadata: sharedMetadata,
      });
    });
  };

  // 1. Structured AI overview chunk
  if (analysis) {
    const overviewLines: string[] = [];
    if (contextPrefix) overviewLines.push(contextPrefix);
    if (analysis.content_type) {
      overviewLines.push(`Content Type: ${analysis.content_type}`);
    }
    if (post.saved_collection) {
      overviewLines.push(`Saved Collection: ${post.saved_collection}`);
    }
    if (analysis.summary) {
      overviewLines.push(`Summary: ${analysis.summary}`);
    }
    if (Array.isArray(analysis.key_points) && analysis.key_points.length > 0) {
      overviewLines.push(
        `Key Points:\n- ${analysis.key_points.filter(Boolean).join("\n- ")}`
      );
    }
    const entityStr = formatEntities(analysis.entities);
    if (entityStr) overviewLines.push(`Entities: ${entityStr}`);
    if (Array.isArray(analysis.topics) && analysis.topics.length > 0) {
      overviewLines.push(`Topics: ${analysis.topics.join(", ")}`);
    }
    if (Array.isArray(analysis.tags) && analysis.tags.length > 0) {
      overviewLines.push(`Tags: ${analysis.tags.join(", ")}`);
    }

    const overviewText = overviewLines.join("\n").trim();
    if (overviewText) {
      pushSection("overview", overviewText, false);
    }

    if (analysis.full_description?.trim()) {
      pushSection("description", analysis.full_description, true);
    }
    if (analysis.transcript?.trim()) {
      pushSection("transcript", analysis.transcript, true);
    }
    if (analysis.on_screen_text?.trim()) {
      pushSection("on_screen_text", analysis.on_screen_text, true);
    }
  }

  // 2. Original caption
  if (post.caption?.trim()) {
    pushSection("caption", post.caption, true);
  }

  // 3. User / AI notes (post.notes + notes table)
  const combinedNotes = [
    post.notes?.trim() ? `User Note: ${post.notes.trim()}` : null,
    ...noteRows
      .filter((n) => n.content.trim())
      .map((n) => `${n.author_type === "ai" ? "AI Note" : "Note"}: ${n.content.trim()}`),
  ]
    .filter(Boolean)
    .join("\n\n");

  if (combinedNotes) {
    pushSection("notes", combinedNotes, true);
  }

  return drafts;
}
