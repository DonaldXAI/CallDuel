import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { BLOCKED_COUNTRIES, FRAME_ANCESTORS } from "@/lib/cherry";

function countryOf(request: NextRequest): string | null {
  const platform = request.headers.get("x-vercel-ip-country")?.trim().toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(platform)) return platform;
  if (process.env.VERCEL) return null;
  const raw = request.headers.get("cf-ipcountry") || request.headers.get("x-country-code") || "";
  const code = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function proxy(request: NextRequest) {
  const country = countryOf(request);
  const blocked = country !== null && BLOCKED_COUNTRIES.has(country);
  const path = request.nextUrl.pathname;

  if (blocked && path !== "/.well-known/cherry-app.json" && !path.startsWith("/api/")) {
    const response = new NextResponse(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CallDuel unavailable</title></head><body style="margin:0;background:#12080c;color:#f6e8ee;font-family:sans-serif;padding:32px 20px"><h1>CallDuel is not available in your country</h1><p>This app is not offered in Cuba, Iran, North Korea, or Sudan.</p></body></html>`,
      {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": FRAME_ANCESTORS,
        },
      },
    );
    return response;
  }

  const response = NextResponse.next();
  response.headers.set("Content-Security-Policy", FRAME_ANCESTORS);
  response.headers.delete("X-Frame-Options");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
