import "server-only";
import {
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";

export interface SettingsOverviewStats {
  storage: {
    totalFiles: number;
    totalBytes: number;
    imagesCount: number;
    thumbnailsCount: number;
    videosCount: number;
    cleanedVideosCount: number;
  };
  costs: {
    analyzedPosts: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalEstimatedCostUsd: number;
    byModel: Array<{
      model: string;
      count: number;
      estimatedCostUsd: number;
    }>;
  };
}

export async function getSettingsOverviewStats(
  scope?: ScopedDbContext
): Promise<SettingsOverviewStats> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const [mediaRes, analysisRes] = await Promise.all([
    supabase
      .from("media")
      .select("kind, file_size, storage_path, processing_status")
      .eq("user_id", userId),
    supabase
      .from("analysis")
      .select("model_used, input_tokens, output_tokens, processing_cost")
      .eq("user_id", userId),
  ]);

  const mediaRows = mediaRes.data ?? [];
  let totalFiles = 0;
  let totalBytes = 0;
  let imagesCount = 0;
  let thumbnailsCount = 0;
  let videosCount = 0;
  let cleanedVideosCount = 0;

  for (const row of mediaRows) {
    if (row.storage_path) {
      totalFiles += 1;
      totalBytes += Number(row.file_size ?? 0);
      if (row.kind === "image") imagesCount += 1;
      if (row.kind === "thumbnail") thumbnailsCount += 1;
      if (row.kind === "video") videosCount += 1;
    } else if (row.kind === "video" && row.processing_status === "cleaned") {
      cleanedVideosCount += 1;
    }
  }

  const analysisRows = analysisRes.data ?? [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalEstimatedCostUsd = 0;
  const modelMap = new Map<string, { count: number; estimatedCostUsd: number }>();

  for (const a of analysisRows) {
    totalInputTokens += Number(a.input_tokens ?? 0);
    totalOutputTokens += Number(a.output_tokens ?? 0);
    const cost = Number(a.processing_cost ?? 0);
    totalEstimatedCostUsd += cost;

    const modelName = (a.model_used as string | null) ?? "unknown";
    const entry = modelMap.get(modelName) ?? { count: 0, estimatedCostUsd: 0 };
    entry.count += 1;
    entry.estimatedCostUsd += cost;
    modelMap.set(modelName, entry);
  }

  const byModel = Array.from(modelMap.entries()).map(([model, v]) => ({
    model,
    count: v.count,
    estimatedCostUsd: Number(v.estimatedCostUsd.toFixed(6)),
  }));

  return {
    storage: {
      totalFiles,
      totalBytes,
      imagesCount,
      thumbnailsCount,
      videosCount,
      cleanedVideosCount,
    },
    costs: {
      analyzedPosts: analysisRows.length,
      totalInputTokens,
      totalOutputTokens,
      totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
      byModel,
    },
  };
}
