alter table duels add column if not exists stake_asset text not null default 'rhive';
alter table duels alter column entry_amount_rhive type numeric(24, 9);

alter table orphan_refunds add column if not exists stake_asset text not null default 'rhive';
alter table orphan_refunds alter column amount_rhive type numeric(24, 9);

alter table spends add column if not exists stake_asset text not null default 'rhive';
alter table spends add column if not exists stake_base_units bigint not null default 0;
