import { z } from "zod";

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (val) => val.startsWith("http://") || val.startsWith("https://"),
    "URL must use http or https protocol"
  );

export const ingestMediaItemSchema = z.object({
  kind: z.enum(["image", "video", "thumbnail"]),
  source_url: httpUrlSchema,
  mime_type: z.string().trim().max(120).optional().nullable(),
  position: z.number().int().min(0).max(100).optional(),
});

export const ingestPostItemSchema = z.object({
  shortcode: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "Shortcode contains invalid characters")
    .optional(),
  source_platform: z.string().trim().min(1).max(40).default("instagram"),
  url: httpUrlSchema,
  post_type: z.enum(["image", "carousel", "reel"]).optional().nullable(),
  author_handle: z.string().trim().max(100).optional().nullable(),
  caption: z.string().max(15000).optional().nullable(),
  posted_at: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid posted_at date")
    .optional()
    .nullable(),
  saved_collection: z.string().trim().max(200).optional().nullable(),
  thumbnail_url: httpUrlSchema.optional().nullable(),
  media: z.array(ingestMediaItemSchema).max(30).optional(),
  status: z.enum(["captured", "needs_detail", "failed"]).default("captured"),
  error: z.string().max(1000).optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ingestPayloadSchema = z.union([
  z.object({
    posts: z.array(ingestPostItemSchema).min(1).max(100),
  }),
  ingestPostItemSchema,
]);

export type IngestPostInput = z.infer<typeof ingestPostItemSchema>;

export function extractInstagramShortcode(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(
      /^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/
    );
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}
