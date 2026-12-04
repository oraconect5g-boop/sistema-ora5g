-- =============================================================================
-- Lote MKTPL-b (03/12/2026; ORA-MKTPL-001, ORA-MKTPL-002, ORA-MKTPL-005 e ORA-MKTPL-007; o pedido do proprietário de
-- 03/12: as integrações do Mercado Livre, da Shopee e do TikTok Shop). Decisão: ADR-028 (complementa o ADR-018).
--
-- Os marketplaces pela API, ao lado da importação por arquivo do MKTPL-a. O contrato de cada canal fica no adaptador
-- dele, no worker (apps/worker/src/marketplaces/<canal>/), com a URL e a data da leitura da documentação oficial; aqui
-- fica o que é nosso: as contas, a fila dos avisos, os pedidos, os eventos (uma vez só) e os anúncios com a reserva.
--
--   * privado.marketplace_autorizacoes: cada pedido de conexão (OAuth) do dono: a impressão digital do "state", o
--     verificador do PKCE, o código que o canal devolveu (até o worker trocar), 15 minutos para voltar;
--   * privado.marketplace_contas: a conta de vendedor conectada (o canal, o id dela no canal, o nome, a cifra da loja do
--     TikTok Shop) com os tokens CIFRADOS pelo worker (AES-256-GCM, a APP_ENCRYPTION_KEY só no worker): o banco nunca vê
--     o token em claro, e nenhuma função da tela devolve o token, nem cifrado;
--   * privado.marketplace_avisos: a fila dos avisos (webhooks). O site confere a assinatura do canal e põe o aviso na
--     fila com o token da fila (derivado do segredo do canal; o banco guarda só a impressão digital, em
--     privado.segredos_de_rotina); o aviso nunca vale sozinho: o worker lê o pedido de novo no canal. O mesmo recurso
--     avisado de novo volta para a fila (é "leia de novo"), sem repetir linha;
--   * privado.marketplace_eventos: o que já aconteceu com cada pedido, uma vez só pela chave (canal, conta, pedido
--     externo, evento): a situação, o efeito no estoque reservado, a falta de unidade;
--   * privado.marketplace_anuncios e privado.marketplace_anuncio_reservas: o anúncio do canal ligado a uma variação do
--     catálogo e a uma loja, com o preço e a quantidade do canal. RESERVA ANTES DE PUBLICAR: as unidades do anúncio são
--     reservadas na loja (origem 'marketplace', sem prazo) antes de o worker mandar a quantidade ao canal; o aparelho e o
--     chip, um a um, pelo IMEI/ICCID. Baixar a quantidade é o contrário: o canal primeiro, a reserva depois. O pedido pago
--     no canal prende as unidades dele (a reserva fica com o pedido); o cancelado devolve ao anúncio. A baixa do estoque
--     pelo pedido do canal segue sendo decisão do proprietário (ORA-MKTPL-002): nada aqui dá saída no estoque;
--   * public.marketplace_pedidos ganha a conta (conta_id): o pedido que veio pela API não tem importação. O ID externo
--     nunca substitui o interno (o id do pedido é o nosso; o do canal fica em id_externo, único por canal e rede).
--
-- Quem: o dono (resultado.ver, como o MKTPL-a) conecta a conta, liga e encerra o anúncio e vê o painel; o site, sem
-- login, só põe o aviso na fila com o token; o worker (a chave secreta do servidor) faz o resto.
-- Nada daqui chama o canal: quem chama é o worker, só com as variáveis do canal no servidor.
-- Códigos: 42501 sem permissão (ou token da fila que não confere); P0002 não encontrado; OR001 estoque insuficiente
-- para o anúncio; 22023 dado fora do formato.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) A reserva do anúncio: a origem 'marketplace' (sem prazo; acaba quando o anúncio baixa ou encerra)
-- -----------------------------------------------------------------------------
alter table public.estoque_reservas drop constraint estoque_reservas_origem_check;
alter table public.estoque_reservas add constraint estoque_reservas_origem_check
  check (origem in ('pdv', 'online', 'transferencia', 'marketplace'));

-- -----------------------------------------------------------------------------
-- 2) As tabelas
-- -----------------------------------------------------------------------------
create table privado.marketplace_contas (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  canal text not null check (canal in ('mercado_livre', 'shopee', 'tiktok_shop')),
  conta_externa text not null check (conta_externa ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  nome text check (nome is null or (length(nome) between 1 and 120 and nome = btrim(nome))),
  cifra_da_loja text check (cifra_da_loja is null or (cifra_da_loja ~ '^[!-~]+$' and length(cifra_da_loja) <= 400)),
  situacao text not null default 'conectada' check (situacao in ('conectada', 'reautorizar')),
  acesso_cifrado text not null check (acesso_cifrado ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$' and length(acesso_cifrado) <= 4100),
  renovacao_cifrado text not null check (renovacao_cifrado ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$' and length(renovacao_cifrado) <= 4100),
  acesso_vence_em timestamptz not null,
  renovacao_vence_em timestamptz,
  motivo text check (motivo is null or motivo ~ '^[a-z_]{3,80}$'),
  consultado_ate timestamptz,
  conectada_por uuid references public.perfis_usuario (id),
  conectada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now(),
  -- A mesma conta do canal fica numa rede só.
  unique (canal, conta_externa)
);
create index marketplace_contas_organizacao on privado.marketplace_contas (organizacao_id);
create index marketplace_contas_conectada_por on privado.marketplace_contas (conectada_por);
alter table privado.marketplace_contas enable row level security;
revoke all on privado.marketplace_contas from public, anon, authenticated;
comment on table privado.marketplace_contas is
  'MKTPL-b: as contas de vendedor conectadas pela API, com os tokens cifrados pelo worker (AES-256-GCM). Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

create table privado.marketplace_autorizacoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  canal text not null check (canal in ('mercado_livre', 'shopee', 'tiktok_shop')),
  impressao_do_estado text not null unique check (impressao_do_estado ~ '^[0-9a-f]{64}$'),
  verificador text check (verificador is null or verificador ~ '^[A-Za-z0-9._~-]{43,128}$'),
  situacao text not null default 'aguardando' check (situacao in ('aguardando', 'recebida', 'trocada', 'falhou', 'expirada')),
  codigo text check (codigo is null or (codigo ~ '^[!-~]+$' and length(codigo) <= 512)),
  motivo text check (motivo is null or motivo ~ '^[a-z_]{3,80}$'),
  conta_id uuid references privado.marketplace_contas (id),
  criada_por uuid not null references public.perfis_usuario (id),
  criada_em timestamptz not null default now(),
  expira_em timestamptz not null,
  recebida_em timestamptz,
  concluida_em timestamptz,
  -- O código só existe enquanto espera a troca.
  constraint marketplace_autorizacao_codigo check (codigo is null or situacao = 'recebida'),
  constraint marketplace_autorizacao_recebida check (situacao <> 'recebida' or codigo is not null)
);
create index marketplace_autorizacoes_organizacao on privado.marketplace_autorizacoes (organizacao_id);
create index marketplace_autorizacoes_criada_por on privado.marketplace_autorizacoes (criada_por, canal, criada_em desc);
create index marketplace_autorizacoes_conta on privado.marketplace_autorizacoes (conta_id);
alter table privado.marketplace_autorizacoes enable row level security;
revoke all on privado.marketplace_autorizacoes from public, anon, authenticated;
comment on table privado.marketplace_autorizacoes is
  'MKTPL-b: cada pedido de conexão de conta (OAuth) do dono, com a impressão do state e o código até o worker trocar. Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

create table privado.marketplace_avisos (
  id uuid primary key default gen_random_uuid(),
  canal text not null check (canal in ('mercado_livre', 'shopee', 'tiktok_shop')),
  chave text not null check (chave ~ '^[!-~]{1,200}$'),
  conta_externa text not null check (conta_externa ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  recurso text check (recurso is null or recurso ~ '^[!-~]{1,200}$'),
  topico text not null check (topico ~ '^[A-Za-z0-9_.:-]{1,60}$'),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'processado', 'ignorado', 'falhou')),
  tentativas int not null default 0 check (tentativas between 0 and 1000),
  motivo text check (motivo is null or motivo ~ '^[a-z_]{3,80}$'),
  recebido_em timestamptz not null default now(),
  processado_em timestamptz,
  unique (canal, chave)
);
create index marketplace_avisos_pendentes on privado.marketplace_avisos (canal, recebido_em) where situacao = 'pendente';
alter table privado.marketplace_avisos enable row level security;
revoke all on privado.marketplace_avisos from public, anon, authenticated;
comment on table privado.marketplace_avisos is
  'MKTPL-b: a fila dos avisos (webhooks) dos marketplaces, posta pelo site depois de conferir a assinatura; o worker lê o pedido de novo no canal. Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

create table privado.marketplace_eventos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  canal text not null check (canal in ('mercado_livre', 'shopee', 'tiktok_shop')),
  conta_id uuid not null references privado.marketplace_contas (id),
  pedido_externo text not null check (pedido_externo ~ '^[^[:space:][:cntrl:]]{1,80}$'),
  evento text not null check (evento ~ '^[a-z0-9_:.-]{1,120}$'),
  dados jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  aplicado_em timestamptz not null default now(),
  -- A idempotência do lote: cada evento de cada pedido de cada conta acontece uma vez só.
  unique (canal, conta_id, pedido_externo, evento)
);
create index marketplace_eventos_organizacao on privado.marketplace_eventos (organizacao_id, aplicado_em desc);
create index marketplace_eventos_conta on privado.marketplace_eventos (conta_id);
alter table privado.marketplace_eventos enable row level security;
revoke all on privado.marketplace_eventos from public, anon, authenticated;
comment on table privado.marketplace_eventos is
  'MKTPL-b: os eventos dos pedidos dos marketplaces, cada um uma vez só por (canal, conta, pedido externo, evento). Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

create table privado.marketplace_anuncios (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  conta_id uuid not null references privado.marketplace_contas (id),
  canal text not null check (canal in ('mercado_livre', 'shopee', 'tiktok_shop')),
  variante_id uuid not null,
  unidade_id uuid not null,
  id_externo text not null check (id_externo ~ '^[A-Za-z0-9_-]{1,80}$'),
  variacao_externa text check (variacao_externa is null or variacao_externa ~ '^[A-Za-z0-9_-]{1,80}$'),
  preco_centavos bigint not null check (preco_centavos between 1 and 100000000000),
  quantidade_desejada int not null check (quantidade_desejada between 0 and 500),
  quantidade_publicada int check (quantidade_publicada is null or quantidade_publicada between 0 and 500),
  preco_publicado bigint check (preco_publicado is null or preco_publicado between 1 and 100000000000),
  situacao text not null default 'a_sincronizar'
    check (situacao in ('a_sincronizar', 'sincronizado', 'a_encerrar', 'encerrado', 'erro', 'conferir')),
  motivo text check (motivo is null or motivo ~ '^[a-z_]{3,80}$'),
  criado_por uuid not null references public.perfis_usuario (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  sincronizado_em timestamptz,
  foreign key (variante_id, organizacao_id) references public.variantes (id, organizacao_id),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  -- Uma variação tem um anúncio por conta.
  unique (conta_id, variante_id)
);
-- O mesmo anúncio do canal não fica ligado a duas variações enquanto não encerra.
create unique index marketplace_anuncios_no_canal on privado.marketplace_anuncios (conta_id, id_externo, coalesce(variacao_externa, ''))
  where situacao <> 'encerrado';
create index marketplace_anuncios_organizacao on privado.marketplace_anuncios (organizacao_id);
create index marketplace_anuncios_variante on privado.marketplace_anuncios (variante_id, organizacao_id);
create index marketplace_anuncios_unidade on privado.marketplace_anuncios (unidade_id, organizacao_id);
create index marketplace_anuncios_criado_por on privado.marketplace_anuncios (criado_por);
create index marketplace_anuncios_a_sincronizar on privado.marketplace_anuncios (canal, atualizado_em) where situacao in ('a_sincronizar', 'a_encerrar');
alter table privado.marketplace_anuncios enable row level security;
revoke all on privado.marketplace_anuncios from public, anon, authenticated;
comment on table privado.marketplace_anuncios is
  'MKTPL-b: o anúncio do canal ligado a uma variação e a uma loja, com o preço e a quantidade do canal; as unidades ficam reservadas antes de publicar. Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

alter table public.marketplace_pedidos add column conta_id uuid references privado.marketplace_contas (id);
alter table public.marketplace_pedidos alter column importacao_id drop not null;
alter table public.marketplace_pedidos add constraint marketplace_pedidos_origem check (importacao_id is not null or conta_id is not null);
create index marketplace_pedidos_conta on public.marketplace_pedidos (conta_id);
comment on column public.marketplace_pedidos.conta_id is
  'MKTPL-b: a conta conectada pela API que gravou o pedido por último (nula no pedido só de arquivo).';

create table privado.marketplace_anuncio_reservas (
  reserva_id uuid primary key references public.estoque_reservas (id),
  anuncio_id uuid not null references privado.marketplace_anuncios (id),
  organizacao_id uuid not null references public.organizacoes (id),
  -- O pedido pago no canal que prendeu a unidade; nulo = a unidade está no anúncio, à venda.
  pedido_id uuid references public.marketplace_pedidos (id),
  ligada_em timestamptz not null default now()
);
create index marketplace_anuncio_reservas_anuncio on privado.marketplace_anuncio_reservas (anuncio_id, pedido_id);
create index marketplace_anuncio_reservas_organizacao on privado.marketplace_anuncio_reservas (organizacao_id);
create index marketplace_anuncio_reservas_pedido on privado.marketplace_anuncio_reservas (pedido_id);
alter table privado.marketplace_anuncio_reservas enable row level security;
revoke all on privado.marketplace_anuncio_reservas from public, anon, authenticated;
comment on table privado.marketplace_anuncio_reservas is
  'MKTPL-b: as reservas que seguram as unidades de cada anúncio, e o pedido pago que prendeu cada uma. Acesso só pelas funções marketplace_* (RLS ligado, sem política).';

-- -----------------------------------------------------------------------------
-- 3) Apoio (privado)
-- -----------------------------------------------------------------------------
-- A rede do dono que pede (resultado.ver na rede da loja em que está); fora disso, recusa.
create or replace function privado.marketplace_rede_do_dono()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  organizacao uuid;
begin
  select u.organizacao_id into organizacao from public.unidades u where u.id = (select public.unidade_atual());
  if (select auth.uid()) is null or organizacao is null or organizacao not in (select privado.organizacoes_com_permissao('resultado.ver')) then
    raise exception 'Sem permissão para os marketplaces' using errcode = '42501';
  end if;
  return organizacao;
end;
$$;
revoke all on function privado.marketplace_rede_do_dono() from public, anon, authenticated;

-- As unidades do anúncio à venda no canal (reservas ativas sem pedido).
create or replace function privado.marketplace_unidades_no_anuncio(p_anuncio uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from privado.marketplace_anuncio_reservas ar
  join public.estoque_reservas r on r.id = ar.reserva_id
  where ar.anuncio_id = p_anuncio and ar.pedido_id is null and r.situacao = 'ativa';
$$;
revoke all on function privado.marketplace_unidades_no_anuncio(uuid) from public, anon, authenticated;

-- Solta as unidades do anúncio que passam de p_manter (as mais novas primeiro): a reserva é liberada e a ligação sai.
create or replace function privado.marketplace_soltar_unidades(p_anuncio uuid, p_manter int)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  reserva uuid;
  soltas int := 0;
begin
  for reserva in
    select ar.reserva_id
    from privado.marketplace_anuncio_reservas ar
    join public.estoque_reservas r on r.id = ar.reserva_id
    where ar.anuncio_id = p_anuncio and ar.pedido_id is null and r.situacao = 'ativa'
    order by r.criado_em desc, r.id desc
    offset greatest(coalesce(p_manter, 0), 0)
  loop
    perform privado.encerrar_reserva(reserva, 'liberada');
    delete from privado.marketplace_anuncio_reservas ar where ar.reserva_id = reserva;
    soltas := soltas + 1;
  end loop;
  -- A ligação de reserva que já não está ativa (liberada por fora, pela loja) também sai.
  delete from privado.marketplace_anuncio_reservas ar
  using public.estoque_reservas r
  where r.id = ar.reserva_id and ar.anuncio_id = p_anuncio and ar.pedido_id is null and r.situacao <> 'ativa';
  return soltas;
end;
$$;
revoke all on function privado.marketplace_soltar_unidades(uuid, int) from public, anon, authenticated;

-- Reserva p_quantidade unidades da variação na loja para o anúncio (o aparelho e o chip, pelo IMEI/ICCID, um a um; o
-- acessório, uma reserva por unidade). Falta de estoque recusa tudo (OR001).
create or replace function privado.marketplace_reservar_unidades(p_anuncio uuid, p_quantidade int, p_usuario uuid)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a privado.marketplace_anuncios;
  tipo text;
  item uuid;
  nova uuid;
  n int;
begin
  if coalesce(p_quantidade, 0) <= 0 then
    return 0;
  end if;
  select * into a from privado.marketplace_anuncios x where x.id = p_anuncio;
  select p.tipo into tipo from public.variantes v join public.produtos p on p.id = v.produto_id where v.id = a.variante_id;
  if tipo in ('aparelho', 'chip') then
    for n in 1..p_quantidade loop
      select i.id into item from public.itens_serializados i
      where i.variante_id = a.variante_id and i.unidade_id = a.unidade_id and i.em_estoque and i.situacao = 'disponivel'
      order by i.criado_em, i.id
      limit 1
      for update skip locked;
      if not found then
        raise exception 'Estoque insuficiente nesta loja para o anúncio' using errcode = 'OR001';
      end if;
      update public.itens_serializados set situacao = 'reservado' where id = item;
      update public.estoque_saldos s set reservado = s.reservado + 1, atualizado_em = now()
      where s.unidade_id = a.unidade_id and s.variante_id = a.variante_id and s.quantidade - s.reservado >= 1;
      if not found then
        raise exception 'Estoque insuficiente nesta loja para o anúncio' using errcode = 'OR001';
      end if;
      insert into public.estoque_reservas (organizacao_id, unidade_id, variante_id, item_serializado_id, quantidade, origem, chave_idempotencia, expira_em, criado_por)
      values (a.organizacao_id, a.unidade_id, a.variante_id, item, 1, 'marketplace', 'marketplace:' || a.id || ':' || gen_random_uuid(), 'infinity', p_usuario)
      returning id into nova;
      insert into privado.marketplace_anuncio_reservas (reserva_id, anuncio_id, organizacao_id) values (nova, a.id, a.organizacao_id);
    end loop;
  else
    perform privado.expirar_reservas(a.unidade_id, a.variante_id);
    for n in 1..p_quantidade loop
      update public.estoque_saldos s set reservado = s.reservado + 1, atualizado_em = now()
      where s.unidade_id = a.unidade_id and s.variante_id = a.variante_id and s.quantidade - s.reservado >= 1;
      if not found then
        raise exception 'Estoque insuficiente nesta loja para o anúncio' using errcode = 'OR001';
      end if;
      insert into public.estoque_reservas (organizacao_id, unidade_id, variante_id, quantidade, origem, chave_idempotencia, expira_em, criado_por)
      values (a.organizacao_id, a.unidade_id, a.variante_id, 1, 'marketplace', 'marketplace:' || a.id || ':' || gen_random_uuid(), 'infinity', p_usuario)
      returning id into nova;
      insert into privado.marketplace_anuncio_reservas (reserva_id, anuncio_id, organizacao_id) values (nova, a.id, a.organizacao_id);
    end loop;
  end if;
  return p_quantidade;
end;
$$;
revoke all on function privado.marketplace_reservar_unidades(uuid, int, uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4) O dono: conectar a conta (o site gera o state e o verificador; o banco guarda a impressão do state)
-- -----------------------------------------------------------------------------
create or replace function public.marketplace_autorizacao_iniciar(p_canal text, p_impressao text, p_verificador text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  organizacao uuid := privado.marketplace_rede_do_dono();
  nova privado.marketplace_autorizacoes;
begin
  if p_canal is null or p_canal not in ('mercado_livre', 'tiktok_shop') then
    raise exception 'Canal sem conexão pela API (a Shopee espera o contrato conferido)' using errcode = '22023';
  end if;
  if coalesce(p_impressao, '') !~ '^[0-9a-f]{64}$' or (p_verificador is not null and p_verificador !~ '^[A-Za-z0-9._~-]{43,128}$') then
    raise exception 'Pedido de conexão inválido' using errcode = '22023';
  end if;
  -- Um pedido aberto por pessoa e canal: o novo substitui o anterior.
  update privado.marketplace_autorizacoes x set situacao = 'expirada', codigo = null, concluida_em = now()
  where x.criada_por = usuario and x.canal = p_canal and x.situacao = 'aguardando';
  insert into privado.marketplace_autorizacoes (organizacao_id, canal, impressao_do_estado, verificador, criada_por, expira_em)
  values (organizacao, p_canal, p_impressao, p_verificador, usuario, now() + interval '15 minutes')
  returning * into nova;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (usuario, (select public.unidade_atual()), organizacao, 'marketplace_autorizacoes.iniciada', 'marketplace_autorizacoes', nova.id::text,
    jsonb_build_object('canal', p_canal), 'aplicacao');
  return jsonb_build_object('autorizacao', nova.id, 'expira_em', nova.expira_em);
end;
$$;

-- A volta do canal com o código. p_estado: o state que voltou (o site não guarda; o banco confere pela impressão). Sem
-- state (o TikTok Shop não tem a devolução dele conferida na documentação), vale o pedido aberto desta pessoa neste canal.
create or replace function public.marketplace_autorizacao_receber(p_canal text, p_estado text, p_codigo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  organizacao uuid := privado.marketplace_rede_do_dono();
  pedido privado.marketplace_autorizacoes;
  impressao text;
begin
  if p_canal is null or p_canal not in ('mercado_livre', 'tiktok_shop') or coalesce(p_codigo, '') !~ '^[!-~]+$' or length(p_codigo) > 512
     or (p_estado is not null and p_estado !~ '^[A-Za-z0-9_-]{16,128}$') or (p_estado is null and p_canal <> 'tiktok_shop') then
    raise exception 'Retorno da conexão inválido' using errcode = '22023';
  end if;
  if p_estado is not null then
    impressao := encode(sha256(convert_to(p_estado, 'UTF8')), 'hex');
    select * into pedido from privado.marketplace_autorizacoes x
    where x.impressao_do_estado = impressao and x.canal = p_canal and x.criada_por = usuario and x.organizacao_id = organizacao
    for update;
  else
    select * into pedido from privado.marketplace_autorizacoes x
    where x.canal = p_canal and x.criada_por = usuario and x.organizacao_id = organizacao and x.situacao = 'aguardando'
    order by x.criada_em desc limit 1
    for update;
  end if;
  if not found then
    raise exception 'Pedido de conexão não encontrado: comece de novo pelo botão Conectar' using errcode = 'P0002';
  end if;
  if pedido.situacao <> 'aguardando' then
    -- O mesmo retorno de novo (a pessoa recarregou a página) não muda nada.
    return jsonb_build_object('autorizacao', pedido.id, 'situacao', pedido.situacao, 'repetido', true);
  end if;
  if pedido.expira_em <= now() then
    update privado.marketplace_autorizacoes x set situacao = 'expirada', concluida_em = now() where x.id = pedido.id;
    return jsonb_build_object('autorizacao', pedido.id, 'situacao', 'expirada', 'repetido', false);
  end if;
  update privado.marketplace_autorizacoes x set situacao = 'recebida', codigo = p_codigo, recebida_em = now() where x.id = pedido.id;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (usuario, (select public.unidade_atual()), organizacao, 'marketplace_autorizacoes.recebida', 'marketplace_autorizacoes', pedido.id::text,
    jsonb_build_object('canal', p_canal), 'aplicacao');
  return jsonb_build_object('autorizacao', pedido.id, 'situacao', 'recebida', 'repetido', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5) O dono: o painel (as contas sem token, os pedidos de conexão, os anúncios, a fila e os eventos recentes)
-- -----------------------------------------------------------------------------
create or replace function public.marketplace_contas_painel()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  organizacao uuid := privado.marketplace_rede_do_dono();
begin
  return jsonb_build_object(
    'contas', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'canal', c.canal, 'conta_externa', c.conta_externa, 'nome', c.nome, 'situacao', c.situacao,
        'motivo', c.motivo, 'acesso_vence_em', c.acesso_vence_em, 'conectada_em', c.conectada_em, 'consultado_ate', c.consultado_ate)
        order by c.canal, c.conectada_em)
      from privado.marketplace_contas c where c.organizacao_id = organizacao), '[]'::jsonb),
    'autorizacoes', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'canal', x.canal, 'situacao', x.situacao, 'motivo', x.motivo, 'criada_em', x.criada_em,
        'expira_em', x.expira_em) order by x.criada_em desc)
      from (select * from privado.marketplace_autorizacoes x where x.organizacao_id = organizacao order by x.criada_em desc limit 10) x), '[]'::jsonb),
    'anuncios', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'canal', a.canal, 'conta_id', a.conta_id, 'variante_id', a.variante_id, 'sku', v.sku,
        'produto', v.nome, 'unidade_id', a.unidade_id, 'loja', u.nome, 'id_externo', a.id_externo, 'variacao_externa', a.variacao_externa,
        'preco_centavos', a.preco_centavos, 'quantidade_desejada', a.quantidade_desejada, 'quantidade_publicada', a.quantidade_publicada,
        'preco_publicado', a.preco_publicado, 'no_anuncio', privado.marketplace_unidades_no_anuncio(a.id),
        'em_pedidos', (select count(*) from privado.marketplace_anuncio_reservas ar join public.estoque_reservas r on r.id = ar.reserva_id
                       where ar.anuncio_id = a.id and ar.pedido_id is not null and r.situacao = 'ativa'),
        'situacao', a.situacao, 'motivo', a.motivo, 'sincronizado_em', a.sincronizado_em) order by a.canal, v.nome, a.id)
      from privado.marketplace_anuncios a
      join public.variantes v on v.id = a.variante_id
      join public.unidades u on u.id = a.unidade_id
      where a.organizacao_id = organizacao), '[]'::jsonb),
    'avisos', coalesce((
      select jsonb_agg(jsonb_build_object('canal', f.canal, 'pendentes', f.pendentes, 'falhas', f.falhas) order by f.canal)
      from (select x.canal, count(*) filter (where x.situacao = 'pendente') as pendentes, count(*) filter (where x.situacao = 'falhou') as falhas
            from privado.marketplace_avisos x
            where exists (select 1 from privado.marketplace_contas c where c.organizacao_id = organizacao and c.canal = x.canal and c.conta_externa = x.conta_externa)
            group by x.canal) f), '[]'::jsonb),
    'eventos', coalesce((
      select jsonb_agg(jsonb_build_object('canal', e.canal, 'pedido', e.pedido_externo, 'evento', e.evento, 'aplicado_em', e.aplicado_em)
        order by e.aplicado_em desc)
      from (select * from privado.marketplace_eventos e where e.organizacao_id = organizacao order by e.aplicado_em desc limit 30) e), '[]'::jsonb));
end;
$$;

-- -----------------------------------------------------------------------------
-- 6) O dono: ligar o anúncio do canal a uma variação (pelo SKU) e a uma loja, com o preço e a quantidade do canal. As
--    unidades que faltam são reservadas JÁ (antes de o worker publicar); as que sobram saem depois de o canal baixar.
--    O anúncio é criado no painel do canal e ligado aqui pelo id dele (criar anúncio pela API não tem o contrato
--    conferido em canal nenhum).
-- -----------------------------------------------------------------------------
create or replace function public.marketplace_anuncio_salvar(
  p_conta uuid, p_sku text, p_unidade uuid, p_id_externo text, p_variacao_externa text, p_preco_centavos bigint, p_quantidade int
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  organizacao uuid := privado.marketplace_rede_do_dono();
  conta privado.marketplace_contas;
  variante uuid;
  tipo text;
  loja public.unidades;
  a privado.marketplace_anuncios;
  no_anuncio int;
  v_variacao text := nullif(btrim(coalesce(p_variacao_externa, '')), '');
begin
  select * into conta from privado.marketplace_contas c where c.id = p_conta and c.organizacao_id = organizacao;
  if not found then
    raise exception 'Conta do marketplace não encontrada' using errcode = 'P0002';
  end if;
  if coalesce(btrim(p_id_externo), '') !~ '^[A-Za-z0-9_-]{1,80}$' or (v_variacao is not null and v_variacao !~ '^[A-Za-z0-9_-]{1,80}$')
     or p_preco_centavos is null or p_preco_centavos not between 1 and 100000000000 or p_quantidade is null or p_quantidade not between 0 and 500 then
    raise exception 'Anúncio inválido: o id do anúncio no canal, o preço e a quantidade (0 a 500)' using errcode = '22023';
  end if;
  select v.id, p.tipo into variante, tipo
  from public.variantes v join public.produtos p on p.id = v.produto_id
  where v.organizacao_id = organizacao and lower(v.sku) = lower(btrim(coalesce(p_sku, ''))) and v.ativa and p.ativo;
  if variante is null then
    raise exception 'Produto não encontrado pelo SKU' using errcode = 'P0002';
  end if;
  if tipo not in ('aparelho', 'chip', 'acessorio') then
    raise exception 'Este item não tem estoque para anunciar' using errcode = '22023';
  end if;
  select * into loja from public.unidades u where u.id = p_unidade and u.organizacao_id = organizacao;
  if not found then
    raise exception 'Loja não encontrada' using errcode = 'P0002';
  end if;
  if loja.status <> 'ativa' or loja.tipo not in ('loja_fisica', 'online') or (loja.tipo = 'loja_fisica' and loja.cnpj is null) then
    raise exception 'Esta loja não vende pelos marketplaces (só a loja ativa liberada para vender)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('marketplace_anuncio', organizacao, p_conta::text || ':' || variante::text));
  select * into a from privado.marketplace_anuncios x where x.conta_id = p_conta and x.variante_id = variante for update;
  if found and a.situacao <> 'encerrado'
     and (a.unidade_id <> p_unidade or a.id_externo <> btrim(p_id_externo) or a.variacao_externa is distinct from v_variacao) then
    raise exception 'Para trocar a loja ou o anúncio do canal, encerre este anúncio antes' using errcode = '22023';
  end if;
  if exists (select 1 from privado.marketplace_anuncios x
             where x.conta_id = p_conta and x.id_externo = btrim(p_id_externo) and coalesce(x.variacao_externa, '') = coalesce(v_variacao, '')
               and x.situacao <> 'encerrado' and x.variante_id <> variante) then
    raise exception 'Este anúncio do canal já está ligado a outro produto' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Anúncio do marketplace ligado', true);
  if a.id is null then
    insert into privado.marketplace_anuncios (organizacao_id, conta_id, canal, variante_id, unidade_id, id_externo, variacao_externa, preco_centavos,
      quantidade_desejada, criado_por)
    values (organizacao, p_conta, conta.canal, variante, p_unidade, btrim(p_id_externo), v_variacao, p_preco_centavos, p_quantidade, usuario)
    returning * into a;
  else
    update privado.marketplace_anuncios x
    set unidade_id = p_unidade, id_externo = btrim(p_id_externo), variacao_externa = v_variacao, preco_centavos = p_preco_centavos,
      quantidade_desejada = p_quantidade, situacao = 'a_sincronizar', motivo = null, atualizado_em = clock_timestamp()
    where x.id = a.id
    returning * into a;
  end if;
  -- Reserva antes de publicar: o que falta para a quantidade nova é reservado agora.
  no_anuncio := privado.marketplace_unidades_no_anuncio(a.id);
  if p_quantidade > no_anuncio then
    perform privado.marketplace_reservar_unidades(a.id, p_quantidade - no_anuncio, usuario);
  end if;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (usuario, (select public.unidade_atual()), organizacao, 'marketplace_anuncios.salvo', 'marketplace_anuncios', a.id::text,
    jsonb_build_object('canal', conta.canal, 'id_externo', a.id_externo, 'variacao_externa', a.variacao_externa, 'loja', p_unidade, 'sku', btrim(p_sku),
      'preco_centavos', p_preco_centavos, 'quantidade', p_quantidade), 'aplicacao');
  return jsonb_build_object('anuncio', a.id, 'situacao', a.situacao, 'no_anuncio', privado.marketplace_unidades_no_anuncio(a.id));
end;
$$;

-- Encerrar: o canal vai a zero primeiro (o worker) e só depois as unidades voltam para a loja; o anúncio que nunca foi
-- ao canal solta as unidades na hora.
create or replace function public.marketplace_anuncio_encerrar(p_anuncio uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  organizacao uuid := privado.marketplace_rede_do_dono();
  a privado.marketplace_anuncios;
  soltas int := 0;
begin
  select * into a from privado.marketplace_anuncios x where x.id = p_anuncio and x.organizacao_id = organizacao for update;
  if not found then
    raise exception 'Anúncio não encontrado' using errcode = 'P0002';
  end if;
  if a.situacao = 'encerrado' then
    return jsonb_build_object('anuncio', a.id, 'situacao', a.situacao, 'repetido', true);
  end if;
  if a.quantidade_publicada is null then
    soltas := privado.marketplace_soltar_unidades(a.id, 0);
    update privado.marketplace_anuncios x set situacao = 'encerrado', quantidade_desejada = 0, motivo = null, atualizado_em = clock_timestamp()
    where x.id = a.id returning * into a;
  else
    update privado.marketplace_anuncios x set situacao = 'a_encerrar', quantidade_desejada = 0, motivo = null, atualizado_em = clock_timestamp()
    where x.id = a.id returning * into a;
  end if;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (usuario, (select public.unidade_atual()), organizacao, 'marketplace_anuncios.encerrado', 'marketplace_anuncios', a.id::text,
    jsonb_build_object('situacao', a.situacao, 'soltas', soltas), 'aplicacao');
  return jsonb_build_object('anuncio', a.id, 'situacao', a.situacao, 'repetido', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7) O site (sem login): o aviso do canal, depois de conferida a assinatura, entra na fila com o token da fila.
--    p_aviso: {"chave": a identidade do aviso, "conta": a conta no canal, "recurso": o pedido ou o caminho, "topico"}.
--    Devolve "na_fila" (novo, ou o mesmo recurso de novo depois de lido) ou "repetido" (já esperando na fila).
-- -----------------------------------------------------------------------------
create or replace function public.marketplace_aviso_receber(p_canal text, p_token text, p_aviso jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_canal is null or p_canal not in ('mercado_livre', 'shopee', 'tiktok_shop')
     or not privado.segredo_confere('marketplace_aviso_' || p_canal, coalesce(p_token, '')) then
    raise exception 'Token da fila dos avisos não confere' using errcode = '42501';
  end if;
  if p_aviso is null or jsonb_typeof(p_aviso) <> 'object'
     or coalesce(p_aviso ->> 'chave', '') !~ '^[!-~]{1,200}$' or coalesce(p_aviso ->> 'conta', '') !~ '^[A-Za-z0-9_.:-]{1,80}$'
     or coalesce(p_aviso ->> 'topico', '') !~ '^[A-Za-z0-9_.:-]{1,60}$'
     or coalesce(jsonb_typeof(p_aviso -> 'recurso'), 'null') not in ('string', 'null')
     or (jsonb_typeof(p_aviso -> 'recurso') = 'string' and p_aviso ->> 'recurso' !~ '^[!-~]{1,200}$') then
    raise exception 'Aviso inválido' using errcode = '22023';
  end if;
  insert into privado.marketplace_avisos (canal, chave, conta_externa, recurso, topico)
  values (p_canal, p_aviso ->> 'chave', p_aviso ->> 'conta', p_aviso ->> 'recurso', p_aviso ->> 'topico')
  on conflict (canal, chave) do nothing;
  if found then
    return 'na_fila';
  end if;
  update privado.marketplace_avisos x set situacao = 'pendente', tentativas = 0, motivo = null, recebido_em = now(), processado_em = null
  where x.canal = p_canal and x.chave = p_aviso ->> 'chave' and x.situacao <> 'pendente';
  return case when found then 'na_fila' else 'repetido' end;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8) O worker (a chave secreta do servidor)
-- -----------------------------------------------------------------------------
-- A impressão digital (SHA-256, hexadecimal) do token da fila do canal. O token sai do segredo do canal no worker e no
-- site; trocar o segredo troca a impressão na próxima rodada.
create or replace function public.marketplace_worker_ligar_fila(p_canal text, p_impressao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_canal is null or p_canal not in ('mercado_livre', 'shopee', 'tiktok_shop') or coalesce(p_impressao, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Impressão da fila inválida' using errcode = '22023';
  end if;
  insert into privado.segredos_de_rotina (nome, impressao) values ('marketplace_aviso_' || p_canal, decode(p_impressao, 'hex'))
  on conflict (nome) do update set impressao = excluded.impressao, definido_em = now()
  where privado.segredos_de_rotina.impressao <> excluded.impressao;
  return true;
end;
$$;

-- Os códigos a trocar (o pedido recebido há mais de 30 minutos vence sem troca).
create or replace function public.marketplace_worker_autorizacoes(p_canal text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update privado.marketplace_autorizacoes x set situacao = 'expirada', codigo = null, concluida_em = now()
  where x.canal = p_canal and ((x.situacao = 'aguardando' and x.expira_em <= now()) or (x.situacao = 'recebida' and x.recebida_em <= now() - interval '30 minutes'));
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'codigo', x.codigo, 'verificador', x.verificador) order by x.recebida_em)
    from privado.marketplace_autorizacoes x where x.canal = p_canal and x.situacao = 'recebida'), '[]'::jsonb);
end;
$$;

-- A troca feita (as contas com os tokens já cifrados) ou recusada (p_motivo). A conta de outra rede recusa a troca.
-- p_contas: [{"conta_externa", "nome", "cifra_da_loja", "acesso_cifrado", "renovacao_cifrado", "acesso_vence_em",
-- "renovacao_vence_em"}].
create or replace function public.marketplace_worker_autorizacao_concluir(p_autorizacao uuid, p_contas jsonb, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido privado.marketplace_autorizacoes;
  c jsonb;
  conta privado.marketplace_contas;
  contas uuid[] := '{}';
begin
  select * into pedido from privado.marketplace_autorizacoes x where x.id = p_autorizacao for update;
  if not found then
    raise exception 'Pedido de conexão não encontrado' using errcode = 'P0002';
  end if;
  if pedido.situacao <> 'recebida' then
    return jsonb_build_object('situacao', pedido.situacao, 'repetido', true);
  end if;
  if p_motivo is not null then
    if p_motivo !~ '^[a-z_]{3,80}$' then
      raise exception 'Motivo inválido' using errcode = '22023';
    end if;
    update privado.marketplace_autorizacoes x set situacao = 'falhou', motivo = p_motivo, codigo = null, verificador = null, concluida_em = now()
    where x.id = pedido.id;
    return jsonb_build_object('situacao', 'falhou', 'repetido', false);
  end if;
  if p_contas is null or jsonb_typeof(p_contas) <> 'array' or jsonb_array_length(p_contas) not between 1 and 20 then
    raise exception 'Contas da conexão inválidas' using errcode = '22023';
  end if;
  -- A conta já ligada a outra rede não muda de rede.
  if exists (select 1 from jsonb_array_elements(p_contas) e join privado.marketplace_contas x on x.canal = pedido.canal and x.conta_externa = e ->> 'conta_externa'
             where x.organizacao_id <> pedido.organizacao_id) then
    update privado.marketplace_autorizacoes x set situacao = 'falhou', motivo = 'conta_de_outra_rede', codigo = null, verificador = null, concluida_em = now()
    where x.id = pedido.id;
    return jsonb_build_object('situacao', 'falhou', 'repetido', false);
  end if;
  begin
    for c in select * from jsonb_array_elements(p_contas) loop
      insert into privado.marketplace_contas as x (organizacao_id, canal, conta_externa, nome, cifra_da_loja, situacao, acesso_cifrado, renovacao_cifrado,
        acesso_vence_em, renovacao_vence_em, motivo, conectada_por, conectada_em, atualizada_em)
      values (pedido.organizacao_id, pedido.canal, c ->> 'conta_externa', nullif(btrim(left(coalesce(c ->> 'nome', ''), 120)), ''), c ->> 'cifra_da_loja',
        'conectada', c ->> 'acesso_cifrado', c ->> 'renovacao_cifrado', (c ->> 'acesso_vence_em')::timestamptz, (c ->> 'renovacao_vence_em')::timestamptz,
        null, pedido.criada_por, now(), now())
      on conflict (canal, conta_externa) do update
        set nome = coalesce(excluded.nome, x.nome), cifra_da_loja = coalesce(excluded.cifra_da_loja, x.cifra_da_loja), situacao = 'conectada',
          acesso_cifrado = excluded.acesso_cifrado, renovacao_cifrado = excluded.renovacao_cifrado, acesso_vence_em = excluded.acesso_vence_em,
          renovacao_vence_em = excluded.renovacao_vence_em, motivo = null, conectada_por = excluded.conectada_por, conectada_em = now(), atualizada_em = now()
      returning * into conta;
      contas := contas || conta.id;
      insert into public.auditoria (usuario_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
      values (pedido.criada_por, pedido.organizacao_id, 'marketplace_contas.conectada', 'marketplace_contas', conta.id::text,
        jsonb_build_object('canal', conta.canal, 'conta_externa', conta.conta_externa, 'nome', conta.nome), 'worker');
    end loop;
  exception when check_violation or invalid_datetime_format or datetime_field_overflow or invalid_text_representation or not_null_violation then
    raise exception 'Contas da conexão inválidas' using errcode = '22023';
  end;
  update privado.marketplace_autorizacoes x set situacao = 'trocada', codigo = null, verificador = null, conta_id = contas[1], concluida_em = now()
  where x.id = pedido.id;
  return jsonb_build_object('situacao', 'trocada', 'contas', to_jsonb(contas), 'repetido', false);
end;
$$;

-- As contas do canal, com os tokens cifrados (o worker decifra) e até quando a consulta periódica já leu.
create or replace function public.marketplace_worker_contas(p_canal text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'conta_externa', c.conta_externa, 'cifra_da_loja', c.cifra_da_loja, 'situacao', c.situacao,
    'acesso_cifrado', c.acesso_cifrado, 'renovacao_cifrado', c.renovacao_cifrado, 'acesso_vence_em', c.acesso_vence_em,
    'renovacao_vence_em', c.renovacao_vence_em, 'consultado_ate', c.consultado_ate) order by c.conectada_em), '[]'::jsonb)
  from privado.marketplace_contas c where c.canal = p_canal;
$$;

-- Os tokens renovados (p_tokens, cifrados) ou a falha da conta (p_motivo; p_reautorizar pede ao dono conectar de novo).
create or replace function public.marketplace_worker_conta_atualizar(p_conta uuid, p_tokens jsonb, p_motivo text, p_reautorizar boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_tokens is not null then
    begin
      update privado.marketplace_contas c
      set acesso_cifrado = p_tokens ->> 'acesso_cifrado', renovacao_cifrado = p_tokens ->> 'renovacao_cifrado',
        acesso_vence_em = (p_tokens ->> 'acesso_vence_em')::timestamptz, renovacao_vence_em = (p_tokens ->> 'renovacao_vence_em')::timestamptz,
        situacao = 'conectada', motivo = null, atualizada_em = now()
      where c.id = p_conta;
    exception when check_violation or invalid_datetime_format or datetime_field_overflow or not_null_violation then
      raise exception 'Tokens inválidos' using errcode = '22023';
    end;
    return found;
  end if;
  if coalesce(p_motivo, '') !~ '^[a-z_]{3,80}$' then
    raise exception 'Motivo inválido' using errcode = '22023';
  end if;
  update privado.marketplace_contas c
  set motivo = p_motivo, situacao = case when coalesce(p_reautorizar, false) then 'reautorizar' else c.situacao end, atualizada_em = now()
  where c.id = p_conta;
  return found;
end;
$$;

-- Os avisos do canal na fila, os mais antigos primeiro, com a conta conectada que casa com eles (nula: conta que não é
-- nossa ou ainda não conectada).
create or replace function public.marketplace_worker_avisos(p_canal text, p_limite int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'conta_externa', x.conta_externa, 'recurso', x.recurso, 'topico', x.topico,
    'tentativas', x.tentativas, 'conta_id', (select c.id from privado.marketplace_contas c where c.canal = x.canal and c.conta_externa = x.conta_externa))
    order by x.recebido_em, x.id), '[]'::jsonb)
  from (select * from privado.marketplace_avisos x where x.canal = p_canal and x.situacao = 'pendente'
        order by x.recebido_em, x.id limit least(greatest(coalesce(p_limite, 50), 1), 200)) x;
$$;

-- O aviso lido: processado, ignorado (não é pedido, ou a conta não é nossa) ou pendente (tentar de novo; na 10ª, falhou).
create or replace function public.marketplace_worker_aviso_concluir(p_aviso uuid, p_situacao text, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  nova text;
begin
  if p_situacao is null or p_situacao not in ('processado', 'ignorado', 'pendente') or (p_motivo is not null and p_motivo !~ '^[a-z_]{3,80}$') then
    raise exception 'Conclusão do aviso inválida' using errcode = '22023';
  end if;
  update privado.marketplace_avisos x
  set tentativas = x.tentativas + 1, motivo = p_motivo,
    situacao = case when p_situacao <> 'pendente' then p_situacao when x.tentativas + 1 >= 10 then 'falhou' else 'pendente' end,
    processado_em = case when p_situacao <> 'pendente' or x.tentativas + 1 >= 10 then now() end
  where x.id = p_aviso and x.situacao = 'pendente'
  returning x.situacao into nova;
  return nova;
end;
$$;

-- O pedido lido no canal (o formato comum, em centavos, conferido de novo aqui), os eventos dele (uma vez só) e o efeito
-- no estoque reservado, também uma vez só: "pago" prende as unidades do anúncio no pedido; "cancelado" devolve ao
-- anúncio (ou à loja, se o anúncio encerrou). p_pedido: {id_externo, data, situacao, bruto, tarifas, frete, reembolsos,
-- liquido, data_repasse, efeito, eventos: [{evento, dados}], itens: [{numero, codigo, titulo, quantidade, valor, anuncio,
-- variacao, sku}]}.
create or replace function public.marketplace_worker_pedido_gravar(p_conta uuid, p_pedido jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  conta privado.marketplace_contas;
  pedido public.marketplace_pedidos;
  novo boolean;
  eventos_novos int := 0;
  e jsonb;
  i jsonb;
  anuncio privado.marketplace_anuncios;
  ligadas int;
  ligadas_total int := 0;
  faltaram_total int := 0;
  reserva uuid;
begin
  select * into conta from privado.marketplace_contas c where c.id = p_conta;
  if not found then
    raise exception 'Conta do marketplace não encontrada' using errcode = 'P0002';
  end if;
  if p_pedido is null or jsonb_typeof(p_pedido) <> 'object'
     or coalesce(p_pedido ->> 'id_externo', '') !~ '^[^[:space:][:cntrl:]]{1,80}$'
     or coalesce(p_pedido ->> 'data', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or (p_pedido ? 'situacao' and p_pedido ->> 'situacao' is not null and length(btrim(p_pedido ->> 'situacao')) not between 1 and 80)
     or coalesce(p_pedido ->> 'bruto', '') !~ '^[0-9]{1,12}$'
     or (p_pedido ? 'tarifas' and p_pedido ->> 'tarifas' is not null and p_pedido ->> 'tarifas' !~ '^[0-9]{1,12}$')
     or (p_pedido ? 'frete' and p_pedido ->> 'frete' is not null and p_pedido ->> 'frete' !~ '^[0-9]{1,12}$')
     or (p_pedido ? 'reembolsos' and p_pedido ->> 'reembolsos' is not null and p_pedido ->> 'reembolsos' !~ '^[0-9]{1,12}$')
     or (p_pedido ? 'liquido' and p_pedido ->> 'liquido' is not null and p_pedido ->> 'liquido' !~ '^-?[0-9]{1,12}$')
     or (p_pedido ? 'data_repasse' and p_pedido ->> 'data_repasse' is not null and p_pedido ->> 'data_repasse' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     or coalesce(p_pedido ->> 'efeito', '') not in ('pago', 'cancelado', 'nenhum')
     or jsonb_typeof(p_pedido -> 'eventos') is distinct from 'array' or jsonb_array_length(p_pedido -> 'eventos') > 50
     or exists (select 1 from jsonb_array_elements(p_pedido -> 'eventos') x
                where jsonb_typeof(x) <> 'object' or coalesce(x ->> 'evento', '') !~ '^[a-z0-9_:.-]{1,120}$'
                   or coalesce(jsonb_typeof(x -> 'dados'), 'null') not in ('object', 'null'))
     or jsonb_typeof(p_pedido -> 'itens') is distinct from 'array' or jsonb_array_length(p_pedido -> 'itens') not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(p_pedido -> 'itens') x
       where jsonb_typeof(x) <> 'object'
          or coalesce(x ->> 'numero', '') !~ '^[1-9][0-9]{0,5}$'
          or coalesce(x ->> 'quantidade', '') !~ '^[1-9][0-9]{0,4}$'
          or coalesce(x ->> 'valor', '') !~ '^[0-9]{1,12}$'
          or length(coalesce(x ->> 'codigo', '')) > 80 or length(coalesce(x ->> 'titulo', '')) > 200
          or coalesce(x ->> 'anuncio', '') !~ '^[A-Za-z0-9_-]{0,80}$' or coalesce(x ->> 'variacao', '') !~ '^[A-Za-z0-9_-]{0,80}$'
          or length(coalesce(x ->> 'sku', '')) > 80) then
    raise exception 'Pedido do canal fora do formato' using errcode = '22023';
  end if;
  if (select sum((x ->> 'valor')::bigint) from jsonb_array_elements(p_pedido -> 'itens') x) <> (p_pedido ->> 'bruto')::bigint then
    raise exception 'Pedido do canal fora do formato: o bruto é a soma dos itens' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('marketplace', conta.organizacao_id, conta.canal || ':' || (p_pedido ->> 'id_externo')));
  novo := not exists (select 1 from public.marketplace_pedidos m
                      where m.organizacao_id = conta.organizacao_id and m.canal = conta.canal and m.id_externo = p_pedido ->> 'id_externo');
  insert into public.marketplace_pedidos as m (organizacao_id, canal, id_externo, data, situacao_no_canal, bruto_centavos, tarifas_centavos, frete_centavos,
    reembolsos_centavos, liquido_centavos, data_repasse, conta_id)
  values (conta.organizacao_id, conta.canal, p_pedido ->> 'id_externo', (p_pedido ->> 'data')::date,
    nullif(btrim(regexp_replace(coalesce(p_pedido ->> 'situacao', ''), '\s+', ' ', 'g')), ''), (p_pedido ->> 'bruto')::bigint,
    nullif(p_pedido ->> 'tarifas', '')::bigint, nullif(p_pedido ->> 'frete', '')::bigint, nullif(p_pedido ->> 'reembolsos', '')::bigint,
    nullif(p_pedido ->> 'liquido', '')::bigint, nullif(p_pedido ->> 'data_repasse', '')::date, p_conta)
  on conflict (organizacao_id, canal, id_externo) do update
    set data = excluded.data, situacao_no_canal = excluded.situacao_no_canal, bruto_centavos = excluded.bruto_centavos,
      tarifas_centavos = excluded.tarifas_centavos, frete_centavos = excluded.frete_centavos, reembolsos_centavos = excluded.reembolsos_centavos,
      liquido_centavos = excluded.liquido_centavos, data_repasse = excluded.data_repasse, conta_id = excluded.conta_id, atualizado_em = now()
  returning * into pedido;
  -- Os itens: os do canal agora, ligados à variação pelo anúncio ligado, pelo código do canal (CAT-009) ou pelo SKU.
  delete from public.marketplace_pedido_itens x where x.pedido_id = pedido.id;
  insert into public.marketplace_pedido_itens (pedido_id, organizacao_id, numero, codigo, titulo, variante_id, quantidade, valor_centavos)
  select pedido.id, conta.organizacao_id, (x ->> 'numero')::int, nullif(btrim(coalesce(x ->> 'codigo', '')), ''),
    nullif(btrim(regexp_replace(left(coalesce(x ->> 'titulo', ''), 200), '\s+', ' ', 'g')), ''),
    coalesce(
      (select a.variante_id from privado.marketplace_anuncios a
       where a.conta_id = p_conta and a.id_externo = x ->> 'anuncio' and coalesce(a.variacao_externa, '') = coalesce(x ->> 'variacao', '')
       order by (a.situacao = 'encerrado'), a.atualizado_em desc limit 1),
      (select c.variante_id from public.variante_codigos_externos c
       where c.organizacao_id = conta.organizacao_id and c.canal = conta.canal and c.desligado_em is null
         and (lower(c.codigo) = lower(coalesce(x ->> 'anuncio', x ->> 'codigo')) or lower(c.sku_no_canal) = lower(x ->> 'sku'))
       order by c.ligado_em, c.id limit 1),
      (select v.id from public.variantes v where v.organizacao_id = conta.organizacao_id and lower(v.sku) = lower(x ->> 'sku') limit 1)),
    (x ->> 'quantidade')::int, (x ->> 'valor')::bigint
  from jsonb_array_elements(p_pedido -> 'itens') x;
  -- Os eventos, uma vez só.
  for e in select * from jsonb_array_elements(p_pedido -> 'eventos') loop
    insert into privado.marketplace_eventos (organizacao_id, canal, conta_id, pedido_externo, evento, dados)
    values (conta.organizacao_id, conta.canal, p_conta, pedido.id_externo, e ->> 'evento', coalesce(e -> 'dados', '{}'::jsonb))
    on conflict (canal, conta_id, pedido_externo, evento) do nothing;
    if found then
      eventos_novos := eventos_novos + 1;
    end if;
  end loop;
  -- O efeito no estoque reservado, uma vez só.
  if p_pedido ->> 'efeito' = 'pago' then
    insert into privado.marketplace_eventos (organizacao_id, canal, conta_id, pedido_externo, evento)
    values (conta.organizacao_id, conta.canal, p_conta, pedido.id_externo, 'efeito:pago')
    on conflict (canal, conta_id, pedido_externo, evento) do nothing;
    if found and not exists (select 1 from privado.marketplace_eventos x
                             where x.canal = conta.canal and x.conta_id = p_conta and x.pedido_externo = pedido.id_externo and x.evento = 'efeito:cancelado') then
      for i in select * from jsonb_array_elements(p_pedido -> 'itens') loop
        select * into anuncio from privado.marketplace_anuncios a
        where a.conta_id = p_conta and a.id_externo = i ->> 'anuncio' and coalesce(a.variacao_externa, '') = coalesce(i ->> 'variacao', '')
        order by (a.situacao = 'encerrado'), a.atualizado_em desc limit 1
        for update;
        if not found then
          continue;
        end if;
        ligadas := 0;
        for reserva in
          select ar.reserva_id from privado.marketplace_anuncio_reservas ar join public.estoque_reservas r on r.id = ar.reserva_id
          where ar.anuncio_id = anuncio.id and ar.pedido_id is null and r.situacao = 'ativa'
          order by r.criado_em, r.id
          limit (i ->> 'quantidade')::int
          for update of ar
        loop
          update privado.marketplace_anuncio_reservas ar set pedido_id = pedido.id, ligada_em = now() where ar.reserva_id = reserva;
          ligadas := ligadas + 1;
        end loop;
        ligadas_total := ligadas_total + ligadas;
        -- O canal já baixou o que vendeu: a quantidade que queremos no anúncio baixa junto.
        update privado.marketplace_anuncios a
        set quantidade_desejada = greatest(a.quantidade_desejada - ligadas, 0),
          quantidade_publicada = case when a.quantidade_publicada is null then null else greatest(a.quantidade_publicada - (i ->> 'quantidade')::int, 0) end,
          situacao = case when ligadas < (i ->> 'quantidade')::int and a.situacao <> 'encerrado' then 'conferir' else a.situacao end,
          motivo = case when ligadas < (i ->> 'quantidade')::int and a.situacao <> 'encerrado' then 'faltou_unidade_para_o_pedido' else a.motivo end
        where a.id = anuncio.id;
        if ligadas < (i ->> 'quantidade')::int then
          faltaram_total := faltaram_total + (i ->> 'quantidade')::int - ligadas;
          insert into privado.marketplace_eventos (organizacao_id, canal, conta_id, pedido_externo, evento, dados)
          values (conta.organizacao_id, conta.canal, p_conta, pedido.id_externo, 'faltou_unidade:' || anuncio.id,
            jsonb_build_object('pedidas', (i ->> 'quantidade')::int, 'ligadas', ligadas))
          on conflict (canal, conta_id, pedido_externo, evento) do nothing;
        end if;
      end loop;
    end if;
  elsif p_pedido ->> 'efeito' = 'cancelado' then
    insert into privado.marketplace_eventos (organizacao_id, canal, conta_id, pedido_externo, evento)
    values (conta.organizacao_id, conta.canal, p_conta, pedido.id_externo, 'efeito:cancelado')
    on conflict (canal, conta_id, pedido_externo, evento) do nothing;
    if found then
      for reserva in
        select ar.reserva_id from privado.marketplace_anuncio_reservas ar where ar.pedido_id = pedido.id order by ar.reserva_id for update
      loop
        select a.* into anuncio from privado.marketplace_anuncios a join privado.marketplace_anuncio_reservas ar on ar.anuncio_id = a.id
        where ar.reserva_id = reserva;
        if anuncio.situacao in ('encerrado', 'a_encerrar') then
          -- O anúncio acabou: a unidade volta para a loja.
          perform privado.encerrar_reserva(reserva, 'liberada');
          delete from privado.marketplace_anuncio_reservas ar where ar.reserva_id = reserva;
        else
          -- A unidade volta ao anúncio, e o canal recebe a quantidade de novo na próxima rodada.
          update privado.marketplace_anuncio_reservas ar set pedido_id = null, ligada_em = now() where ar.reserva_id = reserva;
          update privado.marketplace_anuncios a set quantidade_desejada = least(a.quantidade_desejada + 1, 500), situacao = 'a_sincronizar',
            atualizado_em = clock_timestamp()
          where a.id = anuncio.id;
        end if;
      end loop;
    end if;
  end if;
  return jsonb_build_object('pedido', pedido.id, 'novo', novo, 'eventos_novos', eventos_novos, 'unidades_ligadas', ligadas_total, 'faltaram', faltaram_total);
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data fora do calendário no pedido do canal' using errcode = '22023';
end;
$$;

-- Até quando a consulta periódica da conta já leu (a próxima começa daí).
create or replace function public.marketplace_worker_consulta_feita(p_conta uuid, p_ate timestamptz)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_ate is null or p_ate > now() + interval '5 minutes' then
    raise exception 'Fim da consulta inválido' using errcode = '22023';
  end if;
  update privado.marketplace_contas c set consultado_ate = p_ate where c.id = p_conta and (c.consultado_ate is null or c.consultado_ate < p_ate);
  return found;
end;
$$;

-- Os anúncios a mandar ao canal: os mudados pelo dono, os que encerram, e os que perderam unidade por fora (a loja
-- liberou a reserva): a quantidade é a das unidades reservadas no anúncio (até a desejada; zero no que encerra). A
-- "versao" volta no resultado: mudou no meio, nada é solto.
create or replace function public.marketplace_worker_anuncios(p_canal text, p_limite int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'conta_id', a.conta_id, 'id_externo', a.id_externo, 'variacao_externa', a.variacao_externa,
    'preco_centavos', a.preco_centavos,
    'quantidade', case when a.situacao = 'a_encerrar' then 0 else least(a.quantidade_desejada, privado.marketplace_unidades_no_anuncio(a.id)) end,
    'titulo', v.nome, 'sku', v.sku, 'versao', a.atualizado_em) order by a.atualizado_em, a.id), '[]'::jsonb)
  from (select * from privado.marketplace_anuncios a
        where a.canal = p_canal
          and (a.situacao in ('a_sincronizar', 'a_encerrar')
               or (a.situacao = 'sincronizado' and privado.marketplace_unidades_no_anuncio(a.id) < coalesce(a.quantidade_publicada, 0)))
          and exists (select 1 from privado.marketplace_contas c where c.id = a.conta_id and c.situacao = 'conectada')
        order by a.atualizado_em, a.id
        limit least(greatest(coalesce(p_limite, 20), 1), 100)) a
  join public.variantes v on v.id = a.variante_id;
$$;

-- O resultado no canal. p_resultado: {"tipo": "sincronizado" | "recusado" | "falha" | "desconhecido", "versao",
-- "quantidade", "preco_centavos" (o que foi ao canal; nulo quando o preço não foi, como na variação do Mercado Livre),
-- "motivo"}. Sincronizado na mesma versão: as unidades além da
-- quantidade publicada voltam para a loja (o canal já baixou); o anúncio que encerra solta todas.
create or replace function public.marketplace_worker_anuncio_resultado(p_anuncio uuid, p_resultado jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a privado.marketplace_anuncios;
  v_tipo text := p_resultado ->> 'tipo';
  v_motivo text := p_resultado ->> 'motivo';
  quantidade int;
  preco bigint;
  mesma_versao boolean;
begin
  if p_resultado is null or jsonb_typeof(p_resultado) <> 'object' or coalesce(v_tipo, '') not in ('sincronizado', 'recusado', 'falha', 'desconhecido')
     or (v_motivo is not null and v_motivo !~ '^[a-z_]{3,80}$') or (v_tipo <> 'sincronizado' and v_motivo is null)
     or (v_tipo = 'sincronizado' and (coalesce(p_resultado ->> 'quantidade', '') !~ '^[0-9]{1,3}$'
                                     or (p_resultado ->> 'preco_centavos' is not null and p_resultado ->> 'preco_centavos' !~ '^[0-9]{1,12}$'))) then
    raise exception 'Resultado do anúncio inválido' using errcode = '22023';
  end if;
  select * into a from privado.marketplace_anuncios x where x.id = p_anuncio for update;
  if not found then
    raise exception 'Anúncio não encontrado' using errcode = 'P0002';
  end if;
  mesma_versao := (p_resultado ->> 'versao') is not null and a.atualizado_em = (p_resultado ->> 'versao')::timestamptz;
  if v_tipo = 'sincronizado' then
    quantidade := (p_resultado ->> 'quantidade')::int;
    preco := (p_resultado ->> 'preco_centavos')::bigint;
    if quantidade > 500 or (preco is not null and preco not between 1 and 100000000000) then
      raise exception 'Resultado do anúncio inválido' using errcode = '22023';
    end if;
    update privado.marketplace_anuncios x set quantidade_publicada = quantidade, preco_publicado = coalesce(preco, x.preco_publicado), sincronizado_em = now(), motivo = null
    where x.id = a.id;
    if not mesma_versao then
      -- O dono mudou o anúncio no meio: nada é solto, e a próxima rodada manda o novo.
      return a.situacao;
    end if;
    perform privado.marketplace_soltar_unidades(a.id, case when a.situacao = 'a_encerrar' then 0 else quantidade end);
    update privado.marketplace_anuncios x set situacao = case when a.situacao = 'a_encerrar' then 'encerrado' else 'sincronizado' end
    where x.id = a.id;
    return case when a.situacao = 'a_encerrar' then 'encerrado' else 'sincronizado' end;
  end if;
  if v_tipo = 'falha' then
    -- Nada mudou no canal: tenta de novo na próxima rodada.
    update privado.marketplace_anuncios x set motivo = v_motivo where x.id = a.id;
    return a.situacao;
  end if;
  -- Recusado (o canal não aceitou) ou desconhecido (pode ter chegado ao canal): as unidades seguem reservadas e o dono confere.
  update privado.marketplace_anuncios x set situacao = case when v_tipo = 'recusado' then 'erro' else 'conferir' end, motivo = v_motivo where x.id = a.id;
  return case when v_tipo = 'recusado' then 'erro' else 'conferir' end;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Resultado do anúncio inválido' using errcode = '22023';
end;
$$;

-- -----------------------------------------------------------------------------
-- 9) Quem executa
-- -----------------------------------------------------------------------------
revoke all on function public.marketplace_autorizacao_iniciar(text, text, text), public.marketplace_autorizacao_receber(text, text, text),
  public.marketplace_contas_painel(), public.marketplace_anuncio_salvar(uuid, text, uuid, text, text, bigint, int),
  public.marketplace_anuncio_encerrar(uuid), public.marketplace_aviso_receber(text, text, jsonb),
  public.marketplace_worker_ligar_fila(text, text), public.marketplace_worker_autorizacoes(text),
  public.marketplace_worker_autorizacao_concluir(uuid, jsonb, text), public.marketplace_worker_contas(text),
  public.marketplace_worker_conta_atualizar(uuid, jsonb, text, boolean), public.marketplace_worker_avisos(text, int),
  public.marketplace_worker_aviso_concluir(uuid, text, text), public.marketplace_worker_pedido_gravar(uuid, jsonb),
  public.marketplace_worker_consulta_feita(uuid, timestamptz), public.marketplace_worker_anuncios(text, int),
  public.marketplace_worker_anuncio_resultado(uuid, jsonb)
  from public, anon, authenticated;
-- O dono (cada função confere resultado.ver na rede da loja em que está).
grant execute on function public.marketplace_autorizacao_iniciar(text, text, text), public.marketplace_autorizacao_receber(text, text, text),
  public.marketplace_contas_painel(), public.marketplace_anuncio_salvar(uuid, text, uuid, text, text, bigint, int),
  public.marketplace_anuncio_encerrar(uuid)
  to authenticated;
-- O site sem login: só a fila dos avisos, com o token da fila.
grant execute on function public.marketplace_aviso_receber(text, text, jsonb) to anon;
-- O worker dos marketplaces (a chave secreta do servidor).
grant execute on function public.marketplace_worker_ligar_fila(text, text), public.marketplace_worker_autorizacoes(text),
  public.marketplace_worker_autorizacao_concluir(uuid, jsonb, text), public.marketplace_worker_contas(text),
  public.marketplace_worker_conta_atualizar(uuid, jsonb, text, boolean), public.marketplace_worker_avisos(text, int),
  public.marketplace_worker_aviso_concluir(uuid, text, text), public.marketplace_worker_pedido_gravar(uuid, jsonb),
  public.marketplace_worker_consulta_feita(uuid, timestamptz), public.marketplace_worker_anuncios(text, int),
  public.marketplace_worker_anuncio_resultado(uuid, jsonb)
  to service_role;
