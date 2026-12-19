let sessionToken: string | null = null;

export function setSessionToken(token: string | null) {
  sessionToken = token;
  if (typeof window === "undefined") return;
  if (token) window.sessionStorage.setItem("callduel.session", token);
  else window.sessionStorage.removeItem("callduel.session");
}

export function restoreSessionToken() {
  if (sessionToken) return sessionToken;
  if (typeof window === "undefined") return null;
  sessionToken = window.sessionStorage.getItem("callduel.session");
  return sessionToken;
}

export function getSessionToken() {
  return sessionToken;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (sessionToken) headers.set("authorization", `Bearer ${sessionToken}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(path, { ...init, headers });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error || `Request failed (${response.status})`);
  }
  return body;
}
