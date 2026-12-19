alter table duels add column if not exists creator_fetched_at timestamptz;
alter table duels add column if not exists opponent_fetched_at timestamptz;
alter table duels add column if not exists live_at timestamptz;

create table if not exists duel_reactions (
  duel_id text not null,
  user_key text not null,
  hit_index integer not null,
  reaction_ms integer not null,
  primary key (duel_id, user_key, hit_index)
);
