import { BLOCKED_COUNTRIES } from "@/lib/cherry";

export function assertSameOriginWrite(request: Request): Response | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "Cross-site request refused" }, { status: 403 });
  }
  return null;
}

export function countryFromRequest(request: Request): string | null {
  const platform = request.headers.get("x-vercel-ip-country")?.trim().toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(platform)) return platform;
  if (process.env.VERCEL) return null;
  const raw = request.headers.get("cf-ipcountry") || request.headers.get("x-country-code") || "";
  const code = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function requestAddress(request: Request): string {
  if (process.env.VERCEL) {
    const platform = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    return platform || "unknown";
  }
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export async function lookupCountry(request: Request): Promise<string | null> {
  const header = countryFromRequest(request);
  if (header) return header;
  const ip = requestAddress(request);
  if (ip === "unknown") return null;
  if (!ip || ip === "127.0.0.1" || ip === "::1" || ip.startsWith("10.") || ip.startsWith("192.168.")) {
    return null;
  }
  try {
    const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { success?: boolean; country_code?: string };
    const code = body.country_code?.trim().toUpperCase() ?? "";
    return body.success !== false && /^[A-Z]{2}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

export async function blockedCountryResponse(request: Request): Promise<Response | null> {
  const country = await lookupCountry(request);
  if (country && BLOCKED_COUNTRIES.has(country)) {
    return Response.json(
      { error: "CallDuel is not available in your country.", country },
      { status: 451 },
    );
  }
  return null;
}

export function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}
