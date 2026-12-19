import "server-only";
import { z } from "zod";
import type { RetrievalDiagnostics } from "@/lib/rag/retrieval";
import type {
  ChatCitation,
  SuggestedActionType,
  SuggestedNextStep,
} from "@/lib/types/database";

export interface CapabilityContext {
  userQuestion: string;
  citations: ChatCitation[];
  matchedCategories: Array<{ id: string; name: string }>;
  matchedAuthors: string[];
  diagnostics: RetrievalDiagnostics;
}

export const rawSuggestedStepSchema = z.object({
  kind: z.enum(["prompt", "action"]),
  label: z.string().trim().min(2).max(80),
  prompt: z.string().trim().max(300).optional(),
  action_type: z
    .enum([
      "save_ai_note",
      "open_category_filter",
      "queue_unanalyzed_posts",
      "export_cited_posts",
    ])
    .optional(),
  target_category_id: z.string().optional(),
  target_post_id: z.string().optional(),
  reason: z.string().trim().max(180).optional(),
});

export type RawSuggestedStep = z.infer<typeof rawSuggestedStepSchema>;

const PROHIBITED_SUGGESTION_PATTERN =
  /\b(like the post|unlike|comment on|post a comment|follow @|unfollow|send a dm|message on instagram|publish to instagram|unsave|delete from instagram|buy now|checkout|book flight)\b/i;

export function buildCapabilityPromptManifest(ctx: CapabilityContext): string {
  const catOptions =
    ctx.matchedCategories.length > 0
      ? ctx.matchedCategories
          .slice(0, 6)
          .map((c) => `id="${c.id}" (${c.name})`)
          .join(", ")
      : "none";

  const postOptions =
    ctx.citations.length > 0
      ? ctx.citations
          .slice(0, 5)
          .map(
            (c) =>
              `post_id="${c.post_id}" (${c.title ?? c.shortcode ?? "post"})`
          )
          .join(", ")
      : "none";

  const authorOptions =
    ctx.matchedAuthors.length > 0
      ? ctx.matchedAuthors
          .slice(0, 5)
          .map((a) => `@${a}`)
          .join(", ")
      : "none";

  return [
    "APP CAPABILITIES & BOUNDARIES FOR suggested_next_steps (provide 2 to 4 concise, helpful next steps):",
    '- kind="prompt": Next conversational questions the user can click to ask immediately using their saved library (e.g., compare cited posts, turn findings into a checklist/table, filter to one matched creator/post type, or dig into transcripts/OCR details).',
    '- kind="action": Verified in-app actions ONLY when preconditions are satisfied:',
    ctx.citations.length > 0
      ? `  * action_type="save_ai_note" (ALLOWED — pick target_post_id from: ${postOptions})`
      : '  * action_type="save_ai_note" (DISABLED — no cited posts)',
    ctx.matchedCategories.length > 0
      ? `  * action_type="open_category_filter" (ALLOWED — pick target_category_id from: ${catOptions})`
      : '  * action_type="open_category_filter" (DISABLED — no matched categories)',
    ctx.diagnostics.unanalyzedPostsCount > 0
      ? `  * action_type="queue_unanalyzed_posts" (ALLOWED — ${ctx.diagnostics.unanalyzedPostsCount} post(s) await analysis)`
      : '  * action_type="queue_unanalyzed_posts" (DISABLED — 0 unanalyzed posts)',
    ctx.citations.length > 0
      ? '  * action_type="export_cited_posts" (ALLOWED — export the cited posts as CSV/JSON)'
      : '  * action_type="export_cited_posts" (DISABLED — no cited posts)',
    `- Matched creators you can reference in follow-up prompts: ${authorOptions}`,
    "- HARD LIMITATIONS: NEVER suggest writing/liking/commenting/saving/unsaving/following/posting on Instagram, or making external purchases/bookings/emails. Only use valid target_post_id / target_category_id listed above.",
  ].join("\n");
}

function buildStepId(prefix: string, idx: number): string {
  return `${prefix}-${idx + 1}`;
}

export function sanitizeSuggestedNextSteps(
  rawSteps: RawSuggestedStep[],
  ctx: CapabilityContext
): SuggestedNextStep[] {
  const validCategoryIds = new Map(
    ctx.matchedCategories.map((c) => [c.id, c.name])
  );
  const validPostIds = new Map(
    ctx.citations.map((c) => [c.post_id, c.title ?? c.shortcode ?? "saved post"])
  );

  const sanitized: SuggestedNextStep[] = [];
  const seenLabels = new Set<string>();
  const seenActions = new Set<SuggestedActionType>();

  for (const raw of rawSteps) {
    if (sanitized.length >= 4) break;

    const label = raw.label.trim();
    const combinedText = `${label} ${raw.prompt ?? ""} ${raw.reason ?? ""}`;
    if (!label || PROHIBITED_SUGGESTION_PATTERN.test(combinedText)) {
      continue;
    }
    const labelKey = label.toLowerCase();
    if (seenLabels.has(labelKey)) continue;

    if (raw.kind === "prompt") {
      const promptText = (raw.prompt ?? label).trim();
      if (promptText.length < 4) continue;
      seenLabels.add(labelKey);
      sanitized.push({
        id: buildStepId("prompt", sanitized.length),
        kind: "prompt",
        label,
        prompt: promptText,
        reason: raw.reason,
      });
      continue;
    }

    // kind === "action": verify preconditions strictly
    const actionType = raw.action_type;
    if (!actionType || seenActions.has(actionType)) continue;

    if (actionType === "save_ai_note") {
      if (ctx.citations.length === 0) continue;
      const targetPostId =
        raw.target_post_id && validPostIds.has(raw.target_post_id)
          ? raw.target_post_id
          : ctx.citations[0]!.post_id;
      seenActions.add(actionType);
      seenLabels.add(labelKey);
      sanitized.push({
        id: buildStepId("action", sanitized.length),
        kind: "action",
        label,
        action_type: "save_ai_note",
        action_payload: {
          postId: targetPostId,
          postTitle: validPostIds.get(targetPostId) ?? "saved post",
        },
        reason: raw.reason,
      });
    } else if (actionType === "open_category_filter") {
      if (ctx.matchedCategories.length === 0) continue;
      const targetCategoryId =
        raw.target_category_id && validCategoryIds.has(raw.target_category_id)
          ? raw.target_category_id
          : ctx.matchedCategories[0]!.id;
      seenActions.add(actionType);
      seenLabels.add(labelKey);
      sanitized.push({
        id: buildStepId("action", sanitized.length),
        kind: "action",
        label,
        action_type: "open_category_filter",
        action_payload: {
          categoryId: targetCategoryId,
          categoryName: validCategoryIds.get(targetCategoryId) ?? "Category",
        },
        reason: raw.reason,
      });
    } else if (actionType === "queue_unanalyzed_posts") {
      if (ctx.diagnostics.unanalyzedPostsCount <= 0) continue;
      seenActions.add(actionType);
      seenLabels.add(labelKey);
      sanitized.push({
        id: buildStepId("action", sanitized.length),
        kind: "action",
        label,
        action_type: "queue_unanalyzed_posts",
        action_payload: {
          limit: Math.min(20, ctx.diagnostics.unanalyzedPostsCount),
        },
        reason: raw.reason,
      });
    } else if (actionType === "export_cited_posts") {
      if (ctx.citations.length === 0) continue;
      seenActions.add(actionType);
      seenLabels.add(labelKey);
      sanitized.push({
        id: buildStepId("action", sanitized.length),
        kind: "action",
        label,
        action_type: "export_cited_posts",
        action_payload: {
          postIds: ctx.citations.map((c) => c.post_id),
          format: "csv",
        },
        reason: raw.reason,
      });
    }
  }

  // Deterministic fallbacks if fewer than 2 suggestions passed validation
  if (sanitized.length < 2 && ctx.citations.length >= 2) {
    const compareLabel = "Turn these posts into a checklist";
    if (!seenLabels.has(compareLabel.toLowerCase())) {
      seenLabels.add(compareLabel.toLowerCase());
      sanitized.push({
        id: buildStepId("prompt", sanitized.length),
        kind: "prompt",
        label: compareLabel,
        prompt:
          "Turn the cited saved posts from your previous answer into an actionable step-by-step checklist with references.",
      });
    }
  }

  if (
    sanitized.length < 3 &&
    ctx.citations.length > 0 &&
    !seenActions.has("save_ai_note")
  ) {
    const topPost = ctx.citations[0]!;
    sanitized.push({
      id: buildStepId("action", sanitized.length),
      kind: "action",
      label: "Save takeaway as AI Note",
      action_type: "save_ai_note",
      action_payload: {
        postId: topPost.post_id,
        postTitle: topPost.title ?? topPost.shortcode ?? "saved post",
      },
      reason: "Persist this synthesis into your Second Brain notes.",
    });
  }

  if (
    sanitized.length < 4 &&
    ctx.diagnostics.unanalyzedPostsCount > 0 &&
    !seenActions.has("queue_unanalyzed_posts")
  ) {
    sanitized.push({
      id: buildStepId("action", sanitized.length),
      kind: "action",
      label: `Analyze ${ctx.diagnostics.unanalyzedPostsCount} pending post(s)`,
      action_type: "queue_unanalyzed_posts",
      action_payload: {
        limit: Math.min(20, ctx.diagnostics.unanalyzedPostsCount),
      },
      reason: "Expand your searchable Second Brain coverage.",
    });
  }

  if (
    sanitized.length < 4 &&
    ctx.matchedCategories.length > 0 &&
    !seenActions.has("open_category_filter")
  ) {
    const cat = ctx.matchedCategories[0]!;
    sanitized.push({
      id: buildStepId("action", sanitized.length),
      kind: "action",
      label: `Browse "${cat.name}"`,
      action_type: "open_category_filter",
      action_payload: { categoryId: cat.id, categoryName: cat.name },
    });
  }

  return sanitized.slice(0, 4);
}
