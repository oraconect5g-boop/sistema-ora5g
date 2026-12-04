-- =============================================================================
-- PicPay, cobrança online (03/12/2026; ORA-PAY-014, ORA-ONLINE-002, ORA-PAY-003, a parte do provedor do ORA-PAY-008 e o
-- recebido pelo site por provedor no ORA-REPORT-005): a PicPay como outra forma de pagar o pedido do site, pelo Pix da API
-- de e-commerce dela (o QR Code e o copia e cola na própria página do pedido), ao lado da Asaas e sem misturar as duas. A
-- maquininha da PicPay no balcão continua manual, como está (a documentação da API não tem o QR de balcão).
--
--   * privado.picpay_configuracao: o ambiente, se a PicPay respondeu ao worker nos últimos 5 minutos (a "ligada"), o prazo
--     do pedido pago e a validade máxima do QR;
--   * public.loja_pagamentos aceita a PicPay: é o mesmo pagamento de um pedido (o balcão já o reconhece como "pago pelo
--     site"), com o copia e cola e a validade do QR, e o estorno pedido pelo Dono (a situação, quem, quando e o motivo);
--   * privado.picpay_avisos: a fila dos avisos (webhook) da PicPay, só com o que o worker usa;
--   * o visitante: public.loja_picpay_disponivel e public.loja_pagamento_pedir_picpay; a visão do pedido
--     (privado.pagamento_do_pedido_em_json, refeita) ganha o provedor, se a PicPay está ligada e o QR dela;
--   * o site: public.picpay_aviso_receber (o token que a PicPay manda no cabeçalho Authorization; o banco confere a
--     impressão digital);
--   * o worker (só a chave secreta do servidor): ligar e a situação de cada rodada, as cobranças a criar, a registrar e a
--     falha, as cobranças a conferir e a consulta aplicada (a única que confirma), as a cancelar e os estornos a fazer;
--   * o Dono: public.picpay_estorno_pedir (o estorno, e a nova tentativa do estorno sem resposta ou recusado: só ele);
--   * o financeiro: public.pagamentos_do_site_por_provedor (o recebido pelo site, cada provedor à parte);
--   * a Asaas não pega a PicPay: public.pagamentos_a_criar e public.pagamentos_a_desativar (refeitas a partir do texto de
--     20261124155208_pagamento_pelo_site, o único) só escolhem os pagamentos da Asaas.
-- O aviso nunca confirma (PAY-b): o worker pergunta à PicPay pela cobrança e o banco confere a cobrança, o id, o valor e a
-- passagem da situação. O incerto (o estorno sem resposta, a situação que não se conhece, o valor que não fecha) vira
-- divergência, para a conciliação; ninguém reenvia o estorno sozinho, e a nova tentativa é só do Dono. Desligada até as
-- chaves da PicPay no servidor e o worker dela agendado. Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- 1) A configuração da PicPay (uma linha).
create table privado.picpay_configuracao (
  id boolean primary key default true check (id),
  ambiente text check (ambiente is null or ambiente in ('sandbox', 'producao')),
  pronta boolean not null default false,
  conferida_em timestamptz,
  motivo text check (motivo is null or length(motivo) between 1 and 120),
  guardar_pago_por interval not null default interval '7 days' check (guardar_pago_por between interval '1 day' and interval '30 days'),
  validade_maxima_do_qr interval not null default interval '24 hours'
    check (validade_maxima_do_qr between interval '5 minutes' and interval '24 hours'),
  constraint picpay_pronta_coerente check (not pronta or (ambiente is not null and conferida_em is not null))
);
alter table privado.picpay_configuracao enable row level security;
comment on table privado.picpay_configuracao is
  'PicPay (03/12): o ambiente, se a PicPay respondeu ao worker (ligada só com a resposta dos últimos 5 minutos), por quanto tempo o pedido pago fica guardado e a validade máxima do QR. Acesso só pelas funções da PicPay (RLS ligado, sem política).';
revoke all on privado.picpay_configuracao from public, anon, authenticated;
insert into privado.picpay_configuracao (id) values (true);

-- 2) O pagamento do pedido do site aceita a PicPay. Na PicPay, a cobrança (o merchantChargeId) é o id do pagamento: o
--    link_id fica com ele quando a cobrança existe, sem link_url (o QR é desenhado na página do pedido).
alter table public.loja_pagamentos drop constraint loja_pagamentos_provedor_check;
alter table public.loja_pagamentos add constraint loja_pagamentos_provedor_check check (provedor in ('asaas', 'picpay'));
alter table public.loja_pagamentos drop constraint loja_pagamento_link_coerente;
alter table public.loja_pagamentos add constraint loja_pagamento_link_coerente
  check (case when provedor = 'asaas' then (link_id is null) = (link_url is null) else link_url is null end);
alter table public.loja_pagamentos
  add column pix_copia_e_cola text check (pix_copia_e_cola is null or (length(pix_copia_e_cola) between 20 and 600 and pix_copia_e_cola ~ '^[ -~]+$')),
  add column pix_expira_em timestamptz,
  add column estorno_situacao text check (estorno_situacao is null or estorno_situacao in ('pedido', 'enviando', 'incerto', 'recusado')),
  add column estorno_pedido_em timestamptz,
  add column estorno_pedido_por uuid references public.perfis_usuario (id),
  add column estorno_motivo text check (estorno_motivo is null or length(estorno_motivo) between 3 and 200),
  add constraint loja_pagamento_qr_da_picpay check (case when provedor = 'picpay'
    then (link_id is null) = (pix_copia_e_cola is null) and (pix_copia_e_cola is null) = (pix_expira_em is null)
    else pix_copia_e_cola is null and pix_expira_em is null end),
  add constraint loja_pagamento_cobranca_da_picpay check (provedor <> 'picpay' or link_id is null or link_id = id::text),
  add constraint loja_pagamento_estorno_da_picpay check (
    (estorno_pedido_em is null or provedor = 'picpay')
    and (estorno_situacao is null or (estorno_pedido_em is not null and estorno_pedido_por is not null and estorno_motivo is not null)));
create index loja_pagamentos_estorno_pedido_por on public.loja_pagamentos (estorno_pedido_por);
comment on table public.loja_pagamentos is
  'PAY-014a e PicPay (03/12): o pagamento pelo site de um pedido (a Asaas, pelo link de pagamento, ou a PicPay, pelo QR Code do Pix). Escrita só pelas funções do pagamento pelo site; quem vende na loja do pedido lê.';
comment on column public.loja_pagamentos.pix_copia_e_cola is 'PicPay: o Pix copia e cola da cobrança (qrCode); a página do pedido desenha o QR com ele.';
comment on column public.loja_pagamentos.pix_expira_em is 'PicPay: até quando o QR vale (o pedido vence junto; no máximo a validade da configuração).';
comment on column public.loja_pagamentos.estorno_situacao is
  'PicPay: o estorno pedido pelo Dono: pedido, enviando, incerto (sem resposta: a conciliação confere e só o Dono pede de novo) ou recusado. Nulo: nenhum em curso.';
comment on column public.loja_pagamentos.estorno_pedido_por is 'PicPay: o Dono que pediu o estorno (o último pedido).';
-- O pedido de estorno do Dono fica na auditoria (só ele muda estorno_pedido_em).
create trigger loja_pagamentos_auditar_estorno after update of estorno_pedido_em on public.loja_pagamentos
  for each row when (old.estorno_pedido_em is distinct from new.estorno_pedido_em) execute function privado.auditar_mudanca();

-- 3) Os avisos da PicPay: uma fila, só com a cobrança (o merchantChargeId) e a situação informada. O id é a impressão do
--    que chegou (a documentação não diz se o "id" do aviso é do evento ou da cobrança): o mesmo aviso repetido entra uma vez.
create table privado.picpay_avisos (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  cobranca text check (cobranca is null or cobranca ~ '^[A-Za-z0-9-]{1,80}$'),
  situacao_informada text check (situacao_informada is null or situacao_informada ~ '^[A-Za-z_]{1,40}$'),
  recebido_em timestamptz not null default now(),
  processado_em timestamptz,
  resultado text check (resultado is null or resultado ~ '^[a-z_]{3,40}$'),
  constraint picpay_aviso_processado_coerente check ((processado_em is null) = (resultado is null))
);
create index picpay_avisos_a_processar on privado.picpay_avisos (cobranca) where processado_em is null;
alter table privado.picpay_avisos enable row level security;
comment on table privado.picpay_avisos is
  'PicPay (03/12): os avisos (webhook) da PicPay, uma fila só com a cobrança e a situação informada. O aviso nunca confirma: o worker pergunta de novo à PicPay. Acesso só pelas funções da PicPay (RLS ligado, sem política).';
revoke all on privado.picpay_avisos from public, anon, authenticated;

-- 4) A PicPay está ligada? O worker falou com ela nos últimos 5 minutos (sem as chaves ou sem o worker, desliga sozinha).
create or replace function privado.picpay_ligada()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.pronta and c.conferida_em > now() - interval '5 minutes' from privado.picpay_configuracao c where c.id), false);
$$;
revoke all on function privado.picpay_ligada() from public, anon, authenticated;

-- 5) O que o visitante vê do pagamento do pedido (refeita a partir de 20261124155208_pagamento_pelo_site, o único texto):
--    mais o provedor, se a PicPay está ligada e o QR dela (o copia e cola e a validade, só enquanto vale).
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
    'pago_em', pg.pago_em,
    'provedor', pg.provedor,
    'picpay_disponivel', privado.picpay_ligada(),
    'pix', case when pg.provedor = 'picpay' and pg.situacao = 'aguardando' and pg.link_desativado_em is null and pg.pix_expira_em > now()
                then pg.pix_copia_e_cola end,
    'pix_expira_em', case when pg.provedor = 'picpay' and pg.situacao = 'aguardando' and pg.link_desativado_em is null and pg.pix_expira_em > now()
                then pg.pix_expira_em end)
  from (select 1) as x
  left join public.loja_pagamentos pg on pg.pedido_id = p_pedido.id;
$$;

-- 6) O visitante: a PicPay está ligada? (a tela do carrinho e a do pedido mostram a forma de pagar só assim)
create or replace function public.loja_picpay_disponivel()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select privado.picpay_ligada();
$$;

-- O visitante pede para pagar o pedido pela PicPay, com o código e o WhatsApp dele (como na consulta). Repetir não cria
-- outro pagamento: o do pedido é um só, de um provedor só. O QR vale até o pedido vencer: com menos de 5 minutos, OR050.
create or replace function public.loja_pagamento_pedir_picpay(p_organizacao uuid, p_codigo text, p_whatsapp text)
returns jsonb
language plpgsql
volatile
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
  where p.organizacao_id = p_organizacao and p.codigo = upper(btrim(coalesce(p_codigo, ''))) and c.whatsapp = v_whatsapp
  for update of p;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.loja_pagamentos pg where pg.pedido_id = v_pedido.id) then
    return privado.pedido_do_site_em_json(v_pedido);
  end if;
  if not privado.picpay_ligada() then
    raise exception 'O pagamento pela PicPay ainda não está disponível' using errcode = 'OR049';
  end if;
  if v_pedido.situacao <> 'reservado' or v_pedido.expira_em <= now() + interval '5 minutes' or v_pedido.total_centavos <= 0 then
    raise exception 'Este pedido não pode mais ser pago pelo site (vencido, cancelado ou atendido)' using errcode = 'OR050';
  end if;
  insert into public.loja_pagamentos (organizacao_id, unidade_id, pedido_id, valor_centavos, provedor)
  values (v_pedido.organizacao_id, v_pedido.unidade_id, v_pedido.id, v_pedido.total_centavos, 'picpay');
  return privado.pedido_do_site_em_json(v_pedido);
end;
$$;

-- 7) O aviso da PicPay, repassado pelo site: o token que a PicPay manda no cabeçalho Authorization (o do painel, "URL de
--    notificação") e os campos que o worker usa. O banco confere o token pela impressão digital e guarda o aviso uma vez só.
--    p_aviso: {"id", "tipo", "data", "cobranca" (data.merchantChargeId), "situacao" (data.status)}, cada um texto ou nulo.
--    Devolve "guardado" ou "repetido".
create or replace function public.picpay_aviso_receber(p_token text, p_aviso jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  if not privado.segredo_confere('picpay_aviso', p_token) then
    raise exception 'Token do aviso não confere' using errcode = '42501';
  end if;
  if p_aviso is null or jsonb_typeof(p_aviso) <> 'object'
     or coalesce(jsonb_typeof(p_aviso -> 'id'), 'null') not in ('string', 'null') or length(coalesce(p_aviso ->> 'id', '')) > 100
     or coalesce(jsonb_typeof(p_aviso -> 'tipo'), 'null') not in ('string', 'null') or length(coalesce(p_aviso ->> 'tipo', '')) > 60
     or coalesce(jsonb_typeof(p_aviso -> 'data'), 'null') not in ('string', 'null') or length(coalesce(p_aviso ->> 'data', '')) > 60
     or coalesce(jsonb_typeof(p_aviso -> 'cobranca'), 'null') not in ('string', 'null')
     or coalesce(jsonb_typeof(p_aviso -> 'situacao'), 'null') not in ('string', 'null') then
    raise exception 'Aviso inválido' using errcode = '22023';
  end if;
  v_id := encode(sha256(convert_to(
    jsonb_build_array(p_aviso -> 'id', p_aviso -> 'tipo', p_aviso -> 'data', p_aviso -> 'cobranca', p_aviso -> 'situacao')::text, 'UTF8')), 'hex');
  begin
    insert into privado.picpay_avisos (id, cobranca, situacao_informada) values (v_id, p_aviso ->> 'cobranca', p_aviso ->> 'situacao')
    on conflict (id) do nothing;
  exception when check_violation then
    raise exception 'Aviso inválido' using errcode = '22023';
  end;
  return case when found then 'guardado' else 'repetido' end;
end;
$$;

-- 8) O worker: ligar, com o ambiente e a impressão digital (SHA-256, em hexadecimal) do token do aviso (o token fica só no
--    servidor), e a situação de cada rodada (a PicPay respondeu? sem resposta por 5 minutos, desliga).
create or replace function public.picpay_ligar(p_ambiente text, p_impressao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(p_ambiente, '') not in ('sandbox', 'producao') or coalesce(p_impressao, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Dados para ligar a PicPay inválidos' using errcode = '22023';
  end if;
  insert into privado.segredos_de_rotina (nome, impressao) values ('picpay_aviso', decode(p_impressao, 'hex'))
  on conflict (nome) do update set impressao = excluded.impressao, definido_em = now()
  where privado.segredos_de_rotina.impressao is distinct from excluded.impressao;
  update privado.picpay_configuracao c set ambiente = p_ambiente, pronta = true, conferida_em = now(), motivo = null where c.id;
  return true;
end;
$$;

create or replace function public.picpay_situacao(p_pronta boolean, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := nullif(left(btrim(coalesce(p_motivo, '')), 120), '');
begin
  if p_pronta is null or (not p_pronta and v_motivo is null) then
    raise exception 'Diga se a PicPay respondeu e, se não, o motivo' using errcode = '22023';
  end if;
  update privado.picpay_configuracao c
  set pronta = p_pronta and c.ambiente is not null, conferida_em = case when p_pronta then now() else c.conferida_em end,
      motivo = case when p_pronta then null else v_motivo end
  where c.id;
  return found;
end;
$$;

-- 9) O worker: as cobranças a criar (reservadas por 2 minutos; até 10 tentativas). A cobrança é o id do pagamento (o
--    merchantChargeId, nosso, o mesmo em toda tentativa) e o QR vale o que falta para o pedido vencer, no máximo a
--    validade da configuração.
create or replace function public.picpay_a_criar(p_limite int default 10)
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
    where pg.provedor = 'picpay' and pg.situacao = 'criando' and (pg.reservado_ate is null or pg.reservado_ate < now()) and pg.tentativas < 10
      and p.situacao = 'reservado' and p.expira_em > now() + interval '1 minute'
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
      'id', r.id, 'cobranca', r.id::text, 'valor_centavos', r.valor_centavos, 'tentativa', r.tentativas, 'codigo', p.codigo,
      'validade_segundos', greatest(60, floor(extract(epoch from least(p.expira_em - now(),
        (select c.validade_maxima_do_qr from privado.picpay_configuracao c where c.id)))))::int)
    order by r.criado_em, r.id), '[]'::jsonb)
  into lote
  from reservados r join public.loja_pedidos p on p.id = r.pedido_id;
  return lote;
end;
$$;

-- A cobrança criada (ou achada de novo pela consulta, depois de um resultado desconhecido): o pagamento passa a aguardar,
-- com o id da cobrança na PicPay, o copia e cola e a validade (a do pedido, no máximo a da configuração).
create or replace function public.picpay_cobranca_registrar(p_pagamento uuid, p_id_no_provedor text, p_copia_e_cola text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(p_id_no_provedor, '') !~ '^[A-Za-z0-9_-]{1,80}$' or coalesce(length(p_copia_e_cola), 0) not between 20 and 600
     or p_copia_e_cola !~ '^[ -~]+$' then
    raise exception 'Cobrança inválida' using errcode = '22023';
  end if;
  update public.loja_pagamentos pg
  set situacao = 'aguardando', link_id = pg.id::text, id_no_provedor = p_id_no_provedor, pix_copia_e_cola = p_copia_e_cola,
      pix_expira_em = least(p.expira_em, now() + (select c.validade_maxima_do_qr from privado.picpay_configuracao c where c.id)),
      reservado_ate = null, ultima_falha = null, atualizado_em = now()
  from public.loja_pedidos p
  where pg.id = p_pagamento and p.id = pg.pedido_id and pg.provedor = 'picpay' and pg.situacao = 'criando';
  if found then
    return 'registrado';
  end if;
  if exists (select 1 from public.loja_pagamentos pg where pg.id = p_pagamento and pg.provedor = 'picpay' and pg.id_no_provedor = p_id_no_provedor) then
    return 'repetido';
  end if;
  raise exception 'Este pagamento não espera uma cobrança da PicPay' using errcode = 'P0002';
end;
$$;

-- A criação que falhou: volta para a fila (com o motivo curto), ou para de vez (a recusa da PicPay ou 10 tentativas).
create or replace function public.picpay_criacao_falhou(p_pagamento uuid, p_motivo text, p_definitiva boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 120);
begin
  if v_motivo = '' then
    raise exception 'O motivo da falha é obrigatório' using errcode = '22023';
  end if;
  update public.loja_pagamentos pg
  set ultima_falha = v_motivo, reservado_ate = null, atualizado_em = now(),
      situacao = case when coalesce(p_definitiva, false) or pg.tentativas >= 10 then 'falhou' else pg.situacao end
  where pg.id = p_pagamento and pg.provedor = 'picpay' and pg.situacao = 'criando';
  if not found then
    raise exception 'Este pagamento não está sendo criado na PicPay' using errcode = 'P0002';
  end if;
  return (select pg.situacao from public.loja_pagamentos pg where pg.id = p_pagamento);
end;
$$;

-- 10) O worker: as cobranças a conferir na PicPay (reservadas por 30 segundos): as que têm aviso na fila, as que esperam o
--     pagamento (a cada minuto, sem depender do aviso, até um dia depois de o QR vencer), as pagas há até 30 dias (a cada 6
--     horas: o estorno ou a contestação feitos no painel) e o estorno incerto (a cada 10 minutos). Antes, conclui os avisos
--     de cobrança que não é um pagamento da PicPay daqui; o aviso de um pagamento daqui sem cobrança registrada e que não
--     está mais sendo criado (a falha definitiva, o cancelado sem cobrança) vira divergência, para a loja conferir.
create or replace function public.picpay_a_conferir(p_limite int default 20)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  update public.loja_pagamentos pg
  set divergencia = 'aviso da PicPay de uma cobrança que o sistema não registrou: confira no painel da PicPay', atualizado_em = now()
  where pg.provedor = 'picpay' and pg.link_id is null and pg.situacao <> 'criando'
    and exists (select 1 from privado.picpay_avisos a where a.processado_em is null and a.cobranca = pg.id::text);
  update privado.picpay_avisos a
  set processado_em = now(), resultado = case when a.cobranca is null then 'sem_cobranca' else 'cobranca_desconhecida' end
  where a.processado_em is null
    and not exists (select 1 from public.loja_pagamentos pg where pg.provedor = 'picpay' and pg.id::text = a.cobranca
                      and (pg.link_id is not null or pg.situacao = 'criando'));
  with escolhidos as (
    select pg.id from public.loja_pagamentos pg
    where pg.provedor = 'picpay' and pg.link_id is not null and (pg.reservado_ate is null or pg.reservado_ate < now())
      and (exists (select 1 from privado.picpay_avisos a where a.cobranca = pg.link_id and a.processado_em is null)
        or (pg.situacao = 'aguardando' and pg.pix_expira_em > now() - interval '1 day'
            and (pg.conferido_em is null or pg.conferido_em < now() - interval '1 minute'))
        or (pg.situacao = 'pago' and pg.pago_em > now() - interval '30 days' and (pg.conferido_em is null or pg.conferido_em < now() - interval '6 hours'))
        or (pg.estorno_situacao = 'incerto' and (pg.conferido_em is null or pg.conferido_em < now() - interval '10 minutes')))
    order by pg.conferido_em nulls first, pg.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of pg skip locked
  ), reservados as (
    update public.loja_pagamentos pg set reservado_ate = now() + interval '30 seconds'
    from escolhidos e where pg.id = e.id
    returning pg.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'cobranca', r.link_id, 'valor_centavos', r.valor_centavos, 'situacao', r.situacao)
    order by r.id), '[]'::jsonb)
  into lote from reservados r;
  return lote;
end;
$$;

-- A consulta aplicada (a única que confirma; PAY-b). p_consulta é o que a PicPay respondeu sobre a cobrança deste pagamento
-- (a consulta, ou a resposta do cancelamento e do estorno), no formato comum: {"cobranca" (merchantChargeId), "id_no_provedor"
-- (id), "valor_centavos" (originalAmount), "estornado_centavos" (refundedAmount), "situacao": pago | pendente | cancelado |
-- estornado | desconhecida, "motivo" (o da desconhecida), "status" (chargeStatus)}. O banco confere de novo a cobrança, o id
-- registrado, o valor e a passagem da situação. O pago estende o pedido, as reservas do site e as de estoque (o que a
-- configuração diz). O que não fecha vira divergência, sem mudar a situação. Conclui os avisos da cobrança com o resultado.
create or replace function public.picpay_consulta_aplicar(p_pagamento uuid, p_consulta jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pg public.loja_pagamentos;
  v_situacao text := p_consulta ->> 'situacao';
  v_motivo text := nullif(p_consulta ->> 'motivo', '');
  v_status text := nullif(p_consulta ->> 'status', '');
  v_id text := p_consulta ->> 'id_no_provedor';
  v_valor bigint;
  v_estornado bigint;
  v_ate timestamptz;
  v_fora boolean;
  v_resultado text;
  v_divergencia text;
begin
  if p_consulta is null or jsonb_typeof(p_consulta) <> 'object'
     or coalesce(v_situacao, '') not in ('pago', 'pendente', 'cancelado', 'estornado', 'desconhecida')
     or coalesce(jsonb_typeof(p_consulta -> 'valor_centavos'), '') <> 'number' or coalesce(jsonb_typeof(p_consulta -> 'estornado_centavos'), '') <> 'number'
     or coalesce(v_id, '') !~ '^[A-Za-z0-9_-]{1,80}$' or coalesce(p_consulta ->> 'cobranca', '') !~ '^[A-Za-z0-9-]{6,36}$'
     or (v_motivo is not null and v_motivo not in ('estorno_parcial', 'contestacao', 'recusada', 'erro'))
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
  select * into v_pg from public.loja_pagamentos pg where pg.id = p_pagamento and pg.provedor = 'picpay' for update;
  if not found then
    raise exception 'Pagamento da PicPay não encontrado' using errcode = 'P0002';
  end if;
  if v_pg.link_id is null or v_pg.link_id <> p_consulta ->> 'cobranca' then
    raise exception 'A consulta é de outra cobrança' using errcode = '22023';
  end if;
  if v_pg.id_no_provedor is distinct from v_id then
    v_resultado := 'divergencia';
    v_divergencia := 'a PicPay respondeu outra cobrança: confira no painel da PicPay';
  elsif v_situacao = 'desconhecida' then
    v_resultado := 'situacao_desconhecida';
    v_divergencia := case v_motivo
      when 'estorno_parcial' then 'estorno parcial na PicPay: confira o valor devolvido e o pedido'
      when 'contestacao' then 'contestação (chargeback) na PicPay: não entregue nem cancele sem conferir'
      when 'recusada' then 'a PicPay recusou a cobrança: confira no painel da PicPay'
      when 'erro' then 'a PicPay deu erro na cobrança: confira no painel da PicPay'
      else 'a PicPay respondeu uma situação que o sistema não conhece' end;
  elsif v_valor <> v_pg.valor_centavos then
    v_resultado := 'divergencia';
    v_divergencia := 'o valor da cobrança na PicPay é outro';
  elsif v_situacao = 'pago' then
    if v_pg.situacao = 'aguardando' then
      -- O dinheiro veio: o pagamento fica pago de qualquer jeito. O pedido só se estende se ainda estava valendo (reservado,
      -- dentro do prazo e com todas as reservas ativas); senão, o pago vira divergência para a loja resolver.
      select (p.situacao <> 'reservado' or p.expira_em <= now() or exists (
                select 1 from public.loja_reservas r join public.estoque_reservas er on er.id = r.estoque_reserva_id
                where r.pedido_id = p.id and (r.situacao <> 'ativa' or er.situacao <> 'ativa')))
      into v_fora from public.loja_pedidos p where p.id = v_pg.pedido_id;
      update public.loja_pagamentos pg set situacao = 'pago', pago_em = now(), atualizado_em = now() where pg.id = v_pg.id;
      if v_fora then
        v_divergencia := 'pago depois de o pedido vencer ou ser cancelado';
      else
        -- O pedido pago fica guardado para a retirada: o pedido, as reservas do site e as de estoque dele.
        v_ate := now() + (select c.guardar_pago_por from privado.picpay_configuracao c where c.id);
        update public.loja_pedidos p set expira_em = greatest(p.expira_em, v_ate) where p.id = v_pg.pedido_id;
        update public.estoque_reservas er set expira_em = greatest(er.expira_em, v_ate)
        from public.loja_reservas r
        where r.pedido_id = v_pg.pedido_id and r.situacao = 'ativa' and er.id = r.estoque_reserva_id and er.situacao = 'ativa';
        update public.loja_reservas r set expira_em = greatest(r.expira_em, v_ate)
        where r.pedido_id = v_pg.pedido_id and r.situacao = 'ativa';
      end if;
      v_resultado := 'confirmado';
    elsif v_pg.situacao = 'pago' then
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
      v_divergencia := case v_pg.situacao when 'estornado' then 'a PicPay diz pago um pagamento já estornado: confira no painel da PicPay'
        else 'pago depois de o pagamento ser cancelado' end;
    end if;
  elsif v_situacao = 'estornado' then
    if v_pg.situacao = 'pago' then
      -- O estorno sem resposta que a PicPay agora confirma deixa de ser divergência (a conciliação era esta consulta).
      update public.loja_pagamentos pg set situacao = 'estornado', estornado_em = now(), estorno_situacao = null, atualizado_em = now(),
        divergencia = case when pg.divergencia = 'estorno sem resposta da PicPay: confira no painel antes de pedir de novo' then null
                           else pg.divergencia end
      where pg.id = v_pg.id;
      v_resultado := 'estorno_registrado';
    elsif v_pg.situacao = 'estornado' then
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
      v_divergencia := 'estorno sem pagamento';
    end if;
  elsif v_situacao = 'cancelado' then
    if v_pg.situacao = 'aguardando' then
      update public.loja_pagamentos pg set situacao = 'cancelado', link_desativado_em = coalesce(pg.link_desativado_em, now()), atualizado_em = now()
      where pg.id = v_pg.id;
      v_resultado := 'cancelado';
    elsif v_pg.situacao = 'cancelado' then
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
      v_divergencia := 'a PicPay diz cancelada uma cobrança paga: confira no painel da PicPay';
    end if;
  else
    v_resultado := 'pendente';
  end if;
  -- A conciliação do pagamento (o que a PicPay disse agora): o estornado, a situação na PicPay e a hora. A PicPay não informa
  -- a taxa na consulta: o líquido fica sem valor.
  update public.loja_pagamentos pg
  set divergencia = coalesce(v_divergencia, pg.divergencia),
      estornado_centavos = case when v_estornado <= pg.valor_centavos then v_estornado else pg.estornado_centavos end,
      situacao_no_provedor = coalesce(v_status, pg.situacao_no_provedor), conferido_em = now(), reservado_ate = null
  where pg.id = v_pg.id;
  update privado.picpay_avisos a set processado_em = now(), resultado = v_resultado where a.cobranca = v_pg.link_id and a.processado_em is null;
  return v_resultado;
end;
$$;

-- 11) O worker: as cobranças a cancelar na PicPay (o pedido cancelado, atendido ou vencido sem pagamento), reservadas por 3
--     minutos: a documentação manda esperar 3 minutos antes de tentar de novo o cancelamento que falhou. O worker consulta
--     antes de cancelar (o mesmo pedido, na cobrança paga, é um estorno). O pagamento que ainda não tinha cobrança é
--     cancelado aqui mesmo.
create or replace function public.picpay_a_cancelar(p_limite int default 20)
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
  where p.id = pg.pedido_id and pg.provedor = 'picpay' and pg.situacao in ('criando', 'falhou') and pg.link_id is null
    and (p.situacao <> 'reservado' or p.expira_em <= now());
  with escolhidos as (
    select pg.id from public.loja_pagamentos pg
    join public.loja_pedidos p on p.id = pg.pedido_id
    where pg.provedor = 'picpay' and pg.situacao = 'aguardando' and pg.link_desativado_em is null
      and (p.situacao <> 'reservado' or p.expira_em <= now()) and pg.pix_expira_em > now() - interval '1 day'
      and (pg.reservado_ate is null or pg.reservado_ate < now())
    order by pg.atualizado_em, pg.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of pg skip locked
  ), reservados as (
    update public.loja_pagamentos pg set reservado_ate = now() + interval '3 minutes'
    from escolhidos e where pg.id = e.id
    returning pg.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'cobranca', r.link_id, 'valor_centavos', r.valor_centavos) order by r.id), '[]'::jsonb)
  into lote from reservados r;
  return lote;
end;
$$;

-- O cancelamento que não deu certo: fica reservado por 3 minutos (a regra da documentação), com o motivo. Depois de o QR
-- vencer, vira divergência (a loja confere no painel da PicPay).
create or replace function public.picpay_cancelamento_falhou(p_pagamento uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 120);
begin
  if v_motivo = '' then
    raise exception 'O motivo da falha é obrigatório' using errcode = '22023';
  end if;
  update public.loja_pagamentos pg
  set ultima_falha = v_motivo, reservado_ate = now() + interval '3 minutes',
      divergencia = case when pg.pix_expira_em < now() then 'não deu para cancelar a cobrança na PicPay: confira no painel da PicPay'
                         else pg.divergencia end
  where pg.id = p_pagamento and pg.provedor = 'picpay' and pg.situacao = 'aguardando';
  if not found then
    raise exception 'Este pagamento não espera o cancelamento na PicPay' using errcode = 'P0002';
  end if;
  return 'aguardando';
end;
$$;

-- 12) O Dono pede o estorno do pedido pago pela PicPay (o dinheiro volta ao cliente pela PicPay). É também a nova tentativa
--     do estorno que ficou sem resposta (incerto) ou que a PicPay recusou: só o Dono, com a senha digitada há pouco (OR033)
--     e o motivo. O worker consulta a cobrança antes de enviar: o estorno que já aconteceu não sai de novo.
create or replace function public.picpay_estorno_pedir(p_pagamento uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pg public.loja_pagamentos;
  v_motivo text;
begin
  perform privado.exigir_autenticacao_recente();
  select * into v_pg from public.loja_pagamentos pg where pg.id = p_pagamento for update;
  if not found or not privado.dono_da_organizacao(v_pg.organizacao_id) then
    raise exception 'Só o Dono pede o estorno pela PicPay' using errcode = '42501';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if length(v_motivo) > 200 then
    raise exception 'O motivo tem até 200 letras' using errcode = '22023';
  end if;
  if v_pg.provedor <> 'picpay' then
    raise exception 'Este pagamento não é da PicPay: o estorno é pelo painel da Asaas' using errcode = '22023';
  end if;
  if v_pg.situacao <> 'pago' then
    raise exception 'Só o pagamento pago pela PicPay se estorna' using errcode = '22023';
  end if;
  if v_pg.estorno_situacao in ('pedido', 'enviando') then
    return 'ja_pedido';
  end if;
  perform set_config('ora.motivo', 'Estorno pela PicPay pedido pelo Dono: ' || v_motivo, true);
  update public.loja_pagamentos pg
  set estorno_situacao = 'pedido', estorno_pedido_em = now(), estorno_pedido_por = (select auth.uid()), estorno_motivo = v_motivo,
      ultima_falha = null, atualizado_em = now()
  where pg.id = v_pg.id;
  return case when v_pg.estorno_situacao is null then 'pedido' else 'pedido_de_novo' end;
end;
$$;

-- 13) O worker: os estornos a fazer (reservados por 2 minutos). Antes, o que ficou "enviando" além da reserva (o worker caiu
--     no meio do envio) vira incerto: não se sabe se a PicPay recebeu. Ninguém reenvia sozinho.
create or replace function public.picpay_estornos_a_fazer(p_limite int default 10)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  update public.loja_pagamentos pg
  set estorno_situacao = 'incerto', reservado_ate = null, atualizado_em = now(),
      divergencia = 'estorno sem resposta da PicPay: confira no painel antes de pedir de novo'
  where pg.provedor = 'picpay' and pg.estorno_situacao = 'enviando' and (pg.reservado_ate is null or pg.reservado_ate < now());
  with escolhidos as (
    select pg.id from public.loja_pagamentos pg
    where pg.provedor = 'picpay' and pg.estorno_situacao = 'pedido' and pg.situacao = 'pago'
      and (pg.reservado_ate is null or pg.reservado_ate < now())
    order by pg.estorno_pedido_em, pg.id
    limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update of pg skip locked
  ), reservados as (
    update public.loja_pagamentos pg set reservado_ate = now() + interval '2 minutes'
    from escolhidos e where pg.id = e.id
    returning pg.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'cobranca', r.link_id, 'valor_centavos', r.valor_centavos) order by r.id), '[]'::jsonb)
  into lote from reservados r;
  return lote;
end;
$$;

-- O estorno vai sair: só o pedido passa a "enviando", uma vez (a reserva de 5 minutos segura a conferência enquanto isso).
-- Devolve se pode enviar.
create or replace function public.picpay_estorno_enviando(p_pagamento uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.loja_pagamentos pg set estorno_situacao = 'enviando', reservado_ate = now() + interval '5 minutes', atualizado_em = now()
  where pg.id = p_pagamento and pg.provedor = 'picpay' and pg.estorno_situacao = 'pedido' and pg.situacao = 'pago';
  return found;
end;
$$;

-- O estorno que não terminou em estornado: "nao_enviado" (nada saiu: volta a pedido), "recusado" (a PicPay recusou, ou a
-- consulta antes de enviar não mostrou o pagamento pago e inteiro: o Dono vê o motivo e pode pedir de novo) ou "incerto"
-- (sem resposta depois do envio: vira divergência, a conciliação confere e só o Dono pede de novo).
create or replace function public.picpay_estorno_resultado(p_pagamento uuid, p_resultado text, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 120);
begin
  if coalesce(p_resultado, '') not in ('nao_enviado', 'recusado', 'incerto') or v_motivo = '' then
    raise exception 'Resultado do estorno inválido' using errcode = '22023';
  end if;
  update public.loja_pagamentos pg
  set estorno_situacao = case p_resultado when 'nao_enviado' then 'pedido' else p_resultado end,
      ultima_falha = v_motivo, reservado_ate = null, atualizado_em = now(),
      divergencia = case when p_resultado = 'incerto' then 'estorno sem resposta da PicPay: confira no painel antes de pedir de novo'
                         else pg.divergencia end
  where pg.id = p_pagamento and pg.provedor = 'picpay'
    and (pg.estorno_situacao = 'enviando' or (p_resultado = 'recusado' and pg.estorno_situacao = 'pedido'));
  if not found then
    raise exception 'Este pagamento não tem estorno em curso na PicPay' using errcode = 'P0002';
  end if;
  return case p_resultado when 'nao_enviado' then 'pedido' else p_resultado end;
end;
$$;

-- 14) O financeiro: o recebido pelo site no período, cada provedor à parte (a Asaas e a PicPay nunca se somam): os pagos e o
--     valor, o líquido que o provedor informou (a Asaas informa; a PicPay não), os estornados, os que esperam e os que estão
--     em conferência (a divergência ou o estorno incerto). Roda com as permissões de quem chama: o RLS de
--     public.loja_pagamentos decide as lojas.
create or replace function public.pagamentos_do_site_por_provedor(p_inicio timestamptz, p_fim timestamptz, p_unidade uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_inicio is null or p_fim is null or p_fim <= p_inicio or p_fim - p_inicio > interval '400 days' then
    raise exception 'Período inválido' using errcode = '22023';
  end if;
  return (
    with daqui as (
      select pg.* from public.loja_pagamentos pg where p_unidade is null or pg.unidade_id = p_unidade
    ), por_provedor as (
      select x.provedor,
        count(*) filter (where x.pago_em >= p_inicio and x.pago_em < p_fim) as pagos,
        coalesce(sum(x.valor_centavos) filter (where x.pago_em >= p_inicio and x.pago_em < p_fim), 0) as recebido,
        count(*) filter (where x.pago_em >= p_inicio and x.pago_em < p_fim and x.valor_liquido_centavos is not null) as com_liquido,
        coalesce(sum(x.valor_liquido_centavos) filter (where x.pago_em >= p_inicio and x.pago_em < p_fim), 0) as liquido,
        count(*) filter (where x.estornado_em >= p_inicio and x.estornado_em < p_fim) as estornados,
        coalesce(sum(x.valor_centavos) filter (where x.estornado_em >= p_inicio and x.estornado_em < p_fim), 0) as estornado,
        count(*) filter (where x.situacao = 'aguardando') as aguardando,
        count(*) filter (where x.divergencia is not null or x.estorno_situacao in ('incerto', 'enviando')) as em_conferencia,
        max(x.conferido_em) as conferido_em
      from daqui x
      group by x.provedor
    )
    select jsonb_build_object('unidade', p_unidade,
      'provedores', coalesce((select jsonb_agg(to_jsonb(r) order by r.provedor) from por_provedor r), '[]'::jsonb))
  );
end;
$$;

-- 15) A Asaas não pega a PicPay: os pagamentos a criar e os links a desativar (refeitas a partir de
--     20261124155208_pagamento_pelo_site, o único texto) só escolhem os da Asaas.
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
    where pg.provedor = 'asaas' and pg.situacao = 'criando' and (pg.reservado_ate is null or pg.reservado_ate < now()) and pg.tentativas < 10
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
  where p.id = pg.pedido_id and pg.provedor = 'asaas' and pg.situacao in ('criando', 'falhou') and pg.link_id is null
    and (p.situacao <> 'reservado' or p.expira_em <= now());
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'link', x.link_id) order by x.atualizado_em, x.id), '[]'::jsonb) into lote
  from (
    select pg.id, pg.link_id, pg.atualizado_em from public.loja_pagamentos pg
    join public.loja_pedidos p on p.id = pg.pedido_id
    where pg.provedor = 'asaas' and pg.situacao = 'aguardando' and pg.link_desativado_em is null
      and (p.situacao <> 'reservado' or p.expira_em <= now())
    order by pg.atualizado_em, pg.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
  ) x;
  return lote;
end;
$$;

-- 16) Os acessos. As funções novas nascem sem acesso; o visitante (sem login) vê se a PicPay está ligada e pede para pagar,
--     com o código e o WhatsApp do pedido; o site repassa o aviso da PicPay, que só passa com o token conferido; o Dono pede o
--     estorno; o financeiro lê o recebido (com o RLS); o worker (a chave secreta do servidor), o resto.
revoke all on function public.loja_picpay_disponivel(), public.loja_pagamento_pedir_picpay(uuid, text, text), public.picpay_aviso_receber(text, jsonb),
  public.picpay_ligar(text, text), public.picpay_situacao(boolean, text), public.picpay_a_criar(int), public.picpay_cobranca_registrar(uuid, text, text),
  public.picpay_criacao_falhou(uuid, text, boolean), public.picpay_a_conferir(int), public.picpay_consulta_aplicar(uuid, jsonb),
  public.picpay_a_cancelar(int), public.picpay_cancelamento_falhou(uuid, text), public.picpay_estorno_pedir(uuid, text),
  public.picpay_estornos_a_fazer(int), public.picpay_estorno_enviando(uuid), public.picpay_estorno_resultado(uuid, text, text),
  public.pagamentos_do_site_por_provedor(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.loja_picpay_disponivel(), public.loja_pagamento_pedir_picpay(uuid, text, text), public.picpay_aviso_receber(text, jsonb)
  to anon, authenticated;
grant execute on function public.picpay_estorno_pedir(uuid, text), public.pagamentos_do_site_por_provedor(timestamptz, timestamptz, uuid) to authenticated;
grant execute on function public.picpay_ligar(text, text), public.picpay_situacao(boolean, text), public.picpay_a_criar(int),
  public.picpay_cobranca_registrar(uuid, text, text), public.picpay_criacao_falhou(uuid, text, boolean), public.picpay_a_conferir(int),
  public.picpay_consulta_aplicar(uuid, jsonb), public.picpay_a_cancelar(int), public.picpay_cancelamento_falhou(uuid, text),
  public.picpay_estornos_a_fazer(int), public.picpay_estorno_enviando(uuid), public.picpay_estorno_resultado(uuid, text, text) to service_role;
