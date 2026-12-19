alter table duels add column if not exists creator_target_at timestamptz;
alter table duels add column if not exists opponent_target_at timestamptz;
alter table duels add column if not exists reserved_by text;
alter table duels add column if not exists reserved_until timestamptz;
