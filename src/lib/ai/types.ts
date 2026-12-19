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

export const structuredAnalysisSchema = z.object({
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(3000),
  full_description: z.string().trim().min(1).max(12000),
  transcript: z.string().max(20000).default(""),
  on_screen_text: z.string().max(15000).default(""),
  key_points: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
  entities: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  topics: z.array(z.string().trim().min(1).max(100)).max(15).default([]),
  tags: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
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
