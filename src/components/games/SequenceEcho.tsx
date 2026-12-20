"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { SEQUENCE_FLASH_MS, SEQUENCE_GAP_MS, SEQUENCE_LENGTHS } from "@/lib/games";

const PAD = ["#A3FF12", "#00E5FF", "#FFBF00", "#FF3B5C"];

type PlayView = {
  round: number;
  delayMs: number;
  pads: number[];
  step: number;
  misses: number;
  penaltyMs: number;
  done: boolean;
};

export function SequenceEcho({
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
  const [lit, setLit] = useState<number | null>(null);
  const [locked, setLocked] = useState(true);
  const [bad, setBad] = useState<number | null>(null);
  const busy = useRef(false);
  const stopShow = useRef<() => void>(() => {});
  const onErrorRef = useRef(onError);
  void seed;

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  function showSequence(pads: number[], delayMs: number) {
    stopShow.current();
    setLocked(true);
    setLit(null);
    const timers: number[] = [];
    const lead = Math.max(0, delayMs - (pads.length * SEQUENCE_FLASH_MS + Math.max(0, pads.length - 1) * SEQUENCE_GAP_MS));
    pads.forEach((pad, index) => {
      const start = lead + index * (SEQUENCE_FLASH_MS + SEQUENCE_GAP_MS);
      timers.push(window.setTimeout(() => setLit(pad), start));
      timers.push(window.setTimeout(() => setLit(null), start + SEQUENCE_FLASH_MS));
    });
    timers.push(window.setTimeout(() => {
      setLocked(false);
      setPlay((current) => (current ? { ...current, pads: [] } : current));
    }, delayMs));
    const stop = () => timers.forEach((timer) => window.clearTimeout(timer));
    stopShow.current = stop;
    return stop;
  }

  useEffect(() => {
    let cancelled = false;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (cancelled) return;
        setPlay(body.play);
        if (body.play.pads.length > 0 && body.play.delayMs > 0) showSequence(body.play.pads, body.play.delayMs);
        else setLocked(false);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start Sequence Echo");
      });
    return () => {
      cancelled = true;
      stopShow.current();
    };
  }, [duelId]);

  async function tap(pad: number) {
    if (!play || locked || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; wrong?: boolean; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ value: pad }),
      });
      if (body.play.done) {
        await onDone(body.duel ?? { id: duelId });
        return;
      }
      setPlay(body.play);
      if (body.wrong) {
        setBad(pad);
        window.setTimeout(() => setBad(null), 280);
      }
      if (body.play.pads.length > 0 && body.play.delayMs > 0) showSequence(body.play.pads, body.play.delayMs);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the pad");
    } finally {
      busy.current = false;
    }
  }

  const length = SEQUENCE_LENGTHS[Math.min(play?.round ?? 0, SEQUENCE_LENGTHS.length - 1)] ?? 3;

  return (
    <section className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Round <span className="num">{Math.min((play?.round ?? 0) + 1, 4)}</span>/4
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="text-center text-sm text-muted-foreground">{locked ? "Watch the pads" : "Repeat the sequence"}</p>
      <div className="grid grid-cols-2 gap-2">
        {PAD.map((color, pad) => {
          const on = lit === pad;
          const miss = bad === pad;
          return (
            <button
              key={color}
              type="button"
              onClick={() => void tap(pad)}
              className="min-h-24"
              style={{
                background: miss ? "#FF3B5C" : on ? color : `${color}33`,
                boxShadow: on ? `0 0 18px ${color}` : `inset 0 0 0 1px ${color}66`,
              }}
              aria-label={`Pad ${pad + 1}`}
            />
          );
        })}
      </div>
      <p className="num text-center text-xs text-muted-foreground">
        Step {Math.min((play?.step ?? 0) + (locked ? 0 : 1), length)}/{length} · misses {play?.misses ?? 0}/3 · penalty {play?.penaltyMs ?? 0} ms
      </p>
    </section>
  );
}
