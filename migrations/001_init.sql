create table if not exists users (
  user_key text primary key,
  cherry_id text,
  display_name text not null,
  handle text,
  avatar_url text,
  wallet text,
  wins integer not null default 0,
  losses integer not null default 0,
  best_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_key text not null references users (user_key),
  wallet text,
  payment_wallet text,
  launch_token text,
  launch_expires_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists duels (
  id text primary key,
  status text not null,
  stake_lamports bigint not null default 0,
  seed text not null,
  creator_key text not null references users (user_key),
  opponent_key text references users (user_key),
  creator_wallet text,
  opponent_wallet text,
  creator_sig text,
  opponent_sig text,
  creator_ms integer,
  opponent_ms integer,
  winner_key text,
  payout_sig text,
  refund_sig text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists spends (
  id text primary key,
  user_key text not null,
  wallet text not null,
  lamports bigint not null,
  signature text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists duels_status_idx on duels (status, created_at desc);
create index if not exists sessions_user_idx on sessions (user_key);
