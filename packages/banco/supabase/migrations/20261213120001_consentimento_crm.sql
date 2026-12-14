-- =============================================================================
-- CRM-007 (LGPD): consentimento do cliente em oportunidades e atividades.
-- O formulário já envia o campo "consentimento"; aqui se persiste no banco.
-- Reversão: supabase/reversao/20261213120001_consentimento_crm.sql
-- =============================================================================

alter table public.oportunidades add column if not exists consentimento boolean;
comment on column public.oportunidades.consentimento is 'CRM-007: consentimento do cliente para contato e marketing.';

alter table public.atividades add column if not exists consentimento boolean;
comment on column public.atividades.consentimento is 'CRM-007: consentimento do cliente para contato e marketing referente à atividade.';

-- oportunidade_registrar: capturar consentimento de p_dados
create or replace function public.oportunidade_registrar(p_cliente uuid, p_dados jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_conteudo text := md5(concat_ws('|', p_cliente, coalesce(p_dados, '{}'::jsonb)::text));
  v_existente public.oportunidades;
  v_origem text := nullif(trim(coalesce(p_dados ->> 'origem', '')), '');
  v_campanha text := nullif(regexp_replace(trim(coalesce(p_dados ->> 'campanha', '')), '\s+', ' ', 'g'), '');
  v_interesse text := regexp_replace(trim(coalesce(p_dados ->> 'interesse', '')), '\s+', ' ', 'g');
  v_valor bigint;
  v_consentimento boolean;
  v_passo record;
  v_responsavel uuid;
  v_id uuid;
  v_numero bigint;
begin
  if v_unidade is null or not public.tem_permissao('crm.atender', v_unidade) then
    raise exception 'Sem permissão para registrar oportunidades nesta loja' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados da oportunidade inválidos' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('oportunidades', v_organizacao, trim(p_chave)));
  select * into v_existente from public.oportunidades o where o.organizacao_id = v_organizacao and o.chave = trim(p_chave);
  if found then
    if v_existente.conteudo <> v_conteudo then
      raise exception 'Chave de idempotência já usada em outra oportunidade' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', v_existente.id, 'numero', v_existente.numero, 'repetida', true);
  end if;
  if not exists (select 1 from public.clientes c where c.id = p_cliente and c.organizacao_id = v_organizacao and c.situacao = 'ativo') then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  if v_origem is null or v_origem not in ('loja', 'whatsapp', 'instagram', 'facebook', 'google', 'site', 'indicacao', 'telefone', 'outro') then
    raise exception 'Informe a origem do contato' using errcode = '22023';
  end if;
  if v_campanha is not null and length(v_campanha) not between 2 and 120 then
    raise exception 'Campanha: de 2 a 120 letras' using errcode = '22023';
  end if;
  if length(v_interesse) not between 3 and 200 then
    raise exception 'Descreva o interesse (de 3 a 200 letras), por exemplo "Galaxy A15 e chip"' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_dados ->> 'valor_estimado', '')), '') is not null then
    begin
      v_valor := (p_dados ->> 'valor_estimado')::bigint;
    exception when others then
      raise exception 'Valor estimado inválido' using errcode = '22023';
    end;
    if v_valor not between 0 and 100000000 then
      raise exception 'Valor estimado inválido' using errcode = '22023';
    end if;
  end if;
  select * into v_passo from privado.crm_proximo_passo(p_dados);
  v_responsavel := coalesce(nullif(p_dados ->> 'responsavel', '')::uuid, (select auth.uid()));
  if v_responsavel <> (select auth.uid()) then
    if not public.tem_permissao('crm.gerir', v_unidade) then
      raise exception 'Só a gerência registra oportunidade para outra pessoa' using errcode = '42501';
    end if;
    if not privado.crm_atende_na_loja(v_responsavel, v_unidade) then
      raise exception 'O responsável precisa atender nesta loja' using errcode = '22023';
    end if;
  end if;
  -- CRM-007: consentimento opcional (null = não informado)
  begin
    v_consentimento := nullif(p_dados ->> 'consentimento', '')::boolean;
  exception when others then
    v_consentimento := null;
  end;

  insert into public.oportunidades (organizacao_id, unidade_id, cliente_id, origem, campanha, interesse, valor_estimado_centavos, atendente_id, responsavel_id,
                                    proximo_passo, proximo_passo_em, chave, conteudo, criado_por, consentimento)
  values (v_organizacao, v_unidade, p_cliente, v_origem, v_campanha, v_interesse, v_valor, (select auth.uid()), v_responsavel,
          v_passo.texto, v_passo.quando, trim(p_chave), v_conteudo, (select auth.uid()), v_consentimento)
  returning id, numero into v_id, v_numero;
  perform privado.crm_evento(v_id, v_organizacao, 'criada', null, 'novo', v_interesse);
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'repetida', false);
end;
$$;

-- atividade_criar: capturar consentimento de p_dados
create or replace function public.atividade_criar(p_dados jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_conteudo text := md5(coalesce(p_dados, '{}'::jsonb)::text);
  v_existente public.atividades;
  v_tipo text := nullif(trim(coalesce(p_dados ->> 'tipo', '')), '');
  v_descricao text := regexp_replace(trim(coalesce(p_dados ->> 'descricao', '')), '\s+', ' ', 'g');
  v_vence timestamptz;
  v_o public.oportunidades;
  v_cliente uuid;
  v_responsavel uuid;
  v_consentimento boolean;
  v_id uuid;
begin
  if v_unidade is null or not public.tem_permissao('crm.atender', v_unidade) then
    raise exception 'Sem permissão para a agenda desta loja' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados da atividade inválidos' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('atividades', v_organizacao, trim(p_chave)));
  select * into v_existente from public.atividades a where a.organizacao_id = v_organizacao and a.chave = trim(p_chave);
  if found then
    if v_existente.conteudo <> v_conteudo then
      raise exception 'Chave de idempotência já usada em outra atividade' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', v_existente.id, 'repetida', true);
  end if;
  if v_tipo is null or v_tipo not in ('ligacao', 'mensagem', 'visita', 'tarefa') then
    raise exception 'Escolha o tipo da atividade' using errcode = '22023';
  end if;
  if length(v_descricao) not between 3 and 200 then
    raise exception 'Descreva a atividade (de 3 a 200 letras)' using errcode = '22023';
  end if;
  begin
    v_vence := (p_dados ->> 'vence_em')::timestamptz;
  exception when others then
    raise exception 'Data de vencimento inválida' using errcode = '22023';
  end;
  if v_vence is null or v_vence < now() - interval '1 day' or v_vence > now() + interval '1 year' then
    raise exception 'O vencimento vai de hoje até um ano' using errcode = '22023';
  end if;
  if nullif(p_dados ->> 'oportunidade', '') is not null then
    begin
      select * into v_o from public.oportunidades o where o.id = (p_dados ->> 'oportunidade')::uuid;
    exception when invalid_text_representation then
      raise exception 'Oportunidade inválida' using errcode = '22023';
    end;
    if v_o.id is null or v_o.unidade_id <> v_unidade or not privado.crm_pode_conduzir(v_o.unidade_id, v_o.responsavel_id) then
      raise exception 'Oportunidade não encontrada para você' using errcode = 'P0002';
    end if;
    if v_o.etapa in ('ganha', 'perdida') then
      raise exception 'Oportunidade encerrada não recebe atividade' using errcode = '22023';
    end if;
    v_cliente := v_o.cliente_id;
  elsif nullif(p_dados ->> 'cliente', '') is not null then
    begin
      v_cliente := (p_dados ->> 'cliente')::uuid;
    exception when invalid_text_representation then
      raise exception 'Cliente inválido' using errcode = '22023';
    end;
    if not exists (select 1 from public.clientes c where c.id = v_cliente and c.organizacao_id = v_organizacao and c.situacao = 'ativo') then
      raise exception 'Cliente não encontrado' using errcode = 'P0002';
    end if;
  end if;
  begin
    v_responsavel := coalesce(nullif(p_dados ->> 'responsavel', '')::uuid, (select auth.uid()));
  exception when invalid_text_representation then
    raise exception 'Responsável inválido' using errcode = '22023';
  end;
  if v_responsavel <> (select auth.uid()) then
    if not public.tem_permissao('crm.gerir', v_unidade) then
      raise exception 'Só a gerência agenda atividade para outra pessoa' using errcode = '42501';
    end if;
    if not privado.crm_atende_na_loja(v_responsavel, v_unidade) then
      raise exception 'O responsável precisa atender nesta loja' using errcode = '22023';
    end if;
  end if;
  -- CRM-007: consentimento opcional (null = não informado)
  begin
    v_consentimento := nullif(p_dados ->> 'consentimento', '')::boolean;
  exception when others then
    v_consentimento := null;
  end;

  insert into public.atividades (organizacao_id, unidade_id, oportunidade_id, cliente_id, tipo, descricao, vence_em, responsavel_id, chave, conteudo, criado_por, consentimento)
  values (v_organizacao, v_unidade, v_o.id, v_cliente, v_tipo, v_descricao, v_vence, v_responsavel, trim(p_chave), v_conteudo, (select auth.uid()), v_consentimento)
  returning id into v_id;
  if v_o.id is not null then
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'atividade', null, 'aberta', v_descricao);
  end if;
  return jsonb_build_object('id', v_id, 'repetida', false);
end;
$$;
