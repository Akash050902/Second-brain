import { Suspense } from "react";
import { isAdminUser } from "@/lib/auth/admin";
import { getAuthenticatedUser, getUserDisplayName } from "@/lib/auth/session";
import { LoginGate } from "@/components/login-gate";
import { AppShell } from "@/components/app-shell";

async function ProtectedGate({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return <LoginGate />;
  }

  return (
    <AppShell
      title={title}
      subtitle={subtitle}
      userEmail={getUserDisplayName(user)}
      isAdmin={isAdminUser(user)}
    >
      {children}
    </AppShell>
  );
}

export function ProtectedPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-zinc-50 text-xs text-zinc-500">
          Loading Second Brain...
        </div>
      }
    >
      <ProtectedGate title={title} subtitle={subtitle}>
        {children}
      </ProtectedGate>
    </Suspense>
  );
}
