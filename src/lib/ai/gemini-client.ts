import "server-only";
import { z } from "zod";
import { estimateCostUsd, getServerEnv } from "@/lib/env";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MAX_RETRIES = 3;

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
  };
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

export async function generateStructuredGeminiJson<T>(options: {
  primaryModel: string;
  systemInstruction: string;
  parts: Array<Record<string, unknown>>;
  responseSchema: Record<string, unknown>;
  zodSchema: z.ZodType<T>;
  timeoutMs?: number;
}): Promise<{
  output: T;
  modelUsed: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
}> {
  const apiKey = getServerEnv().geminiApiKey.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in .env.local.");
  }

  const timeoutMs = options.timeoutMs ?? 35_000;
  const start = Date.now();
  let lastError: Error | null = null;
  const candidateModels = Array.from(
    new Set([
      options.primaryModel,
      "gemini-flash-lite-latest",
      "gemini-3.5-flash-lite",
    ])
  );

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const model =
      candidateModels[Math.min(attempt - 1, candidateModels.length - 1)] ??
      options.primaryModel;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: options.systemInstruction }],
            },
            contents: [{ role: "user", parts: options.parts }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: "application/json",
              responseSchema: options.responseSchema,
            },
          }),
        }
      );

      const rawText = await response.text();
      let data: GeminiGenerateResponse;
      try {
        data = JSON.parse(rawText) as GeminiGenerateResponse;
      } catch {
        throw new Error(
          `Gemini returned non-JSON HTTP ${response.status}: ${rawText.slice(0, 200)}`
        );
      }

      if (!response.ok || data.error) {
        throw new Error(data.error?.message ?? `Gemini HTTP ${response.status}`);
      }

      const candidateText = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim();

      if (!candidateText) {
        throw new Error(
          `Gemini returned empty content (finishReason=${data.candidates?.[0]?.finishReason ?? "unknown"})`
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(stripJsonFence(candidateText));
      } catch {
        throw new Error("Malformed JSON returned by Gemini model.");
      }

      const validated = options.zodSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new Error(
          `Schema validation failed: ${validated.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; ")}`
        );
      }

      const inputTokens = data.usageMetadata?.promptTokenCount ?? null;
      const outputTokens = data.usageMetadata?.candidatesTokenCount ?? null;

      return {
        output: validated.data,
        modelUsed: model,
        inputTokens,
        outputTokens,
        estimatedCostUsd: estimateCostUsd(model, inputTokens, outputTokens),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      lastError = isAbort
        ? new Error(
            `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s (${model})`
          )
        : err instanceof Error
        ? err
        : new Error("Unknown Gemini error");

      if (attempt < MAX_RETRIES) {
        await sleep(800 * attempt);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error("Gemini call failed after retries.");
}
