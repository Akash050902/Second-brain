"use client";

import { useState } from "react";
import { KeyRound, Copy, Check, RefreshCw, Ban, Plus } from "lucide-react";
import type { PublicPairingToken } from "@/lib/auth/pairing";

export function PairingTokenManager({
  initialTokens,
}: {
  initialTokens: PublicPairingToken[];
}) {
  const [tokens, setTokens] = useState<PublicPairingToken[]>(initialTokens);
  const [label, setLabel] = useState("Chrome Extension");
  const [revokeExisting, setRevokeExisting] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reloadTokens() {
    const res = await fetch("/api/pairing-tokens", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { tokens: PublicPairingToken[] };
      setTokens(json.tokens);
    }
  }

  async function handleGenerate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    setNewToken(null);
    setCopied(false);

    try {
      const res = await fetch("/api/pairing-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, revokeExisting }),
      });
      const json = (await res.json()) as {
        token?: string;
        record?: PublicPairingToken;
        error?: string;
      };
      if (!res.ok || !json.token) {
        setError(json.error ?? "Failed to generate pairing token.");
        return;
      }

      setNewToken(json.token);
      await reloadTokens();
    } catch {
      setError("Network error while generating pairing token.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRevoke(id: string) {
    setError(null);
    setRevokingId(id);
    try {
      const res = await fetch(`/api/pairing-tokens/${id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Failed to revoke pairing token.");
        return;
      }
      await reloadTokens();
    } catch {
      setError("Network error while revoking pairing token.");
    } finally {
      setRevokingId(null);
    }
  }

  async function copyToken() {
    if (!newToken) return;
    await navigator.clipboard.writeText(newToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex items-center gap-3 pb-4 border-b border-zinc-100">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Extension Pairing Tokens
            </h2>
            <p className="text-xs text-zinc-500">
              Tokens authorize <code className="font-mono">POST /api/ingest</code>.
              Only a SHA-256 hash is stored on the server.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerate} className="mt-4 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label
                htmlFor="token-label"
                className="block text-xs font-medium text-zinc-700 mb-1"
              >
                Token Label
              </label>
              <input
                id="token-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={60}
                placeholder="Chrome Extension"
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {revokeExisting ? (
                  <RefreshCw className="h-4 w-4" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>
                  {loading
                    ? "Generating..."
                    : revokeExisting
                    ? "Replace Active Tokens"
                    : "Generate Token"}
                </span>
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={revokeExisting}
              onChange={(e) => setRevokeExisting(e.target.checked)}
              className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
            />
            <span>Revoke all existing active tokens when generating</span>
          </label>
        </form>

        {error ? (
          <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        ) : null}

        {newToken ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-semibold text-emerald-900">
                Copy your pairing token now — it will never be shown again.
              </div>
              <button
                type="button"
                onClick={copyToken}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-50 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-white px-3 py-2 font-mono text-xs text-zinc-900 border border-emerald-200 select-all">
              {newToken}
            </pre>
          </div>
        ) : null}

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            Issued Tokens
          </h3>
          {tokens.length === 0 ? (
            <p className="text-xs text-zinc-500 py-3">
              No pairing tokens generated yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-lg">
              {tokens.map((t) => {
                const isRevoked = Boolean(t.revoked_at);
                return (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-zinc-900">
                          {t.label}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isRevoked
                              ? "bg-zinc-100 text-zinc-500"
                              : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          }`}
                        >
                          {isRevoked ? "Revoked" : "Active"}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">
                        {t.token_prefix} · Created{" "}
                        {new Date(t.created_at).toLocaleString()}
                        {t.last_used_at
                          ? ` · Last used ${new Date(t.last_used_at).toLocaleString()}`
                          : " · Never used"}
                      </div>
                    </div>

                    {!isRevoked ? (
                      <button
                        type="button"
                        onClick={() => handleRevoke(t.id)}
                        disabled={revokingId === t.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>
                          {revokingId === t.id ? "Revoking..." : "Revoke"}
                        </span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
