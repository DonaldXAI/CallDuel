"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";

type PlayView = {
  round: number;
  targetMs: number;
  scores: number[];
  done: boolean;
};

export function StopTimer({
  duelId,
  onDone,
  onError,
  onLeave,
}: {
  duelId: string;
  onDone: (duel: { id: string }) => Promise<void>;
  onError: (message: string) => void;
  onLeave: () => void;
}) {
  const [play, setPlay] = useState<PlayView | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const roundStarted = useRef<number | null>(null);
  const busy = useRef(false);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    let cancelled = false;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (cancelled) return;
        roundStarted.current = performance.now();
        setPlay(body.play);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start the timer");
      });
    const timer = window.setInterval(() => {
      if (roundStarted.current !== null) setElapsed(performance.now() - roundStarted.current);
    }, 30);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [duelId]);

  async function stop() {
    if (!play || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ action: "stop" }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      roundStarted.current = performance.now();
      setElapsed(0);
      setPlay(body.play);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the stop");
    } finally {
      busy.current = false;
    }
  }

  const target = play ? (play.targetMs / 1000).toFixed(3) : "—";
  return (
    <section className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Round <span className="num">{Math.min((play?.round ?? 0) + 1, 3)}</span>/3
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="text-center text-sm text-muted-foreground">Stop at <span className="num text-cyan">{target}s</span></p>
      <p className="num text-center text-5xl font-bold text-lime">{play ? (elapsed / 1000).toFixed(3) : "0.000"}</p>
      <button type="button" className="cta-lime min-h-16 font-display text-lg font-bold tracking-[0.16em]" onClick={() => void stop()}>
        Stop
      </button>
      <p className="num text-center text-xs text-muted-foreground">
        {play?.scores.length ? play.scores.map((score) => `${score} ms off`).join(" · ") : "Three rounds"}
      </p>
    </section>
  );
}
