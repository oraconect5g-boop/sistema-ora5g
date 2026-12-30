-- J13: minuta manual e leitura financeira da ficha, sem envio externo nem alterar fatos.
-- O contrato antigo os_contato_whatsapp(uuid,text) permanece intacto durante a publicação.
create or replace function privado.os_fato_cobranca_entrega(p_os public.ordens_servico)
returns jsonb language sql stable set search_path='' as $$
  with fatos as (
    select v.numero, v.situacao, i.quantidade,
      (select coalesce(sum(d.quantidade),0) from public.venda_devolucao_itens d where d.venda_item_id=i.id) as devolvidas
    from public.vendas v join public.venda_itens i on i.venda_id=v.id and i.os_id=p_os.id
    where v.id=p_os.venda_id and p_os.cobrada_em is not null and v.organizacao_id=p_os.organizacao_id
      and v.unidade_id=p_os.unidade_id and i.organizacao_id=p_os.organizacao_id
  )
  select case when (select count(*) from fatos)=1 then
    (select case when situacao='concluida' and devolvidas>0 then jsonb_build_object('estado','devolucao_registrada','vendaNumero',numero)
                 when situacao='concluida' and devolvidas=0 and quantidade>0 then jsonb_build_object('estado','cobranca_registrada','vendaNumero',numero)
                 else jsonb_build_object('estado','sem_prova','vendaNumero',null) end from fatos)
    else jsonb_build_object('estado','sem_prova','vendaNumero',null) end
$$;
revoke all on function privado.os_fato_cobranca_entrega(public.ordens_servico) from public,anon,authenticated,service_role;

-- A mesma fonte para a ficha entregue: leitura apenas por quem tem acesso comercial à OS.
create or replace function public.os_cobranca_entrega(p_os uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare os public.ordens_servico;
begin
  select * into os from public.ordens_servico o where o.id=p_os;
  if os.id is null or (os.situacao<>'entregue' and not (os.situacao='aberta' and os.venda_id is not null)) or not (
    os.unidade_id in (select privado.unidades_com_permissao('os.abrir'))
    or os.unidade_id in (select privado.unidades_com_permissao('os.gerir'))
  ) then raise exception 'Ordem de serviço não encontrada' using errcode='P0002'; end if;
  return privado.os_fato_cobranca_entrega(os);
end;
$$;
revoke all on function public.os_cobranca_entrega(uuid) from public,anon;
grant execute on function public.os_cobranca_entrega(uuid) to authenticated;

-- A autorização e os dados da minuta saem da mesma transação. O orçamento esperado impede
-- que um botão antigo autorize o orçamento substituto ou compose dados de instantes distintos.
create or replace function public.os_minuta_whatsapp(p_os uuid,p_aviso text,p_unidade_esperada uuid,p_orcamento_esperado uuid default null,p_servico_esperado text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_usuario uuid:=(select auth.uid());
  v_unidade uuid;
  v_org uuid;
  os public.ordens_servico;
  orc public.os_orcamentos;
  v_telefone text;
  v_loja text;
  v_entrega jsonb;
  v_orcamento jsonb;
  v_descricao text;
begin
  if p_aviso is null or p_aviso not in ('comprovante','na_loja','orcamento','entrega') then
    raise exception 'Aviso desconhecido' using errcode='22023';
  end if;
  -- A seleção do turno atualiza contexto_sessao; a trava impede mudança durante a minuta.
  select u.id,u.organizacao_id into v_unidade,v_org
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=v_usuario
    and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_usuario is null or v_unidade is null or p_unidade_esperada is distinct from v_unidade then
    raise exception 'Loja do turno mudou; reabra a ficha na loja certa' using errcode='P0002';
  end if;
  select * into os from public.ordens_servico o where o.id=p_os for update;
  if os.id is null or os.unidade_id is distinct from v_unidade or os.organizacao_id is distinct from v_org or not coalesce((select public.tem_permissao('os.abrir',v_unidade)),false) then
    raise exception 'Ordem de serviço não encontrada' using errcode='P0002';
  end if;
  if os.situacao<>'aberta' and not (p_aviso='entrega' and os.situacao='entregue') then
    raise exception 'A ordem de serviço já foi encerrada' using errcode='22023';
  end if;
  if p_aviso='entrega' then
    if os.situacao<>'entregue' or os.encerrada_em is null then raise exception 'O comprovante da entrega é depois de registrar a entrega' using errcode='22023'; end if;
    v_entrega:=privado.os_fato_cobranca_entrega(os)||jsonb_build_object('dia',to_char(os.encerrada_em at time zone 'America/Sao_Paulo','YYYY-MM-DD'));
  end if;
  if p_aviso='na_loja' and (os.local<>'loja' or not exists(select 1 from public.os_eventos e where e.os_id=os.id and e.tipo='recebida_na_loja')
       or os.servico is distinct from p_servico_esperado) then
    raise exception 'Situação da OS mudou; confira a ficha antes de preparar o aviso' using errcode='22023';
  end if;
  if p_aviso='orcamento' then
    if os.servico<>'aguardando_cliente' or p_orcamento_esperado is null then
      raise exception 'Orçamento mudou; confira o orçamento vigente' using errcode='22023';
    end if;
    select * into orc from public.os_orcamentos o where o.os_id=os.id and o.organizacao_id=os.organizacao_id
      and o.situacao='aguardando_cliente' and o.id=p_orcamento_esperado;
    if not found then raise exception 'Orçamento mudou; confira o orçamento vigente' using errcode='22023'; end if;
    v_orcamento:=jsonb_build_object('numero',orc.numero,'diagnostico',orc.diagnostico,'pecas',orc.pecas,
      'mao_de_obra_centavos',orc.mao_de_obra_centavos,'total_centavos',orc.total_centavos,'prazo_dias',orc.prazo_dias);
  end if;
  select d.telefone into v_telefone from privado.cliente_dados d join public.clientes c on c.id=d.cliente_id
    where c.id=os.cliente_id and c.organizacao_id=os.organizacao_id;
  select u.nome into v_loja from public.unidades u where u.id=os.unidade_id and u.organizacao_id=os.organizacao_id;
  if v_telefone is null then raise exception 'O cliente não tem WhatsApp no cadastro: complete o cadastro' using errcode='22023'; end if;
  if v_loja is null then raise exception 'Loja da OS não encontrada' using errcode='P0002'; end if;
  v_descricao:=case p_aviso when 'comprovante' then 'Comprovante' when 'orcamento' then 'Orçamento nº '||orc.numero
    when 'entrega' then 'Entrega' else 'Aparelho de volta na loja' end;
  perform privado.os_evento(os,'aviso_whatsapp',null,null,v_descricao,false,v_unidade);
  insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,origem)
  values((select auth.uid()),v_unidade,os.organizacao_id,'os.contato_whatsapp','ordem_servico',os.id::text,
    jsonb_build_object('aviso',p_aviso,'orcamento_numero',case when p_aviso='orcamento' then orc.numero end),'aplicacao');
  return jsonb_build_object('telefone',v_telefone,'loja',v_loja,'os',
    jsonb_build_object('numero',os.numero,'aparelho',os.aparelho,'imei',right(os.imei,4),'numero_serie',os.numero_serie,
    'defeito',os.defeito,'acessorios',os.acessorios,'prazo',os.prazo,'cliente_nome',split_part(os.cliente_nome,' ',1),'servico',os.servico),
    'orcamento',v_orcamento,'entrega',v_entrega);
end;
$$;
revoke all on function public.os_minuta_whatsapp(uuid,text,uuid,uuid,text) from public,anon;
grant execute on function public.os_minuta_whatsapp(uuid,text,uuid,uuid,text) to authenticated;
