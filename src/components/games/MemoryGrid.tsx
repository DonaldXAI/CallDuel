"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";

type PlayView = {
  round: number;
  delayMs: number;
  pattern: number[];
  found: number[];
  misses: number;
  penaltyMs: number;
  done: boolean;
};

export function MemoryGrid({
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
  const [showing, setShowing] = useState(true);
  const [shake, setShake] = useState(false);
  const busy = useRef(false);
  const onErrorRef = useRef(onError);
  void seed;

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (cancelled) return;
        setPlay(body.play);
        setShowing(body.play.delayMs > 0);
        timer = window.setTimeout(() => {
          if (!cancelled) {
            setShowing(false);
            setPlay((current) => (current ? { ...current, pattern: [] } : current));
          }
        }, body.play.delayMs);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start memory");
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [duelId]);

  async function tap(tile: number) {
    if (!play || showing || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; wrong?: boolean; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ value: tile }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      const advanced = body.play.round !== play.round;
      setPlay(body.play);
      if (body.wrong) {
        setShake(true);
        window.setTimeout(() => setShake(false), 280);
      }
      if (advanced) {
        setShowing(true);
        window.setTimeout(() => {
          setShowing(false);
          setPlay((current) => (current ? { ...current, pattern: [] } : current));
        }, body.play.delayMs);
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the tap");
    } finally {
      busy.current = false;
    }
  }

  return (
    <section className={`flex flex-1 flex-col gap-3 ${shake ? "shake" : ""}`}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Round <span className="num">{Math.min((play?.round ?? 0) + 1, 4)}</span>/4
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="text-center text-sm text-muted-foreground">{showing ? "Memorize the lime tiles" : "Tap the tiles you saw"}</p>
      <div className="grid grid-cols-4 gap-1.5">
        {Array.from({ length: 16 }, (_, tile) => {
          const lit = showing && (play?.pattern ?? []).includes(tile);
          const found = !showing && (play?.found ?? []).includes(tile);
          return (
            <button
              key={tile}
              type="button"
              onClick={() => void tap(tile)}
              className={`min-h-14 ${lit || found ? "bg-lime" : "glass"}`}
              aria-label={`Tile ${tile + 1}`}
            />
          );
        })}
      </div>
      <p className="num text-center text-xs text-muted-foreground">
        Misses {play?.misses ?? 0}/3 · penalty {play?.penaltyMs ?? 0} ms
      </p>
    </section>
  );
}
