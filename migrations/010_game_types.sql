alter table duels add column if not exists game_type text not null default 'targets';
alter table duels add column if not exists creator_play text;
alter table duels add column if not exists opponent_play text;

create index if not exists duels_game_type_idx on duels (game_type, status, created_at desc);
