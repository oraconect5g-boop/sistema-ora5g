-- Reversão de 20261203203620_picpay_cobranca_online (PicPay, cobrança online): a visão do pagamento do pedido, os pagamentos a
-- criar e os links a desativar da Asaas voltam ao texto de 20261124155208_pagamento_pelo_site, inteiros; saem as funções, a
-- configuração, a fila dos avisos e as colunas da PicPay, e a impressão do token do aviso dela. Só sem pagamento da PicPay: a
-- volta apagaria o QR, o estorno pedido e a conciliação deles (exporte e confira antes, com o sim do Dono).
-- Executar em transação única para manter a trava até a remoção das colunas.
lock table public.loja_pagamentos in access exclusive mode;
do $$
begin
  if exists (select 1 from public.loja_pagamentos where provedor = 'picpay') then
    raise exception 'Há pagamentos pela PicPay. A reversão apagaria o QR, o estorno e a conciliação deles' using errcode = '55000';
  end if;
end;
$$;

drop function public.loja_picpay_disponivel();
drop function public.loja_pagamento_pedir_picpay(uuid, text, text);
drop function public.picpay_aviso_receber(text, jsonb);
drop function public.picpay_ligar(text, text);
drop function public.picpay_situacao(boolean, text);
drop function public.picpay_a_criar(int);
drop function public.picpay_cobranca_registrar(uuid, text, text);
drop function public.picpay_criacao_falhou(uuid, text, boolean);
drop function public.picpay_a_conferir(int);
drop function public.picpay_consulta_aplicar(uuid, jsonb);
drop function public.picpay_a_cancelar(int);
drop function public.picpay_cancelamento_falhou(uuid, text);
drop function public.picpay_estorno_pedir(uuid, text);
drop function public.picpay_estornos_a_fazer(int);
drop function public.picpay_estorno_enviando(uuid);
drop function public.picpay_estorno_resultado(uuid, text, text);
drop function public.pagamentos_do_site_por_provedor(timestamptz, timestamptz, uuid);

-- O texto de 20261124155208_pagamento_pelo_site, inteiro.
create or replace function privado.pagamento_do_pedido_em_json(p_pedido public.loja_pedidos)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'disponivel', coalesce((select c.ligado from privado.pagamento_pelo_site c where c.provedor = 'asaas'), false),
    'situacao', pg.situacao,
    'link', case when pg.situacao = 'aguardando' and pg.link_desativado_em is null then pg.link_url end,
    'valor_centavos', pg.valor_centavos,
    'pago_em', pg.pago_em)
  from (select 1) as x
  left join public.loja_pagamentos pg on pg.pedido_id = p_pedido.id;
$$;

create or replace function public.pagamentos_a_criar(p_limite int default 10)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  with escolhidos as (
    select pg.id from public.loja_pagamentos pg
    join public.loja_pedidos p on p.id = pg.pedido_id
    where pg.situacao = 'criando' and (pg.reservado_ate is null or pg.reservado_ate < now()) and pg.tentativas < 10
      and p.situacao = 'reservado' and p.expira_em > now()
    order by pg.criado_em, pg.id
    limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update of pg skip locked
  ), reservados as (
    update public.loja_pagamentos pg
    set reservado_ate = now() + interval '2 minutes', tentativas = pg.tentativas + 1, atualizado_em = now()
    from escolhidos e where pg.id = e.id
    returning pg.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'valor_centavos', r.valor_centavos, 'tentativa', r.tentativas, 'codigo', p.codigo,
      'vence_em', to_char((p.expira_em at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD')) order by r.criado_em, r.id), '[]'::jsonb)
  into lote
  from reservados r join public.loja_pedidos p on p.id = r.pedido_id;
  return lote;
end;
$$;

create or replace function public.pagamentos_a_desativar(p_limite int default 20)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  update public.loja_pagamentos pg set situacao = 'cancelado', reservado_ate = null, atualizado_em = now()
  from public.loja_pedidos p
  where p.id = pg.pedido_id and pg.situacao in ('criando', 'falhou') and pg.link_id is null
    and (p.situacao <> 'reservado' or p.expira_em <= now());
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'link', x.link_id) order by x.atualizado_em, x.id), '[]'::jsonb) into lote
  from (
    select pg.id, pg.link_id, pg.atualizado_em from public.loja_pagamentos pg
    join public.loja_pedidos p on p.id = pg.pedido_id
    where pg.situacao = 'aguardando' and pg.link_desativado_em is null and (p.situacao <> 'reservado' or p.expira_em <= now())
    order by pg.atualizado_em, pg.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
  ) x;
  return lote;
end;
$$;

drop function privado.picpay_ligada();
drop trigger loja_pagamentos_auditar_estorno on public.loja_pagamentos;
drop table privado.picpay_avisos;
drop table privado.picpay_configuracao;
delete from privado.segredos_de_rotina where nome = 'picpay_aviso';

alter table public.loja_pagamentos
  drop constraint loja_pagamento_qr_da_picpay,
  drop constraint loja_pagamento_cobranca_da_picpay,
  drop constraint loja_pagamento_estorno_da_picpay,
  drop column pix_copia_e_cola,
  drop column pix_expira_em,
  drop column estorno_situacao,
  drop column estorno_pedido_em,
  drop column estorno_pedido_por,
  drop column estorno_motivo;
alter table public.loja_pagamentos drop constraint loja_pagamento_link_coerente;
alter table public.loja_pagamentos add constraint loja_pagamento_link_coerente check ((link_id is null) = (link_url is null));
alter table public.loja_pagamentos drop constraint loja_pagamentos_provedor_check;
alter table public.loja_pagamentos add constraint loja_pagamentos_provedor_check check (provedor = 'asaas');
comment on table public.loja_pagamentos is
  'PAY-014a: o pagamento pelo site de um pedido (a Asaas, pelo link de pagamento). Escrita só pelas funções do pagamento pelo site; quem vende na loja do pedido lê.';
