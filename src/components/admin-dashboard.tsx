"use client";

import { useMemo, useState } from "react";
import {
  Users,
  Activity,
  RefreshCw,
  Search,
  Bookmark,
  MessageSquareText,
  DollarSign,
  CheckCircle2,
  Clock,
  ShieldCheck,
} from "lucide-react";
import type { AdminUsersOverview, AdminUserMetrics } from "@/lib/admin/users";

type UserFilter = "all" | "active24h" | "active7d" | "active30d" | "hasSaves";

function formatRelative(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "Just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function ActivityBadge({ user }: { user: AdminUserMetrics }) {
  if (!user.emailVerified) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
        <Clock className="h-2.5 w-2.5" />
        Unverified
      </span>
    );
  }
  if (user.isActive24h) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        Active 24h
      </span>
    );
  }
  if (user.isActive7d) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-medium text-blue-700">
        <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
        Active 7d
      </span>
    );
  }
  if (user.isActive30d) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
        Active 30d
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-50 border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
      Inactive
    </span>
  );
}

export function AdminDashboard({
  initialData,
}: {
  initialData: AdminUsersOverview;
}) {
  const [data, setData] = useState<AdminUsersOverview>(initialData);
  const [filter, setFilter] = useState<UserFilter>("all");
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/users", { cache: "no-store" });
      const json = (await res.json()) as AdminUsersOverview & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Failed to refresh admin metrics.");
        return;
      }
      setData(json);
    } catch {
      setError("Network error while refreshing admin metrics.");
    } finally {
      setRefreshing(false);
    }
  }

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.users.filter((u) => {
      if (filter === "active24h" && !u.isActive24h) return false;
      if (filter === "active7d" && !u.isActive7d) return false;
      if (filter === "active30d" && !u.isActive30d) return false;
      if (filter === "hasSaves" && u.postsCount === 0) return false;
      if (q) {
        const matchesUsername = u.username.toLowerCase().includes(q);
        const matchesEmail =
          !u.isSyntheticEmail && u.email.toLowerCase().includes(q);
        const matchesName = (u.fullName ?? "").toLowerCase().includes(q);
        if (!matchesUsername && !matchesEmail && !matchesName) return false;
      }
      return true;
    });
  }, [data.users, filter, search]);

  const { summary } = data;

  return (
    <div className="space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Total Users</span>
            <Users className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <div className="text-2xl font-semibold tracking-tight text-zinc-900 font-mono">
            {summary.totalUsers}
          </div>
          <div className="flex items-center gap-1 text-[11px] text-zinc-500">
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            <span>{summary.verifiedUsers} verified</span>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-emerald-800">
            <span>Active (24h)</span>
            <Activity className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <div className="text-2xl font-semibold tracking-tight text-emerald-950 font-mono">
            {summary.active24h}
          </div>
          <div className="text-[11px] text-emerald-700">
            Signed in or used app today
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Active (7d)</span>
            <Activity className="h-3.5 w-3.5 text-blue-500" />
          </div>
          <div className="text-2xl font-semibold tracking-tight text-zinc-900 font-mono">
            {summary.active7d}
          </div>
          <div className="text-[11px] text-zinc-500">
            {summary.totalUsers > 0
              ? `${Math.round((summary.active7d / summary.totalUsers) * 100)}% weekly active`
              : "No users yet"}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Active (30d)</span>
            <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <div className="text-2xl font-semibold tracking-tight text-zinc-900 font-mono">
            {summary.active30d}
          </div>
          <div className="text-[11px] text-zinc-500">
            {summary.usersWithSaves} with saved posts
          </div>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-2xl border border-zinc-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Platform Usage</span>
            <DollarSign className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <div className="text-lg font-semibold tracking-tight text-zinc-900 font-mono">
            {summary.totalPosts} saves
          </div>
          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span>{summary.totalChatSessions} chats</span>
            <span className="font-mono">
              ~${summary.totalEstimatedCostUsd.toFixed(4)}
            </span>
          </div>
        </div>
      </div>

      {/* Controls & Search */}
      <div className="rounded-2xl border border-zinc-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All (${summary.totalUsers})`],
                ["active24h", `24h (${summary.active24h})`],
                ["active7d", `7d (${summary.active7d})`],
                ["active30d", `30d (${summary.active30d})`],
                ["hasSaves", `With Saves (${summary.usersWithSaves})`],
              ] as Array<[UserFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  filter === key
                    ? "bg-zinc-900 text-white"
                    : "bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search username..."
                className="w-full sm:w-60 rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-3 py-2 sm:py-1.5 text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 sm:py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {error ? (
          <div className="px-5 py-3 bg-red-50 border-b border-red-200 text-xs text-red-700">
            {error}
          </div>
        ) : null}

        {/* Mobile Stacked User Cards */}
        <div className="sm:hidden divide-y divide-zinc-100">
          {filteredUsers.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-zinc-500">
              No users match the current filter.
            </div>
          ) : (
            filteredUsers.map((u) => (
              <div key={u.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900 truncate">
                      @{u.username}
                    </div>
                    {!u.isSyntheticEmail ? (
                      <div className="text-[11px] text-zinc-500 truncate">
                        {u.email}
                      </div>
                    ) : null}
                  </div>
                  <ActivityBadge user={u} />
                </div>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-zinc-50 border border-zinc-100 p-2.5 text-[11px]">
                  <div>
                    <div className="text-zinc-400">Saves</div>
                    <div className="font-mono font-semibold text-zinc-900">
                      {u.postsCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400">Chats</div>
                    <div className="font-mono font-semibold text-zinc-900">
                      {u.chatSessionsCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400">Est. Cost</div>
                    <div className="font-mono font-semibold text-zinc-900">
                      ${u.estimatedCostUsd.toFixed(4)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>Active {formatRelative(u.lastActiveAt)}</span>
                  <span>Joined {new Date(u.createdAt).toLocaleDateString()}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Users Table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <th className="px-5 py-3">User</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last Active</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-4 py-3 text-right">Saves</th>
                <th className="px-4 py-3 text-right">Categories</th>
                <th className="px-4 py-3 text-right">Chats</th>
                <th className="px-5 py-3 text-right">Est. AI Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 text-xs">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-zinc-500"
                  >
                    No users match the current filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-zinc-50/70 transition">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-zinc-900">
                        @{u.username}
                      </div>
                      {!u.isSyntheticEmail ? (
                        <div className="text-[11px] text-zinc-500">
                          {u.email}
                        </div>
                      ) : u.fullName &&
                        u.fullName.toLowerCase() !== u.username.toLowerCase() ? (
                        <div className="text-[11px] text-zinc-500">
                          {u.fullName}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5">
                      <ActivityBadge user={u} />
                    </td>
                    <td
                      className="px-4 py-3.5 text-zinc-600 whitespace-nowrap"
                      title={new Date(u.lastActiveAt).toLocaleString()}
                    >
                      {formatRelative(u.lastActiveAt)}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-500 whitespace-nowrap">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-zinc-800 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Bookmark className="h-3 w-3 text-zinc-400" />
                        {u.postsCount}
                      </span>
                      {u.postsCount > 0 ? (
                        <span className="ml-1 text-[10px] text-zinc-400">
                          ({u.analyzedPostsCount} AI)
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-zinc-700">
                      {u.categoriesCount}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-zinc-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <MessageSquareText className="h-3 w-3 text-zinc-400" />
                        {u.chatSessionsCount}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-zinc-600">
                      ${u.estimatedCostUsd.toFixed(4)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-zinc-100 bg-zinc-50/50 text-[11px] text-zinc-500">
          <span>
            Active windows count latest sign-in, saved post, or AI chat activity.
          </span>
          <span className="font-mono">
            Updated {new Date(data.generatedAt).toLocaleTimeString()}
          </span>
        </div>
      </div>
    </div>
  );
}
