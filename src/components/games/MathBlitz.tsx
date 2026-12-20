"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";

type PlayView = {
  round: number;
  prompt: string;
  choices: number[];
  penaltyMs: number;
  done: boolean;
};

export function MathBlitz({
  duelId,
  seed,
  onDone,
  onError,
  onLeave,
}: {
  duelId: string;
  seed: string | null;
  onDone: (duel: { id: string }) => Promise<void>;
  onError: (message: string) => void;
  onLeave: () => void;
}) {
  const [play, setPlay] = useState<PlayView | null>(null);
  const [shake, setShake] = useState(false);
  const busy = useRef(false);
  const onErrorRef = useRef(onError);
  void seed;

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    let cancelled = false;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (!cancelled) setPlay(body.play);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start math");
      });
    return () => {
      cancelled = true;
    };
  }, [duelId]);

  async function tap(value: number) {
    if (!play || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; wrong?: boolean; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ value }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      setPlay(body.play);
      if (body.wrong) {
        setShake(true);
        window.setTimeout(() => setShake(false), 280);
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the answer");
    } finally {
      busy.current = false;
    }
  }

  return (
    <section className={`flex flex-1 flex-col gap-3 ${shake ? "shake" : ""}`}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Question <span className="num">{Math.min((play?.round ?? 0) + 1, 10)}</span>/10
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="num py-10 text-center text-5xl font-bold text-lime">{play?.prompt ?? "…"}</p>
      <div className="grid gap-2">
        {(play?.choices ?? []).map((choice) => (
          <button key={choice} type="button" className="glass num min-h-14 text-lg font-bold" onClick={() => void tap(choice)}>
            {choice}
          </button>
        ))}
      </div>
      <p className="num text-center text-xs text-muted-foreground">Penalty {play?.penaltyMs ?? 0} ms</p>
    </section>
  );
}
