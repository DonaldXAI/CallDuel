"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { LANE_TRAVEL_MS, type LaneObstacle } from "@/lib/games";

type PlayView = {
  shields: number;
  lane: number;
  points: number;
  elapsedMs: number;
  durationMs: number;
  obstacles: LaneObstacle[];
  done: boolean;
  score: number | null;
  hit?: boolean;
};

export function LaneDodger({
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
  const [lane, setLane] = useState(0);
  const [now, setNow] = useState(0);
  const [hit, setHit] = useState(false);
  const started = useRef(0);
  const playRef = useRef<PlayView | null>(null);
  const pendingLane = useRef<number | null>(null);
  const flushing = useRef(false);
  const onDoneRef = useRef(onDone);
  const onErrorRef = useRef(onError);
  void seed;

  useEffect(() => {
    onDoneRef.current = onDone;
    onErrorRef.current = onError;
  }, [onDone, onError]);

  async function flush() {
    if (flushing.current || !playRef.current || playRef.current.done) return;
    flushing.current = true;
    try {
      while (playRef.current && !playRef.current.done) {
        const nextLane = pendingLane.current;
        pendingLane.current = null;
        const body = await api<{ play: PlayView; hit?: boolean; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
          method: "POST",
          body: JSON.stringify(nextLane === null ? { action: "sync" } : { action: nextLane === 0 ? "left" : "right", value: nextLane }),
        });
        playRef.current = body.play;
        started.current = performance.now() - body.play.elapsedMs;
        setPlay(body.play);
        if (pendingLane.current === null) setLane(body.play.lane);
        if (body.hit || body.play.hit) {
          setHit(true);
          window.setTimeout(() => setHit(false), 220);
        }
        if (body.play.done) {
          await onDoneRef.current(body.duel ?? { id: duelId });
          return;
        }
        if (pendingLane.current === null && nextLane === null) return;
      }
    } catch (error) {
      onErrorRef.current(error instanceof Error ? error.message : "Could not save the dodge");
    } finally {
      flushing.current = false;
      if (pendingLane.current !== null) void flush();
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<{ play: PlayView }>(`/api/duels/${duelId}/start`, { method: "POST", body: JSON.stringify({}) })
      .then((body) => {
        if (cancelled) return;
        started.current = performance.now() - body.play.elapsedMs;
        playRef.current = body.play;
        setPlay(body.play);
        setLane(body.play.lane);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start the dodge run");
      });
    return () => {
      cancelled = true;
    };
  }, [duelId]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      setNow(performance.now() - started.current);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pendingLane.current === null) void flush();
    }, 200);
    return () => window.clearInterval(timer);
    // The dodge loop talks to the server through refs so the interval stays stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelId]);

  function move(next: number) {
    if (next === lane) return;
    setLane(next);
    pendingLane.current = next;
    void flush();
  }

  const elapsed = play ? now : 0;
  const duration = play?.durationMs ?? 30_000;
  const left = Math.max(0, duration - elapsed);

  return (
    <section className={`flex flex-1 flex-col gap-3 ${hit ? "shake" : ""}`}>
      <div className="flex items-center justify-between">
        <p className="num text-[11px] tracking-wide text-muted-foreground">
          {(left / 1000).toFixed(1)}s · {play?.points ?? 0} pts · shields {play?.shields ?? 3}
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <div className={`relative h-[340px] overflow-hidden border border-white/8 ${hit ? "bg-[#3a1020]" : "bg-[#0b1018]"}`}>
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/10" />
        {(play?.obstacles ?? []).map((obstacle, index) => {
          const until = obstacle.at - elapsed;
          if (until > LANE_TRAVEL_MS || until < -180) return null;
          const top = ((LANE_TRAVEL_MS - until) / LANE_TRAVEL_MS) * 100;
          return (
            <div
              key={`${obstacle.at}-${index}`}
              className="absolute h-3 w-[42%] bg-cyan"
              style={{ top: `${Math.min(92, top)}%`, left: obstacle.lane === 0 ? "4%" : "54%" }}
            />
          );
        })}
        <button
          type="button"
          className="absolute inset-y-0 left-0 w-1/2"
          aria-label="Move left"
          onClick={() => move(0)}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 w-1/2"
          aria-label="Move right"
          onClick={() => move(1)}
        />
        <div
          className="pointer-events-none absolute bottom-3 h-8 w-[42%] bg-lime"
          style={{ left: lane === 0 ? "4%" : "54%" }}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="glass min-h-14 text-sm font-bold text-lime" onClick={() => move(0)}>Left</button>
        <button type="button" className="glass min-h-14 text-sm font-bold text-cyan" onClick={() => move(1)}>Right</button>
      </div>
    </section>
  );
}
