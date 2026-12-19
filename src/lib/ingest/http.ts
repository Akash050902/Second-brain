import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { validatePairingToken } from "@/lib/auth/pairing";
import { getServerEnv } from "@/lib/env";
import { checkRateLimit, type RateLimitResult } from "@/lib/rate-limit";

export function buildIngestCorsHeaders(request: NextRequest): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const appUrl = getServerEnv().appUrl;
  const vercelOrigin = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "";
  const isAllowedOrigin =
    origin.startsWith("chrome-extension://") ||
    origin === appUrl ||
    (Boolean(vercelOrigin) && origin === vercelOrigin) ||
    origin === "http://localhost:3000" ||
    origin === "http://127.0.0.1:3000";

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Pairing-Token",
    Vary: "Origin",
  };

  if (isAllowedOrigin && origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function jsonWithIngestCors(
  request: NextRequest,
  body: unknown,
  init: { status: number; headers?: Record<string, string> }
) {
  return NextResponse.json(body, {
    status: init.status,
    headers: {
      ...buildIngestCorsHeaders(request),
      ...(init.headers ?? {}),
    },
  });
}

export function extractPairingToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }

  const headerToken = request.headers.get("x-pairing-token")?.trim();
  return headerToken || null;
}

export async function authorizeIngestRequest(
  request: NextRequest
): Promise<
  | { ok: true; tokenId: string; userId: string; rate: RateLimitResult }
  | { ok: false; response: NextResponse }
> {
  const env = getServerEnv();
  const candidateToken = extractPairingToken(request);
  if (!candidateToken) {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: "Missing pairing token" },
        { status: 401 }
      ),
    };
  }

  const authResult = await validatePairingToken(candidateToken);
  if (!authResult.valid) {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: "Invalid or revoked pairing token" },
        { status: 401 }
      ),
    };
  }

  const rate = checkRateLimit(
    `ingest:${authResult.tokenId}`,
    env.ingestRateLimitPerMin
  );
  if (!rate.allowed) {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: "Rate limit exceeded. Slow down requests." },
        {
          status: 429,
          headers: {
            "Retry-After": String(rate.retryAfterSeconds),
            "X-RateLimit-Remaining": "0",
          },
        }
      ),
    };
  }

  return { ok: true, tokenId: authResult.tokenId, userId: authResult.userId, rate };
}

export async function readBoundedJsonBody(
  request: NextRequest
): Promise<
  | { ok: true; data: unknown }
  | { ok: false; response: NextResponse }
> {
  const env = getServerEnv();
  const maxBytes =
    Number.isFinite(env.ingestMaxPayloadBytes) && env.ingestMaxPayloadBytes > 0
      ? env.ingestMaxPayloadBytes
      : 1_048_576;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: jsonWithIngestCors(
          request,
          { error: `Payload exceeds maximum allowed size of ${maxBytes} bytes.` },
          { status: 413 }
        ),
      };
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: "Failed to read request body" },
        { status: 400 }
      ),
    };
  }

  if (Buffer.byteLength(rawBody, "utf8") > maxBytes) {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: `Payload exceeds maximum allowed size of ${maxBytes} bytes.` },
        { status: 413 }
      ),
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawBody) };
  } catch {
    return {
      ok: false,
      response: jsonWithIngestCors(
        request,
        { error: "Invalid JSON payload" },
        { status: 400 }
      ),
    };
  }
}
