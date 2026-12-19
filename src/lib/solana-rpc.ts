const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

export function rpcEndpoints(): string[] {
  const configured = process.env.SOLANA_RPC_URL?.trim();
  return [...new Set([configured, DEFAULT_RPC].filter((url): url is string => Boolean(url)))];
}

export function rpcUrl(): string {
  return rpcEndpoints()[0] ?? DEFAULT_RPC;
}

function shouldFailover(status: number): boolean {
  return status === 403 || status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function rpcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const endpoints = rpcEndpoints();
  const body = typeof init?.body === "string" ? init.body : undefined;
  let lastResponse: Response | undefined;
  let lastError: unknown;

  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(endpoint, {
          method: init?.method ?? "POST",
          headers: init?.headers,
          body,
          signal: init?.signal ?? AbortSignal.timeout(8000),
        });
        if (!shouldFailover(response.status)) return response;
        lastResponse = response;
      } catch (error) {
        lastError = error;
      }
      if (attempt === 0) await sleep(250);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error("Solana RPC request failed");
}

export function rpcFailureMessage(): string {
  return "The Solana network check failed. Try again shortly.";
}
