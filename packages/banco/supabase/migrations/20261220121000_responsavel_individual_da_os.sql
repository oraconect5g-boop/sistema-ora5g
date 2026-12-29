-- ORA-OS-003 / T12. A loja encaminha a OS a uma assistência e a um técnico.
-- O responsável pelo orçamento e pelos eventos é registrado na data da operação.
-- Uma OS anterior à migração continua acessível à loja, que pode designar o técnico.
alter table public.ordens_servico add column tecnico_responsavel_id uuid references public.perfis_usuario(id);
alter table public.os_orcamentos add column tecnico_responsavel_id uuid references public.perfis_usuario(id);
alter table public.os_eventos add column tecnico_responsavel_id uuid references public.perfis_usuario(id);
create index ordens_servico_responsavel on public.ordens_servico(tecnico_responsavel_id, assistencia_id)
  where tecnico_responsavel_id is not null;
create index os_orcamentos_responsavel on public.os_orcamentos(tecnico_responsavel_id)
  where tecnico_responsavel_id is not null;
create index os_eventos_responsavel on public.os_eventos(tecnico_responsavel_id)
  where tecnico_responsavel_id is not null;

alter policy ordens_servico_ler on public.ordens_servico using (
  unidade_id in (select privado.unidades_com_permissao('os.abrir'))
  or unidade_id in (select privado.unidades_com_permissao('os.gerir'))
  or (tecnico_responsavel_id = (select auth.uid())
      and assistencia_id in (select privado.unidades_com_permissao('os.orcar')))
);
-- A política da OS também é aplicada à subconsulta. A loja vê todo o histórico.
-- Um orçamento antigo assinado diretamente pelo técnico já registra sua identidade.
alter policy os_orcamentos_ler on public.os_orcamentos using (exists (
  select 1 from public.ordens_servico o where o.id = os_orcamentos.os_id and (
    o.unidade_id in (select privado.unidades_com_permissao('os.abrir'))
    or o.unidade_id in (select privado.unidades_com_permissao('os.gerir'))
    or coalesce(os_orcamentos.tecnico_responsavel_id, case when not os_orcamentos.em_nome_do_tecnico then os_orcamentos.registrado_por end)
       = (select auth.uid())
  )
));
-- A observação dos eventos de orçamento/resposta pode conter diagnóstico e valores.
alter policy os_eventos_ler on public.os_eventos using (exists (
  select 1 from public.ordens_servico o where o.id = os_eventos.os_id and (
    o.unidade_id in (select privado.unidades_com_permissao('os.abrir'))
    or o.unidade_id in (select privado.unidades_com_permissao('os.gerir'))
    or os_eventos.tecnico_responsavel_id = (select auth.uid())
    or (os_eventos.tecnico_responsavel_id is null and os_eventos.tipo in ('aberta','foto'))
  )
));

-- A mesma lista é usada para o formulário e para validar a movimentação sob a trava da OS.
create function privado.os_tecnicos_elegiveis(p_organizacao uuid)
returns table (assistencia_id uuid, tecnico_id uuid, nome text)
language sql stable security definer set search_path = '' as $$
  select distinct u.id, p.id, p.nome
  from public.vinculos v
  join public.perfis_usuario p on p.id = v.usuario_id and p.status = 'ativo'
  join public.papeis pa on pa.codigo = v.papel and pa.ativo
  join public.papel_permissoes pp on pp.papel = pa.codigo and pp.permissao = 'os.orcar'
  join public.unidades u on u.id = v.unidade_id and u.organizacao_id = v.organizacao_id
  join public.organizacoes org on org.id = u.organizacao_id and org.status = 'ativa'
  where v.organizacao_id = p_organizacao and v.escopo = 'unidade' and v.papel = 'tecnico'
    and u.tipo = 'assistencia' and u.status = 'ativa'
    and v.inicio <= now() and (v.fim is null or v.fim > now());
$$;
revoke all on function privado.os_tecnicos_elegiveis(uuid) from public, anon, authenticated;

create function public.os_tecnicos_disponiveis()
returns table (assistencia_id uuid, tecnico_id uuid, nome text)
language plpgsql stable security definer set search_path = '' as $$
declare
  unidade uuid := (select public.unidade_atual());
begin
  if unidade is null or not (public.tem_permissao('os.abrir', unidade) or public.tem_permissao('os.gerir', unidade)) then
    raise exception 'Sem permissão para a assistência na loja do turno' using errcode = '42501';
  end if;
  return query select t.assistencia_id, t.tecnico_id, t.nome
    from public.unidades u cross join lateral privado.os_tecnicos_elegiveis(u.organizacao_id) t
    where u.id = unidade order by t.nome, t.assistencia_id, t.tecnico_id;
end;
$$;
revoke all on function public.os_tecnicos_disponiveis() from public, anon;
grant execute on function public.os_tecnicos_disponiveis() to authenticated;

create or replace function privado.os_evento(p_os public.ordens_servico, p_tipo text, p_de text, p_para text, p_observacao text,
                                             p_em_nome_do_tecnico boolean, p_unidade uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.os_eventos (organizacao_id, os_id, tipo, local_de, local_para, observacao, em_nome_do_tecnico, usuario_id, unidade_id, tecnico_responsavel_id)
  values (p_os.organizacao_id, p_os.id, p_tipo, p_de, p_para, p_observacao, coalesce(p_em_nome_do_tecnico, false), (select auth.uid()), p_unidade, p_os.tecnico_responsavel_id);
$$;

create or replace function privado.os_custodia_com_responsavel(p_os uuid, p_passo text, p_assistencia uuid, p_observacao text, p_tecnico uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  v_pela_loja boolean;
  v_gere boolean;
  v_tecnico boolean;
  v_de text;
  v_para text;
  v_tipo text;
  v_assistencia uuid := p_assistencia;
  v_quantas int;
  v_tecnico_destino uuid;
begin
  if p_passo is null or p_passo not in ('enviar_ao_tecnico', 'tecnico_recebeu', 'tecnico_devolveu', 'loja_recebeu', 'devolver_ao_cliente', 'cancelar') then
    raise exception 'Passo da ordem de serviço desconhecido' using errcode = '22023';
  end if;
  select * into os from public.ordens_servico o where o.id = p_os for update;
  -- coalesce: sem loja do turno ou sem assistência na OS, a comparação dá nulo, e nulo aqui é "não".
  v_pela_loja := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  if not (v_pela_loja or v_gere or v_tecnico) then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  v_de := os.local;
  v_para := case p_passo
    when 'enviar_ao_tecnico' then 'a_caminho_do_tecnico'
    when 'tecnico_recebeu' then 'com_tecnico'
    when 'tecnico_devolveu' then 'a_caminho_da_loja'
    when 'loja_recebeu' then 'loja'
    else 'com_cliente' end;
  v_tipo := case p_passo
    when 'enviar_ao_tecnico' then 'enviada_ao_tecnico'
    when 'tecnico_recebeu' then 'recebida_pelo_tecnico'
    when 'tecnico_devolveu' then 'devolvida_pelo_tecnico'
    when 'loja_recebeu' then 'recebida_na_loja'
    when 'devolver_ao_cliente' then 'devolvida_ao_cliente'
    else 'cancelada' end;

  -- Quem faz cada passo.
  if p_passo in ('enviar_ao_tecnico', 'loja_recebeu', 'devolver_ao_cliente') and not v_pela_loja then
    raise exception 'Este passo é da loja da ordem de serviço' using errcode = '42501';
  end if;
  if p_passo in ('tecnico_recebeu', 'tecnico_devolveu') and not v_tecnico and not v_gere then
    raise exception 'Só o técnico ou a gerência da loja registra este passo' using errcode = '42501';
  end if;
  if p_passo = 'cancelar' and not v_gere then
    raise exception 'Cancelar a ordem de serviço é da gerência da loja' using errcode = '42501';
  end if;

  -- Já feito (clique repetido ou outra pessoa fez antes): nada muda.
  if os.situacao <> 'aberta' then
    if (p_passo = 'devolver_ao_cliente' and os.situacao = 'devolvida') or (p_passo = 'cancelar' and os.situacao = 'cancelada') then
      return false;
    end if;
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.local = v_para then
    if p_passo = 'enviar_ao_tecnico' and
       ((p_assistencia is not null and p_assistencia is distinct from os.assistencia_id)
        or (p_tecnico is not null and p_tecnico is distinct from os.tecnico_responsavel_id)) then
      raise exception 'A ordem de serviço já foi encaminhada para outro destino' using errcode = '22023';
    end if;
    return false;
  end if;
  -- L12c: o conserto feito sai pela entrega com cobrança (os_entregar); sem cobrar, só a gerência, com o motivo.
  if p_passo = 'devolver_ao_cliente' and os.venda_id is not null then
    raise exception 'O conserto já foi cobrado: registre a entrega' using errcode = '22023';
  end if;
  if p_passo = 'devolver_ao_cliente' and os.servico = 'concluido' and not v_gere then
    raise exception 'O conserto foi feito: cobre no PDV e registre a entrega (sem cobrar, só a gerência, com o motivo)' using errcode = '42501';
  end if;

  -- De onde cada passo sai.
  if (p_passo in ('enviar_ao_tecnico', 'devolver_ao_cliente', 'cancelar') and os.local <> 'loja')
     or (p_passo = 'tecnico_recebeu' and os.local <> 'a_caminho_do_tecnico')
     or (p_passo = 'tecnico_devolveu' and os.local <> 'com_tecnico')
     or (p_passo = 'loja_recebeu' and os.local <> 'a_caminho_da_loja') then
    raise exception 'A ordem de serviço não está no ponto deste passo (está %)', replace(os.local, '_', ' ') using errcode = '22023';
  end if;
  if p_passo = 'enviar_ao_tecnico' then
    if v_assistencia is null then
      select (array_agg(u.id order by u.id))[1], count(*) into v_assistencia, v_quantas from public.unidades u
      where u.organizacao_id = os.organizacao_id and u.tipo = 'assistencia' and u.status = 'ativa';
      if v_quantas = 0 then
        raise exception 'A rede ainda não tem a assistência cadastrada: cadastre em Lojas da rede, com o tipo assistência' using errcode = '22023';
      elsif v_quantas > 1 then
        raise exception 'Escolha a assistência (o técnico) para onde o aparelho vai' using errcode = '22023';
      end if;
    elsif not exists (
         select 1 from public.unidades u
         where u.id = v_assistencia and u.organizacao_id = os.organizacao_id and u.tipo = 'assistencia' and u.status = 'ativa') then
      raise exception 'Escolha a assistência (o técnico) para onde o aparelho vai' using errcode = '22023';
    end if;
    select (array_agg(t.tecnico_id order by t.tecnico_id))[1], count(*)
      into v_tecnico_destino, v_quantas
    from privado.os_tecnicos_elegiveis(os.organizacao_id) t
    where t.assistencia_id = v_assistencia and (p_tecnico is null or t.tecnico_id = p_tecnico);
    if (p_tecnico is not null and v_quantas = 0) or v_quantas > 1 then
      raise exception 'Escolha um técnico da assistência selecionada' using errcode = '22023';
    end if;
  end if;
  if p_passo in ('tecnico_recebeu', 'tecnico_devolveu') and not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele confirmou (mensagem, ligação, entrega em mãos)' using errcode = '22023';
  end if;
  if p_passo in ('devolver_ao_cliente', 'cancelar') then
    v_obs := privado.exigir_motivo(v_obs);
  end if;
  if p_passo = 'cancelar' and exists (select 1 from public.os_eventos e where e.os_id = os.id and e.tipo = 'enviada_ao_tecnico') then
    raise exception 'A ordem de serviço já foi ao técnico: devolva o aparelho ao cliente em vez de cancelar' using errcode = '22023';
  end if;

  perform set_config('ora.motivo', coalesce(v_obs, 'Ordem de serviço: ' || replace(v_tipo, '_', ' ')), true);
  update public.ordens_servico o set
    local = v_para,
    tecnico_responsavel_id = case when p_passo = 'enviar_ao_tecnico' then v_tecnico_destino else o.tecnico_responsavel_id end,
    assistencia_id = case when p_passo = 'enviar_ao_tecnico' then v_assistencia else o.assistencia_id end,
    situacao = case p_passo when 'devolver_ao_cliente' then 'devolvida' when 'cancelar' then 'cancelada' else o.situacao end,
    encerrada_em = case when p_passo in ('devolver_ao_cliente', 'cancelar') then now() else o.encerrada_em end,
    motivo_encerramento = case when p_passo in ('devolver_ao_cliente', 'cancelar') then v_obs else o.motivo_encerramento end,
    atualizada_em = now()
  where o.id = os.id returning o.* into os;
  perform privado.os_evento(os, v_tipo, v_de, v_para, v_obs, p_passo in ('tecnico_recebeu', 'tecnico_devolveu') and not v_tecnico, v_unidade);
  return true;
end;
$$;

revoke all on function privado.os_custodia_com_responsavel(uuid, text, uuid, text, uuid) from public, anon, authenticated;

-- Conserva a assinatura dos clientes existentes. Na remessa só há preenchimento
-- automático quando a assistência tem um único técnico elegível.
create or replace function public.os_custodia(p_os uuid, p_passo text, p_assistencia uuid, p_observacao text)
returns boolean language sql volatile security definer set search_path = '' as $$
  select privado.os_custodia_com_responsavel(p_os, p_passo, p_assistencia, p_observacao, null);
$$;

create function public.os_encaminhar(p_os uuid, p_assistencia uuid, p_tecnico uuid, p_observacao text)
returns boolean language sql volatile security definer set search_path = '' as $$
  select privado.os_custodia_com_responsavel(p_os, 'enviar_ao_tecnico', p_assistencia, p_observacao, p_tecnico);
$$;
revoke all on function public.os_encaminhar(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.os_encaminhar(uuid, uuid, uuid, text) to authenticated;

-- Atribuição expressa de uma OS já encaminhada, inclusive a legada. O gatilho existente
-- de auditoria registra o autor e os valores antes/depois na mesma transação.
create function public.os_atribuir_tecnico(p_os uuid, p_tecnico uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  os public.ordens_servico;
  unidade uuid := (select public.unidade_atual());
begin
  if unidade is null or not public.tem_permissao('os.gerir', unidade) then
    raise exception 'Atribuir o responsável é da gerência da loja' using errcode = '42501';
  end if;
  select o.* into os from public.ordens_servico o where o.id = p_os and o.unidade_id = unidade for update;
  if not found then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if os.situacao <> 'aberta' or os.local not in ('a_caminho_do_tecnico','com_tecnico') then
    raise exception 'Atribua uma OS aberta já encaminhada à assistência' using errcode = '22023';
  end if;
  if p_tecnico is null or not exists (
    select 1 from privado.os_tecnicos_elegiveis(os.organizacao_id) t
    where t.assistencia_id = os.assistencia_id and t.tecnico_id = p_tecnico
  ) then
    raise exception 'Escolha um técnico da assistência selecionada' using errcode = '22023';
  end if;
  if os.tecnico_responsavel_id is not null then
    if os.tecnico_responsavel_id = p_tecnico then return false; end if;
    raise exception 'Esta ordem de serviço já tem outro técnico responsável' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Atribuição do técnico responsável pela OS', true);
  update public.ordens_servico set tecnico_responsavel_id = p_tecnico, atualizada_em = now() where id = os.id;
  return true;
end;
$$;
revoke all on function public.os_atribuir_tecnico(uuid, uuid) from public, anon;
grant execute on function public.os_atribuir_tecnico(uuid, uuid) to authenticated;

create or replace function public.os_orcar(p_os uuid, p_dados jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_pela_loja boolean;
  v_conteudo text := md5(coalesce(p_dados, '{}'::jsonb)::text);
  existente public.os_orcamentos;
  novo public.os_orcamentos;
  v_diagnostico text := nullif(regexp_replace(trim(coalesce(p_dados ->> 'diagnostico', '')), '\s+', ' ', 'g'), '');
  v_obs text := nullif(regexp_replace(trim(coalesce(p_dados ->> 'observacao', '')), '\s+', ' ', 'g'), '');
  v_mao bigint;
  v_prazo int;
  v_pecas jsonb := '[]'::jsonb;
  v_total_pecas bigint := 0;
  item jsonb;
  v_descricao text;
  v_quantidade int;
  v_valor bigint;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  v_pela_loja := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if v_pela_loja then
      raise exception 'O orçamento é do técnico (ou da gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados do orçamento inválidos' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  select * into existente from public.os_orcamentos x where x.organizacao_id = os.organizacao_id and x.chave = trim(p_chave);
  if found then
    if existente.os_id <> os.id or existente.conteudo <> v_conteudo
       or (v_tecnico and coalesce(existente.tecnico_responsavel_id, case when not existente.em_nome_do_tecnico then existente.registrado_por end) is distinct from (select auth.uid())) then
      raise exception 'Chave de idempotência já usada em outro orçamento' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', existente.id, 'numero', existente.numero, 'repetida', true);
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.local <> 'com_tecnico' then
    raise exception 'O orçamento é feito com o aparelho com o técnico' using errcode = '22023';
  end if;
  if os.servico = 'concluido' then
    raise exception 'O conserto já foi concluído: o orçamento não muda' using errcode = '22023';
  end if;
  if v_diagnostico is null or length(v_diagnostico) not between 3 and 1000 then
    raise exception 'Descreva o diagnóstico (de 3 a 1.000 letras)' using errcode = '22023';
  end if;
  if coalesce(p_dados ->> 'mao_de_obra', '') !~ '^[0-9]{1,8}$' or (p_dados ->> 'mao_de_obra')::bigint > 10000000 then
    raise exception 'Valor da mão de obra inválido' using errcode = '22023';
  end if;
  v_mao := (p_dados ->> 'mao_de_obra')::bigint;
  if p_dados ? 'pecas' and jsonb_typeof(p_dados -> 'pecas') <> 'array' then
    raise exception 'Peças inválidas' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_dados -> 'pecas', '[]'::jsonb)) > 10 then
    raise exception 'No máximo 10 peças por orçamento' using errcode = '22023';
  end if;
  for item in select x from jsonb_array_elements(coalesce(p_dados -> 'pecas', '[]'::jsonb)) x loop
    v_descricao := nullif(regexp_replace(trim(coalesce(item ->> 'descricao', '')), '\s+', ' ', 'g'), '');
    if jsonb_typeof(item) <> 'object' or v_descricao is null or length(v_descricao) not between 2 and 120
       or coalesce(item ->> 'quantidade', '') !~ '^[0-9]{1,2}$' or coalesce(item ->> 'valor', '') !~ '^[0-9]{1,8}$' then
      raise exception 'Peça inválida: descrição, quantidade e valor de cada uma' using errcode = '22023';
    end if;
    v_quantidade := (item ->> 'quantidade')::int;
    v_valor := (item ->> 'valor')::bigint;
    if v_quantidade not between 1 and 20 or v_valor > 5000000 then
      raise exception 'Peça inválida: quantidade de 1 a 20 e valor de até R$ 50.000,00' using errcode = '22023';
    end if;
    v_pecas := v_pecas || jsonb_build_array(jsonb_build_object('descricao', v_descricao, 'quantidade', v_quantidade, 'valor', v_valor));
    v_total_pecas := v_total_pecas + v_quantidade * v_valor;
  end loop;
  if v_total_pecas > 10000000 or v_mao + v_total_pecas <= 0 then
    raise exception 'O total do orçamento vai de R$ 0,01 a R$ 100.000,00 em peças e mão de obra' using errcode = '22023';
  end if;
  if nullif(p_dados ->> 'prazo_dias', '') is not null then
    if (p_dados ->> 'prazo_dias') !~ '^[0-9]{1,2}$' or (p_dados ->> 'prazo_dias')::int not between 1 and 60 then
      raise exception 'Prazo do conserto: de 1 a 60 dias' using errcode = '22023';
    end if;
    v_prazo := (p_dados ->> 'prazo_dias')::int;
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele passou o orçamento (mensagem, ligação)' using errcode = '22023';
  end if;

  perform set_config('ora.motivo', coalesce(v_obs, 'Orçamento da ordem de serviço'), true);
  -- Só a loja pode resolver um orçamento pendente de outro responsável após um novo encaminhamento.
  if v_tecnico and exists (
    select 1 from public.os_orcamentos x where x.os_id = os.id and x.situacao = 'aguardando_cliente'
      and coalesce(x.tecnico_responsavel_id, case when not x.em_nome_do_tecnico then x.registrado_por end)
          is distinct from (select auth.uid())
  ) then
    raise exception 'A gerência precisa conferir o orçamento anterior desta OS' using errcode = '22023';
  end if;
  update public.os_orcamentos x set situacao = 'substituido' where x.os_id = os.id and x.situacao = 'aguardando_cliente';
  insert into public.os_orcamentos (organizacao_id, os_id, diagnostico, pecas, mao_de_obra_centavos, pecas_centavos, total_centavos, prazo_dias,
                                    em_nome_do_tecnico, observacao, chave, conteudo, registrado_por, tecnico_responsavel_id)
  values (os.organizacao_id, os.id, v_diagnostico, v_pecas, v_mao, v_total_pecas, v_mao + v_total_pecas, v_prazo,
          not v_tecnico, v_obs, trim(p_chave), v_conteudo, (select auth.uid()), os.tecnico_responsavel_id)
  returning * into novo;
  update public.ordens_servico o set servico = 'aguardando_cliente', atualizada_em = now() where o.id = os.id;
  perform privado.os_evento(os, 'orcamento', null, null, coalesce(v_obs, format('Orçamento nº %s', novo.numero)), not v_tecnico, v_unidade);
  return jsonb_build_object('id', novo.id, 'numero', novo.numero, 'repetida', false);
end;
$$;

create or replace function public.os_responder_orcamento(p_orcamento uuid, p_resposta text, p_canal text, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  orc public.os_orcamentos;
  os public.ordens_servico;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
begin
  select * into orc from public.os_orcamentos x where x.id = p_orcamento;
  select * into os from public.ordens_servico o where o.id = orc.os_id for update;
  if orc.id is null or os.id is null or os.unidade_id is distinct from v_unidade or not (select public.tem_permissao('os.abrir', v_unidade)) then
    raise exception 'Orçamento não encontrado' using errcode = 'P0002';
  end if;
  select * into orc from public.os_orcamentos x where x.id = p_orcamento for update;
  if p_resposta is null or p_resposta not in ('aprovado', 'recusado') then
    raise exception 'Resposta do cliente: aprovado ou recusado' using errcode = '22023';
  end if;
  if p_canal is null or p_canal not in ('loja', 'whatsapp', 'telefone') then
    raise exception 'Por onde o cliente respondeu: na loja, pelo WhatsApp ou por telefone' using errcode = '22023';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if orc.situacao = p_resposta then
    return false;
  end if;
  if orc.situacao <> 'aguardando_cliente' then
    raise exception 'Este orçamento já foi respondido ou substituído por outro' using errcode = '22023';
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', format('Resposta do cliente ao orçamento nº %s: %s (%s)', orc.numero, p_resposta, p_canal), true);
  update public.os_orcamentos x set situacao = p_resposta, resposta_canal = p_canal, resposta_observacao = v_obs,
    respondido_por = (select auth.uid()), respondido_em = now()
  where x.id = orc.id;
  update public.ordens_servico o set servico = p_resposta, atualizada_em = now() where o.id = os.id;
  -- A observação da resposta acompanha o orçamento, mesmo após nova remessa da OS.
  os.tecnico_responsavel_id := coalesce(orc.tecnico_responsavel_id, case when not orc.em_nome_do_tecnico then orc.registrado_por end);
  perform privado.os_evento(os, 'resposta_do_cliente', null, null,
    format('%s pelo cliente (%s)%s', case p_resposta when 'aprovado' then 'Aprovado' else 'Recusado' end,
           case p_canal when 'loja' then 'na loja' when 'whatsapp' then 'WhatsApp' else 'telefone' end, coalesce(': ' || v_obs, '')), false, v_unidade);
  return true;
end;
$$;

create or replace function public.os_concluir_servico(p_os uuid, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'Concluir o conserto é do técnico (ou da gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao = 'aberta' and os.servico = 'concluido' then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.servico <> 'aprovado' then
    raise exception 'O conserto só é feito depois da aprovação do cliente registrada' using errcode = '22023';
  end if;
  if os.local <> 'com_tecnico' then
    raise exception 'O conserto é concluído com o aparelho com o técnico' using errcode = '22023';
  end if;
  if not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele confirmou o conserto (mensagem, ligação)' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', coalesce(v_obs, 'Conserto concluído'), true);
  update public.ordens_servico o set servico = 'concluido', atualizada_em = now() where o.id = os.id;
  perform privado.os_evento(os, 'servico_concluido', null, null, v_obs, not v_tecnico, v_unidade);
  return true;
end;
$$;

create or replace function public.os_usar_peca(p_os uuid, p_variante uuid, p_quantidade int, p_observacao text, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  existente public.os_pecas;
  v_tipo text;
  v_nome text;
  v_movimento bigint;
  v_id uuid;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'A peça é registrada pelo técnico (ou pela gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  select * into existente from public.os_pecas x where x.organizacao_id = os.organizacao_id and x.chave = p_chave;
  if found then
    if existente.os_id <> os.id or existente.variante_id is distinct from p_variante or existente.quantidade is distinct from p_quantidade then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', existente.id, 'repetida', true);
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.servico not in ('aprovado', 'concluido') then
    raise exception 'A peça é usada depois da aprovação do cliente registrada' using errcode = '22023';
  end if;
  if os.local <> 'com_tecnico' then
    raise exception 'A peça é registrada com o aparelho com o técnico' using errcode = '22023';
  end if;
  if p_quantidade is null or p_quantidade not between 1 and 20 then
    raise exception 'Quantidade da peça: de 1 a 20' using errcode = '22023';
  end if;
  select p.tipo, v.nome into v_tipo, v_nome
  from public.variantes v join public.produtos p on p.id = v.produto_id
  where v.id = p_variante and v.organizacao_id = os.organizacao_id;
  if v_tipo is null then
    raise exception 'Peça não encontrada no catálogo' using errcode = 'P0002';
  end if;
  if v_tipo <> 'acessorio' then
    raise exception 'Só peça controlada por quantidade sai pela OS (aparelho e chip saem pelo IMEI/ICCID)' using errcode = '22023';
  end if;
  if not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele passou a peça usada (mensagem, ligação)' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', coalesce(v_obs, 'Peça usada na OS nº ' || os.numero), true);
  begin
    v_movimento := privado.lancar_movimento(os.assistencia_id, p_variante, -p_quantidade, 'consumo_os', null,
      'OS nº ' || os.numero, 'os', os.id::text, 'os_peca:' || p_chave, (select auth.uid()));
  exception when check_violation then
    raise exception 'Sem saldo desta peça no estoque da assistência' using errcode = 'OR001';
  end;
  insert into public.os_pecas (organizacao_id, os_id, unidade_id, variante_id, quantidade, movimento_id, em_nome_do_tecnico, observacao, chave, registrado_por)
  values (os.organizacao_id, os.id, os.assistencia_id, p_variante, p_quantidade, v_movimento, not v_tecnico, v_obs, p_chave, (select auth.uid()))
  returning id into v_id;
  perform privado.os_evento(os, 'peca_usada', null, null,
    left(p_quantidade || ' × ' || v_nome || coalesce(': ' || v_obs, ''), 300), not v_tecnico, v_unidade);
  return jsonb_build_object('id', v_id, 'repetida', false);
end;
$$;

create or replace function public.os_devolver_peca(p_peca uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  peca public.os_pecas;
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_motivo text;
  v_nome text;
  v_movimento bigint;
begin
  select * into peca from public.os_pecas x where x.id = p_peca;
  select * into os from public.ordens_servico o where o.id = peca.os_id for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'A peça é devolvida pelo técnico (ou pela gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Peça não encontrada' using errcode = 'P0002';
  end if;
  select * into peca from public.os_pecas x where x.id = p_peca for update;
  if peca.devolvida_em is not null then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada: a peça volta pelo inventário' using errcode = '22023';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  select v.nome into v_nome from public.variantes v where v.id = peca.variante_id;
  perform set_config('ora.motivo', v_motivo, true);
  v_movimento := privado.lancar_movimento(peca.unidade_id, peca.variante_id, peca.quantidade, 'consumo_os_estorno', null,
    v_motivo, 'os', os.id::text, 'os_peca_estorno:' || peca.id, (select auth.uid()));
  update public.os_pecas x set devolvida_em = now(), devolvida_por = (select auth.uid()), motivo_devolucao = v_motivo,
    estorno_movimento_id = v_movimento
  where x.id = peca.id;
  perform privado.os_evento(os, 'peca_devolvida', null, null, left(peca.quantidade || ' × ' || v_nome || ': ' || v_motivo, 300), not v_tecnico, v_unidade);
  return true;
end;
$$;
