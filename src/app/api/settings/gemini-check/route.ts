import { NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";

export async function POST() {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const env = getServerEnv();
  const useOpenRouter =
    (env.aiProvider === "openrouter" && Boolean(env.openrouterApiKey.trim())) ||
    (!env.geminiApiKey.trim() && Boolean(env.openrouterApiKey.trim()));

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  if (useOpenRouter) {
    const apiKey = env.openrouterApiKey.trim();
    const model = env.openrouterModel;
    try {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with OK." }],
          max_tokens: 10,
        }),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        return NextResponse.json({
          ok: false,
          provider: "openrouter",
          model,
          latencyMs,
          error: errJson.error?.message ?? `OpenRouter HTTP ${res.status}`,
        });
      }
      return NextResponse.json({
        ok: true,
        provider: "openrouter",
        model,
        latencyMs,
        error: null,
      });
    } catch (err) {
      return NextResponse.json({
        ok: false,
        provider: "openrouter",
        model,
        latencyMs: Date.now() - start,
        error:
          err instanceof Error && err.name === "AbortError"
            ? "OpenRouter connectivity check timed out after 15s."
            : err instanceof Error
            ? err.message
            : "Network error checking OpenRouter API.",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const apiKey = env.geminiApiKey.trim();
  const model = env.geminiModelText;

  if (!apiKey) {
    clearTimeout(timer);
    return NextResponse.json({
      ok: false,
      provider: "gemini",
      model,
      latencyMs: 0,
      error: "GEMINI_API_KEY is not configured in .env.local.",
    });
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
          generationConfig: { maxOutputTokens: 8 },
        }),
      }
    );

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      return NextResponse.json({
        ok: false,
        provider: "gemini",
        model,
        latencyMs,
        error: errJson.error?.message ?? `Gemini HTTP ${res.status}`,
      });
    }

    return NextResponse.json({
      ok: true,
      provider: "gemini",
      model,
      latencyMs,
      error: null,
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      provider: "gemini",
      model,
      latencyMs: Date.now() - start,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Gemini connectivity check timed out after 15s."
          : err instanceof Error
          ? err.message
          : "Network error checking Gemini API.",
    });
  } finally {
    clearTimeout(timer);
  }
}
