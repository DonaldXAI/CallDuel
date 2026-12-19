import { ImageResponse } from "next/og";
import { getDuel, duelKind } from "@/lib/duels";
import { sql } from "@/lib/db";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const duel = await getDuel(id).catch(() => null);
  const creator = duel
    ? (
        await sql<{ display_name: string }>("select display_name from users where user_key = $1", [duel.creator_key]).catch(
          () => [],
        )
      )[0]?.display_name ?? "Challenger"
    : "CallDuel";
  const kind = duel ? duelKind(duel) : "free";
  const finished = duel?.status === "done" && duel.creator_ms !== null && duel.opponent_ms !== null;
  const hideName = kind === "ranked" && !finished;
  const title = finished ? "CallDuel result" : "CallDuel challenge";
  const line = finished
    ? `${duel?.creator_ms ?? "—"} ms vs ${duel?.opponent_ms ?? "—"} ms`
    : `${hideName ? "Ranked rival" : creator} · ${kind} · 10 targets`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 72,
          background: "#1a0d12",
          color: "#f8eef2",
        }}
      >
        <div style={{ fontSize: 28, letterSpacing: 4, color: "#f0a0b4" }}>CALLDUEL</div>
        <div style={{ fontSize: 72, fontWeight: 700, marginTop: 18 }}>{title}</div>
        <div style={{ fontSize: 36, marginTop: 24, color: "#e7c9d2" }}>{line}</div>
      </div>
    ),
    size,
  );
}
