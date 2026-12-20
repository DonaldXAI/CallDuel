"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";

type PlayView = {
  round: number;
  scores: number[];
  done: boolean;
  go?: boolean;
};

type DuelDone = { id: string };

export function ReactionDuel({
  duelId,
  onDone,
  onError,
  onLeave,
}: {
  duelId: string;
  onDone: (duel: DuelDone) => Promise<void>;
  onError: (message: string) => void;
  onLeave: () => void;
}) {
  const [play, setPlay] = useState<PlayView | null>(null);
  const [flash, setFlash] = useState(false);
  const [note, setNote] = useState("Wait for the lime target.");
  const busy = useRef(false);
  const waitGen = useRef(0);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  async function waitForGo() {
    const mine = ++waitGen.current;
    setFlash(false);
    try {
      while (mine === waitGen.current) {
        const body = await api<{ play: PlayView }>(`/api/duels/${duelId}/play`, {
          method: "POST",
          body: JSON.stringify({ action: "ready" }),
        });
        if (mine !== waitGen.current) return;
        setPlay(body.play);
        if (body.play.go) {
          setFlash(true);
          return;
        }
      }
    } catch (error) {
      if (mine === waitGen.current) {
        onErrorRef.current(error instanceof Error ? error.message : "Could not load the target");
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (cancelled) return;
        setPlay(body.play);
        if (body.play.go) setFlash(true);
        else void waitForGo();
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start the run");
      });
    return () => {
      cancelled = true;
      waitGen.current += 1;
    };
  }, [duelId]);

  async function tap() {
    if (!play || busy.current || play.done) return;
    busy.current = true;
    waitGen.current += 1;
    try {
      const body = await api<{ play: PlayView; falseStart?: boolean; duel: DuelDone | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ action: "tap" }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      setPlay(body.play);
      setFlash(false);
      setNote(body.falseStart ? "Too soon. +500 ms." : "Wait for the lime target.");
      if (body.play.go) setFlash(true);
      else void waitForGo();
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
          Round <span className="num">{Math.min((play?.round ?? 0) + 1, 5)}</span>/5
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="text-center text-sm text-muted-foreground">{flash ? "Tap now" : note}</p>
      <button
        type="button"
        onPointerDown={() => void tap()}
        className={`min-h-[min(420px,52dvh)] flex-1 touch-none border border-white/8 ${flash ? "bg-lime text-[#071000]" : "bg-[#0b0f17] text-muted-foreground"}`}
      >
        <span className="font-display text-2xl font-bold tracking-[0.16em]">{flash ? "TAP" : "WAIT"}</span>
      </button>
      <p className="num text-center text-xs text-muted-foreground">
        {play?.scores.length ? play.scores.map((score) => `${score} ms`).join(" · ") : "Five rounds"}
      </p>
    </section>
  );
}
