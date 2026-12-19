"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Database, RefreshCw } from "lucide-react";

export function MigrationRequiredPanel({
  sql,
  errorDetail,
}: {
  sql: string;
  errorDetail?: string | null;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);

  async function copySql() {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  function recheck() {
    setChecking(true);
    router.refresh();
    setTimeout(() => setChecking(false), 800);
  }

  return (
    <div className="max-w-3xl mx-auto rounded-2xl border border-amber-200 bg-white p-6 sm:p-8 shadow-xs space-y-5">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-800 shrink-0">
          <Database className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-zinc-900">
            One-Time Database Migration Required (0003)
          </h2>
          <p className="text-xs text-zinc-600 leading-relaxed">
            Your Supabase database needs{" "}
            <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-zinc-900">
              supabase/migrations/0003_multi_user_auth_and_rls.sql
            </code>{" "}
            to add per-user <code className="font-mono">user_id</code> columns
            and Row Level Security so each username gets an isolated workspace.
          </p>
          {errorDetail ? (
            <p className="inline-flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 mt-1 font-mono">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorDetail}</span>
            </p>
          ) : null}
        </div>
      </div>

      <ol className="list-decimal pl-5 space-y-1.5 text-xs text-zinc-700">
        <li>
          Click <strong>Copy Migration SQL</strong> below.
        </li>
        <li>
          Open your <strong>Supabase Dashboard → SQL Editor → New query</strong>.
        </li>
        <li>
          Paste and click <strong>Run</strong>, then come back and click{" "}
          <strong>Re-check &amp; Continue</strong>. (Your existing 24 saved posts
          will automatically attach to this first username.)
        </li>
      </ol>

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={copySql}
          className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{copied ? "Copied SQL!" : "Copy Migration SQL"}</span>
        </button>

        <button
          type="button"
          onClick={recheck}
          disabled={checking}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
          />
          <span>{checking ? "Checking..." : "Re-check & Continue"}</span>
        </button>
      </div>

      <pre className="max-h-64 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-[11px] font-mono text-zinc-700 leading-relaxed">
        {sql}
      </pre>
    </div>
  );
}
