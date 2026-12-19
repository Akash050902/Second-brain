import "server-only";
import { estimateCostUsd, getServerEnv } from "@/lib/env";

export const EMBEDDING_DIMENSIONS = 1536;
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const OPENROUTER_EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
const MAX_RETRIES = 3;

export interface EmbeddingBatchResult {
  embeddings: number[][];
  modelUsed: string;
  inputTokens: number | null;
  estimatedCostUsd: number | null;
}

export interface EmbeddingSingleResult {
  embedding: number[];
  modelUsed: string;
  inputTokens: number | null;
  estimatedCostUsd: number | null;
}

export interface AIEmbeddingProvider {
  readonly name: string;
  readonly modelName: string;
  embedDocuments(texts: string[]): Promise<EmbeddingBatchResult>;
  embedQuery(text: string): Promise<EmbeddingSingleResult>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validateEmbeddingVector(vec: unknown, idx: number): number[] {
  if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Invalid embedding vector at index ${idx}: expected ${EMBEDDING_DIMENSIONS} dimensions, got ${
        Array.isArray(vec) ? vec.length : typeof vec
      }`
    );
  }
  const nums = vec.map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`Non-finite embedding value at index ${idx}`);
  }
  return nums;
}

function estimateRoughTokens(texts: string[]): number {
  const totalChars = texts.reduce((sum, t) => sum + t.length, 0);
  return Math.max(1, Math.ceil(totalChars / 4));
}

export class GeminiEmbeddingProvider implements AIEmbeddingProvider {
  readonly name = "gemini";
  readonly modelName: string;

  constructor(modelName?: string) {
    this.modelName =
      (modelName ?? getServerEnv().geminiEmbeddingModel).trim() ||
      "gemini-embedding-001";
  }

  private async requestWithRetry<T>(
    url: string,
    body: unknown,
    timeoutMs = 25_000
  ): Promise<T> {
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const raw = await res.text();
        let json: T & { error?: { message?: string } };
        try {
          json = JSON.parse(raw) as T & { error?: { message?: string } };
        } catch {
          throw new Error(
            `Gemini embedding returned non-JSON (${res.status}): ${raw.slice(0, 200)}`
          );
        }
        if (!res.ok) {
          throw new Error(
            json.error?.message ?? `Gemini embedding failed (${res.status})`
          );
        }
        return json;
      } catch (err) {
        lastError =
          err instanceof Error ? err : new Error("Unknown Gemini embedding error");
        if (attempt < MAX_RETRIES) {
          await sleep(400 * Math.pow(2, attempt - 1));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new Error("Gemini embedding failed after retries.");
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingBatchResult> {
    if (texts.length === 0) {
      return {
        embeddings: [],
        modelUsed: this.modelName,
        inputTokens: 0,
        estimatedCostUsd: 0,
      };
    }

    const apiKey = getServerEnv().geminiApiKey.trim();
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not configured in .env.local.");
    }

    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
      this.modelName
    )}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;

    const requests = texts.map((text) => ({
      model: `models/${this.modelName}`,
      content: { parts: [{ text }] },
      taskType: "RETRIEVAL_DOCUMENT",
      outputDimensionality: EMBEDDING_DIMENSIONS,
    }));

    const json = await this.requestWithRetry<{
      embeddings?: Array<{ values?: unknown }>;
    }>(url, { requests });

    if (
      !Array.isArray(json.embeddings) ||
      json.embeddings.length !== texts.length
    ) {
      throw new Error(
        `Gemini batchEmbedContents returned ${
          json.embeddings?.length ?? 0
        } embeddings for ${texts.length} input(s).`
      );
    }

    const embeddings = json.embeddings.map((item, idx) =>
      validateEmbeddingVector(item.values, idx)
    );
    const approxTokens = estimateRoughTokens(texts);
    return {
      embeddings,
      modelUsed: this.modelName,
      inputTokens: approxTokens,
      estimatedCostUsd: estimateCostUsd(this.modelName, approxTokens, 0),
    };
  }

  async embedQuery(text: string): Promise<EmbeddingSingleResult> {
    const apiKey = getServerEnv().geminiApiKey.trim();
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not configured in .env.local.");
    }

    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
      this.modelName
    )}:embedContent?key=${encodeURIComponent(apiKey)}`;

    const json = await this.requestWithRetry<{
      embedding?: { values?: unknown };
    }>(url, {
      model: `models/${this.modelName}`,
      content: { parts: [{ text }] },
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: EMBEDDING_DIMENSIONS,
    });

    const embedding = validateEmbeddingVector(json.embedding?.values, 0);
    const approxTokens = estimateRoughTokens([text]);
    return {
      embedding,
      modelUsed: this.modelName,
      inputTokens: approxTokens,
      estimatedCostUsd: estimateCostUsd(this.modelName, approxTokens, 0),
    };
  }
}

export class OpenRouterEmbeddingProvider implements AIEmbeddingProvider {
  readonly name = "openrouter";
  readonly modelName: string;

  constructor(modelName?: string) {
    this.modelName =
      (modelName ?? getServerEnv().openrouterEmbeddingModel).trim() ||
      "openai/text-embedding-3-small";
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingBatchResult> {
    if (texts.length === 0) {
      return {
        embeddings: [],
        modelUsed: this.modelName,
        inputTokens: 0,
        estimatedCostUsd: 0,
      };
    }

    const apiKey = getServerEnv().openrouterApiKey.trim();
    if (!apiKey) {
      throw new Error("OPENROUTER_API_KEY is not configured in .env.local.");
    }

    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      try {
        const res = await fetch(OPENROUTER_EMBEDDINGS_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.modelName,
            input: texts,
          }),
          signal: controller.signal,
        });
        const raw = await res.text();
        const json = JSON.parse(raw) as {
          data?: Array<{ index?: number; embedding?: unknown }>;
          usage?: { prompt_tokens?: number; total_tokens?: number };
          error?: { message?: string };
        };
        if (!res.ok) {
          throw new Error(
            json.error?.message ?? `OpenRouter embedding failed (${res.status})`
          );
        }
        const sorted = [...(json.data ?? [])].sort(
          (a, b) => (a.index ?? 0) - (b.index ?? 0)
        );
        if (sorted.length !== texts.length) {
          throw new Error(
            `OpenRouter returned ${sorted.length} embeddings for ${texts.length} input(s).`
          );
        }
        const embeddings = sorted.map((d, idx) =>
          validateEmbeddingVector(d.embedding, idx)
        );
        const inputTokens =
          json.usage?.prompt_tokens ??
          json.usage?.total_tokens ??
          estimateRoughTokens(texts);
        return {
          embeddings,
          modelUsed: this.modelName,
          inputTokens,
          estimatedCostUsd: estimateCostUsd(this.modelName, inputTokens, 0),
        };
      } catch (err) {
        lastError =
          err instanceof Error
            ? err
            : new Error("Unknown OpenRouter embedding error");
        if (attempt < MAX_RETRIES) {
          await sleep(400 * Math.pow(2, attempt - 1));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new Error("OpenRouter embedding failed after retries.");
  }

  async embedQuery(text: string): Promise<EmbeddingSingleResult> {
    const batch = await this.embedDocuments([text]);
    return {
      embedding: batch.embeddings[0]!,
      modelUsed: batch.modelUsed,
      inputTokens: batch.inputTokens,
      estimatedCostUsd: batch.estimatedCostUsd,
    };
  }
}

export function getAIEmbeddingProvider(): AIEmbeddingProvider {
  const { aiProvider, geminiApiKey, openrouterApiKey } = getServerEnv();
  if (aiProvider === "openrouter" && openrouterApiKey) {
    return new OpenRouterEmbeddingProvider();
  }
  if (geminiApiKey) {
    return new GeminiEmbeddingProvider();
  }
  if (openrouterApiKey) {
    return new OpenRouterEmbeddingProvider();
  }
  return new GeminiEmbeddingProvider();
}
