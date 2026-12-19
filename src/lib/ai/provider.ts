import "server-only";
import { GeminiAnalysisProvider } from "@/lib/ai/gemini";
import { OpenRouterAnalysisProvider } from "@/lib/ai/openrouter";
import type { AIAnalysisProvider } from "@/lib/ai/types";
import { getServerEnv } from "@/lib/env";

export function getAIAnalysisProvider(): AIAnalysisProvider {
  const { aiProvider, geminiApiKey, openrouterApiKey } = getServerEnv();
  if (aiProvider === "openrouter" && openrouterApiKey) {
    return new OpenRouterAnalysisProvider();
  }
  if (geminiApiKey) {
    return new GeminiAnalysisProvider();
  }
  if (openrouterApiKey) {
    return new OpenRouterAnalysisProvider();
  }
  return new GeminiAnalysisProvider();
}
