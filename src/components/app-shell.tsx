"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Bookmark,
  Upload,
  Activity,
  Settings,
  LogOut,
  Menu,
  X,
  Brain,
  MessageSquareText,
  ShieldCheck,
  FileText,
} from "lucide-react";

const primaryNav = [
  { href: "/", label: "Ask AI", shortLabel: "Ask AI", icon: MessageSquareText },
  {
    href: "/library",
    label: "All Saves & Categories",
    shortLabel: "Saves",
    icon: Bookmark,
  },
  {
    href: "/transcribed",
    label: "Transcribed",
    shortLabel: "Transcripts",
    icon: FileText,
  },
  { href: "/import", label: "Import", shortLabel: "Import", icon: Upload },
  {
    href: "/sync",
    label: "Sync & Jobs",
    shortLabel: "Sync",
    icon: Activity,
  },
  { href: "/settings", label: "Settings", shortLabel: "Settings", icon: Settings },
];

export function AppShell({
  title,
  subtitle,
  sidebarExtra,
  fullWidth = false,
  badgeText = "Second Brain · Multi-User",
  userEmail,
  isAdmin = false,
  children,
}: {
  title: string;
  subtitle?: string;
  sidebarExtra?: React.ReactNode;
  fullWidth?: boolean;
  badgeText?: string;
  userEmail?: string | null;
  isAdmin?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const navItems = [
    ...primaryNav,
    ...(isAdmin
      ? [
          {
            href: "/admin",
            label: "Admin Panel",
            shortLabel: "Admin",
            icon: ShieldCheck,
          },
        ]
      : []),
  ];

  async function handleLogout() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between overflow-y-auto pt-safe pb-safe">
      <div>
        <div className="flex items-center gap-2.5 px-3 py-4 border-b border-zinc-200/80">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-white shrink-0">
            <Brain className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight text-zinc-900 truncate">
              Second Brain
            </div>
            <div className="text-[11px] text-zinc-500">Personal Knowledge</div>
          </div>
        </div>

        <nav className="mt-4 space-y-1 px-2">
          <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Workspace
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 sm:py-2 text-sm font-medium transition ${
                  active
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {sidebarExtra ? (
          <div className="mt-5 px-2 pb-4">{sidebarExtra}</div>
        ) : null}
      </div>

      <div className="border-t border-zinc-200/80 p-3 shrink-0 space-y-1.5">
        {userEmail ? (
          <div className="px-2.5 py-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Account
            </div>
            <div className="truncate text-xs font-medium text-zinc-800">
              {userEmail.includes("@") ? userEmail : `@${userEmail}`}
            </div>
          </div>
        ) : null}
        <button
          type="button"
          onClick={handleLogout}
          disabled={signingOut}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 sm:py-2 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{signingOut ? "Signing out..." : "Sign Out"}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-zinc-50 overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-zinc-200 bg-white">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-50 flex w-72 max-w-[85vw] flex-col bg-white border-r border-zinc-200 shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-3 rounded-lg p-2 text-zinc-500 hover:bg-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 md:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-200 bg-white/95 backdrop-blur px-3.5 sm:px-8 py-3 sm:py-4 pt-safe">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="md:hidden rounded-lg border border-zinc-200 p-2 text-zinc-700 hover:bg-zinc-100 shrink-0"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-semibold tracking-tight text-zinc-900 truncate">
                {title}
              </h1>
              {subtitle ? (
                <p className="text-[11px] sm:text-xs text-zinc-500 truncate">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>
          <span className="hidden sm:inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-[11px] text-zinc-600 shrink-0">
            {badgeText}
          </span>
        </header>

        <main
          className={`flex-1 px-3.5 sm:px-8 py-4 sm:py-6 pb-24 md:pb-8 w-full min-w-0 ${
            fullWidth ? "max-w-[1440px]" : "max-w-5xl"
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-zinc-200 bg-white/95 backdrop-blur pb-safe"
      >
        <div
          className={`grid ${
            navItems.length >= 6 ? "grid-cols-6" : "grid-cols-5"
          } px-1 pt-1`}
        >
          {navItems.slice(0, 6).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition ${
                  active ? "text-zinc-900" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    active ? "stroke-[2.4]" : "stroke-[1.8]"
                  }`}
                />
                <span className="truncate max-w-full px-0.5">
                  {item.shortLabel}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
