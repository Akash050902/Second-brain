import "server-only";
import { z } from "zod";
import { estimateCostUsd, getServerEnv } from "@/lib/env";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const FREE_FALLBACK_MODEL = "openrouter/free";
const OMNI_FREE_FALLBACK_MODEL =
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";

// Serialize in-process OpenRouter requests so concurrent worker promises do not
// stack credit reservations for multiple in-flight requests at the same time.
let openRouterQueue: Promise<void> = Promise.resolve();

async function runSerializedOpenRouter<R>(fn: () => Promise<R>): Promise<R> {
  const prev = openRouterQueue;
  let release!: () => void;
  openRouterQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function isInFlightCreditMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes("in-flight") ||
    lower.includes("exceed your available credits") ||
    lower.includes("can only afford")
  );
}

function isCreditOrRateError(msg: string, status: number): boolean {
  if (status === 402 || status === 429) return true;
  const lower = msg.toLowerCase();
  return (
    isInFlightCreditMessage(msg) ||
    lower.includes("insufficient credits") ||
    lower.includes("rate limit") ||
    lower.includes("provider returned error")
  );
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  return trimmed;
}

function parseJsonLoosely(text: string): unknown {
  const cleaned = stripJsonFence(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("OpenRouter response did not contain valid JSON.");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callSingleOpenRouterModel<T>(options: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userContent: string | Array<Record<string, unknown>>;
  zodSchema: z.ZodType<T>;
  timeoutMs: number;
  initialMaxTokens: number;
  maxAttempts: number;
  useResponseFormat: boolean;
}): Promise<{
  output: T;
  modelUsed: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
}> {
  const start = Date.now();
  let maxTokens = options.initialMaxTokens;
  let useResponseFormat = options.useResponseFormat;
  let lastError: Error | null = null;
  let lastWaitMs = 500;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const { res, raw } = await runSerializedOpenRouter(async () => {
        const bodyPayload: Record<string, unknown> = {
          model: options.model,
          temperature: 0.2,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: options.systemInstruction },
            { role: "user", content: options.userContent },
          ],
        };
        if (useResponseFormat) {
          bodyPayload.response_format = { type: "json_object" };
        }

        const response = await fetch(OPENROUTER_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify(bodyPayload),
        });
        const text = await response.text();
        return { res: response, raw: text };
      });

      let data: {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string };
      };
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        throw new Error(
          `OpenRouter returned non-JSON (${res.status}): ${raw.slice(0, 200)}`
        );
      }

      if (!res.ok || data.error) {
        const msg = data.error?.message ?? `OpenRouter HTTP ${res.status}`;
        if (
          useResponseFormat &&
          res.status === 400 &&
          msg.toLowerCase().includes("response_format")
        ) {
          useResponseFormat = false;
        }

        const affordMatch = msg.match(/can only afford\s+(\d+)/i);
        if (affordMatch && attempt < options.maxAttempts) {
          const affordable = Number(affordMatch[1]);
          if (Number.isFinite(affordable) && affordable >= 400) {
            maxTokens = Math.max(400, Math.floor(affordable * 0.85));
          }
        } else if (isInFlightCreditMessage(msg) && attempt < options.maxAttempts) {
          maxTokens = Math.max(550, Math.floor(maxTokens * 0.65));
          lastWaitMs = 2500 * attempt;
        } else if (res.status === 429 && attempt < options.maxAttempts) {
          lastWaitMs = 2000 * attempt;
        }

        const err = new Error(msg) as Error & { status?: number; noRetrySameModel?: boolean };
        err.status = res.status;
        // If paid account truly has 0 remaining affordable tokens on this model,
        // break out immediately after 1 retry so fallback model can take over.
        if (res.status === 402 && !isInFlightCreditMessage(msg)) {
          err.noRetrySameModel = true;
        }
        throw err;
      }

      const text = data.choices?.[0]?.message?.content ?? "";
      if (!text.trim()) {
        throw new Error("OpenRouter returned an empty response.");
      }

      const parsedJson = parseJsonLoosely(text);
      const validated = options.zodSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new Error(
          `OpenRouter JSON failed schema validation: ${validated.error.issues[0]?.message ?? "invalid output"}`
        );
      }

      const resolvedModel = (data.model ?? options.model).trim();
      const inTok = data.usage?.prompt_tokens ?? null;
      const outTok = data.usage?.completion_tokens ?? null;
      const isFreeModel =
        resolvedModel.endsWith(":free") || options.model === FREE_FALLBACK_MODEL;

      return {
        output: validated.data,
        modelUsed: resolvedModel,
        inputTokens: inTok,
        outputTokens: outTok,
        estimatedCostUsd: isFreeModel
          ? 0
          : estimateCostUsd(resolvedModel, inTok, outTok),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      const typedErr = err as Error & { noRetrySameModel?: boolean };
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? new Error(`OpenRouter request timed out after ${options.timeoutMs}ms`)
          : err instanceof Error
          ? err
          : new Error("OpenRouter request failed.");

      if (typedErr.noRetrySameModel) {
        break;
      }

      if (attempt < options.maxAttempts) {
        const delayMs = isInFlightCreditMessage(lastError.message)
          ? Math.max(lastWaitMs, 2500 * attempt)
          : Math.max(lastWaitMs, 500 * Math.pow(2, attempt - 1));
        await sleep(delayMs);
        lastWaitMs = 500;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error("OpenRouter request failed after retries.");
}

export async function generateStructuredOpenRouterJson<T>(options: {
  model?: string;
  systemInstruction: string;
  userContent: string | Array<Record<string, unknown>>;
  zodSchema: z.ZodType<T>;
  timeoutMs?: number;
  maxTokens?: number;
}): Promise<{
  output: T;
  modelUsed: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
}> {
  const env = getServerEnv();
  const apiKey = env.openrouterApiKey.trim();
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not configured in .env.local.");
  }

  const primaryModel =
    (options.model ?? env.openrouterModel).trim() ||
    "google/gemini-3.5-flash-lite";
  const timeoutMs = options.timeoutMs ?? 40_000;
  const maxTokens = options.maxTokens ?? 1500;

  try {
    return await callSingleOpenRouterModel({
      apiKey,
      model: primaryModel,
      systemInstruction: options.systemInstruction,
      userContent: options.userContent,
      zodSchema: options.zodSchema,
      timeoutMs,
      initialMaxTokens: maxTokens,
      maxAttempts: 3,
      useResponseFormat: true,
    });
  } catch (primaryErr) {
    const primaryMsg =
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr);

    // Build ordered free fallback candidates if primary model hit credit/rate limits
    const fallbacks = [FREE_FALLBACK_MODEL, OMNI_FREE_FALLBACK_MODEL].filter(
      (m) => m !== primaryModel
    );

    if (fallbacks.length === 0 || !isCreditOrRateError(primaryMsg, 0)) {
      // Even for non-credit transient provider failures, try free router once
      if (fallbacks.length === 0) {
        throw primaryErr;
      }
    }

    let lastErr: unknown = primaryErr;
    for (const fallbackModel of fallbacks) {
      try {
        return await callSingleOpenRouterModel({
          apiKey,
          model: fallbackModel,
          systemInstruction: options.systemInstruction,
          userContent: options.userContent,
          zodSchema: options.zodSchema,
          timeoutMs,
          initialMaxTokens: Math.max(maxTokens, 1400),
          maxAttempts: 2,
          useResponseFormat: false,
        });
      } catch (fbErr) {
        lastErr = fbErr;
      }
    }

    throw lastErr instanceof Error
      ? new Error(`${primaryMsg} (Fallback also failed: ${lastErr.message})`)
      : primaryErr;
  }
}
