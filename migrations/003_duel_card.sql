alter table duels add column if not exists expires_at timestamptz;
alter table duels add column if not exists creator_hits integer;
alter table duels add column if not exists opponent_hits integer;
