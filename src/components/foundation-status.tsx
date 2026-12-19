"use client";

import { useState } from "react";
import { CheckCircle2, AlertTriangle, RefreshCw, Database, Shield } from "lucide-react";
import type { EnvStatus } from "@/lib/env";
import type { DatabaseHealth } from "@/lib/supabase/server";

interface HealthPayload {
  env: EnvStatus;
  database: DatabaseHealth;
}

export function FoundationStatus({ initial }: { initial: HealthPayload }) {
  const [data, setData] = useState<HealthPayload>(initial);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as HealthPayload & { authenticated?: boolean };
        if (json.env && json.database) {
          setData({ env: json.env, database: json.database });
        }
      }
    } finally {
      setRefreshing(false);
    }
  }

  const checks = [
    {
      label: "Multi-User Authentication (Username Sign-In via Supabase Auth)",
      ok: data.env.supabaseUrlPresent && data.env.supabaseAnonKeyPresent,
      detail:
        data.env.supabaseUrlPresent && data.env.supabaseAnonKeyPresent
          ? "Configured with per-user username sessions & isolated RLS via @supabase/ssr."
          : "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.",
    },
    {
      label: "Supabase Credentials",
      ok: data.env.supabaseConfigured,
      detail: data.env.supabaseConfigured
        ? "NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY loaded."
        : "Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.",
    },
    {
      label: "Supabase Connection & Schema Migration",
      ok: data.database.connected && data.database.schemaReady,
      detail: data.database.schemaReady
        ? `Connected. Your isolated library has ${data.database.postCount ?? 0} record(s).`
        : data.database.error ?? "Run supabase/migrations/0001_initial_schema.sql in Supabase SQL Editor.",
    },
    {
      label: "Part 2 Migration (Chat Sessions, Knowledge Relations & pgvector RPC)",
      ok: data.database.connected && data.database.part2SchemaReady,
      detail: data.database.part2SchemaReady
        ? "chat_sessions, chat_messages, post_relations, and vector index ready."
        : data.database.part2Error
        ? `${data.database.part2Error} — re-run supabase/migrations/0002_part2_rag_and_chat.sql in Supabase SQL Editor.`
        : "Run supabase/migrations/0002_part2_rag_and_chat.sql in Supabase SQL Editor.",
      optional: true,
    },
    {
      label: "Multi-User Isolation & RLS Migration (0003)",
      ok: data.database.connected && data.database.multiUserSchemaReady,
      detail: data.database.multiUserSchemaReady
        ? "Per-user user_id columns, scoped unique constraints, and Row Level Security are active."
        : data.database.multiUserError
        ? `${data.database.multiUserError} — run supabase/migrations/0003_multi_user_auth_and_rls.sql in Supabase SQL Editor.`
        : "Run supabase/migrations/0003_multi_user_auth_and_rls.sql in Supabase SQL Editor.",
    },
    {
      label: "Worker Secret (WORKER_SECRET)",
      ok: data.env.workerSecretConfigured,
      detail: data.env.workerSecretConfigured
        ? "Configured for protected worker routes."
        : "Set a 32+ char WORKER_SECRET in .env.local.",
    },
    {
      label:
        data.env.aiProvider === "openrouter"
          ? "AI Provider API Key (OpenRouter)"
          : "AI Provider API Key (Gemini)",
      ok:
        data.env.aiProvider === "openrouter"
          ? data.env.openrouterConfigured
          : data.env.geminiConfigured,
      detail:
        data.env.aiProvider === "openrouter"
          ? data.env.openrouterConfigured
            ? "OPENROUTER_API_KEY active server-side (AI_PROVIDER=openrouter)."
            : "Add OPENROUTER_API_KEY in .env.local."
          : data.env.geminiConfigured
          ? "GEMINI_API_KEY present server-side."
          : "Optional for Step 1. Add GEMINI_API_KEY before Step 6.",
      optional: true,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
              <Database className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Foundation & Connectivity Checks
              </h2>
              <p className="text-xs text-zinc-500">
                Next.js App Router · TypeScript · Tailwind · Supabase + pgvector
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>Re-check</span>
          </button>
        </div>

        <ul className="divide-y divide-zinc-100 mt-2">
          {checks.map((item) => (
            <li key={item.label} className="flex items-start gap-3 py-3.5">
              {item.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`h-4 w-4 mt-0.5 shrink-0 ${
                    item.optional ? "text-amber-500" : "text-red-500"
                  }`}
                />
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium text-zinc-900">
                  {item.label}
                </div>
                <div className="text-xs text-zinc-500 mt-0.5">{item.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex items-center gap-2.5 mb-3">
          <Shield className="h-4 w-4 text-zinc-700" />
          <h3 className="text-sm font-semibold text-zinc-900">
            Schema & Security Summary
          </h3>
        </div>
        <p className="text-xs leading-relaxed text-zinc-600">
          SQL migration{" "}
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-800">
            supabase/migrations/0001_initial_schema.sql
          </code>{" "}
          defines <code className="font-mono">posts</code>,{" "}
          <code className="font-mono">media</code>,{" "}
          <code className="font-mono">analysis</code>,{" "}
          <code className="font-mono">categories</code>,{" "}
          <code className="font-mono">post_categories</code>,{" "}
          <code className="font-mono">jobs</code>,{" "}
          <code className="font-mono">category_rules</code>,{" "}
          <code className="font-mono">pairing_tokens</code>,{" "}
          <code className="font-mono">notes</code>,{" "}
          <code className="font-mono">knowledge_chunks</code>, and{" "}
          <code className="font-mono">sync_logs</code>. Migration{" "}
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-800">
            supabase/migrations/0002_part2_rag_and_chat.sql
          </code>{" "}
          adds HNSW vector indexing, <code className="font-mono">match_knowledge_chunks</code>,{" "}
          <code className="font-mono">post_relations</code>,{" "}
          <code className="font-mono">chat_sessions</code>, and{" "}
          <code className="font-mono">chat_messages</code>. Row Level Security
          is enabled across all tables with anonymous access revoked.
        </p>
      </div>
    </div>
  );
}
