alter table duels add column if not exists entry_amount_rhive numeric(24, 6) not null default 0;
alter table spends add column if not exists rhive_base_units bigint not null default 0;
