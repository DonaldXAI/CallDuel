alter table telegram_deposits add column if not exists chain text not null default 'sol';
alter table telegram_deposits add column if not exists amount_usd numeric(12, 2);
