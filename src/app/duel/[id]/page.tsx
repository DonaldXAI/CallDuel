import { Suspense } from "react";
import { CallDuelApp } from "@/components/call-duel-app";

async function DuelBody({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CallDuelApp initialDuelId={id} />;
}

export default function DuelPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="mx-auto min-h-dvh w-full max-w-[430px] px-3 py-4"><div className="glass h-40" /></main>}>
      <DuelBody params={params} />
    </Suspense>
  );
}
