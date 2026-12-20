export interface PipelineCountsSnapshot {
  totalPosts: number;
  eligiblePosts: number;
  analyzedPosts: number;
  organizedPosts: number;
  failedPosts: number;
  pendingJobs: number;
  runningJobs: number;
  categoriesCount: number;
}

export interface AutoPipelineProgress {
  phase: "queueing" | "transcribing" | "organizing" | "done" | "stopped" | "error";
  message: string;
  transcribedSucceeded: number;
  transcribedFailed: number;
  organizedCount: number;
  categoriesCreated: number;
  estimatedCostUsd: number;
  counts?: PipelineCountsSnapshot;
}

export interface AutoPipelineOptions {
  concurrency?: number;
  maxJobsPerBatch?: number;
  retryFailed?: boolean;
  shouldStop?: () => boolean;
  onProgress?: (progress: AutoPipelineProgress) => void;
}

export async function runAutomatedSyncPipeline(
  options: AutoPipelineOptions = {}
): Promise<AutoPipelineProgress> {
  const concurrency = Math.min(Math.max(1, options.concurrency ?? 1), 3);
  const maxJobs = Math.min(Math.max(1, options.maxJobsPerBatch ?? 4), 10);

  let transcribedSucceeded = 0;
  let transcribedFailed = 0;
  let organizedCount = 0;
  let categoriesCreated = 0;
  let estimatedCostUsd = 0;
  let latestCounts: PipelineCountsSnapshot | undefined;

  const emit = (
    phase: AutoPipelineProgress["phase"],
    message: string,
    counts?: PipelineCountsSnapshot
  ): AutoPipelineProgress => {
    if (counts) latestCounts = counts;
    const snapshot: AutoPipelineProgress = {
      phase,
      message,
      transcribedSucceeded,
      transcribedFailed,
      organizedCount,
      categoriesCreated,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      counts: latestCounts,
    };
    options.onProgress?.(snapshot);
    return snapshot;
  };

  emit("queueing", "Queuing captured posts for AI transcription & analysis...");

  const startRes = await fetch("/api/sync/automate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "start",
      retryFailed: Boolean(options.retryFailed),
    }),
  });

  const startJson = (await startRes.json()) as {
    ok?: boolean;
    error?: string;
    counts?: PipelineCountsSnapshot;
  };

  if (!startRes.ok) {
    throw new Error(startJson.error ?? "Failed to queue posts for AI pipeline.");
  }

  latestCounts = startJson.counts;

  let consecutiveZeroSuccess = 0;

  // Phase 1: Batch AI transcription & multimodal analysis
  for (let round = 0; round < 250; round++) {
    if (options.shouldStop?.()) {
      return emit(
        "stopped",
        `Paused after ${transcribedSucceeded} transcribed (${organizedCount} categorized).`
      );
    }

    const pendingNow = latestCounts?.pendingJobs ?? 0;
    if (pendingNow === 0) {
      break;
    }

    emit(
      "transcribing",
      `Transcribing & analyzing with AI (${transcribedSucceeded} done, ${pendingNow} pending)...`,
      latestCounts
    );

    const stepRes = await fetch("/api/sync/automate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "step",
        concurrency,
        maxJobs,
      }),
    });

    const stepJson = (await stepRes.json()) as {
      ok?: boolean;
      error?: string;
      runSummary?: {
        processed: number;
        succeeded: number;
        failed: number;
        totalEstimatedCostUsd: number;
      };
      counts?: PipelineCountsSnapshot;
    };

    if (!stepRes.ok) {
      throw new Error(stepJson.error ?? "AI transcription step failed.");
    }

    latestCounts = stepJson.counts ?? latestCounts;
    if (stepJson.runSummary) {
      transcribedSucceeded += stepJson.runSummary.succeeded;
      transcribedFailed += stepJson.runSummary.failed;
      estimatedCostUsd += stepJson.runSummary.totalEstimatedCostUsd ?? 0;

      if (stepJson.runSummary.succeeded === 0 && stepJson.runSummary.failed > 0) {
        consecutiveZeroSuccess += 1;
        if (consecutiveZeroSuccess >= 2) {
          emit(
            "stopped",
            `Paused early after OpenRouter quota/credit errors (${transcribedSucceeded} transcribed, ${transcribedFailed} failed). Wait a moment or add credits, then tap Retry Failed & Automate.`,
            latestCounts
          );
          break;
        }
      } else {
        consecutiveZeroSuccess = 0;
      }

      if (stepJson.runSummary.processed === 0 && (latestCounts?.pendingJobs ?? 0) === 0) {
        break;
      }
    } else {
      break;
    }
  }

  // Cooldown recovery pass if there were isolated transient failures alongside successes
  if (
    transcribedFailed > 0 &&
    consecutiveZeroSuccess === 0 &&
    !options.shouldStop?.()
  ) {
    emit(
      "transcribing",
      "Cooling down 3s and auto-retrying transient failed items...",
      latestCounts
    );
    await new Promise((r) => setTimeout(r, 3000));

    const retryStartRes = await fetch("/api/sync/automate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start", retryFailed: true }),
    });
    if (retryStartRes.ok) {
      const retryStepRes = await fetch("/api/sync/automate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "step", concurrency: 1, maxJobs: 4 }),
      });
      if (retryStepRes.ok) {
        const retryJson = (await retryStepRes.json()) as {
          runSummary?: { succeeded: number; failed: number; totalEstimatedCostUsd: number };
          counts?: PipelineCountsSnapshot;
        };
        if (retryJson.runSummary) {
          transcribedSucceeded += retryJson.runSummary.succeeded;
          transcribedFailed = Math.max(
            0,
            transcribedFailed - retryJson.runSummary.succeeded
          );
          estimatedCostUsd += retryJson.runSummary.totalEstimatedCostUsd ?? 0;
        }
        latestCounts = retryJson.counts ?? latestCounts;
      }
    }
  }

  // Phase 2: Auto-propose categories (if needed) and auto-classify analyzed posts
  for (let orgRound = 0; orgRound < 15; orgRound++) {
    if (options.shouldStop?.()) {
      return emit(
        "stopped",
        `Paused before organizing finished (${transcribedSucceeded} transcribed, ${organizedCount} organized).`
      );
    }

    const hasAnalyzedToOrganize = (latestCounts?.analyzedPosts ?? 0) > 0;
    if (!hasAnalyzedToOrganize && orgRound > 0) {
      break;
    }

    // Skip organize call entirely if there are 0 analyzed posts and 0 categories needed
    if (!hasAnalyzedToOrganize && (latestCounts?.totalPosts ?? 0) === 0) {
      break;
    }
    if (!hasAnalyzedToOrganize && (latestCounts?.analyzedPosts ?? 0) === 0) {
      break;
    }

    emit(
      "organizing",
      categoriesCreated === 0 && (latestCounts?.categoriesCount ?? 0) === 0
        ? "Creating AI category hierarchy & organizing transcribed posts..."
        : `Organizing remaining analyzed posts (${latestCounts?.analyzedPosts ?? 0} left)...`,
      latestCounts
    );

    const orgRes = await fetch("/api/sync/automate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "organize",
        batchLimit: 30,
      }),
    });

    const orgJson = (await orgRes.json()) as {
      ok?: boolean;
      error?: string;
      organizeResult?: {
        categoriesCreated: number;
        classification: {
          assignedByAI: number;
          assignedByRule: number;
          preservedManual: number;
          estimatedCostUsd: number;
        } | null;
        remainingAnalyzed: number;
      };
      counts?: PipelineCountsSnapshot;
    };

    if (!orgRes.ok) {
      throw new Error(orgJson.error ?? "AI category organization failed.");
    }

    latestCounts = orgJson.counts ?? latestCounts;
    const result = orgJson.organizeResult;
    if (!result) break;

    categoriesCreated += result.categoriesCreated;
    if (result.classification) {
      organizedCount +=
        result.classification.assignedByAI +
        result.classification.assignedByRule +
        result.classification.preservedManual;
      estimatedCostUsd += result.classification.estimatedCostUsd ?? 0;
    }

    if (result.remainingAnalyzed === 0) {
      break;
    }
  }

  return emit(
    "done",
    `Automation complete: ${transcribedSucceeded} newly transcribed, ${organizedCount} categorized${
      categoriesCreated > 0 ? ` (${categoriesCreated} categories created)` : ""
    }${transcribedFailed > 0 ? `, ${transcribedFailed} failed` : ""}.`,
    latestCounts
  );
}
