"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { OddTile } from "@/lib/games";

type PlayView = {
  round: number;
  size: number;
  tiles: OddTile[];
  penaltyMs: number;
  done: boolean;
};

function TileMark({ tile }: { tile: OddTile }) {
  const color = tile.shade === 1 ? "#86D40E" : "#A3FF12";
  const radius = tile.shape === "circle" ? "999px" : tile.shape === "diamond" ? "4px" : "8px";
  return (
    <span
      className="block size-7"
      style={{
        background: color,
        borderRadius: radius,
        transform: `rotate(${tile.rotate + (tile.shape === "diamond" ? 45 : 0)}deg) scale(${tile.scale ?? 1})`,
      }}
    />
  );
}

export function OddOneOut({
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
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start Odd One Out");
      });
    return () => {
      cancelled = true;
    };
  }, [duelId]);

  async function tap(index: number) {
    if (!play || busy.current || play.done) return;
    busy.current = true;
    try {
      const body = await api<{ play: PlayView; wrong?: boolean; duel: { id: string } | null }>(`/api/duels/${duelId}/play`, {
        method: "POST",
        body: JSON.stringify({ value: index }),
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
      onError(error instanceof Error ? error.message : "Could not save the tile");
    } finally {
      busy.current = false;
    }
  }

  const size = play?.size ?? 3;

  return (
    <section className={`flex flex-1 flex-col gap-3 ${shake ? "shake" : ""}`}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wide text-muted-foreground">
          Round <span className="num">{Math.min((play?.round ?? 0) + 1, 8)}</span>/8
        </p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>Back</button>
      </div>
      <p className="text-center text-sm text-muted-foreground">Tap the tile that does not match</p>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
        {(play?.tiles ?? []).map((tile, index) => (
          <button
            key={`${play?.round ?? 0}-${index}`}
            type="button"
            onClick={() => void tap(index)}
            className="glass flex min-h-14 items-center justify-center"
            aria-label={`Tile ${index + 1}`}
          >
            <TileMark tile={tile} />
          </button>
        ))}
      </div>
      <p className="num text-center text-xs text-muted-foreground">Penalty {play?.penaltyMs ?? 0} ms</p>
    </section>
  );
}
