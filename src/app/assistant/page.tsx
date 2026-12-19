import { Suspense } from "react";
import { redirect } from "next/navigation";

async function AssistantRedirect({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; category?: string }>;
}) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  if (sp.session?.trim()) params.set("session", sp.session.trim());
  if (sp.category?.trim()) params.set("category", sp.category.trim());
  const qs = params.toString();
  return redirect(qs ? `/?${qs}` : "/");
}

export default function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; category?: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <AssistantRedirect searchParams={searchParams} />
    </Suspense>
  );
}
