import { createHash } from "node:crypto";
import { sql } from "@/lib/db";

export async function takeLimit(bucket: string, maxHits: number, windowMs: number): Promise<boolean> {
  const key = createHash("sha256").update(bucket).digest("hex");
  const rows = await sql<{ hits: number }>(
    `insert into request_limits (bucket, window_start, hits)
     values ($1, now(), 1)
     on conflict (bucket) do update set
       hits = case
         when request_limits.window_start < now() - ($2::text || ' milliseconds')::interval then 1
         else request_limits.hits + 1
       end,
       window_start = case
         when request_limits.window_start < now() - ($2::text || ' milliseconds')::interval then now()
         else request_limits.window_start
       end
     returning hits`,
    [key, String(windowMs)],
  );
  return (rows[0]?.hits ?? maxHits + 1) <= maxHits;
}
