alter table users add column if not exists age_attested_at timestamptz;

alter table duels add column if not exists creator_misses integer not null default 0;
alter table duels add column if not exists opponent_misses integer not null default 0;
alter table duels add column if not exists creator_taps integer not null default 0;
alter table duels add column if not exists opponent_taps integer not null default 0;
alter table duels add column if not exists creator_last_hit_at timestamptz;
alter table duels add column if not exists opponent_last_hit_at timestamptz;
alter table duels add column if not exists creator_net text;
alter table duels add column if not exists opponent_net text;
