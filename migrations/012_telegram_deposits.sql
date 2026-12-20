create table if not exists telegram_deposits (
  duel_id text not null,
  role text not null,
  user_key text not null,
  address text not null unique,
  secret_enc text not null,
  amount_lamports bigint not null,
  status text not null default 'waiting',
  payer text,
  pay_sig text,
  sweep_sig text,
  created_at timestamptz not null default now(),
  primary key (duel_id, role, user_key)
);
