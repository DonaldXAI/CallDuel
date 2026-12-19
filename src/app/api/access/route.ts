import { BLOCKED_COUNTRIES } from "@/lib/cherry";
import { lookupCountry } from "@/lib/http";

export async function GET(request: Request) {
  const country = await lookupCountry(request);
  const blocked = Boolean(country && BLOCKED_COUNTRIES.has(country));
  return Response.json({ country, blocked });
}
