import { Suspense } from "react";
import { CallDuelApp } from "@/components/call-duel-app";

async function DuelBody({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CallDuelApp initialDuelId={id} />;
}

export default function DuelPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 py-6"><div className="h-8 w-40 rounded-lg bg-muted" /><div className="mt-3 h-40 rounded-2xl bg-muted" /></main>}>
      <DuelBody params={params} />
    </Suspense>
  );
}
