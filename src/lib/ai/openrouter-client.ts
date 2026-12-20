import "server-only";
import { z } from "zod";
import { estimateCostUsd, getServerEnv } from "@/lib/env";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_RETRIES = 4;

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

  const model = (options.model ?? env.openrouterModel).trim() || "google/gemini-3.5-flash-lite";
  const timeoutMs = options.timeoutMs ?? 40_000;
  let maxTokens = options.maxTokens ?? 1500;
  const start = Date.now();
  let lastError: Error | null = null;
  let lastWaitMs = 500;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const { res, raw } = await runSerializedOpenRouter(async () => {
        const response = await fetch(OPENROUTER_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.2,
            max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content: options.systemInstruction,
              },
              {
                role: "user",
                content: options.userContent,
              },
            ],
          }),
        });
        const text = await response.text();
        return { res: response, raw: text };
      });
      let data: {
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
        const affordMatch = msg.match(/can only afford\s+(\d+)/i);
        if (affordMatch && attempt < MAX_RETRIES) {
          const affordable = Number(affordMatch[1]);
          if (Number.isFinite(affordable) && affordable >= 400) {
            maxTokens = Math.max(400, Math.floor(affordable * 0.85));
          }
        } else if (isInFlightCreditMessage(msg) && attempt < MAX_RETRIES) {
          maxTokens = Math.max(550, Math.floor(maxTokens * 0.65));
          lastWaitMs = 2500 * attempt;
        } else if (res.status === 429 && attempt < MAX_RETRIES) {
          lastWaitMs = 2000 * attempt;
        }
        throw new Error(msg);
      }

      const text = data.choices?.[0]?.message?.content ?? "";
      if (!text.trim()) {
        throw new Error("OpenRouter returned an empty response.");
      }

      const parsedJson = JSON.parse(stripJsonFence(text));
      const validated = options.zodSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new Error(
          `OpenRouter JSON failed schema validation: ${validated.error.issues[0]?.message ?? "invalid output"}`
        );
      }

      const inTok = data.usage?.prompt_tokens ?? null;
      const outTok = data.usage?.completion_tokens ?? null;
      return {
        output: validated.data,
        modelUsed: model,
        inputTokens: inTok,
        outputTokens: outTok,
        estimatedCostUsd: estimateCostUsd(model, inTok, outTok),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? new Error(`OpenRouter request timed out after ${timeoutMs}ms`)
          : err instanceof Error
          ? err
          : new Error("OpenRouter request failed.");
      if (attempt < MAX_RETRIES) {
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
