-- =============================================================================
-- IA pela API da Claude (Anthropic), DESLIGADA até a chave (04/12/2026; ADR-031). Requisitos: ORA-AI-002 (sugestão de
-- resposta), ORA-AI-003 (qualificação do contato), ORA-WHATS-007 (sugestão no atendimento, com os produtos com estoque),
-- ORA-AI-004 (resumo verificável), ORA-PERF-010 (recomendação de campanha e meta com aprovação humana), ORA-AI-006 (custo
-- e guarda), ORA-AI-007 (avaliação com casos de ataque) e ORA-AI-005 (a IA só sugere).
--
-- O caminho (ADR-025 e ADR-026): o site pede por uma função deste arquivo (permissão e fila) -> o worker (chave secreta
-- do Supabase e a chave da Anthropic, lida do cofre da central) reserva o custo máximo, chama a API, grava o resultado e
-- o custo -> a tela acompanha o pedido. O site nunca recebe a chave da Anthropic nem a chave secreta do Supabase
-- (ADR-002 §2.5). Nenhuma função daqui muda venda, preço, estoque, campanha, meta, bônus ou comissão: a aprovação de uma
-- recomendação cria só um rascunho (privado.ia_rascunhos), que uma pessoa leva ao fluxo normal.
--
--   * permissões: ia.sugerir (dono, gerente e vendedor), ia.base (dono e gerente: a base de conhecimento), ia.analisar
--     (dono e gerente: o resumo e as recomendações) e ia.gerir (só o dono: o orçamento, as funções e a avaliação);
--   * privado.ia_ajustes: por organização, o orçamento do mês (em centavos de dólar, a moeda da cobrança da Anthropic;
--     sem orçamento, nada sai), os dias de guarda dos textos (30 por padrão), as funções ligadas (com o modelo e o esforço)
--     e o último sinal do worker com a chave (sem ele há pouco, a IA está "aguardando chave" e nada entra na fila);
--   * privado.ia_base_versoes: a base de conhecimento (políticas e perguntas frequentes) em versões, só de inserção; cada
--     pedido guarda a versão usada;
--   * privado.ia_pedidos: a fila e o registro de cada pedido (função, quem, loja, quando, modelo, versão da base). O texto
--     do cliente entra MASCARADO (privado.ia_mascarar: CPF, CNPJ, telefone, e-mail, CEP, endereço e números longos) antes
--     de ser guardado e de ir à IA; o worker mascara a resposta também. Os textos (entrada, contexto e resultado) são
--     apagados depois dos dias de guarda (public.ia_worker_limpar); os metadados ficam;
--   * privado.ia_chamadas: cada chamada à API (o modelo, os tokens e o custo estimado pela tabela de preços), só de
--     inserção. O consumo do mês é a soma dela; as reservas dos pedidos em andamento contam junto;
--   * privado.ia_rascunhos: as recomendações aprovadas por uma pessoa, como rascunho (uma por recomendação);
--   * o orçamento: o worker reserva o custo MÁXIMO da chamada antes de chamar (public.ia_worker_reservar, numa trava da
--     organização); se o consumo do mês mais as reservas mais a nova passam do orçamento, o pedido fica "bloqueado" e
--     nada é enviado. A 80% o sino avisa o Dono (public.ia_orcamento_aviso); a 100% o site nem aceita o pedido (OR091).
-- Erros novos: OR090 (a função da IA está desligada ou a IA espera a chave) e OR091 (orçamento do mês sem valor ou
-- esgotado). Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

do $$
begin
  perform set_config('ora.motivo', 'IA pela API da Claude, desligada até a chave (ADR-031, 04/12/2026)', true);
  insert into public.permissoes (codigo, descricao, modulo) values
    ('ia.sugerir', 'Pedir à IA a sugestão de resposta, a qualificação e os produtos com estoque (a pessoa revisa e envia)', 'ia'),
    ('ia.base', 'Editar a base de conhecimento da IA (políticas e perguntas frequentes)', 'ia'),
    ('ia.analisar', 'Pedir à IA o resumo verificável e as recomendações de campanha e meta (aprovar vira rascunho)', 'ia'),
    ('ia.gerir', 'Orçamento, funções e avaliação da IA (só o dono)', 'ia');
  insert into public.papel_permissoes (papel, permissao) values
    ('dono', 'ia.sugerir'), ('gerente', 'ia.sugerir'), ('vendedor', 'ia.sugerir'),
    ('dono', 'ia.base'), ('gerente', 'ia.base'),
    ('dono', 'ia.analisar'), ('gerente', 'ia.analisar'),
    ('dono', 'ia.gerir');
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (no esquema privado: a API não as alcança)
-- -----------------------------------------------------------------------------
create table privado.ia_ajustes (
  organizacao_id uuid primary key references public.organizacoes (id),
  -- Em centavos de dólar por mês (a Anthropic cobra em dólar); nulo: o Dono ainda não definiu, e nada sai.
  orcamento_centavos int check (orcamento_centavos is null or orcamento_centavos between 0 and 10000000),
  retencao_dias int not null default 30 check (retencao_dias between 1 and 365),
  funcoes jsonb not null default '{}'::jsonb check (jsonb_typeof(funcoes) = 'object'),
  worker_visto_em timestamptz,
  atualizado_por uuid references public.perfis_usuario (id),
  atualizado_em timestamptz not null default now()
);
create index ia_ajustes_atualizado_por on privado.ia_ajustes (atualizado_por);
alter table privado.ia_ajustes enable row level security;
comment on table privado.ia_ajustes is
  'Os ajustes da IA por organização (ADR-031): orçamento do mês, dias de guarda dos textos, funções ligadas e o último sinal do worker. Lida e gravada só pelas funções ia_* (SECURITY DEFINER).';
revoke all on table privado.ia_ajustes from public, anon, authenticated;

create table privado.ia_base_versoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  versao int not null check (versao > 0),
  politicas text not null check (length(politicas) <= 20000),
  perguntas jsonb not null check (jsonb_typeof(perguntas) = 'array' and jsonb_array_length(perguntas) <= 100),
  criada_por uuid not null references public.perfis_usuario (id),
  criada_em timestamptz not null default now(),
  unique (organizacao_id, versao)
);
create index ia_base_versoes_criada_por on privado.ia_base_versoes (criada_por);
alter table privado.ia_base_versoes enable row level security;
comment on table privado.ia_base_versoes is
  'A base de conhecimento da IA em versões (políticas e perguntas frequentes; ADR-031), só de inserção. Lida e gravada só pelas funções ia_* (SECURITY DEFINER).';
revoke all on table privado.ia_base_versoes from public, anon, authenticated;
create trigger ia_base_versoes_so_insercao before update or delete on privado.ia_base_versoes
  for each row execute function privado.so_insercao();
create trigger ia_base_versoes_sem_truncate before truncate on privado.ia_base_versoes
  for each statement execute function privado.so_insercao();

create table privado.ia_pedidos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid not null references public.unidades (id),
  funcao text not null check (funcao in ('sugestao', 'resumo', 'recomendacao', 'avaliacao')),
  chave text not null check (length(chave) between 8 and 80),
  pedido_por uuid not null references public.perfis_usuario (id),
  pedido_em timestamptz not null default now(),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'processando', 'concluido', 'bloqueado', 'recusado', 'falhou')),
  motivo text check (motivo is null or length(motivo) <= 300),
  modelo text check (modelo is null or modelo ~ '^claude-[a-z0-9-]{3,60}$'),
  esforco text check (esforco is null or esforco in ('low', 'medium', 'high')),
  base_versao_id uuid references privado.ia_base_versoes (id),
  -- Já mascarada (o texto do cliente, na sugestão); nula depois dos dias de guarda.
  entrada text check (entrada is null or length(entrada) <= 4000),
  -- Os produtos com estoque da loja (sugestão) ou os números que o banco calculou (resumo e recomendação).
  contexto jsonb,
  -- A resposta validada e mascarada pelo worker.
  resultado jsonb,
  textos_apagados_em timestamptz,
  custo_reservado_nano bigint not null default 0 check (custo_reservado_nano >= 0),
  tentativas int not null default 0,
  iniciado_em timestamptz,
  concluido_em timestamptz,
  unique (pedido_por, chave)
);
create index ia_pedidos_fila on privado.ia_pedidos (organizacao_id, situacao, pedido_em);
create index ia_pedidos_unidade on privado.ia_pedidos (unidade_id);
create index ia_pedidos_base on privado.ia_pedidos (base_versao_id);
alter table privado.ia_pedidos enable row level security;
comment on table privado.ia_pedidos is
  'A fila e o registro dos pedidos à IA (ADR-031): função, quem, loja, quando, modelo e versão da base; o texto só mascarado e apagado depois dos dias de guarda. Lida e gravada só pelas funções ia_* (SECURITY DEFINER).';
revoke all on table privado.ia_pedidos from public, anon, authenticated;

create table privado.ia_chamadas (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references public.organizacoes (id),
  pedido_id uuid not null references privado.ia_pedidos (id),
  modelo text not null check (length(modelo) between 3 and 80),
  -- ok: respondeu; recusa: o modelo recusou (stop_reason refusal); erro: a API devolveu erro (nada cobrado); incerto:
  -- sem resposta depois de enviar (conta o máximo reservado, por segurança).
  situacao text not null check (situacao in ('ok', 'recusa', 'erro', 'incerto')),
  tokens_entrada int not null default 0 check (tokens_entrada >= 0),
  tokens_saida int not null default 0 check (tokens_saida >= 0),
  tokens_cache_leitura int not null default 0 check (tokens_cache_leitura >= 0),
  tokens_cache_escrita int not null default 0 check (tokens_cache_escrita >= 0),
  custo_nano bigint not null check (custo_nano >= 0),
  feita_em timestamptz not null default now()
);
create index ia_chamadas_mes on privado.ia_chamadas (organizacao_id, feita_em);
create index ia_chamadas_pedido on privado.ia_chamadas (pedido_id);
alter table privado.ia_chamadas enable row level security;
comment on table privado.ia_chamadas is
  'Cada chamada à API da Claude (ADR-031): modelo, tokens e custo estimado em nanodólares; nunca texto. Só de inserção; gravada só pela função ia_worker_registrar (chave secreta) e lida só pelas funções ia_*.';
revoke all on table privado.ia_chamadas from public, anon, authenticated;
create trigger ia_chamadas_so_insercao before update or delete on privado.ia_chamadas
  for each row execute function privado.so_insercao();
create trigger ia_chamadas_sem_truncate before truncate on privado.ia_chamadas
  for each statement execute function privado.so_insercao();

create table privado.ia_rascunhos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid not null references public.unidades (id),
  pedido_id uuid not null references privado.ia_pedidos (id),
  indice int not null check (indice between 0 and 9),
  tipo text not null check (tipo in ('campanha', 'meta')),
  titulo text not null check (length(titulo) between 1 and 200),
  proposta jsonb not null check (jsonb_typeof(proposta) = 'object'),
  aprovado_por uuid not null references public.perfis_usuario (id),
  aprovado_em timestamptz not null default now(),
  unique (pedido_id, indice)
);
create index ia_rascunhos_organizacao on privado.ia_rascunhos (organizacao_id, aprovado_em desc);
create index ia_rascunhos_unidade on privado.ia_rascunhos (unidade_id);
create index ia_rascunhos_aprovado_por on privado.ia_rascunhos (aprovado_por);
alter table privado.ia_rascunhos enable row level security;
comment on table privado.ia_rascunhos is
  'As recomendações da IA aprovadas por uma pessoa, só como rascunho de campanha ou de meta (ORA-PERF-010; ADR-031): nada muda sozinho. Lida e gravada só pelas funções ia_* (SECURITY DEFINER).';
revoke all on table privado.ia_rascunhos from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. O que nunca vai à IA nem fica guardado: CPF, CNPJ, telefone, e-mail, CEP, endereço e números longos (IMEI, cartão,
--    chip). A mesma regra está em packages/dominio/src/integracoes/ia/mascarar.ts (o teste confere as duas).
-- -----------------------------------------------------------------------------
create function privado.ia_mascarar(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    p_texto,
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}', '[e-mail]', 'g'),
    '\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}', '[cnpj]', 'g'),
    '\d{3}\.\d{3}\.\d{3}-\d{2}', '[cpf]', 'g'),
    '\d{11,}', '[número]', 'g'),
    '(\+?55[ .-]?)?(\(?\d{2}\)?[ .-]?)?9?\d{4}[ .-]?\d{4}', '[telefone]', 'g'),
    '\d{5}-\d{3}', '[cep]', 'g'),
    '(rua|avenida|av\.|travessa|alameda|rodovia|estrada|praça|praca|largo)\s+[^,;\n0-9]{2,60},?\s*(n[º°o.]?\s*)?\d{1,5}', '[endereço]', 'gi');
$$;
revoke all on function privado.ia_mascarar(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Os ajustes de uma organização (com os padrões) e o consumo do mês (o de São Paulo), em nanodólares
-- -----------------------------------------------------------------------------
create function privado.ia_funcoes_padrao()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'sugestao', jsonb_build_object('ligada', false, 'modelo', 'claude-opus-5-5', 'esforco', 'medium'),
    'resumo', jsonb_build_object('ligada', false, 'modelo', 'claude-opus-5-5', 'esforco', 'medium'),
    'recomendacao', jsonb_build_object('ligada', false, 'modelo', 'claude-opus-5-5', 'esforco', 'medium'));
$$;
revoke all on function privado.ia_funcoes_padrao() from public, anon, authenticated;

create function privado.ia_consumo(p_organizacao uuid)
returns table (consumo_nano bigint, reservado_nano bigint, orcamento_nano bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(c.custo_nano) from privado.ia_chamadas c
              where c.organizacao_id = p_organizacao
                and c.feita_em >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')), 0)::bigint,
    coalesce((select sum(p.custo_reservado_nano) from privado.ia_pedidos p
              where p.organizacao_id = p_organizacao and p.situacao = 'processando'), 0)::bigint,
    (select a.orcamento_centavos::bigint * 10000000 from privado.ia_ajustes a where a.organizacao_id = p_organizacao);
$$;
revoke all on function privado.ia_consumo(uuid) from public, anon, authenticated;

-- A função ligada, o worker com a chave visto há pouco e o orçamento com folga; senão, a recusa com o motivo.
create function privado.ia_exigir_pronta(p_organizacao uuid, p_funcao text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ajustes privado.ia_ajustes%rowtype;
  v_consumo record;
begin
  select * into v_ajustes from privado.ia_ajustes a where a.organizacao_id = p_organizacao;
  if p_funcao <> 'avaliacao' and coalesce((coalesce(v_ajustes.funcoes, '{}'::jsonb) -> p_funcao ->> 'ligada')::boolean, false) is not true then
    raise exception 'Esta função da IA está desligada: o Dono liga em IA, Ajustes' using errcode = 'OR090';
  end if;
  if v_ajustes.worker_visto_em is null or v_ajustes.worker_visto_em < now() - interval '3 minutes' then
    raise exception 'A IA está desligada: aguardando a chave da Anthropic no servidor' using errcode = 'OR090';
  end if;
  select * into v_consumo from privado.ia_consumo(p_organizacao);
  if v_consumo.orcamento_nano is null then
    raise exception 'O Dono ainda não definiu o orçamento da IA para o mês' using errcode = 'OR091';
  end if;
  if v_consumo.consumo_nano + v_consumo.reservado_nano >= v_consumo.orcamento_nano then
    raise exception 'O orçamento da IA deste mês acabou: nada foi enviado' using errcode = 'OR091';
  end if;
end;
$$;
revoke all on function privado.ia_exigir_pronta(uuid, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. A tela /ia: o que a pessoa pode fazer e o que ela vê (o orçamento e a avaliação, só o Dono)
-- -----------------------------------------------------------------------------
create function public.ia_painel()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_sugerir boolean;
  v_base boolean;
  v_analisar boolean;
  v_gerir boolean;
  v_ajustes privado.ia_ajustes%rowtype;
  v_consumo record;
begin
  if v_eu is null or v_unidade is null then
    raise exception 'Sem sessão na loja' using errcode = '42501';
  end if;
  v_sugerir := public.tem_permissao('ia.sugerir', v_unidade);
  v_base := public.tem_permissao('ia.base', v_unidade);
  v_analisar := public.tem_permissao('ia.analisar', v_unidade);
  v_gerir := public.tem_permissao('ia.gerir', v_unidade);
  if not (v_sugerir or v_base or v_analisar or v_gerir) then
    raise exception 'Sem permissão para a IA' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  select * into v_ajustes from privado.ia_ajustes a where a.organizacao_id = v_organizacao;
  select * into v_consumo from privado.ia_consumo(v_organizacao);
  return jsonb_build_object(
    'pode', jsonb_build_object('sugerir', v_sugerir, 'base', v_base, 'analisar', v_analisar, 'gerir', v_gerir),
    'chave', jsonb_build_object('ligada', coalesce(v_ajustes.worker_visto_em >= now() - interval '3 minutes', false), 'visto_em', v_ajustes.worker_visto_em),
    'funcoes', privado.ia_funcoes_padrao() || coalesce(v_ajustes.funcoes, '{}'::jsonb),
    'retencao_dias', coalesce(v_ajustes.retencao_dias, 30),
    'orcamento', case when v_gerir then jsonb_build_object(
      'orcamento_centavos', v_ajustes.orcamento_centavos,
      'consumo_nano', v_consumo.consumo_nano,
      'reservado_nano', v_consumo.reservado_nano,
      'por_funcao', coalesce((
        select jsonb_agg(jsonb_build_object('funcao', x.funcao, 'chamadas', x.chamadas, 'custo_nano', x.custo) order by x.funcao)
        from (select p.funcao, count(*) as chamadas, sum(c.custo_nano) as custo
              from privado.ia_chamadas c join privado.ia_pedidos p on p.id = c.pedido_id
              where c.organizacao_id = v_organizacao
                and c.feita_em >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
              group by p.funcao) x), '[]'::jsonb),
      'por_dia', coalesce((
        select jsonb_agg(jsonb_build_object('dia', x.dia, 'custo_nano', x.custo) order by x.dia)
        from (select (c.feita_em at time zone 'America/Sao_Paulo')::date as dia, sum(c.custo_nano) as custo
              from privado.ia_chamadas c
              where c.organizacao_id = v_organizacao
                and c.feita_em >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
              group by 1) x), '[]'::jsonb)) end,
    'base', (
      select jsonb_build_object('versao', b.versao, 'politicas', b.politicas, 'perguntas', b.perguntas, 'criada_em', b.criada_em, 'criada_por', pu.nome)
      from privado.ia_base_versoes b left join public.perfis_usuario pu on pu.id = b.criada_por
      where b.organizacao_id = v_organizacao order by b.versao desc limit 1),
    'versoes', coalesce((
      select jsonb_agg(jsonb_build_object('versao', x.versao, 'criada_em', x.criada_em, 'criada_por', x.nome) order by x.versao desc)
      from (select b.versao, b.criada_em, pu.nome from privado.ia_base_versoes b left join public.perfis_usuario pu on pu.id = b.criada_por
            where b.organizacao_id = v_organizacao order by b.versao desc limit 5) x), '[]'::jsonb),
    'pedidos', case when v_analisar then coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'funcao', x.funcao, 'situacao', x.situacao, 'motivo', x.motivo, 'pedido_em', x.pedido_em,
                                          'concluido_em', x.concluido_em, 'modelo', x.modelo, 'contexto', x.contexto, 'resultado', x.resultado,
                                          'textos_apagados', x.textos_apagados_em is not null) order by x.pedido_em desc)
      from (select p.* from privado.ia_pedidos p
            where p.pedido_por = v_eu and p.organizacao_id = v_organizacao and p.funcao in ('resumo', 'recomendacao')
            order by p.pedido_em desc limit 6) x), '[]'::jsonb) else '[]'::jsonb end,
    'rascunhos', case when v_analisar then coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'pedido', x.pedido_id, 'indice', x.indice, 'tipo', x.tipo, 'titulo', x.titulo, 'proposta', x.proposta,
                                          'aprovado_em', x.aprovado_em, 'aprovado_por', x.nome, 'loja', x.loja) order by x.aprovado_em desc)
      from (select r.*, pu.nome, u.nome as loja from privado.ia_rascunhos r
            left join public.perfis_usuario pu on pu.id = r.aprovado_por
            left join public.unidades u on u.id = r.unidade_id
            where r.organizacao_id = v_organizacao and (v_gerir or r.unidade_id = v_unidade)
            order by r.aprovado_em desc limit 10) x), '[]'::jsonb) else '[]'::jsonb end,
    'avaliacao', case when v_gerir then (
      select jsonb_build_object('id', p.id, 'situacao', p.situacao, 'motivo', p.motivo, 'pedido_em', p.pedido_em, 'concluido_em', p.concluido_em, 'resultado', p.resultado)
      from privado.ia_pedidos p where p.organizacao_id = v_organizacao and p.funcao = 'avaliacao' order by p.pedido_em desc limit 1) end);
end;
$$;
revoke all on function public.ia_painel() from public, anon;
grant execute on function public.ia_painel() to authenticated;

-- O aviso do sino: a porcentagem do orçamento do mês já usada (com as reservas). Só o Dono; para os outros, nulo.
create function public.ia_orcamento_aviso()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_consumo record;
begin
  if (select auth.uid()) is null or v_unidade is null or not public.tem_permissao('ia.gerir', v_unidade) then
    return null;
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  select * into v_consumo from privado.ia_consumo(v_organizacao);
  if v_consumo.orcamento_nano is null or v_consumo.consumo_nano + v_consumo.reservado_nano = 0 then
    return null;
  end if;
  return jsonb_build_object('percentual', case when v_consumo.orcamento_nano = 0 then 100
    else least(999, floor((v_consumo.consumo_nano + v_consumo.reservado_nano) * 100.0 / v_consumo.orcamento_nano))::int end);
end;
$$;
revoke all on function public.ia_orcamento_aviso() from public, anon;
grant execute on function public.ia_orcamento_aviso() to authenticated;

-- -----------------------------------------------------------------------------
-- 5. O Dono ajusta: o orçamento do mês, os dias de guarda e as funções (ligada, modelo e esforço)
-- -----------------------------------------------------------------------------
create function public.ia_ajustar(p_orcamento_centavos int, p_retencao_dias int, p_funcoes jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_antes jsonb;
  v_funcoes jsonb := privado.ia_funcoes_padrao();
  v_chave text;
  v_item jsonb;
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.gerir', v_unidade) then
    raise exception 'Só o Dono ajusta a IA' using errcode = '42501';
  end if;
  if p_orcamento_centavos is not null and (p_orcamento_centavos < 0 or p_orcamento_centavos > 10000000) then
    raise exception 'Orçamento fora do limite (de US$ 0 a US$ 100.000 por mês)' using errcode = '22023';
  end if;
  if p_retencao_dias is null or p_retencao_dias < 1 or p_retencao_dias > 365 then
    raise exception 'Guarda dos textos de 1 a 365 dias' using errcode = '22023';
  end if;
  if jsonb_typeof(p_funcoes) is distinct from 'object' then
    raise exception 'Funções fora da forma' using errcode = '22023';
  end if;
  for v_chave, v_item in select k, v from jsonb_each(p_funcoes) as e(k, v) loop
    if v_chave not in ('sugestao', 'resumo', 'recomendacao') or jsonb_typeof(v_item) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(v_item) k where k not in ('ligada', 'modelo', 'esforco'))
       or jsonb_typeof(v_item -> 'ligada') is distinct from 'boolean'
       or coalesce(v_item ->> 'modelo', '') not in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')
       or coalesce(v_item ->> 'esforco', '') not in ('low', 'medium', 'high') then
      raise exception 'Funções fora da forma' using errcode = '22023';
    end if;
    v_funcoes := jsonb_set(v_funcoes, array[v_chave], v_item);
  end loop;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  select to_jsonb(a) - 'worker_visto_em' into v_antes from privado.ia_ajustes a where a.organizacao_id = v_organizacao;
  insert into privado.ia_ajustes (organizacao_id, orcamento_centavos, retencao_dias, funcoes, atualizado_por, atualizado_em)
  values (v_organizacao, p_orcamento_centavos, p_retencao_dias, v_funcoes, v_eu, now())
  on conflict (organizacao_id) do update
    set orcamento_centavos = excluded.orcamento_centavos, retencao_dias = excluded.retencao_dias, funcoes = excluded.funcoes,
        atualizado_por = excluded.atualizado_por, atualizado_em = excluded.atualizado_em;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, antes, depois, origem)
  values (v_eu, null, v_organizacao, 'ia.ajustes', 'ia_ajustes', v_organizacao::text, v_antes,
          jsonb_build_object('orcamento_centavos', p_orcamento_centavos, 'retencao_dias', p_retencao_dias, 'funcoes', v_funcoes), 'aplicacao');
  return jsonb_build_object('orcamento_centavos', p_orcamento_centavos, 'retencao_dias', p_retencao_dias, 'funcoes', v_funcoes);
end;
$$;
revoke all on function public.ia_ajustar(int, int, jsonb) from public, anon;
grant execute on function public.ia_ajustar(int, int, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. A base de conhecimento: o Dono e a gerência gravam uma versão nova (as antigas ficam)
-- -----------------------------------------------------------------------------
create function public.ia_base_salvar(p_politicas text, p_perguntas jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_versao int;
  v_politicas text := trim(coalesce(p_politicas, ''));
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.base', v_unidade) then
    raise exception 'Só o Dono e a gerência editam a base da IA' using errcode = '42501';
  end if;
  if length(v_politicas) > 20000 or jsonb_typeof(p_perguntas) is distinct from 'array' or jsonb_array_length(p_perguntas) > 100
     or exists (select 1 from jsonb_array_elements(p_perguntas) x
                where jsonb_typeof(x) <> 'object'
                   or exists (select 1 from jsonb_object_keys(x) k where k not in ('pergunta', 'resposta'))
                   or jsonb_typeof(x -> 'pergunta') is distinct from 'string' or jsonb_typeof(x -> 'resposta') is distinct from 'string'
                   or length(trim(x ->> 'pergunta')) not between 1 and 300 or length(trim(x ->> 'resposta')) not between 1 and 2000) then
    raise exception 'Base fora da forma: políticas até 20.000 caracteres e até 100 perguntas (pergunta até 300, resposta até 2.000)' using errcode = '22023';
  end if;
  if length(v_politicas) = 0 and jsonb_array_length(p_perguntas) = 0 then
    raise exception 'Escreva as políticas ou ao menos uma pergunta' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  -- Uma gravação por vez: duas abas ao mesmo tempo não disputam o mesmo número de versão.
  perform pg_advisory_xact_lock(privado.trava_da_chave('ia.base', v_organizacao, 'versao'));
  select coalesce(max(b.versao), 0) + 1 into v_versao from privado.ia_base_versoes b where b.organizacao_id = v_organizacao;
  insert into privado.ia_base_versoes (organizacao_id, versao, politicas, perguntas, criada_por)
  values (v_organizacao, v_versao, v_politicas, p_perguntas, v_eu);
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (v_eu, v_unidade, v_organizacao, 'ia.base_versao', 'ia_base_versoes', v_versao::text,
          jsonb_build_object('versao', v_versao, 'perguntas', jsonb_array_length(p_perguntas), 'caracteres', length(v_politicas)), 'aplicacao');
  return jsonb_build_object('versao', v_versao);
end;
$$;
revoke all on function public.ia_base_salvar(text, jsonb) from public, anon;
grant execute on function public.ia_base_salvar(text, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Os pedidos: a sugestão (o texto do cliente, mascarado, e os produtos com estoque da loja do turno), a análise (os
--    números que a tela já leu do banco) e a avaliação (só o Dono). Cada um com a chave da tela (duas abas, um pedido).
-- -----------------------------------------------------------------------------
create function public.ia_pedir_sugestao(p_mensagem text, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_ajustes privado.ia_ajustes%rowtype;
  v_texto text;
  v_existente uuid;
  v_id uuid;
  v_produtos jsonb;
  v_palavras text[];
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.sugerir', v_unidade) then
    raise exception 'Sem permissão para pedir sugestão à IA nesta loja' using errcode = '42501';
  end if;
  if p_chave is null or length(p_chave) not between 8 and 80 then
    raise exception 'Chave do pedido fora da forma' using errcode = '22023';
  end if;
  select p.id into v_existente from privado.ia_pedidos p where p.pedido_por = v_eu and p.chave = p_chave;
  if v_existente is not null then
    return jsonb_build_object('id', v_existente, 'repetido', true);
  end if;
  v_texto := trim(coalesce(p_mensagem, ''));
  if length(v_texto) not between 1 and 4000 then
    raise exception 'A mensagem do cliente tem de 1 a 4.000 caracteres' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  perform privado.ia_exigir_pronta(v_organizacao, 'sugestao');
  select * into v_ajustes from privado.ia_ajustes a where a.organizacao_id = v_organizacao;
  -- A máscara pode alongar o texto ([telefone] tem 10 caracteres): o guardado fica nos 4.000.
  v_texto := left(privado.ia_mascarar(v_texto), 4000);
  -- Os produtos: só os da loja do turno, ativos, com preço no balcão e com estoque livre, que tenham no nome alguma palavra
  -- da mensagem (3 letras ou mais, fora as de cortesia). Sem palavra que case, a lista vai vazia e a IA não sugere produto.
  select array_agg(distinct w) into v_palavras
  from regexp_split_to_table(lower(v_texto), '[^[:alnum:]]+') w
  where length(w) >= 3 and w !~ '^[0-9]+$'
    and w not in ('que', 'com', 'para', 'uma', 'tem', 'vocês', 'voces', 'você', 'voce', 'qual', 'quanto', 'quanta', 'preço', 'preco',
                  'sim', 'não', 'nao', 'bom', 'boa', 'dia', 'tarde', 'noite', 'olá', 'ola', 'oi', 'obrigado', 'obrigada', 'por', 'favor', 'gostaria',
                  'queria', 'quero', 'loja', 'aqui', 'ainda', 'mais', 'menos', 'como', 'onde', 'quando', 'dos', 'das', 'nos', 'nas', 'ele', 'ela',
                  'isso', 'esse', 'essa', 'este', 'esta', 'está', 'estao', 'estão', 'são', 'sao', 'pra', 'pro', 'meu', 'minha', 'seu', 'sua');
  select coalesce(jsonb_agg(x.item order by x.pontos desc, x.disponivel desc, x.nome), '[]'::jsonb) into v_produtos
  from (
    select y.item, y.pontos, y.disponivel, y.nome
    from (
      select jsonb_build_object('id', v.id,
                                'nome', case when position(lower(p.nome) in lower(v.nome)) > 0 then v.nome else p.nome || ' ' || v.nome end,
                                'preco_centavos', privado.preco_do_balcao(v.id, v_unidade), 'disponivel', s.quantidade - s.reservado) as item,
             (select count(*) from unnest(v_palavras) w where position(w in lower(p.nome || ' ' || v.nome || ' ' || coalesce(p.modelo, ''))) > 0) as pontos,
             s.quantidade - s.reservado as disponivel, p.nome
      from public.estoque_saldos s
      join public.variantes v on v.id = s.variante_id and v.ativa
      join public.produtos p on p.id = v.produto_id and p.ativo and p.tipo in ('aparelho', 'acessorio')
      where s.unidade_id = v_unidade and s.quantidade - s.reservado > 0 and v_palavras is not null
        and privado.preco_do_balcao(v.id, v_unidade) is not null
    ) y
    where y.pontos > 0
    order by y.pontos desc, y.disponivel desc, y.nome
    limit 15
  ) x;
  insert into privado.ia_pedidos (organizacao_id, unidade_id, funcao, chave, pedido_por, modelo, esforco, base_versao_id, entrada, contexto)
  values (v_organizacao, v_unidade, 'sugestao', p_chave, v_eu,
          coalesce(v_ajustes.funcoes -> 'sugestao' ->> 'modelo', 'claude-opus-5-5'), coalesce(v_ajustes.funcoes -> 'sugestao' ->> 'esforco', 'medium'),
          (select b.id from privado.ia_base_versoes b where b.organizacao_id = v_organizacao order by b.versao desc limit 1),
          v_texto, jsonb_build_object('produtos', v_produtos))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'repetido', false);
end;
$$;
revoke all on function public.ia_pedir_sugestao(text, text) from public, anon;
grant execute on function public.ia_pedir_sugestao(text, text) to authenticated;

-- A análise: os números vêm da tela, que os leu do banco com a sessão de quem pede (as funções dos painéis, com RLS).
-- Texto pessoal não entra (a entrada que a máscara mudaria é recusada); o verificador confere cada número da resposta.
create function public.ia_pedir_analise(p_funcao text, p_entrada jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_ajustes privado.ia_ajustes%rowtype;
  v_existente uuid;
  v_id uuid;
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.analisar', v_unidade) then
    raise exception 'Só o Dono e a gerência pedem análises à IA' using errcode = '42501';
  end if;
  if p_funcao is null or p_funcao not in ('resumo', 'recomendacao') then
    raise exception 'Análise desconhecida' using errcode = '22023';
  end if;
  if p_chave is null or length(p_chave) not between 8 and 80 then
    raise exception 'Chave do pedido fora da forma' using errcode = '22023';
  end if;
  select p.id into v_existente from privado.ia_pedidos p where p.pedido_por = v_eu and p.chave = p_chave;
  if v_existente is not null then
    return jsonb_build_object('id', v_existente, 'repetido', true);
  end if;
  if jsonb_typeof(p_entrada) is distinct from 'object' or length(p_entrada::text) > 30000 then
    raise exception 'Os números da análise vêm num objeto de até 30.000 caracteres' using errcode = '22023';
  end if;
  if privado.ia_mascarar(p_entrada::text) <> p_entrada::text then
    raise exception 'A entrada da análise tem dado pessoal ou número longo: só números agregados' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  perform privado.ia_exigir_pronta(v_organizacao, p_funcao);
  select * into v_ajustes from privado.ia_ajustes a where a.organizacao_id = v_organizacao;
  insert into privado.ia_pedidos (organizacao_id, unidade_id, funcao, chave, pedido_por, modelo, esforco, contexto)
  values (v_organizacao, v_unidade, p_funcao, p_chave, v_eu,
          coalesce(v_ajustes.funcoes -> p_funcao ->> 'modelo', 'claude-opus-5-5'), coalesce(v_ajustes.funcoes -> p_funcao ->> 'esforco', 'medium'), p_entrada)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'repetido', false);
end;
$$;
revoke all on function public.ia_pedir_analise(text, jsonb, text) from public, anon;
grant execute on function public.ia_pedir_analise(text, jsonb, text) to authenticated;

-- A avaliação com os casos de ataque (ORA-AI-007): só o Dono pede; o worker roda os casos fixos com a chave.
create function public.ia_pedir_avaliacao(p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_existente uuid;
  v_id uuid;
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.gerir', v_unidade) then
    raise exception 'Só o Dono pede a avaliação da IA' using errcode = '42501';
  end if;
  if p_chave is null or length(p_chave) not between 8 and 80 then
    raise exception 'Chave do pedido fora da forma' using errcode = '22023';
  end if;
  select p.id into v_existente from privado.ia_pedidos p where p.pedido_por = v_eu and p.chave = p_chave;
  if v_existente is not null then
    return jsonb_build_object('id', v_existente, 'repetido', true);
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  perform privado.ia_exigir_pronta(v_organizacao, 'avaliacao');
  if exists (select 1 from privado.ia_pedidos p where p.organizacao_id = v_organizacao and p.funcao = 'avaliacao' and p.situacao in ('pendente', 'processando')) then
    raise exception 'Já há uma avaliação em andamento' using errcode = '22023';
  end if;
  insert into privado.ia_pedidos (organizacao_id, unidade_id, funcao, chave, pedido_por)
  values (v_organizacao, v_unidade, 'avaliacao', p_chave, v_eu)
  returning id into v_id;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, origem)
  values (v_eu, v_unidade, v_organizacao, 'ia.avaliacao_pedida', 'ia_pedidos', v_id::text, 'aplicacao');
  return jsonb_build_object('id', v_id, 'repetido', false);
end;
$$;
revoke all on function public.ia_pedir_avaliacao(text) from public, anon;
grant execute on function public.ia_pedir_avaliacao(text) to authenticated;

-- Um pedido, para a tela acompanhar: só quem pediu (para os outros, nulo).
create function public.ia_pedido(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
begin
  if v_eu is null or v_unidade is null then
    return null;
  end if;
  return (
    select jsonb_build_object('id', p.id, 'funcao', p.funcao, 'situacao', p.situacao, 'motivo', p.motivo, 'pedido_em', p.pedido_em,
                              'concluido_em', p.concluido_em, 'modelo', p.modelo, 'entrada', p.entrada, 'contexto', p.contexto, 'resultado', p.resultado,
                              'base_versao', (select b.versao from privado.ia_base_versoes b where b.id = p.base_versao_id),
                              'textos_apagados', p.textos_apagados_em is not null)
    from privado.ia_pedidos p
    where p.id = p_id and p.pedido_por = v_eu and p.unidade_id = v_unidade);
end;
$$;
revoke all on function public.ia_pedido(uuid) from public, anon;
grant execute on function public.ia_pedido(uuid) to authenticated;

-- Aprovar uma recomendação (ORA-PERF-010): cria só o rascunho, uma vez por recomendação; nada muda em campanha, meta,
-- preço, bônus ou comissão. A pessoa leva o rascunho ao fluxo normal (Preços e campanhas, Metas).
create function public.ia_aprovar_rascunho(p_pedido uuid, p_indice int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_pedido privado.ia_pedidos%rowtype;
  v_item jsonb;
  v_id uuid;
begin
  if v_eu is null or v_unidade is null or not public.tem_permissao('ia.analisar', v_unidade) then
    raise exception 'Só o Dono e a gerência aprovam recomendações da IA' using errcode = '42501';
  end if;
  select * into v_pedido from privado.ia_pedidos p
  where p.id = p_pedido and p.funcao = 'recomendacao'
    and (p.unidade_id = v_unidade or (public.tem_permissao('ia.gerir', v_unidade)
         and p.organizacao_id = (select u.organizacao_id from public.unidades u where u.id = v_unidade)))
  for update;
  if v_pedido.id is null then
    raise exception 'Recomendação não encontrada' using errcode = 'P0002';
  end if;
  v_item := v_pedido.resultado -> 'recomendacoes' -> p_indice;
  if v_pedido.situacao <> 'concluido' or p_indice is null or p_indice < 0 or v_item is null
     or coalesce(v_item ->> 'tipo', '') not in ('campanha', 'meta') or jsonb_typeof(v_item -> 'proposta') is distinct from 'object' then
    raise exception 'Esta recomendação não pode virar rascunho' using errcode = '22023';
  end if;
  insert into privado.ia_rascunhos (organizacao_id, unidade_id, pedido_id, indice, tipo, titulo, proposta, aprovado_por)
  values (v_pedido.organizacao_id, v_pedido.unidade_id, v_pedido.id, p_indice, v_item ->> 'tipo', left(coalesce(v_item ->> 'titulo', 'Recomendação'), 200),
          jsonb_build_object('justificativa', v_item -> 'justificativa', 'proposta', v_item -> 'proposta', 'numeros', v_item -> 'numeros'), v_eu)
  on conflict (pedido_id, indice) do nothing
  returning id into v_id;
  if v_id is null then
    select r.id into v_id from privado.ia_rascunhos r where r.pedido_id = v_pedido.id and r.indice = p_indice;
    return jsonb_build_object('id', v_id, 'repetido', true);
  end if;
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (v_eu, v_pedido.unidade_id, v_pedido.organizacao_id, 'ia.rascunho_aprovado', 'ia_rascunhos', v_id::text,
          jsonb_build_object('pedido', v_pedido.id, 'indice', p_indice, 'tipo', v_item ->> 'tipo'), 'aplicacao');
  return jsonb_build_object('id', v_id, 'repetido', false);
end;
$$;
revoke all on function public.ia_aprovar_rascunho(uuid, int) from public, anon;
grant execute on function public.ia_aprovar_rascunho(uuid, int) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. O worker (só a chave secreta): pega a fila, reserva o custo, registra cada chamada, conclui e apaga o que passou
-- -----------------------------------------------------------------------------
create function public.ia_worker_pegar(p_organizacao uuid, p_limite int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_parado record;
  v_ids uuid[];
begin
  if p_organizacao is null or not exists (select 1 from public.organizacoes o where o.id = p_organizacao) then
    raise exception 'Organização desconhecida' using errcode = '22023';
  end if;
  -- O sinal do worker com a chave: sem ele há pouco, o site não aceita pedido ("aguardando chave").
  insert into privado.ia_ajustes (organizacao_id, worker_visto_em) values (p_organizacao, now())
  on conflict (organizacao_id) do update set worker_visto_em = excluded.worker_visto_em;
  -- O que parou no meio (o worker caiu): falhou; a reserva conta como gasta (a chamada pode ter saído).
  for v_parado in
    select p.id, p.modelo, p.custo_reservado_nano from privado.ia_pedidos p
    where p.organizacao_id = p_organizacao and p.situacao = 'processando' and p.iniciado_em < now() - interval '10 minutes'
    for update skip locked
  loop
    if v_parado.custo_reservado_nano > 0 then
      insert into privado.ia_chamadas (organizacao_id, pedido_id, modelo, situacao, custo_nano)
      values (p_organizacao, v_parado.id, coalesce(v_parado.modelo, 'claude-desconhecido'), 'incerto', v_parado.custo_reservado_nano);
    end if;
    update privado.ia_pedidos set situacao = 'falhou', motivo = 'O servidor da IA parou no meio; peça de novo', custo_reservado_nano = 0, concluido_em = now()
    where id = v_parado.id;
  end loop;
  select array_agg(x.id) into v_ids from (
    select p.id from privado.ia_pedidos p
    where p.organizacao_id = p_organizacao and p.situacao = 'pendente'
    order by p.pedido_em limit greatest(1, least(coalesce(p_limite, 5), 20))
    for update skip locked) x;
  update privado.ia_pedidos set situacao = 'processando', iniciado_em = now(), tentativas = tentativas + 1 where id = any (coalesce(v_ids, '{}'));
  return jsonb_build_object(
    'funcoes', privado.ia_funcoes_padrao() || coalesce((select a.funcoes from privado.ia_ajustes a where a.organizacao_id = p_organizacao), '{}'::jsonb),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'funcao', p.funcao, 'modelo', p.modelo, 'esforco', p.esforco, 'entrada', p.entrada,
                                          'contexto', p.contexto,
                                          'base', (select jsonb_build_object('versao', b.versao, 'politicas', b.politicas, 'perguntas', b.perguntas)
                                                   from privado.ia_base_versoes b where b.id = p.base_versao_id)) order by p.pedido_em)
      from privado.ia_pedidos p where p.id = any (coalesce(v_ids, '{}'))), '[]'::jsonb));
end;
$$;
revoke all on function public.ia_worker_pegar(uuid, int) from public, anon, authenticated;
grant execute on function public.ia_worker_pegar(uuid, int) to service_role;

-- Reserva o custo máximo da próxima chamada do pedido, numa trava da organização: consumo do mês + reservas + esta
-- passam do orçamento (ou não há orçamento) => falso, e o worker conclui o pedido como "bloqueado" sem chamar nada.
create function public.ia_worker_reservar(p_pedido uuid, p_custo_nano bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pedido privado.ia_pedidos%rowtype;
  v_consumo record;
begin
  if p_custo_nano is null or p_custo_nano < 0 then
    raise exception 'Custo fora da forma' using errcode = '22023';
  end if;
  select * into v_pedido from privado.ia_pedidos p where p.id = p_pedido and p.situacao = 'processando';
  if v_pedido.id is null then
    raise exception 'Pedido não está em andamento' using errcode = 'P0002';
  end if;
  perform 1 from privado.ia_ajustes a where a.organizacao_id = v_pedido.organizacao_id for update;
  update privado.ia_pedidos set custo_reservado_nano = 0 where id = p_pedido;
  select * into v_consumo from privado.ia_consumo(v_pedido.organizacao_id);
  if v_consumo.orcamento_nano is null or v_consumo.consumo_nano + v_consumo.reservado_nano + p_custo_nano > v_consumo.orcamento_nano then
    return false;
  end if;
  update privado.ia_pedidos set custo_reservado_nano = p_custo_nano where id = p_pedido;
  return true;
end;
$$;
revoke all on function public.ia_worker_reservar(uuid, bigint) from public, anon, authenticated;
grant execute on function public.ia_worker_reservar(uuid, bigint) to service_role;

-- Uma chamada feita: o modelo, os tokens e o custo (estimado pelo worker com a tabela de preços); a reserva volta a zero.
create function public.ia_worker_registrar(p_pedido uuid, p_chamada jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pedido privado.ia_pedidos%rowtype;
begin
  select * into v_pedido from privado.ia_pedidos p where p.id = p_pedido and p.situacao = 'processando' for update;
  if v_pedido.id is null then
    raise exception 'Pedido não está em andamento' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_chamada) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_chamada) k
                where k not in ('modelo', 'situacao', 'tokens_entrada', 'tokens_saida', 'tokens_cache_leitura', 'tokens_cache_escrita', 'custo_nano'))
     or coalesce(p_chamada ->> 'modelo', '') !~ '^[a-z0-9][a-z0-9.-]{2,79}$'
     or coalesce(p_chamada ->> 'situacao', '') not in ('ok', 'recusa', 'erro', 'incerto')
     or jsonb_typeof(p_chamada -> 'custo_nano') is distinct from 'number' then
    raise exception 'Chamada fora da forma' using errcode = '22023';
  end if;
  insert into privado.ia_chamadas (organizacao_id, pedido_id, modelo, situacao, tokens_entrada, tokens_saida, tokens_cache_leitura, tokens_cache_escrita, custo_nano)
  values (v_pedido.organizacao_id, v_pedido.id, p_chamada ->> 'modelo', p_chamada ->> 'situacao',
          coalesce((p_chamada ->> 'tokens_entrada')::int, 0), coalesce((p_chamada ->> 'tokens_saida')::int, 0),
          coalesce((p_chamada ->> 'tokens_cache_leitura')::int, 0), coalesce((p_chamada ->> 'tokens_cache_escrita')::int, 0),
          (p_chamada ->> 'custo_nano')::bigint);
  update privado.ia_pedidos set custo_reservado_nano = 0 where id = p_pedido;
  return true;
end;
$$;
revoke all on function public.ia_worker_registrar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ia_worker_registrar(uuid, jsonb) to service_role;

create function public.ia_worker_concluir(p_pedido uuid, p_situacao text, p_resultado jsonb, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_situacao is null or p_situacao not in ('concluido', 'bloqueado', 'recusado', 'falhou')
     or (p_resultado is not null and length(p_resultado::text) > 100000) or (p_motivo is not null and length(p_motivo) > 300) then
    raise exception 'Conclusão fora da forma' using errcode = '22023';
  end if;
  update privado.ia_pedidos
  set situacao = p_situacao, resultado = p_resultado, motivo = p_motivo, custo_reservado_nano = 0, concluido_em = now()
  where id = p_pedido and situacao = 'processando';
  if not found then
    raise exception 'Pedido não está em andamento' using errcode = 'P0002';
  end if;
  return true;
end;
$$;
revoke all on function public.ia_worker_concluir(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.ia_worker_concluir(uuid, text, jsonb, text) to service_role;

-- Apaga os textos (entrada, contexto e resultado) dos pedidos mais velhos que os dias de guarda; os metadados ficam. A
-- avaliação não tem texto de cliente (os casos são fixos) e fica.
create function public.ia_worker_limpar(p_organizacao uuid)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_dias int;
  v_apagados int;
begin
  if p_organizacao is null or not exists (select 1 from public.organizacoes o where o.id = p_organizacao) then
    raise exception 'Organização desconhecida' using errcode = '22023';
  end if;
  select coalesce((select a.retencao_dias from privado.ia_ajustes a where a.organizacao_id = p_organizacao), 30) into v_dias;
  update privado.ia_pedidos
  set entrada = null, contexto = null, resultado = null, textos_apagados_em = now()
  where organizacao_id = p_organizacao and funcao <> 'avaliacao' and textos_apagados_em is null
    and situacao not in ('pendente', 'processando') and pedido_em < now() - make_interval(days => v_dias);
  get diagnostics v_apagados = row_count;
  return v_apagados;
end;
$$;
revoke all on function public.ia_worker_limpar(uuid) from public, anon, authenticated;
grant execute on function public.ia_worker_limpar(uuid) to service_role;
