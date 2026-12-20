"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";

type PlayView = {
  next: number;
  grid: number[];
  done: boolean;
};

export function NumberSprint({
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
  const started = useRef<number | null>(null);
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
        started.current = performance.now();
        setPlay(body.play);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start the sprint");
      });
    const timer = window.setInterval(() => {
      if (started.current !== null) setElapsed(performance.now() - started.current);
    }, 100);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [duelId]);

  async function tap(value: number) {
    if (!play || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ value }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      setPlay(body.play);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the tap");
    } finally {
      busy.current = false;
    }
  }

  return (
    <section className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Next <span className="num text-lime">{play?.next ?? 1}</span>
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="num text-center text-3xl font-bold">{play ? `${(elapsed / 1000).toFixed(1)}s` : "Starting…"}</p>
      <div className="grid grid-cols-5 gap-1.5">
        {(play?.grid ?? []).map((value) => {
          const done = value < (play?.next ?? 1);
          return (
            <button
              key={value}
              type="button"
              disabled={done}
              onClick={() => void tap(value)}
              className={`num min-h-12 text-sm font-bold ${done ? "bg-lime/15 text-lime" : "glass text-white"}`}
            >
              {value}
            </button>
          );
        })}
      </div>
    </section>
  );
}
