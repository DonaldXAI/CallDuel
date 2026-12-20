"use client";

import { useState, type CSSProperties } from "react";

interface WinOverlayProps {
  open: boolean;
  onClose: () => void;
  onShare?: () => void;
  shareLabel?: string;
  onRematch?: () => void;
  logoSrc?: string;
  scoreLabel?: string; // e.g. "980 – 640"
  streak?: number;
  opponentName?: string;
}

const SPARKS = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * 360;
  const dist = 110 + (i % 3) * 38;
  const color = i % 2 === 0 ? "#A3FF12" : "#00E5FF";
  return { angle, dist, color, delay: (i % 5) * 0.04 };
});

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
}: WinOverlayProps) {
  const [prevOpen, setPrevOpen] = useState(open);
  const [dismissed, setDismissed] = useState(false);
  if (open !== prevOpen) {
    setPrevOpen(open);
    setDismissed(false);
  }
  const visible = open && !dismissed;

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#07090D]/90 backdrop-blur-md px-5 cd-fade-in"
      role="dialog"
      aria-modal="true"
    >
      {/* Ambient Radial Glow */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-1/2 top-1/2 h-[380px] w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#A3FF12]/20 blur-[95px] animate-pulse" />
        <div className="absolute left-1/2 top-1/2 h-[280px] w-[280px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#00E5FF]/15 blur-[80px]" />
      </div>

      {/* Main Card */}
      <div className="relative flex w-full max-w-[360px] flex-col items-center rounded-2xl border border-[#A3FF12]/35 bg-[#0B0F17]/95 p-7 text-center shadow-[0_0_55px_rgba(163,255,18,0.18)] cd-card-pop">
        {/* Logo + Shockwave + Sparks */}
        <div className="relative mb-5 flex h-32 w-32 items-center justify-center">
          {/* Expanding Shockwave Rings */}
          <span className="absolute inset-0 rounded-full border-2 border-[#A3FF12] cd-ring-1" />
          <span className="absolute inset-0 rounded-full border border-[#00E5FF] cd-ring-2" />

          {/* Burst Sparks */}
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

          {/* CallDuel Logo */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={logoSrc}
            alt="CallDuel"
            className="relative z-10 h-28 w-28 rounded-xl object-contain drop-shadow-[0_0_24px_rgba(163,255,18,0.55)] cd-logo-slam"
          />
        </div>

        {/* Victory Stamp */}
        <div className="mb-1 inline-flex items-center gap-2 rounded-full border border-[#A3FF12]/40 bg-[#A3FF12]/10 px-3 py-1 text-[11px] font-bold tracking-[0.2em] text-[#A3FF12] uppercase">
          <span className="h-1.5 w-1.5 rounded-full bg-[#A3FF12] animate-ping" />
          Duel Cleared
        </div>

        <h2 className="mt-1 bg-gradient-to-r from-white via-[#A3FF12] to-[#00E5FF] bg-clip-text text-5xl font-black tracking-tight text-transparent cd-text-shimmer">
          VICTORY
        </h2>

        <p className="mt-1 text-xs font-medium text-white/60">
          vs <span className="text-[#00E5FF]">{opponentName}</span>
        </p>

        {/* Score + Streak Readout */}
        <div className="mt-5 grid w-full grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
              Final Score
            </div>
            <div className="mt-0.5 whitespace-nowrap font-mono text-[15px] font-bold tabular-nums text-white">
              {scoreLabel}
            </div>
          </div>
          <div className="rounded-xl border border-[#A3FF12]/25 bg-[#A3FF12]/[0.06] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#A3FF12]/80">
              Win Streak
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#A3FF12]">
              {streak}x 🔥
            </div>
          </div>
        </div>

        {/* CTAs */}
        <div className="mt-5 flex w-full flex-col gap-2.5">
          {onShare && (
            <button
              onClick={onShare}
              className="w-full rounded-xl bg-gradient-to-r from-[#A3FF12] to-[#7BE800] py-3 text-sm font-black uppercase tracking-wide text-[#07090D] shadow-[0_0_20px_rgba(163,255,18,0.35)] transition active:scale-[0.98]"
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
