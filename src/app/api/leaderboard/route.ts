import { sql } from "@/lib/db";
import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { playPlatform } from "@/lib/stake";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });

  const leaders = await sql<{
    user_key: string;
    display_name: string;
    handle: string | null;
    avatar_url: string | null;
    wins: number;
    best_ms: number | null;
  }>(
    `select u.user_key, u.display_name, u.handle, u.avatar_url,
            count(d.id)::int as wins,
            min(case when d.creator_key = u.user_key then d.creator_ms else d.opponent_ms end) as best_ms
       from users u
       join duels d on d.winner_key = u.user_key
        and d.status = 'done'
        and d.entry_amount_rhive > 0
        and d.creator_ms is not null
        and d.opponent_ms is not null
      where u.user_key not like 'guest:%'
        and (
          ($1 = 'telegram' and u.user_key like 'tg:%')
          or ($1 = 'cherry' and u.user_key not like 'tg:%')
          or ($1 = 'guest' and false)
        )
      group by u.user_key, u.display_name, u.handle, u.avatar_url
      order by wins desc, best_ms asc nulls last
      limit 20`,
    [playPlatform(session.userKey)],
  );

  let friends: typeof leaders = [];
  if (session.launchToken && !session.guest) {
    try {
      const cherryId = session.userKey;
      const response = await fetch(
        `https://chat.cherry.fun/api/miniapp/users/${encodeURIComponent(cherryId)}/following?limit=50`,
        {
          headers: { authorization: `Bearer ${session.launchToken}` },
          signal: AbortSignal.timeout(4000),
        },
      );
      if (response.ok) {
        const page = (await response.json()) as { items?: Array<{ cherryId: string }> };
        const ids = (page.items ?? []).map((item) => item.cherryId).filter(Boolean);
        if (ids.length > 0) {
          friends = await sql(
            `select u.user_key, u.display_name, u.handle, u.avatar_url,
                    count(d.id)::int as wins,
                    min(case when d.creator_key = u.user_key then d.creator_ms else d.opponent_ms end) as best_ms
               from users u
               left join duels d on d.winner_key = u.user_key
                and d.status = 'done'
                and d.entry_amount_rhive > 0
                and d.creator_ms is not null
                and d.opponent_ms is not null
              where u.user_key = any($1::text[])
              group by u.user_key, u.display_name, u.handle, u.avatar_url
              order by wins desc, best_ms asc nulls last`,
            [ids],
          );
        }
      }
    } catch {
      friends = [];
    }
  }

  return Response.json({
    leaders: leaders.map(publicRow),
    friends: friends.map(publicRow),
  });
}

function publicRow(row: {
  user_key: string;
  display_name: string;
  handle: string | null;
  avatar_url: string | null;
  wins: number;
  best_ms: number | null;
}) {
  return {
    userKey: row.user_key,
    displayName: row.display_name,
    handle: row.handle,
    avatarUrl: row.avatar_url,
    wins: Number(row.wins),
    bestMs: row.best_ms === null ? null : Number(row.best_ms),
  };
}
