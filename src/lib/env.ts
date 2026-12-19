import "server-only";

export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface EnvStatus {
  supabaseConfigured: boolean;
  supabaseUrlPresent: boolean;
  supabaseAnonKeyPresent: boolean;
  supabaseServiceKeyPresent: boolean;
  appPasswordConfigured: boolean;
  appSessionSecretConfigured: boolean;
  adminEmailsConfigured: boolean;
  adminUsernamesConfigured: boolean;
  workerSecretConfigured: boolean;
  geminiConfigured: boolean;
  openrouterConfigured: boolean;
  aiProvider: string;
}

function isNonEmpty(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function getServerEnv() {
  return {
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    appPassword: process.env.APP_PASSWORD ?? "",
    appSessionSecret: process.env.APP_SESSION_SECRET ?? "",
    adminEmails: (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    adminUsernames: (process.env.ADMIN_USERNAMES ?? "")
      .split(",")
      .map((s) => s.trim().replace(/^@+/, "").toLowerCase())
      .filter(Boolean),
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    workerSecret: process.env.WORKER_SECRET ?? "",
    aiProvider: (process.env.AI_PROVIDER ?? "gemini").toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY ?? "",
    geminiModelVision: process.env.GEMINI_MODEL_VISION ?? "gemini-flash-lite-latest",
    geminiModelText: process.env.GEMINI_MODEL_TEXT ?? "gemini-flash-lite-latest",
    geminiEmbeddingModel:
      process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001",
    openrouterApiKey: process.env.OPENROUTER_API_KEY ?? "",
    openrouterModel:
      process.env.OPENROUTER_MODEL ?? "google/gemini-3.5-flash-lite",
    openrouterEmbeddingModel:
      process.env.OPENROUTER_EMBEDDING_MODEL ?? "openai/text-embedding-3-small",
    geminiPricingJson: process.env.GEMINI_PRICING_JSON ?? "",
    ingestRateLimitPerMin: Number(process.env.INGEST_RATE_LIMIT_PER_MIN ?? "60"),
    ingestMaxPayloadBytes: Number(process.env.INGEST_MAX_PAYLOAD_BYTES ?? "1048576"),
  };
}

export function getConfigurablePricingMap(): Record<string, ModelPricing> {
  const raw = getServerEnv().geminiPricingJson.trim();
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, ModelPricing> = {};
    for (const [model, val] of Object.entries(parsed)) {
      if (
        typeof val === "object" &&
        val !== null &&
        typeof (val as ModelPricing).inputPerMillion === "number" &&
        typeof (val as ModelPricing).outputPerMillion === "number"
      ) {
        result[model] = {
          inputPerMillion: (val as ModelPricing).inputPerMillion,
          outputPerMillion: (val as ModelPricing).outputPerMillion,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function estimateCostUsd(
  model: string,
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined
): number | null {
  const pricingMap = getConfigurablePricingMap();
  const pricing = pricingMap[model];
  if (!pricing) return null;

  const inTok = typeof inputTokens === "number" && inputTokens > 0 ? inputTokens : 0;
  const outTok = typeof outputTokens === "number" && outputTokens > 0 ? outputTokens : 0;
  if (inTok === 0 && outTok === 0) return 0;

  const cost =
    (inTok / 1_000_000) * pricing.inputPerMillion +
    (outTok / 1_000_000) * pricing.outputPerMillion;
  return Number(cost.toFixed(6));
}

export function getEnvStatus(): EnvStatus {
  const env = getServerEnv();
  const supabaseUrlPresent = isNonEmpty(env.supabaseUrl);
  const supabaseAnonKeyPresent = isNonEmpty(env.supabaseAnonKey);
  const supabaseServiceKeyPresent = isNonEmpty(env.supabaseServiceRoleKey);

  return {
    supabaseConfigured: supabaseUrlPresent && supabaseServiceKeyPresent,
    supabaseUrlPresent,
    supabaseAnonKeyPresent,
    supabaseServiceKeyPresent,
    appPasswordConfigured: isNonEmpty(env.appPassword),
    appSessionSecretConfigured: env.appSessionSecret.length >= 32,
    adminEmailsConfigured: env.adminEmails.length > 0,
    adminUsernamesConfigured: env.adminUsernames.length > 0,
    workerSecretConfigured: env.workerSecret.length >= 32,
    geminiConfigured: isNonEmpty(env.geminiApiKey),
    openrouterConfigured: isNonEmpty(env.openrouterApiKey),
    aiProvider: env.aiProvider,
  };
}
