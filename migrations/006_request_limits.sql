create table if not exists request_limits (
  bucket text primary key,
  window_start timestamptz not null,
  hits integer not null
);
