-- Restaura as definições anteriores das três RPCs de 20261111193816.
-- As oportunidades, os vínculos e seus eventos permanecem como estavam.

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

  insert into public.oportunidades (organizacao_id, unidade_id, cliente_id, origem, campanha, interesse, valor_estimado_centavos, atendente_id, responsavel_id,
                                    proximo_passo, proximo_passo_em, chave, conteudo, criado_por)
  values (v_organizacao, v_unidade, p_cliente, v_origem, v_campanha, v_interesse, v_valor, (select auth.uid()), v_responsavel,
          v_passo.texto, v_passo.quando, trim(p_chave), v_conteudo, (select auth.uid()))
  returning id, numero into v_id, v_numero;
  perform privado.crm_evento(v_id, v_organizacao, 'criada', null, 'novo', v_interesse);
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'repetida', false);
end;
$$;

create or replace function public.oportunidade_mover(p_oportunidade uuid, p_etapa text, p_dados jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_o public.oportunidades;
  v_dados jsonb := coalesce(p_dados, '{}'::jsonb);
  v_passo record;
  v_motivo_perda text := nullif(trim(coalesce(v_dados ->> 'motivo_perda', '')), '');
  v_observacao text := nullif(regexp_replace(trim(coalesce(v_dados ->> 'observacao', '')), '\s+', ' ', 'g'), '');
  v_venda uuid;
  v_fechada boolean;
begin
  select * into v_o from public.oportunidades o where o.id = p_oportunidade for no key update;
  if not found or not privado.crm_pode_conduzir(v_o.unidade_id, v_o.responsavel_id) then
    raise exception 'Oportunidade não encontrada para você' using errcode = 'P0002';
  end if;
  if p_etapa is null or p_etapa not in ('novo', 'contato', 'proposta', 'negociacao', 'ganha', 'perdida') then
    raise exception 'Etapa desconhecida' using errcode = '22023';
  end if;
  if jsonb_typeof(v_dados) <> 'object' then
    raise exception 'Dados inválidos' using errcode = '22023';
  end if;
  if v_observacao is not null and length(v_observacao) > 300 then
    raise exception 'Observação: até 300 letras' using errcode = '22023';
  end if;
  v_fechada := v_o.etapa in ('ganha', 'perdida');

  -- Reabrir: só a gerência, com motivo.
  if v_fechada and p_etapa not in ('ganha', 'perdida') then
    if not public.tem_permissao('crm.gerir', v_o.unidade_id) then
      raise exception 'Reabrir oportunidade é da gerência' using errcode = '42501';
    end if;
    perform privado.exigir_motivo(v_dados ->> 'motivo');
    select * into v_passo from privado.crm_proximo_passo(v_dados);
    update public.oportunidades o set etapa = p_etapa, encerrado_em = null, motivo_perda = null, observacao_encerramento = null, venda_id = null,
      proximo_passo = v_passo.texto, proximo_passo_em = v_passo.quando, atualizado_em = now()
    where o.id = v_o.id;
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'reaberta', v_o.etapa, p_etapa, trim(v_dados ->> 'motivo'));
    return true;
  end if;
  if v_fechada then
    if p_etapa = v_o.etapa then
      return false;
    end if;
    raise exception 'Oportunidade encerrada: reabra antes de mudar' using errcode = '22023';
  end if;

  if p_etapa = 'perdida' then
    if v_motivo_perda is null or v_motivo_perda not in ('preco', 'sem_estoque', 'concorrencia', 'credito_negado', 'sem_resposta', 'desistiu', 'outro') then
      raise exception 'Escolha o motivo da perda' using errcode = '22023';
    end if;
    if v_motivo_perda = 'outro' and length(coalesce(v_observacao, '')) < 5 then
      raise exception 'Motivo "outro": explique na observação' using errcode = '22023';
    end if;
    update public.oportunidades o set etapa = 'perdida', motivo_perda = v_motivo_perda, observacao_encerramento = v_observacao,
      proximo_passo = null, proximo_passo_em = null, encerrado_em = now(), atualizado_em = now()
    where o.id = v_o.id;
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'etapa', v_o.etapa, 'perdida', concat_ws(': ', v_motivo_perda, v_observacao));
    return true;
  end if;

  if p_etapa = 'ganha' then
    if nullif(trim(coalesce(v_dados ->> 'venda', '')), '') is not null then
      begin
        v_venda := (v_dados ->> 'venda')::uuid;
      exception when others then
        raise exception 'Venda inválida' using errcode = '22023';
      end;
      if not exists (select 1 from public.vendas v where v.id = v_venda and v.organizacao_id = v_o.organizacao_id and v.situacao = 'concluida'
                     and v.cliente_id = v_o.cliente_id) then
        raise exception 'A venda precisa estar concluída e ligada ao mesmo cliente' using errcode = '22023';
      end if;
    end if;
    update public.oportunidades o set etapa = 'ganha', venda_id = v_venda, observacao_encerramento = v_observacao,
      proximo_passo = null, proximo_passo_em = null, encerrado_em = now(), atualizado_em = now()
    where o.id = v_o.id;
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'etapa', v_o.etapa, 'ganha', v_observacao);
    return true;
  end if;

  -- Etapa aberta: muda a etapa e/ou o próximo passo (o que vier).
  select * into v_passo from privado.crm_proximo_passo(v_dados, v_o.proximo_passo_em);
  if p_etapa = v_o.etapa and v_passo.texto is not distinct from v_o.proximo_passo and v_passo.quando is not distinct from v_o.proximo_passo_em then
    return false;
  end if;
  update public.oportunidades o set etapa = p_etapa, proximo_passo = v_passo.texto, proximo_passo_em = v_passo.quando, atualizado_em = now()
  where o.id = v_o.id;
  if p_etapa <> v_o.etapa then
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'etapa', v_o.etapa, p_etapa, v_observacao);
  end if;
  if v_passo.texto is distinct from v_o.proximo_passo or v_passo.quando is distinct from v_o.proximo_passo_em then
    perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'proximo_passo', v_o.proximo_passo, v_passo.texto,
      case when v_passo.quando is not null then to_char(v_passo.quando at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') end);
  end if;
  return true;
end;
$$;

create or replace function public.oportunidade_atribuir(p_oportunidade uuid, p_responsavel uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := privado.exigir_motivo(p_motivo);
  v_o public.oportunidades;
begin
  select * into v_o from public.oportunidades o where o.id = p_oportunidade for no key update;
  if not found or not public.tem_permissao('crm.gerir', v_o.unidade_id) then
    raise exception 'Oportunidade não encontrada para você' using errcode = 'P0002';
  end if;
  if v_o.etapa in ('ganha', 'perdida') then
    raise exception 'Oportunidade encerrada não muda de responsável' using errcode = '22023';
  end if;
  if p_responsavel is null or not privado.crm_atende_na_loja(p_responsavel, v_o.unidade_id) then
    raise exception 'O responsável precisa atender nesta loja' using errcode = '22023';
  end if;
  if p_responsavel = v_o.responsavel_id then
    return false;
  end if;
  perform set_config('ora.motivo', 'Responsável da oportunidade: ' || v_motivo, true);
  update public.oportunidades o set responsavel_id = p_responsavel, atualizado_em = now() where o.id = v_o.id;
  perform privado.crm_evento(v_o.id, v_o.organizacao_id, 'responsavel', v_o.responsavel_id::text, p_responsavel::text, v_motivo);
  return true;
end;
$$;
