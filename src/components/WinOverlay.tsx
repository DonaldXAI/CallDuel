"use client";

import { useState, type CSSProperties } from "react";

export type DuelOutcome = "victory" | "defeat" | "tie" | "complete" | "none";

interface WinOverlayProps {
  open: boolean;
  onClose: () => void;
  onShare?: () => void;
  shareLabel?: string;
  onRematch?: () => void;
  logoSrc?: string;
  scoreLabel?: string;
  streak?: number;
  opponentName?: string;
  outcome?: DuelOutcome;
}

const SPARKS = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * 360;
  const dist = 110 + (i % 3) * 38;
  const color = i % 2 === 0 ? "#A3FF12" : "#00E5FF";
  return { angle, dist, color, delay: (i % 5) * 0.04 };
});

const COPY: Record<DuelOutcome, { stamp: string; title: string }> = {
  victory: { stamp: "Duel Cleared", title: "VICTORY" },
  defeat: { stamp: "Duel Lost", title: "DEFEAT" },
  tie: { stamp: "Scores Matched", title: "TIE" },
  complete: { stamp: "Run Saved", title: "COMPLETE" },
  none: { stamp: "No Result", title: "NO RESULT" },
};

export default function WinOverlay({
  open,
  onClose,
  onShare,
  shareLabel = "Share to Cherry Chat",
  onRematch,
  logoSrc = "/callduel-logo.png",
  scoreLabel = "WIN",
  streak = 1,
  opponentName = "Opponent",
  outcome = "victory",
}: WinOverlayProps) {
  const [prevOpen, setPrevOpen] = useState(open);
  const [dismissed, setDismissed] = useState(false);
  if (open !== prevOpen) {
    setPrevOpen(open);
    setDismissed(false);
  }
  const visible = open && !dismissed;
  const defeat = outcome === "defeat";
  const accent = defeat ? "#FF3B5C" : outcome === "tie" || outcome === "none" ? "#00E5FF" : "#A3FF12";
  const art = defeat ? "/callduel-defeat.jpg" : logoSrc;
  const copy = COPY[outcome];

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#07090D]/90 px-5 backdrop-blur-md cd-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-1/2 h-[380px] w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[95px] animate-pulse"
          style={{ backgroundColor: `${accent}33` }}
        />
      </div>

      <div
        className="relative flex w-full max-w-[360px] flex-col items-center rounded-2xl bg-[#0B0F17]/95 p-7 text-center cd-card-pop"
        style={{ border: `1px solid ${accent}59`, boxShadow: `0 0 55px ${accent}2e` }}
      >
        <div className="relative mb-5 flex h-36 w-36 items-center justify-center">
          {!defeat && (
            <>
              <span className="absolute inset-0 rounded-full border-2 border-[#A3FF12] cd-ring-1" />
              <span className="absolute inset-0 rounded-full border border-[#00E5FF] cd-ring-2" />
              {SPARKS.map((s, idx) => (
                <span
                  key={idx}
                  className="absolute h-1.5 w-1.5 rounded-full cd-spark"
                  style={
                    {
                      backgroundColor: s.color,
                      boxShadow: `0 0 8px ${s.color}`,
                      "--angle": `${s.angle}deg`,
                      "--dist": `${s.dist}px`,
                      animationDelay: `${s.delay}s`,
                    } as CSSProperties
                  }
                />
              ))}
            </>
          )}

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={art}
            alt={defeat ? "CallDuel defeat" : "CallDuel"}
            className="relative z-10 h-32 w-32 rounded-xl object-contain cd-logo-slam"
            style={{ filter: defeat ? "drop-shadow(0 0 24px rgba(255,59,92,0.45))" : "drop-shadow(0 0 24px rgba(163,255,18,0.55))" }}
          />
        </div>

        <div
          className="mb-1 inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-bold tracking-[0.2em] uppercase"
          style={{ border: `1px solid ${accent}66`, backgroundColor: `${accent}1a`, color: accent }}
        >
          <span className="h-1.5 w-1.5 rounded-full animate-ping" style={{ backgroundColor: accent }} />
          {copy.stamp}
        </div>

        <h2 className="mt-1 text-5xl font-black tracking-tight" style={{ color: accent }}>
          {copy.title}
        </h2>

        {outcome !== "complete" && (
          <p className="mt-1 text-xs font-medium text-white/60">
            vs <span className="text-[#00E5FF]">{opponentName}</span>
          </p>
        )}

        <div className="mt-5 grid w-full grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">Final Score</div>
            <div className="mt-0.5 whitespace-nowrap font-mono text-[15px] font-bold tabular-nums text-white">{scoreLabel}</div>
          </div>
          <div className="rounded-xl px-3 py-2.5" style={{ border: `1px solid ${accent}40`, backgroundColor: `${accent}10` }}>
            <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent }}>
              {outcome === "victory" ? "Win Streak" : "Result"}
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums" style={{ color: accent }}>
              {outcome === "victory" ? `${streak}x` : copy.title}
            </div>
          </div>
        </div>

        <div className="mt-5 flex w-full flex-col gap-2.5">
          {onShare && outcome !== "complete" && (
            <button
              onClick={onShare}
              className="w-full rounded-xl py-3 text-sm font-black uppercase tracking-wide text-[#07090D] transition active:scale-[0.98]"
              style={{ background: defeat ? "linear-gradient(90deg, #FF3B5C, #FF7A59)" : "linear-gradient(90deg, #A3FF12, #7BE800)" }}
            >
              {shareLabel}
            </button>
          )}
          <div className="flex gap-2">
            {onRematch && (
              <button
                onClick={onRematch}
                className="flex-1 rounded-xl border border-[#00E5FF]/40 bg-[#00E5FF]/10 py-2.5 text-xs font-bold uppercase tracking-wide text-[#00E5FF] transition active:scale-[0.98]"
              >
                Rematch
              </button>
            )}
            <button
              onClick={() => {
                setDismissed(true);
                onClose();
              }}
              className="flex-1 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-bold uppercase tracking-wide text-white/80 transition active:scale-[0.98]"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
