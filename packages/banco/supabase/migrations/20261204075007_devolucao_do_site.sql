-- =============================================================================
-- A devolução da venda pelo site pelo direito de arrependimento (04/12/2026; ORA-ONLINE-005; ADR-032).
--
-- A regra, lida na fonte oficial em 04/12/2026:
--   * Lei 8.078/1990 (Código de Defesa do Consumidor), art. 49
--     (https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm): "O consumidor pode desistir do contrato, no prazo
--     de 7 dias a contar de sua assinatura ou do ato de recebimento do produto ou serviço, sempre que a contratação de
--     fornecimento de produtos e serviços ocorrer fora do estabelecimento comercial, especialmente por telefone ou a
--     domicílio." Parágrafo único: "Se o consumidor exercitar o direito de arrependimento previsto neste artigo, os
--     valores eventualmente pagos, a qualquer título, durante o prazo de reflexão, serão devolvidos, de imediato,
--     monetariamente atualizados."
--   * Decreto 7.962/2013, art. 5º (https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/decreto/d7962.htm): o
--     arrependimento "pela mesma ferramenta utilizada para a contratação" (§ 1º); ele "implica a rescisão dos contratos
--     acessórios, sem qualquer ônus para o consumidor" (§ 2º); o fornecedor comunica de imediato a instituição financeira
--     para o estorno (§ 3º); e "deve enviar ao consumidor confirmação imediata do recebimento da manifestação de
--     arrependimento" (§ 4º).
--   * Código Civil (Lei 10.406/2002), art. 132 (https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm):
--     "computam-se os prazos, excluído o dia do começo, e incluído o do vencimento". O § 1º (o vencimento em feriado
--     prorrogado até o dia útil seguinte) NÃO está aplicado: fica para o jurídico (ADR-032). O canal do site não fecha.
--
-- Quem: o pedido do site PAGO PELO SITE (a Asaas ou a PicPay), contratado fora da loja. O pedido reservado no site e pago
-- no balcão fica fora: a troca e a devolução dele seguem a política da loja (D-026). O prazo: 7 dias corridos a contar do
-- recebimento (a retirada na loja, que é a venda concluída; a entrega ainda não existe), excluído o dia do recebimento e
-- incluído o 7º, até 23:59:59 de São Paulo do 7º dia (privado.arrependimento_prazo_ate devolve o fim, exclusivo). Antes da
-- retirada não há prazo: o pedido ainda não foi entregue.
--
--   * public.loja_devolucoes: a desistência (o número é o protocolo), a situação (pedida, recebida, reembolso_aprovado,
--     reembolsada; ou recusada, com o motivo), quem e quando em cada passo, o valor (tudo o que foi pago pelo site) e a
--     devolução da venda que a aprovação grava. Nada se apaga e cada mudança vai para a auditoria;
--   * public.loja_devolucao_unidades: cada unidade retirada, conferida pela equipe (o IMEI/ICCID do item vendido e a
--     condição) antes da aprovação;
--   * privado.devolucao_estornos_asaas: a fila do estorno pela Asaas (o worker chama a Asaas; desligado sem a chave). O
--     estorno sem resposta vira divergência do pagamento (a conciliação) e só o Dono pede de novo;
--   * a PicPay: a aprovação liga o estorno ao que já existe (as colunas do estorno em public.loja_pagamentos, as mesmas
--     do public.picpay_estorno_pedir; o worker da PicPay consulta, envia e confere), sem fila nova. A nova tentativa é a do
--     Dono (public.picpay_estorno_pedir);
--   * o visitante (sem login, com o código e o WhatsApp do pedido, como no "Meu pedido"): public.loja_arrependimento_consultar
--     e public.loja_arrependimento_pedir (a confirmação na hora, com o protocolo: o art. 5º, § 4º);
--   * a equipe da loja do turno (venda.registrar): public.loja_devolucoes_da_loja (a fila "Devoluções do site", com os
--     contratos acessórios da venda a cancelar) e public.loja_devolucao_conferir;
--   * o gerente da loja do turno (venda.cancelar): public.loja_devolucao_recusar (a unidade divergente, com o motivo) e
--     public.loja_devolucao_aprovar (com a senha digitada há pouco, OR033): as unidades voltam ao estoque, a venda ganha a
--     devolução (o reembolso pelo meio link_pagamento, o estorno externo a confirmar e a nota de devolução, como no
--     public.devolver_itens) e o estorno sai pelo provedor do pagamento;
--   * o Dono: public.loja_devolucao_estorno_de_novo (o estorno incerto ou recusado; na PicPay, pelo picpay_estorno_pedir);
--   * o worker (só a chave secreta do servidor): a fila da Asaas (a enviar, enviando, o resultado, a conferir, o conferido);
--   * o estorno feito (public.loja_pagamentos estornado, por qualquer caminho: a reconsulta do aviso da Asaas, a da PicPay
--     ou a da fila daqui) fecha a devolução e confirma o estorno externo: gatilho privado.devolucao_do_site_estornada;
--   * public.venda_devolucao_reembolsos aceita o meio link_pagamento (o reembolso do pago pelo site; o public.devolver_itens
--     do balcão segue recusando esse meio);
--   * a desistência pedida antes da retirada segura a conclusão da venda do pedido (OR075): gatilho
--     privado.venda_sem_desistencia_do_site.
-- O WhatsApp oficial é um gancho desligado: loja_devolucoes.whatsapp_avisado_em (nulo) espera o aviso, que pede o
-- consentimento do cliente e o modelo aprovado. Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- 1) A desistência pelo site.
create table public.loja_devolucoes (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  organizacao_id uuid not null,
  unidade_id uuid not null,
  pedido_id uuid not null references public.loja_pedidos (id),
  pagamento_id uuid not null references public.loja_pagamentos (id),
  provedor text not null check (provedor in ('asaas', 'picpay')),
  valor_centavos bigint not null check (valor_centavos > 0),
  venda_id uuid references public.vendas (id),
  recebido_pelo_cliente_em timestamptz,
  prazo_ate timestamptz,
  situacao text not null default 'pedida' check (situacao in ('pedida', 'recebida', 'reembolso_aprovado', 'reembolsada', 'recusada')),
  pedida_em timestamptz not null default now(),
  recebida_em timestamptz,
  recebida_por uuid references public.perfis_usuario (id),
  aprovada_em timestamptz,
  aprovada_por uuid references public.perfis_usuario (id),
  venda_devolucao_id uuid unique references public.venda_devolucoes (id),
  reembolsada_em timestamptz,
  recusada_em timestamptz,
  recusada_por uuid references public.perfis_usuario (id),
  motivo_recusa text check (motivo_recusa is null or motivo_recusa in ('fora_do_prazo', 'unidade_divergente')),
  explicacao_recusa text check (explicacao_recusa is null or length(explicacao_recusa) between 3 and 200),
  whatsapp_avisado_em timestamptz,
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  constraint loja_devolucao_retirada_coerente check (
    (venda_id is null) = (recebido_pelo_cliente_em is null) and (recebido_pelo_cliente_em is null) = (prazo_ate is null)),
  constraint loja_devolucao_recebida_coerente check (
    (recebida_em is null) = (recebida_por is null) and (recebida_em is null or venda_id is not null)
    and (venda_id is null or situacao in ('pedida', 'recusada') or recebida_em is not null)),
  constraint loja_devolucao_aprovada_coerente check (
    (aprovada_em is null) = (aprovada_por is null)
    and (aprovada_em is not null) = (situacao in ('reembolso_aprovado', 'reembolsada'))
    and (venda_devolucao_id is not null) = (aprovada_em is not null and venda_id is not null)),
  constraint loja_devolucao_reembolsada_coerente check ((reembolsada_em is not null) = (situacao = 'reembolsada')),
  constraint loja_devolucao_recusada_coerente check (
    (recusada_em is not null) = (situacao = 'recusada') and (recusada_em is null) = (motivo_recusa is null)
    and (recusada_em is null) = (explicacao_recusa is null) and (recusada_por is null or recusada_em is not null)
    and (motivo_recusa is distinct from 'unidade_divergente' or recusada_por is not null))
);
-- Uma desistência viva por pedido (a recusada não conta: o cliente pode pedir de novo dentro do prazo).
create unique index loja_devolucoes_uma_viva_por_pedido on public.loja_devolucoes (pedido_id) where situacao <> 'recusada';
create index loja_devolucoes_pedido on public.loja_devolucoes (pedido_id, pedida_em);
create index loja_devolucoes_pagamento on public.loja_devolucoes (pagamento_id);
create index loja_devolucoes_venda on public.loja_devolucoes (venda_id);
create index loja_devolucoes_da_loja on public.loja_devolucoes (unidade_id, organizacao_id, pedida_em);
create index loja_devolucoes_recebida_por on public.loja_devolucoes (recebida_por);
create index loja_devolucoes_aprovada_por on public.loja_devolucoes (aprovada_por);
create index loja_devolucoes_recusada_por on public.loja_devolucoes (recusada_por);
alter table public.loja_devolucoes enable row level security;
revoke all on public.loja_devolucoes from anon, authenticated;
grant select on public.loja_devolucoes to authenticated;
-- Quem vende na loja do pedido lê (a mesma regra dos pedidos e dos pagamentos do site); escrever, só pelas funções.
create policy loja_devolucoes_ler on public.loja_devolucoes for select to authenticated
  using (unidade_id in (select privado.unidades_com_permissao('venda.registrar')));
comment on table public.loja_devolucoes is
  'ORA-ONLINE-005 (ADR-032): a desistência do pedido pago pelo site (o direito de arrependimento, art. 49 do CDC). O número é o protocolo. Escrita só pelas funções da devolução do site; quem vende na loja do pedido lê. Nada se apaga.';
comment on column public.loja_devolucoes.recebido_pelo_cliente_em is 'A retirada na loja (a conclusão da venda do pedido): o começo do prazo. Nulo: pedida antes da retirada (sem prazo).';
comment on column public.loja_devolucoes.prazo_ate is 'O fim do prazo, exclusivo: 0h (São Paulo) do 8º dia depois da retirada (vale até 23:59:59 do 7º; o dia da retirada não conta).';
comment on column public.loja_devolucoes.valor_centavos is 'Tudo o que foi pago pelo site (o pagamento do pedido; não há frete hoje): o reembolso integral.';
comment on column public.loja_devolucoes.whatsapp_avisado_em is 'O gancho do WhatsApp oficial, desligado: o aviso da desistência ao cliente (pede o consentimento e o modelo aprovado). Nulo: não avisado.';

-- 2) Cada unidade retirada, a conferir na loja antes da aprovação.
create table public.loja_devolucao_unidades (
  id uuid primary key default gen_random_uuid(),
  devolucao_id uuid not null references public.loja_devolucoes (id),
  organizacao_id uuid not null,
  unidade_id uuid not null,
  venda_item_id uuid not null references public.venda_itens (id),
  quantidade int not null check (quantidade > 0),
  situacao text not null default 'aguardando' check (situacao in ('aguardando', 'conferida')),
  condicao text check (condicao is null or condicao in ('novo', 'seminovo', 'avariado')),
  conferida_em timestamptz,
  conferida_por uuid references public.perfis_usuario (id),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  unique (devolucao_id, venda_item_id),
  constraint loja_devolucao_unidade_conferida_coerente check (
    (situacao = 'conferida') = (conferida_em is not null) and (conferida_em is null) = (conferida_por is null)
    and (conferida_em is null) = (condicao is null))
);
create index loja_devolucao_unidades_item on public.loja_devolucao_unidades (venda_item_id);
create index loja_devolucao_unidades_loja on public.loja_devolucao_unidades (unidade_id, organizacao_id);
create index loja_devolucao_unidades_conferida_por on public.loja_devolucao_unidades (conferida_por);
alter table public.loja_devolucao_unidades enable row level security;
revoke all on public.loja_devolucao_unidades from anon, authenticated;
comment on table public.loja_devolucao_unidades is
  'ORA-ONLINE-005 (ADR-032): as unidades da desistência pelo site, conferidas na loja (o IMEI/ICCID e a condição) antes da aprovação. Acesso só pelas funções da devolução do site (RLS ligado, sem política). Nada se apaga.';

-- 3) A fila do estorno pela Asaas (a PicPay usa a dela, em public.loja_pagamentos).
create table privado.devolucao_estornos_asaas (
  devolucao_id uuid primary key references public.loja_devolucoes (id),
  organizacao_id uuid not null,
  unidade_id uuid not null,
  pagamento_id uuid not null references public.loja_pagamentos (id),
  valor_centavos bigint not null check (valor_centavos > 0),
  situacao text not null default 'a_enviar' check (situacao in ('a_enviar', 'enviando', 'enviado', 'incerto', 'recusado', 'feito')),
  tentativas int not null default 0 check (tentativas between 0 and 50),
  reservado_ate timestamptz,
  ultima_falha text check (ultima_falha is null or length(ultima_falha) between 1 and 120),
  pedido_em timestamptz not null default now(),
  pedido_por uuid not null references public.perfis_usuario (id),
  pedido_motivo text not null check (length(pedido_motivo) between 3 and 200),
  enviado_em timestamptz,
  conferido_em timestamptz,
  concluido_em timestamptz,
  atualizado_em timestamptz not null default now(),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  constraint devolucao_estorno_feito_coerente check ((situacao = 'feito') = (concluido_em is not null))
);
create index devolucao_estornos_asaas_pagamento on privado.devolucao_estornos_asaas (pagamento_id);
create index devolucao_estornos_asaas_loja on privado.devolucao_estornos_asaas (unidade_id, organizacao_id);
create index devolucao_estornos_asaas_pedido_por on privado.devolucao_estornos_asaas (pedido_por);
create index devolucao_estornos_asaas_fila on privado.devolucao_estornos_asaas (pedido_em) where situacao <> 'feito';
alter table privado.devolucao_estornos_asaas enable row level security;
revoke all on privado.devolucao_estornos_asaas from public, anon, authenticated;
comment on table privado.devolucao_estornos_asaas is
  'ORA-ONLINE-005 (ADR-032): a fila do estorno pela Asaas da desistência aprovada (o worker consulta, envia e confere; o incerto vai para a conciliação e só o Dono pede de novo). Acesso só pelas funções da devolução do site (RLS ligado, sem política).';

-- 4) O reembolso da devolução aceita o pago pelo site (o meio link_pagamento). A devolução do balcão
--    (public.devolver_itens) segue recusando esse meio na própria função.
alter table public.venda_devolucao_reembolsos drop constraint venda_devolucao_reembolsos_meio_check;
alter table public.venda_devolucao_reembolsos add constraint venda_devolucao_reembolsos_meio_check
  check (privado.meio_valido(meio) and not privado.meio_financeira(meio));

-- 5) Nada se apaga; cada mudança vai para a auditoria (com o motivo da função que mudou).
create or replace function privado.devolucao_do_site_fixa()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'A devolução pelo site não se apaga: a recusa e o reembolso ficam registrados' using errcode = '42501';
end;
$$;
revoke all on function privado.devolucao_do_site_fixa() from public, anon, authenticated;
create trigger loja_devolucoes_sem_apagar before delete on public.loja_devolucoes
  for each row execute function privado.devolucao_do_site_fixa();
create trigger loja_devolucao_unidades_sem_apagar before delete on public.loja_devolucao_unidades
  for each row execute function privado.devolucao_do_site_fixa();
create trigger devolucao_estornos_asaas_sem_apagar before delete on privado.devolucao_estornos_asaas
  for each row execute function privado.devolucao_do_site_fixa();
create trigger loja_devolucoes_auditar after insert or update on public.loja_devolucoes
  for each row execute function privado.auditar_mudanca();
create trigger loja_devolucao_unidades_auditar after insert or update on public.loja_devolucao_unidades
  for each row execute function privado.auditar_mudanca();
-- Na fila da Asaas, só o pedido (a aprovação e a nova tentativa do Dono): as reservas do worker não poluem a auditoria.
create trigger devolucao_estornos_asaas_auditar_pedido after insert on privado.devolucao_estornos_asaas
  for each row execute function privado.auditar_mudanca();
create trigger devolucao_estornos_asaas_auditar_de_novo after update of pedido_em on privado.devolucao_estornos_asaas
  for each row when (old.pedido_em is distinct from new.pedido_em) execute function privado.auditar_mudanca();

-- 6) O prazo: o fim (exclusivo) é 0h de São Paulo do 8º dia depois do dia do recebimento (o dia do começo não conta e o
--    7º conta inteiro, até 23:59:59). Sem a prorrogação do feriado (o § 1º do art. 132 fica para o jurídico).
create or replace function privado.arrependimento_prazo_ate(p_recebido timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_recebido at time zone 'America/Sao_Paulo')::date + 8)::timestamp at time zone 'America/Sao_Paulo';
$$;
revoke all on function privado.arrependimento_prazo_ate(timestamptz) from public, anon, authenticated;

-- O texto da divergência do estorno da Asaas sem resposta (a conciliação o mostra; a fila daqui o tira quando confere).
create or replace function privado.devolucao_estorno_sem_resposta()
returns text
language sql
immutable
set search_path = ''
as $$ select 'estorno da desistência sem resposta da Asaas: confira no painel antes de pedir de novo'::text; $$;
revoke all on function privado.devolucao_estorno_sem_resposta() from public, anon, authenticated;

-- 7) O pedido do visitante: o código e o WhatsApp do pedido, juntos (como public.loja_pedido_consultar). Sem o par: nulo.
create or replace function privado.pedido_do_visitante(p_organizacao uuid, p_codigo text, p_whatsapp text)
returns public.loja_pedidos
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_whatsapp text := regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  v_pedido public.loja_pedidos;
begin
  if length(v_whatsapp) = 13 and left(v_whatsapp, 2) = '55' then
    v_whatsapp := substr(v_whatsapp, 3);
  end if;
  select p.* into v_pedido
  from public.loja_pedidos p join privado.loja_pedidos_contato c on c.pedido_id = p.id
  where p.organizacao_id = p_organizacao and p.codigo = upper(btrim(coalesce(p_codigo, ''))) and c.whatsapp = v_whatsapp;
  return v_pedido;
end;
$$;
revoke all on function privado.pedido_do_visitante(uuid, text, text) from public, anon, authenticated;

-- A retirada do pedido: a venda dele concluída (a hora da conclusão). Nulo: ainda não retirado.
create or replace function privado.retirada_do_pedido(p_pedido public.loja_pedidos)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select v.concluida_em from public.vendas v where v.id = p_pedido.venda_id and v.situacao = 'concluida';
$$;
revoke all on function privado.retirada_do_pedido(public.loja_pedidos) from public, anon, authenticated;

-- Pode desistir? O motivo de não poder (nulo: pode): não pago pelo site (D-026), já estornado, a venda já cancelada, um
-- item já devolvido no balcão ou o prazo passado. Mais o pagamento, a retirada e o prazo.
create or replace function privado.arrependimento_do_pedido(p_pedido public.loja_pedidos)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pg public.loja_pagamentos;
  v_venda public.vendas;
  v_retirada timestamptz := privado.retirada_do_pedido(p_pedido);
  v_prazo timestamptz;
  v_motivo text;
begin
  select * into v_pg from public.loja_pagamentos pg where pg.pedido_id = p_pedido.id;
  select * into v_venda from public.vendas v where v.id = p_pedido.venda_id;
  if v_retirada is not null then
    v_prazo := privado.arrependimento_prazo_ate(v_retirada);
  end if;
  v_motivo := case
    when v_pg.id is null or v_pg.situacao not in ('pago', 'estornado') then 'nao_pago_pelo_site'
    when v_pg.situacao = 'estornado' then 'ja_estornado'
    when v_venda.situacao = 'cancelada' and v_venda.concluida_em is not null then 'venda_cancelada'
    when v_retirada is not null and exists (
           select 1 from public.venda_itens i
           join public.loja_reservas r on r.id = i.loja_reserva_id
           join public.venda_devolucao_itens di on di.venda_item_id = i.id
           where i.venda_id = p_pedido.venda_id and r.pedido_id = p_pedido.id) then 'devolvido_no_balcao'
    when v_prazo is not null and now() >= v_prazo then 'fora_do_prazo'
  end;
  return jsonb_build_object(
    'pago_pelo_site', coalesce(v_pg.situacao in ('pago', 'estornado'), false),
    'provedor', v_pg.provedor,
    'valor_centavos', case when v_pg.situacao in ('pago', 'estornado') then v_pg.valor_centavos end,
    'retirado_em', v_retirada,
    'prazo_ate', v_prazo,
    'ultimo_dia', to_char((v_prazo at time zone 'America/Sao_Paulo')::date - 1, 'YYYY-MM-DD'),
    'motivo', v_motivo);
end;
$$;
revoke all on function privado.arrependimento_do_pedido(public.loja_pedidos) from public, anon, authenticated;

-- O que o visitante vê: o pedido (o código e a loja), se pode desistir e a desistência (a viva ou a última recusada), sem
-- quem da equipe fez cada passo.
create or replace function privado.arrependimento_em_json(p_pedido public.loja_pedidos, p_repetida boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with dev as (
    select d.* from public.loja_devolucoes d where d.pedido_id = p_pedido.id
    order by (d.situacao <> 'recusada') desc, d.pedida_em desc, d.numero desc limit 1
  )
  select privado.arrependimento_do_pedido(p_pedido) || jsonb_build_object(
    'codigo', p_pedido.codigo,
    'loja', (select jsonb_build_object('nome', u.nome, 'endereco', coalesce(privado.endereco_da_loja(u.id), u.endereco), 'cidade', u.cidade)
             from public.unidades u where u.id = p_pedido.unidade_id),
    'devolucao', (select jsonb_build_object(
                    'numero', d.numero, 'situacao', d.situacao, 'pedida_em', d.pedida_em, 'recebida_em', d.recebida_em,
                    'aprovada_em', d.aprovada_em, 'reembolsada_em', d.reembolsada_em, 'recusada_em', d.recusada_em,
                    'motivo_recusa', d.motivo_recusa, 'explicacao_recusa', d.explicacao_recusa, 'valor_centavos', d.valor_centavos,
                    'provedor', d.provedor, 'retirado', d.venda_id is not null)
                  from dev d),
    'repetida', p_repetida);
$$;
revoke all on function privado.arrependimento_em_json(public.loja_pedidos, boolean) from public, anon, authenticated;

-- 8) O visitante acompanha: se pode desistir e a desistência. Só lê.
create or replace function public.loja_arrependimento_consultar(p_organizacao uuid, p_codigo text, p_whatsapp text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pedido public.loja_pedidos := privado.pedido_do_visitante(p_organizacao, p_codigo, p_whatsapp);
begin
  if v_pedido.id is null then
    return null;
  end if;
  return privado.arrependimento_em_json(v_pedido, null);
end;
$$;

-- O visitante desiste (pelo mesmo canal da compra, sem motivo). A trava do pedido faz de dois cliques ou duas abas uma
-- desistência só (a segunda volta a mesma, "repetida"). Depois do prazo, a desistência fica registrada como recusada
-- (fora_do_prazo), uma por pedido: nada some. O que não pode (não pago pelo site, já estornado...) não grava nada.
create or replace function public.loja_arrependimento_pedir(p_organizacao uuid, p_codigo text, p_whatsapp text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_achado public.loja_pedidos := privado.pedido_do_visitante(p_organizacao, p_codigo, p_whatsapp);
  v_pedido public.loja_pedidos;
  v_pg public.loja_pagamentos;
  v_situacao jsonb;
  v_retirada timestamptz;
  v_dev public.loja_devolucoes;
begin
  if v_achado.id is null then
    return null;
  end if;
  select * into v_pedido from public.loja_pedidos p where p.id = v_achado.id for update;
  if exists (select 1 from public.loja_devolucoes d where d.pedido_id = v_pedido.id and d.situacao <> 'recusada') then
    return privado.arrependimento_em_json(v_pedido, true);
  end if;
  v_situacao := privado.arrependimento_do_pedido(v_pedido);
  if v_situacao ->> 'motivo' = 'fora_do_prazo' then
    if exists (select 1 from public.loja_devolucoes d where d.pedido_id = v_pedido.id and d.motivo_recusa = 'fora_do_prazo') then
      return privado.arrependimento_em_json(v_pedido, true);
    end if;
  elsif v_situacao ->> 'motivo' is not null then
    return privado.arrependimento_em_json(v_pedido, false);
  end if;
  select * into v_pg from public.loja_pagamentos pg where pg.pedido_id = v_pedido.id for update;
  v_retirada := privado.retirada_do_pedido(v_pedido);
  if v_situacao ->> 'motivo' = 'fora_do_prazo' then
    perform set_config('ora.motivo', 'Desistência pedida pelo cliente no site depois do prazo do art. 49 do CDC: recusada', true);
    insert into public.loja_devolucoes (organizacao_id, unidade_id, pedido_id, pagamento_id, provedor, valor_centavos, venda_id,
      recebido_pelo_cliente_em, prazo_ate, situacao, recusada_em, motivo_recusa, explicacao_recusa)
    values (v_pedido.organizacao_id, v_pedido.unidade_id, v_pedido.id, v_pg.id, v_pg.provedor, v_pg.valor_centavos, v_pedido.venda_id,
      v_retirada, privado.arrependimento_prazo_ate(v_retirada), 'recusada', now(), 'fora_do_prazo',
      'Pedida depois do prazo de 7 dias da retirada (valia até 23:59 de '
        || to_char((privado.arrependimento_prazo_ate(v_retirada) at time zone 'America/Sao_Paulo')::date - 1, 'DD/MM/YYYY') || ')');
    return privado.arrependimento_em_json(v_pedido, false);
  end if;
  perform set_config('ora.motivo', 'Desistência pedida pelo cliente no site (art. 49 do CDC), com o código e o WhatsApp do pedido', true);
  insert into public.loja_devolucoes (organizacao_id, unidade_id, pedido_id, pagamento_id, provedor, valor_centavos, venda_id,
    recebido_pelo_cliente_em, prazo_ate)
  values (v_pedido.organizacao_id, v_pedido.unidade_id, v_pedido.id, v_pg.id, v_pg.provedor, v_pg.valor_centavos,
    case when v_retirada is not null then v_pedido.venda_id end, v_retirada,
    case when v_retirada is not null then privado.arrependimento_prazo_ate(v_retirada) end)
  returning * into v_dev;
  -- Retirado: cada item do pedido na venda (aparelho, chip ou acessório) espera a conferência na loja.
  if v_dev.venda_id is not null then
    insert into public.loja_devolucao_unidades (devolucao_id, organizacao_id, unidade_id, venda_item_id, quantidade)
    select v_dev.id, v_dev.organizacao_id, v_dev.unidade_id, i.id, i.quantidade
    from public.venda_itens i join public.loja_reservas r on r.id = i.loja_reserva_id
    where i.venda_id = v_dev.venda_id and r.pedido_id = v_pedido.id and i.tipo in ('aparelho', 'chip', 'acessorio')
    order by i.criado_em, i.id;
  end if;
  return privado.arrependimento_em_json(v_pedido, false);
end;
$$;

-- 9) A equipe: a desistência da loja do turno, para quem vende nela; de outra loja, "não encontrada". Com a permissão
--    pedida (venda.cancelar: o gerente), a recusa é 42501.
create or replace function privado.devolucao_do_site_para_a_loja(p_devolucao uuid, p_permissao text)
returns public.loja_devolucoes
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loja_devolucoes;
begin
  select * into v from public.loja_devolucoes d where d.id = p_devolucao for update;
  if not found or v.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('venda.registrar', v.unidade_id)) then
    raise exception 'Devolução não encontrada' using errcode = 'P0002';
  end if;
  if p_permissao is not null and not (select public.tem_permissao(p_permissao, v.unidade_id)) then
    raise exception 'Só o gerente da loja decide a devolução pelo site' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke all on function privado.devolucao_do_site_para_a_loja(uuid, text) from public, anon, authenticated;

-- A fila "Devoluções do site" da loja do turno: as vivas e as fechadas há até 30 dias, cada uma com o pedido, as unidades
-- (o IMEI só com os 4 últimos números: quem confere digita o do aparelho), o estorno e os contratos acessórios da venda
-- (o chip e o serviço, e as operações da Ora Connect: a equipe cancela; art. 5º, § 2º, do Decreto 7.962/2013).
create or replace function public.loja_devolucoes_da_loja()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if v_unidade is null or not (select public.tem_permissao('venda.registrar', v_unidade)) then
    raise exception 'Devoluções do site não encontradas' using errcode = 'P0002';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'numero', d.numero, 'situacao', d.situacao, 'provedor', d.provedor, 'valor_centavos', d.valor_centavos,
      'pedida_em', d.pedida_em, 'retirado_em', d.recebido_pelo_cliente_em, 'prazo_ate', d.prazo_ate, 'recebida_em', d.recebida_em,
      'aprovada_em', d.aprovada_em, 'reembolsada_em', d.reembolsada_em, 'recusada_em', d.recusada_em,
      'motivo_recusa', d.motivo_recusa, 'explicacao_recusa', d.explicacao_recusa,
      'pedido', jsonb_build_object('codigo', p.codigo, 'nome', p.nome, 'whatsapp_mascarado', p.whatsapp_mascarado, 'situacao', p.situacao),
      'venda', (select jsonb_build_object('numero', v.numero, 'situacao', v.situacao) from public.vendas v where v.id = d.venda_id),
      'unidades', (select coalesce(jsonb_agg(jsonb_build_object(
                      'id', u.id, 'tipo', i.tipo, 'quantidade', u.quantidade, 'situacao', u.situacao, 'condicao', u.condicao,
                      'conferida_em', u.conferida_em,
                      'produto', (select pr.nome from public.variantes va join public.produtos pr on pr.id = va.produto_id where va.id = i.variante_id),
                      'variacao', (select va.nome from public.variantes va where va.id = i.variante_id),
                      'final_do_identificador', (select right(coalesce(s.imei, s.iccid), 4) from public.itens_serializados s where s.id = i.item_serializado_id))
                    order by i.criado_em, i.id), '[]'::jsonb)
                   from public.loja_devolucao_unidades u join public.venda_itens i on i.id = u.venda_item_id where u.devolucao_id = d.id),
      'estorno', jsonb_build_object(
        'pagamento', pg.situacao,
        'situacao', case when d.provedor = 'asaas' then (select f.situacao from privado.devolucao_estornos_asaas f where f.devolucao_id = d.id)
                         else pg.estorno_situacao end,
        'falha', case when d.provedor = 'asaas' then (select f.ultima_falha from privado.devolucao_estornos_asaas f where f.devolucao_id = d.id)
                      when pg.estorno_situacao = 'recusado' then pg.ultima_falha end,
        'divergencia', pg.divergencia),
      'contratos', (select coalesce(jsonb_agg(c.contrato order by c.ordem), '[]'::jsonb) from (
          select 1 as ordem, jsonb_build_object('tipo', i.tipo, 'descricao',
                   (select concat_ws(' ', pr.nome, nullif(va.nome, pr.nome)) from public.variantes va join public.produtos pr on pr.id = va.produto_id where va.id = i.variante_id)) as contrato
          from public.venda_itens i
          where i.venda_id = d.venda_id and i.tipo in ('chip', 'servico')
            and not exists (select 1 from public.loja_devolucao_unidades u where u.devolucao_id = d.id and u.venda_item_id = i.id)
          union all
          select 2, jsonb_build_object('tipo', 'ora_connect', 'descricao', 'Ora Connect nº ' || o.numero || ': ' || o.tipo
                   || coalesce(' · ' || o.plano_nome, '') || ' (' || o.situacao || ')')
          from public.connect_operacoes o
          where (o.venda_chip_id = d.venda_id or o.venda_item_id in (select i.id from public.venda_itens i where i.venda_id = d.venda_id))
            and o.situacao not in ('recusada', 'negada', 'nao_recebida', 'cancelada')) c),
      'pode_decidir', (select public.tem_permissao('venda.cancelar', v_unidade)),
      'pode_pedir_de_novo', d.situacao = 'reembolso_aprovado' and privado.dono_da_organizacao(d.organizacao_id)
        and (case when d.provedor = 'asaas' then (select f.situacao from privado.devolucao_estornos_asaas f where f.devolucao_id = d.id)
                  else pg.estorno_situacao end) in ('incerto', 'recusado'))
      order by (d.situacao in ('pedida', 'recebida', 'reembolso_aprovado')) desc, d.pedida_em, d.numero), '[]'::jsonb)
    from public.loja_devolucoes d
    join public.loja_pedidos p on p.id = d.pedido_id
    join public.loja_pagamentos pg on pg.id = d.pagamento_id
    where d.unidade_id = v_unidade
      and (d.situacao in ('pedida', 'recebida', 'reembolso_aprovado') or d.pedida_em > now() - interval '30 days'));
end;
$$;

-- A equipe confere cada unidade: o IMEI/ICCID digitado é o do item vendido (o aparelho e o chip; o acessório, pela
-- quantidade) e a condição em que voltou. Conferida a última, a devolução fica "recebida". A unidade só volta ao estoque
-- na aprovação, que exige todas conferidas.
create or replace function public.loja_devolucao_conferir(p_devolucao uuid, p_unidade uuid, p_identificador text, p_condicao text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loja_devolucoes := privado.devolucao_do_site_para_a_loja(p_devolucao, null);
  v_unidade public.loja_devolucao_unidades;
  v_item public.venda_itens;
begin
  select * into v_unidade from public.loja_devolucao_unidades u where u.id = p_unidade and u.devolucao_id = v.id for update;
  if not found then
    raise exception 'Unidade não encontrada nesta devolução' using errcode = 'P0002';
  end if;
  if v_unidade.situacao = 'conferida' then
    return 'ja_conferida';
  end if;
  if v.situacao <> 'pedida' then
    raise exception 'Esta devolução não espera conferência (situação: %)', v.situacao using errcode = '22023';
  end if;
  if coalesce(p_condicao, '') not in ('novo', 'seminovo', 'avariado') then
    raise exception 'Informe a condição da unidade devolvida: novo, seminovo ou avariado' using errcode = '22023';
  end if;
  select * into v_item from public.venda_itens i where i.id = v_unidade.venda_item_id;
  if v_item.item_serializado_id is not null and not exists (
       select 1 from public.itens_serializados s
       where s.id = v_item.item_serializado_id
         and regexp_replace(coalesce(p_identificador, ''), '[^0-9]', '', 'g') in (s.imei, s.imei2, s.iccid)) then
    raise exception 'Confira o IMEI/ICCID: a unidade devolvida precisa ser a que foi vendida' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Unidade da desistência nº ' || v.numero || ' conferida na loja', true);
  update public.loja_devolucao_unidades u
  set situacao = 'conferida', condicao = p_condicao, conferida_em = now(), conferida_por = (select auth.uid())
  where u.id = v_unidade.id;
  if exists (select 1 from public.loja_devolucao_unidades u where u.devolucao_id = v.id and u.situacao = 'aguardando') then
    return 'conferida';
  end if;
  perform set_config('ora.motivo', 'Desistência nº ' || v.numero || ': todas as unidades conferidas na loja', true);
  update public.loja_devolucoes d set situacao = 'recebida', recebida_em = now(), recebida_por = (select auth.uid()) where d.id = v.id;
  return 'recebida';
end;
$$;

-- O gerente recusa (a unidade trazida não é a vendida), com o motivo. Nada some: a desistência fica, recusada; o estoque
-- não mudou (a unidade só volta na aprovação). Recusar de novo não muda nada (falso).
create or replace function public.loja_devolucao_recusar(p_devolucao uuid, p_explicacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loja_devolucoes := privado.devolucao_do_site_para_a_loja(p_devolucao, 'venda.cancelar');
  v_explicacao text := privado.exigir_motivo(p_explicacao);
begin
  if length(v_explicacao) > 200 then
    raise exception 'O motivo tem até 200 letras' using errcode = '22023';
  end if;
  if v.situacao = 'recusada' then
    return false;
  end if;
  if v.situacao not in ('pedida', 'recebida') then
    raise exception 'O reembolso desta devolução já foi aprovado' using errcode = '22023';
  end if;
  if v.venda_id is null then
    raise exception 'O pedido não foi retirado: não há unidade a conferir nem a recusar' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Desistência nº ' || v.numero || ' recusada: unidade divergente. ' || v_explicacao, true);
  update public.loja_devolucoes d
  set situacao = 'recusada', recusada_em = now(), recusada_por = (select auth.uid()), motivo_recusa = 'unidade_divergente',
      explicacao_recusa = v_explicacao
  where d.id = v.id;
  return true;
end;
$$;

-- O comprovante do estorno pelo site (no estorno externo da devolução): o provedor e o pagamento nele.
create or replace function privado.comprovante_do_estorno_do_site(p_pg public.loja_pagamentos)
returns text
language sql
stable
set search_path = ''
as $$
  select left('Estorno ' || case p_pg.provedor when 'picpay' then 'PicPay ' else 'Asaas ' end
              || coalesce(p_pg.id_no_provedor, p_pg.link_id, p_pg.id::text), 60);
$$;
revoke all on function privado.comprovante_do_estorno_do_site(public.loja_pagamentos) from public, anon, authenticated;

-- O gerente aprova o reembolso (com a senha digitada há pouco, OR033). Retirado: todas as unidades conferidas; elas voltam
-- ao estoque e a venda ganha a devolução (como public.devolver_itens: os itens, o reembolso pelo pago pelo site, o estorno
-- externo a confirmar, o devolvido da venda e a nota de devolução). Não retirado: o pedido se cancela e as reservas voltam
-- ao estoque. O estorno sai pelo provedor: a PicPay pela fila dela (as colunas do estorno do pagamento; o estorno já em
-- curso fica como está), a Asaas pela fila daqui. Já estornado: a devolução fecha na hora. Aprovar de novo (dois cliques,
-- duas abas) volta a mesma aprovação, "repetida": um reembolso só.
create or replace function public.loja_devolucao_aprovar(p_devolucao uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  v public.loja_devolucoes;
  v_pg public.loja_pagamentos;
  v_pedido public.loja_pedidos;
  v_venda public.vendas;
  v_devolucao public.venda_devolucoes;
  v_item public.venda_itens;
  v_unidade public.loja_devolucao_unidades;
  v_reserva public.loja_reservas;
  v_nota public.notas_pedidos;
  v_motivo text;
  v_estornado boolean;
begin
  perform privado.exigir_autenticacao_recente();
  v := privado.devolucao_do_site_para_a_loja(p_devolucao, 'venda.cancelar');
  if v.situacao in ('reembolso_aprovado', 'reembolsada') then
    return jsonb_build_object('devolucao', v.id, 'numero', v.numero, 'situacao', v.situacao, 'repetida', true);
  end if;
  if v.situacao = 'recusada' then
    raise exception 'Esta devolução foi recusada' using errcode = '22023';
  end if;
  if v.venda_id is not null and v.situacao <> 'recebida' then
    raise exception 'Confira todas as unidades antes de aprovar o reembolso' using errcode = '22023';
  end if;
  select * into v_pg from public.loja_pagamentos pg where pg.id = v.pagamento_id for update;
  if v_pg.situacao not in ('pago', 'estornado') then
    raise exception 'O pagamento pelo site deste pedido não está pago: confira a conciliação' using errcode = '22023';
  end if;
  v_estornado := v_pg.situacao = 'estornado';
  v_motivo := 'Desistência nº ' || v.numero || ' pelo site (direito de arrependimento, art. 49 do CDC)';
  perform set_config('ora.motivo', 'Reembolso aprovado: ' || v_motivo, true);

  if v.venda_id is not null then
    select * into v_venda from public.vendas x where x.id = v.venda_id for update;
    if v_venda.situacao <> 'concluida' then
      raise exception 'A venda deste pedido não está concluída: resolva pelo PDV' using errcode = '22023';
    end if;
    if exists (select 1 from public.loja_devolucao_unidades u join public.venda_devolucao_itens di on di.venda_item_id = u.venda_item_id
               where u.devolucao_id = v.id) then
      raise exception 'Um item deste pedido já foi devolvido no balcão: resolva pelo PDV' using errcode = '22023';
    end if;
    -- Os itens serializados em ordem de id (como public.devolver_itens).
    perform 1 from public.itens_serializados s
    where s.id in (select i.item_serializado_id from public.loja_devolucao_unidades u join public.venda_itens i on i.id = u.venda_item_id
                   where u.devolucao_id = v.id and i.item_serializado_id is not null)
    order by s.id for update;
    insert into public.venda_devolucoes (organizacao_id, unidade_id, venda_id, chave, conteudo, motivo, valor_centavos, caixa_id, criado_por)
    values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, 'arrependimento:' || v.id,
            md5(concat_ws('|', 'arrependimento', v.id, v.valor_centavos)), v_motivo, v.valor_centavos, null, usuario)
    returning * into v_devolucao;
    for v_unidade in select u.* from public.loja_devolucao_unidades u where u.devolucao_id = v.id order by u.id loop
      select * into v_item from public.venda_itens i where i.id = v_unidade.venda_item_id;
      insert into public.venda_devolucao_itens (devolucao_id, venda_item_id, quantidade, valor_centavos, condicao)
      values (v_devolucao.id, v_item.id, v_unidade.quantidade,
              greatest(v_item.preco_unitario_centavos * v_unidade.quantidade - v_item.desconto_centavos, 0), v_unidade.condicao);
      perform privado.lancar_movimento(v_venda.unidade_id, v_item.variante_id, v_unidade.quantidade, 'devolucao', v_item.item_serializado_id,
        'Devolução nº ' || v_devolucao.numero || ': ' || v_motivo, 'devolucao', v_devolucao.id::text,
        'devolucao:' || v_devolucao.id || ':item:' || v_item.id, usuario);
      if v_item.item_serializado_id is not null then
        update public.itens_serializados s set condicao = v_unidade.condicao where s.id = v_item.item_serializado_id;
      end if;
    end loop;
    insert into public.venda_devolucao_reembolsos (devolucao_id, meio, valor_centavos) values (v_devolucao.id, 'link_pagamento', v.valor_centavos);
    insert into public.estornos_externos (organizacao_id, unidade_id, venda_id, devolucao_id, meio, valor_centavos, solicitado_por,
      situacao, confirmado_por, confirmado_em, comprovante, observacao)
    values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, v_devolucao.id, 'link_pagamento', v.valor_centavos, usuario,
      case when v_estornado then 'confirmado' else 'pendente' end, case when v_estornado then usuario end,
      case when v_estornado then now() end, case when v_estornado then privado.comprovante_do_estorno_do_site(v_pg) end,
      'Estorno pelo provedor do pagamento pelo site (desistência nº ' || v.numero || '); confirmado pela consulta ao provedor');
    update public.vendas x set devolvido_centavos = x.devolvido_centavos + v.valor_centavos where x.id = v_venda.id;
    -- Fiscal (como public.devolver_itens): nota emitida pede a nota de devolução; nota ainda não emitida recebe o aviso.
    select * into v_nota from public.notas_pedidos np where np.venda_id = v_venda.id and np.tipo = 'venda' and np.situacao <> 'cancelada';
    if found then
      if v_nota.situacao = 'emitida' then
        insert into public.notas_pedidos (organizacao_id, unidade_id, venda_id, venda_concluida_em, solicitado_por, chave, tipo, devolucao_id, observacao)
        values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, now(), usuario, 'devolucao:' || v_devolucao.id, 'devolucao', v_devolucao.id,
                'Nota de devolução da devolução nº ' || v_devolucao.numero || ' (nota de origem ' || v_nota.chave_acesso || ')')
        returning * into v_nota;
        perform privado.nota_evento(v_nota, 'pedida', 'Devolução nº ' || v_devolucao.numero);
      else
        update public.notas_pedidos np
        set observacao = left(concat_ws(' · ', np.observacao, 'Devolução nº ' || v_devolucao.numero || ' antes da emissão: emitir só os itens que ficaram'), 500),
            atualizado_em = now()
        where np.id = v_nota.id;
        perform privado.nota_evento(v_nota, 'ajustada_por_devolucao', 'Devolução nº ' || v_devolucao.numero);
      end if;
    end if;
  else
    -- Antes da retirada: o pedido ainda reservado se cancela e cada unidade volta ao disponível (a venda aberta no PDV,
    -- se houver, se cancela lá depois do estorno: OR048).
    select * into v_pedido from public.loja_pedidos p where p.id = v.pedido_id for update;
    if v_pedido.situacao = 'reservado' then
      for v_reserva in select r.* from public.loja_reservas r where r.pedido_id = v_pedido.id and r.situacao = 'ativa' order by r.numero for update loop
        perform privado.encerrar_reserva(v_reserva.estoque_reserva_id, 'liberada');
        update public.loja_reservas r
        set situacao = 'cancelada', cancelada_em = now(), cancelada_por = usuario, motivo_cancelamento = left(v_motivo, 200)
        where r.id = v_reserva.id;
      end loop;
      update public.loja_pedidos p
      set situacao = 'cancelado', cancelado_em = now(), cancelado_por = usuario, motivo_cancelamento = left(v_motivo, 200)
      where p.id = v_pedido.id;
    end if;
  end if;

  update public.loja_devolucoes d
  set situacao = case when v_estornado then 'reembolsada' else 'reembolso_aprovado' end, aprovada_em = now(), aprovada_por = usuario,
      reembolsada_em = case when v_estornado then now() end, venda_devolucao_id = v_devolucao.id
  where d.id = v.id;
  if not v_estornado then
    if v_pg.provedor = 'picpay' then
      -- A fila da PicPay que já existe: as mesmas colunas do public.picpay_estorno_pedir (o estorno já em curso fica).
      update public.loja_pagamentos pg
      set estorno_situacao = 'pedido', estorno_pedido_em = now(), estorno_pedido_por = usuario, estorno_motivo = left(v_motivo, 200),
          ultima_falha = null, atualizado_em = now()
      where pg.id = v_pg.id and pg.estorno_situacao is null;
    else
      insert into privado.devolucao_estornos_asaas (devolucao_id, organizacao_id, unidade_id, pagamento_id, valor_centavos, pedido_por, pedido_motivo)
      values (v.id, v.organizacao_id, v.unidade_id, v_pg.id, v.valor_centavos, usuario, left(v_motivo, 200));
    end if;
  end if;
  return jsonb_build_object('devolucao', v.id, 'numero', v.numero, 'situacao', case when v_estornado then 'reembolsada' else 'reembolso_aprovado' end,
    'venda_devolucao', v_devolucao.numero, 'repetida', false);
end;
$$;

-- O Dono pede o estorno de novo (o incerto ou o recusado), com a senha digitada há pouco e o motivo. A PicPay pelo pedido de
-- estorno que já existe (public.picpay_estorno_pedir); a Asaas pela fila daqui (o worker consulta antes de enviar: o
-- estorno que já aconteceu não sai de novo).
create or replace function public.loja_devolucao_estorno_de_novo(p_devolucao uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.loja_devolucoes;
  v_motivo text;
  v_fila privado.devolucao_estornos_asaas;
begin
  perform privado.exigir_autenticacao_recente();
  select * into v from public.loja_devolucoes d where d.id = p_devolucao for update;
  if not found or not privado.dono_da_organizacao(v.organizacao_id) then
    raise exception 'Só o Dono pede o estorno de novo' using errcode = '42501';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if length(v_motivo) > 200 then
    raise exception 'O motivo tem até 200 letras' using errcode = '22023';
  end if;
  if v.situacao <> 'reembolso_aprovado' then
    raise exception 'Só o reembolso aprovado e ainda não feito se pede de novo' using errcode = '22023';
  end if;
  if v.provedor = 'picpay' then
    return public.picpay_estorno_pedir(v.pagamento_id, v_motivo);
  end if;
  select * into v_fila from privado.devolucao_estornos_asaas f where f.devolucao_id = v.id for update;
  if v_fila.situacao in ('a_enviar', 'enviando', 'enviado') then
    return 'ja_pedido';
  end if;
  if v_fila.situacao is distinct from 'incerto' and v_fila.situacao is distinct from 'recusado' then
    raise exception 'Este estorno não está à espera de uma nova tentativa' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Estorno da desistência nº ' || v.numero || ' pedido de novo pelo Dono: ' || v_motivo, true);
  update privado.devolucao_estornos_asaas f
  set situacao = 'a_enviar', ultima_falha = null, reservado_ate = null, pedido_em = now(), pedido_por = (select auth.uid()),
      pedido_motivo = v_motivo, atualizado_em = now()
  where f.devolucao_id = v.id;
  update public.loja_pagamentos pg set divergencia = null, atualizado_em = now()
  where pg.id = v.pagamento_id and pg.divergencia = privado.devolucao_estorno_sem_resposta();
  return 'pedido_de_novo';
end;
$$;

-- 10) O worker: os estornos da Asaas a enviar (reservados por 2 minutos; o pagamento pago, com o id dela). Antes, o que
--     ficou "enviando" além da reserva (o worker caiu no meio) vira incerto: vai para a conciliação e só o Dono pede de novo.
create or replace function public.devolucao_estornos_a_enviar(p_limite int default 10)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  with incertos as (
    update privado.devolucao_estornos_asaas f
    set situacao = 'incerto', reservado_ate = null, ultima_falha = 'o envio não terminou: confira no painel da Asaas', atualizado_em = now()
    where f.situacao = 'enviando' and (f.reservado_ate is null or f.reservado_ate < now())
    returning f.pagamento_id
  )
  update public.loja_pagamentos pg set divergencia = privado.devolucao_estorno_sem_resposta(), atualizado_em = now()
  from incertos i where pg.id = i.pagamento_id;
  with escolhidos as (
    select f.devolucao_id from privado.devolucao_estornos_asaas f
    join public.loja_pagamentos pg on pg.id = f.pagamento_id
    where f.situacao = 'a_enviar' and (f.reservado_ate is null or f.reservado_ate < now()) and f.tentativas < 50
      and pg.provedor = 'asaas' and pg.situacao = 'pago' and pg.id_no_provedor is not null
    order by f.pedido_em, f.devolucao_id
    limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update of f skip locked
  ), reservados as (
    update privado.devolucao_estornos_asaas f
    set reservado_ate = now() + interval '2 minutes', tentativas = f.tentativas + 1, atualizado_em = now()
    from escolhidos e where f.devolucao_id = e.devolucao_id
    returning f.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.devolucao_id, 'pagamento', pg.id_no_provedor, 'valor_centavos', r.valor_centavos, 'tentativa', r.tentativas,
      'descricao', 'Desistência nº ' || d.numero || ' (art. 49 do CDC)') order by r.pedido_em, r.devolucao_id), '[]'::jsonb)
  into lote
  from reservados r join public.loja_pagamentos pg on pg.id = r.pagamento_id join public.loja_devolucoes d on d.id = r.devolucao_id;
  return lote;
end;
$$;

-- O estorno vai sair: só o "a enviar" passa a "enviando", uma vez (a reserva de 5 minutos segura a conferência enquanto
-- isso). Devolve se pode enviar.
create or replace function public.devolucao_estorno_enviando(p_devolucao uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update privado.devolucao_estornos_asaas f
  set situacao = 'enviando', reservado_ate = now() + interval '5 minutes', enviado_em = now(), atualizado_em = now()
  where f.devolucao_id = p_devolucao and f.situacao = 'a_enviar'
    and exists (select 1 from public.loja_pagamentos pg where pg.id = f.pagamento_id and pg.situacao = 'pago');
  return found;
end;
$$;

-- O resultado do envio (ou da consulta antes dele): "nao_enviado" (nada saiu, nem a consulta antes respondeu: volta a "a
-- enviar"; depois de 20 tentativas, recusado), "enviado" (a Asaas aceitou, ou o estorno já estava em andamento lá: a
-- conferência confirma), "recusado" (a Asaas recusou, ou a consulta antes não mostrou o pagamento pago e inteiro: o Dono vê
-- o motivo) ou "incerto" (sem resposta depois do envio, só do "enviando": divergência, a conciliação confere e só o Dono
-- pede de novo).
create or replace function public.devolucao_estorno_resultado(p_devolucao uuid, p_resultado text, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 120);
  v privado.devolucao_estornos_asaas;
  v_nova text;
begin
  if coalesce(p_resultado, '') not in ('nao_enviado', 'enviado', 'recusado', 'incerto') or v_motivo = '' then
    raise exception 'Resultado do estorno inválido' using errcode = '22023';
  end if;
  select * into v from privado.devolucao_estornos_asaas f where f.devolucao_id = p_devolucao for update;
  if not found or not (v.situacao = 'enviando' or (v.situacao = 'a_enviar' and p_resultado <> 'incerto')) then
    raise exception 'Esta devolução não tem estorno em curso na Asaas' using errcode = 'P0002';
  end if;
  v_nova := case when p_resultado <> 'nao_enviado' then p_resultado when v.tentativas >= 20 then 'recusado' else 'a_enviar' end;
  update privado.devolucao_estornos_asaas f
  set situacao = v_nova, ultima_falha = v_motivo, reservado_ate = null, atualizado_em = now(),
      enviado_em = case when p_resultado = 'enviado' then coalesce(f.enviado_em, now()) else f.enviado_em end,
      -- Depois de um envio (aceito ou sem resposta), a conferência vem logo, sem esperar a vez da anterior.
      conferido_em = case when p_resultado in ('enviado', 'incerto') then null else f.conferido_em end
  where f.devolucao_id = v.devolucao_id;
  if v_nova = 'incerto' then
    update public.loja_pagamentos pg set divergencia = privado.devolucao_estorno_sem_resposta(), atualizado_em = now()
    where pg.id = v.pagamento_id;
  end if;
  return v_nova;
end;
$$;

-- O worker: os estornos a conferir na Asaas (reservados por 30 segundos): o enviado a cada minuto e o incerto a cada 10.
create or replace function public.devolucao_estornos_a_conferir(p_limite int default 20)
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
    select f.devolucao_id from privado.devolucao_estornos_asaas f
    where (f.reservado_ate is null or f.reservado_ate < now())
      and ((f.situacao = 'enviado' and (f.conferido_em is null or f.conferido_em < now() - interval '1 minute'))
        or (f.situacao = 'incerto' and (f.conferido_em is null or f.conferido_em < now() - interval '10 minutes')))
    order by f.conferido_em nulls first, f.devolucao_id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of f skip locked
  ), reservados as (
    update privado.devolucao_estornos_asaas f set reservado_ate = now() + interval '30 seconds'
    from escolhidos e where f.devolucao_id = e.devolucao_id
    returning f.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.devolucao_id, 'pagamento', pg.id_no_provedor, 'valor_centavos', r.valor_centavos,
      'situacao', r.situacao) order by r.devolucao_id), '[]'::jsonb)
  into lote
  from reservados r join public.loja_pagamentos pg on pg.id = r.pagamento_id;
  return lote;
end;
$$;

-- A consulta aplicada (a única que confirma o estorno; PAY-b). p_consulta é o pagamento da Asaas no formato comum do worker:
-- {"id_no_provedor", "valor_centavos", "situacao": pago | pendente | cancelado | estornado | desconhecida, "motivo",
-- "status", "estornado_centavos", "liquido_centavos"}. O banco confere de novo o pagamento e o valor. Estornado: o pagamento
-- fica estornado (o gatilho fecha a devolução e a fila). Estorno em andamento: espera. O enviado que a Asaas não mostra
-- estornado nem em andamento vira incerto (a conciliação confere).
create or replace function public.devolucao_estorno_conferido(p_devolucao uuid, p_consulta jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v privado.devolucao_estornos_asaas;
  v_pg public.loja_pagamentos;
  v_situacao text := p_consulta ->> 'situacao';
  v_motivo text := nullif(p_consulta ->> 'motivo', '');
  v_status text := nullif(p_consulta ->> 'status', '');
  v_valor bigint;
  v_estornado bigint;
  v_resultado text;
begin
  if p_consulta is null or jsonb_typeof(p_consulta) <> 'object'
     or coalesce(v_situacao, '') not in ('pago', 'pendente', 'cancelado', 'estornado', 'desconhecida')
     or coalesce(jsonb_typeof(p_consulta -> 'valor_centavos'), '') <> 'number'
     or coalesce(jsonb_typeof(p_consulta -> 'estornado_centavos'), '') <> 'number'
     or coalesce(p_consulta ->> 'id_no_provedor', '') !~ '^[A-Za-z0-9_-]{1,80}$'
     or (v_status is not null and v_status !~ '^[A-Z_]{1,40}$') then
    raise exception 'Consulta inválida' using errcode = '22023';
  end if;
  begin
    v_valor := (p_consulta ->> 'valor_centavos')::bigint;
    v_estornado := (p_consulta ->> 'estornado_centavos')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Consulta inválida' using errcode = '22023';
  end;
  if v_valor < 0 or v_estornado < 0 then
    raise exception 'Consulta inválida' using errcode = '22023';
  end if;
  select * into v from privado.devolucao_estornos_asaas f where f.devolucao_id = p_devolucao for update;
  if not found then
    raise exception 'Estorno da Asaas não encontrado' using errcode = 'P0002';
  end if;
  select * into v_pg from public.loja_pagamentos pg where pg.id = v.pagamento_id for update;
  if v_pg.id_no_provedor is distinct from p_consulta ->> 'id_no_provedor' then
    raise exception 'A consulta é de outro pagamento' using errcode = '22023';
  end if;
  if v_situacao = 'estornado' and v_valor = v_pg.valor_centavos then
    if v_pg.situacao = 'pago' then
      update public.loja_pagamentos pg
      set situacao = 'estornado', estornado_em = now(), atualizado_em = now(), conferido_em = now(),
          estornado_centavos = least(greatest(v_estornado, pg.estornado_centavos), pg.valor_centavos),
          situacao_no_provedor = coalesce(v_status, pg.situacao_no_provedor),
          divergencia = case when pg.divergencia = privado.devolucao_estorno_sem_resposta() then null else pg.divergencia end
      where pg.id = v_pg.id;
      v_resultado := 'estornado';
    elsif v_pg.situacao = 'estornado' then
      update privado.devolucao_estornos_asaas f set situacao = 'feito', concluido_em = coalesce(f.concluido_em, now()), reservado_ate = null,
        atualizado_em = now()
      where f.devolucao_id = v.devolucao_id and f.situacao <> 'feito';
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
    end if;
  elsif v_situacao = 'desconhecida' and v_motivo = 'estorno_em_andamento' then
    v_resultado := 'em_andamento';
  else
    v_resultado := 'sem_estorno';
    if v.situacao = 'enviado' then
      update privado.devolucao_estornos_asaas f
      set situacao = 'incerto', ultima_falha = 'a Asaas aceitou o estorno e não o mostra: confira no painel da Asaas', atualizado_em = now()
      where f.devolucao_id = v.devolucao_id;
      update public.loja_pagamentos pg set divergencia = privado.devolucao_estorno_sem_resposta(), atualizado_em = now()
      where pg.id = v_pg.id;
    end if;
  end if;
  update privado.devolucao_estornos_asaas f set conferido_em = now(), reservado_ate = null where f.devolucao_id = v.devolucao_id;
  return v_resultado;
end;
$$;

-- 11) O estorno feito (o pagamento estornado, por qualquer caminho) fecha a desistência aprovada, confirma o estorno
--     externo da devolução da venda e conclui a fila da Asaas.
create or replace function privado.devolucao_do_site_estornada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.loja_devolucoes;
begin
  for v in select d.* from public.loja_devolucoes d where d.pagamento_id = new.id and d.situacao = 'reembolso_aprovado' for update loop
    perform set_config('ora.motivo', 'Reembolso da desistência nº ' || v.numero || ' feito pelo provedor (' || new.provedor || ')', true);
    update public.loja_devolucoes d set situacao = 'reembolsada', reembolsada_em = now() where d.id = v.id;
    if v.venda_devolucao_id is not null then
      update public.estornos_externos e
      set situacao = 'confirmado', confirmado_por = v.aprovada_por, confirmado_em = now(), comprovante = privado.comprovante_do_estorno_do_site(new)
      where e.devolucao_id = v.venda_devolucao_id and e.meio = 'link_pagamento' and e.situacao = 'pendente';
    end if;
  end loop;
  update privado.devolucao_estornos_asaas f set situacao = 'feito', concluido_em = now(), reservado_ate = null, atualizado_em = now()
  where f.pagamento_id = new.id and f.situacao <> 'feito';
  update public.loja_pagamentos pg set divergencia = null
  where pg.id = new.id and pg.divergencia = privado.devolucao_estorno_sem_resposta();
  return null;
end;
$$;
revoke all on function privado.devolucao_do_site_estornada() from public, anon, authenticated;
create trigger loja_pagamentos_devolucao_do_site after update of situacao on public.loja_pagamentos
  for each row when (new.situacao = 'estornado' and old.situacao is distinct from 'estornado')
  execute function privado.devolucao_do_site_estornada();

-- 12) A desistência pedida antes da retirada: o pedido não se entrega mais. A venda dele (a do "Atender") não se conclui:
--     sem isso, o cliente levaria o aparelho e o reembolso sairia do mesmo jeito. A trava do pagamento pelo site, que a
--     conclusão (public.concluir_venda) e a desistência pegam, põe uma depois da outra: a venda concluída antes leva a
--     desistência à conferência da unidade. Depois do estorno, a venda aberta se cancela no PDV (o OR048 deixa de valer).
create or replace function privado.venda_sem_desistencia_do_site()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_numero bigint;
begin
  select d.numero into v_numero
  from public.loja_pedidos p join public.loja_devolucoes d on d.pedido_id = p.id
  where p.venda_id = new.id and d.situacao <> 'recusada' and d.venda_id is null
  order by d.numero limit 1;
  if v_numero is not null then
    raise exception 'O cliente desistiu deste pedido pelo site (desistência nº %): a venda não se conclui', v_numero using errcode = 'OR075';
  end if;
  return new;
end;
$$;
revoke all on function privado.venda_sem_desistencia_do_site() from public, anon, authenticated;
create trigger vendas_sem_desistencia_do_site before update of situacao on public.vendas
  for each row when (new.situacao = 'concluida' and old.situacao is distinct from 'concluida')
  execute function privado.venda_sem_desistencia_do_site();

-- 13) Os acessos. As funções novas nascem sem acesso; o visitante (sem login) consulta e desiste com o código e o
--     WhatsApp do pedido; a equipe, o gerente e o Dono pelas funções da loja (cada uma confere a loja do turno e a
--     permissão); o worker (a chave secreta do servidor), a fila da Asaas.
revoke all on function public.loja_arrependimento_consultar(uuid, text, text), public.loja_arrependimento_pedir(uuid, text, text),
  public.loja_devolucoes_da_loja(), public.loja_devolucao_conferir(uuid, uuid, text, text), public.loja_devolucao_recusar(uuid, text),
  public.loja_devolucao_aprovar(uuid), public.loja_devolucao_estorno_de_novo(uuid, text), public.devolucao_estornos_a_enviar(int),
  public.devolucao_estorno_enviando(uuid), public.devolucao_estorno_resultado(uuid, text, text), public.devolucao_estornos_a_conferir(int),
  public.devolucao_estorno_conferido(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.loja_arrependimento_consultar(uuid, text, text), public.loja_arrependimento_pedir(uuid, text, text)
  to anon, authenticated;
grant execute on function public.loja_devolucoes_da_loja(), public.loja_devolucao_conferir(uuid, uuid, text, text),
  public.loja_devolucao_recusar(uuid, text), public.loja_devolucao_aprovar(uuid), public.loja_devolucao_estorno_de_novo(uuid, text)
  to authenticated;
grant execute on function public.devolucao_estornos_a_enviar(int), public.devolucao_estorno_enviando(uuid),
  public.devolucao_estorno_resultado(uuid, text, text), public.devolucao_estornos_a_conferir(int), public.devolucao_estorno_conferido(uuid, jsonb)
  to service_role;
