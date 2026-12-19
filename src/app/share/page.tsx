import { Suspense } from "react";
import { ProtectedPage } from "@/components/protected-page";
import { ShareReceiver } from "@/components/share-receiver";

async function ShareContent({
  searchParams,
}: {
  searchParams: Promise<{ url?: string; text?: string; title?: string }>;
}) {
  const sp = await searchParams;
  return (
    <ShareReceiver
      initialUrl={sp.url ?? null}
      initialText={sp.text ?? null}
      initialTitle={sp.title ?? null}
    />
  );
}

export default function SharePage({
  searchParams,
}: {
  searchParams: Promise<{ url?: string; text?: string; title?: string }>;
}) {
  return (
    <ProtectedPage
      title="Quick Share"
      subtitle="Save links shared from Instagram, YouTube, X, Reddit, LinkedIn, or any browser"
    >
      <Suspense
        fallback={
          <div className="py-12 text-center text-xs text-zinc-500">
            Preparing shared item...
          </div>
        }
      >
        <ShareContent searchParams={searchParams} />
      </Suspense>
    </ProtectedPage>
  );
}
