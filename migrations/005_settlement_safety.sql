alter table duels add column if not exists creator_started_at timestamptz;
alter table duels add column if not exists opponent_started_at timestamptz;
alter table duels add column if not exists result_recorded boolean not null default false;
alter table duels add column if not exists creator_refund_sig text;
alter table duels add column if not exists opponent_refund_sig text;

create table if not exists orphan_refunds (
  signature text primary key,
  duel_id text not null,
  wallet text not null,
  amount_rhive numeric(24, 6) not null,
  status text not null,
  refund_sig text,
  created_at timestamptz not null default now()
);
