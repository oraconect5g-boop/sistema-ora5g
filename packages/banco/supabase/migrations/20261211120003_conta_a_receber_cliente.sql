-- =============================================================================
-- FIN-007b: migração 3 — conta_a_receber_cliente: o contas_a_receber já é das
-- financeiras (payjoy/aiva), então clientes vão em tabela própria.
-- =============================================================================

create table public.conta_a_receber_cliente (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid not null references public.unidades (id),
  venda_id uuid not null references public.vendas (id),
  venda_pagamento_id uuid not null references public.venda_pagamentos (id),
  cliente_id uuid not null references public.pessoas (id),
  valor_centavos bigint not null check (valor_centavos > 0),
  vencimento date not null,
  situacao text not null default 'aberta' check (situacao in ('aberta', 'parcial', 'paga', 'cancelada')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index conta_a_receber_cliente_venda on public.conta_a_receber_cliente (venda_id);
create index conta_a_receber_cliente_cliente on public.conta_a_receber_cliente (cliente_id);
create index conta_a_receber_cliente_abertas on public.conta_a_receber_cliente (organizacao_id, unidade_id) where situacao in ('aberta', 'parcial');

comment on table public.conta_a_receber_cliente is 'FIN-007b: contas a receber de clientes (parcelamento ou prazo vencido).';
comment on column public.conta_a_receber_cliente.situacao is 'aberta (vencida), parcial (pagamento parcial), paga, cancelada.';
