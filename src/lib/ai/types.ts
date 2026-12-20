import { z } from "zod";

export const CONTENT_TYPES = [
  "recipe",
  "tutorial",
  "travel",
  "opinion",
  "product",
  "inspiration",
  "other",
] as const;

function clampedRequiredText(maxLen: number) {
  return z.preprocess(
    (value) => (typeof value === "string" ? value.trim().slice(0, maxLen) : value),
    z.string().min(1).max(maxLen)
  );
}

function clampedOptionalText(maxLen: number) {
  return z.preprocess(
    (value) => (typeof value === "string" ? value.slice(0, maxLen) : ""),
    z.string().max(maxLen)
  );
}

function clampedStringArray(maxItems: number, maxItemLen: number) {
  return z.preprocess((value) => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") continue;
      const normalized = item.trim().slice(0, maxItemLen);
      if (!normalized) continue;
      const dedupeKey = normalized.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      cleaned.push(normalized);
      if (cleaned.length >= maxItems) break;
    }
    return cleaned;
  }, z.array(z.string().min(1).max(maxItemLen)).max(maxItems));
}

export const structuredAnalysisSchema = z.object({
  title: clampedRequiredText(200),
  summary: clampedRequiredText(3000),
  full_description: clampedRequiredText(12000),
  transcript: clampedOptionalText(20000),
  on_screen_text: clampedOptionalText(15000),
  key_points: clampedStringArray(20, 500),
  entities: clampedStringArray(30, 200),
  topics: clampedStringArray(15, 100),
  tags: clampedStringArray(25, 80),
  content_type: z.enum(CONTENT_TYPES).catch("other"),
});

export type StructuredAnalysisOutput = z.infer<typeof structuredAnalysisSchema>;

export interface MediaAssetInput {
  buffer: Buffer;
  mimeType: string;
  position: number;
}

export interface PostAnalysisContext {
  sourcePlatform?: string;
  shortcode: string | null;
  url: string;
  authorHandle: string | null;
  caption: string | null;
  savedCollection: string | null;
  postType: "image" | "carousel" | "reel" | null;
}

export interface ProviderAnalysisResult {
  output: StructuredAnalysisOutput;
  modelUsed: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
}

export interface AIAnalysisProvider {
  readonly name: string;
  analyzeCaption(ctx: PostAnalysisContext): Promise<ProviderAnalysisResult>;
  analyzeImage(
    ctx: PostAnalysisContext,
    image: MediaAssetInput
  ): Promise<ProviderAnalysisResult>;
  analyzeCarousel(
    ctx: PostAnalysisContext,
    slides: MediaAssetInput[]
  ): Promise<ProviderAnalysisResult>;
  analyzeVideo(
    ctx: PostAnalysisContext,
    video: MediaAssetInput,
    fallbackThumbnail?: MediaAssetInput | null
  ): Promise<ProviderAnalysisResult>;
}
