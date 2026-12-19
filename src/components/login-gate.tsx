"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, ArrowRight, AtSign, ShieldCheck } from "lucide-react";

export function LoginGate() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleaned = username.trim().replace(/^@+/, "");
    if (!cleaned) {
      setError("Please enter a username.");
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: cleaned }),
      });

      const data = (await response.json()) as {
        authenticated?: boolean;
        error?: string;
      };

      if (!response.ok) {
        setError(data.error ?? "Unable to continue with that username.");
        return;
      }

      router.refresh();
    } catch {
      setError("Network error while connecting to Second Brain.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-50 px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-7 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white shrink-0">
            <Brain className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
              Second Brain
            </h1>
            <p className="text-xs text-zinc-500">
              Enter your username to continue
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="auth-username"
              className="block text-xs font-medium text-zinc-700 mb-1.5"
            >
              Username
            </label>
            <div className="relative">
              <AtSign className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
              <input
                id="auth-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. akash"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                autoFocus
                required
                minLength={2}
                maxLength={32}
                className="w-full rounded-lg border border-zinc-200 bg-white pl-9 pr-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-400">
              2–32 characters: letters, numbers, dots, underscores, or hyphens.
            </p>
          </div>

          {error ? (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 border border-red-200">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <span>{loading ? "Entering workspace..." : "Continue"}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="flex items-start gap-2 rounded-xl bg-zinc-50 border border-zinc-200/80 px-3 py-2.5 text-[11px] text-zinc-500 leading-relaxed">
          <ShieldCheck className="h-4 w-4 text-zinc-700 shrink-0 mt-0.5" />
          <span>
            Existing usernames open your saved library. New usernames automatically
            start a fresh, isolated workspace.
          </span>
        </div>
      </div>
    </div>
  );
}
