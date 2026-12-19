import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { connection } from "@/lib/solana-server";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    const latest = await connection().getLatestBlockhash("confirmed");
    return Response.json(latest);
  } catch {
    return Response.json({ error: "The Solana network check failed. Try again shortly." }, { status: 503 });
  }
}
