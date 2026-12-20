import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getDuel, duelKind } from "@/lib/duels";
import { sql } from "@/lib/db";

export const size = { width: 640, height: 360 };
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
    ? `${duel?.creator_ms ?? "—"} vs ${duel?.opponent_ms ?? "—"}`
    : `${hideName ? "Ranked rival" : creator} · ${kind}`;
  const logo = await readFile(join(process.cwd(), "public/callduel-logo.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          gap: 28,
          padding: 28,
          background: "#07090d",
          color: "#f4f7fb",
        }}
      >
        <img src={logoSrc} width={220} height={220} alt="" />
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 22, letterSpacing: 3, color: "#a3ff12" }}>CALLDUEL</div>
          <div style={{ fontSize: 40, fontWeight: 700, marginTop: 10 }}>{title}</div>
          <div style={{ fontSize: 24, marginTop: 14, color: "#9ad7e6" }}>{line}</div>
        </div>
      </div>
    ),
    size,
  );
}
