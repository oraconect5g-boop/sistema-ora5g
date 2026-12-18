create or replace function public.atendimento_rede(p_pagina integer default 0, p_conversa uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_turno uuid := public.unidade_atual();
  org uuid;
  resultado jsonb;
begin
  select organizacao_id into org from public.unidades where id=v_turno;
  if auth.uid() is null or org is null or not privado.dono_da_organizacao(org)
     or not coalesce(public.tem_permissao('crm.atender',v_turno),false)
     or org not in (select privado.organizacoes_com_permissao('crm.gerir')) then
    raise exception 'Acesso restrito ao dono da rede' using errcode='42501';
  end if;
  if p_pagina is null or p_pagina not between 0 and 10000 then
    raise exception 'Página inválida' using errcode='22023';
  end if;
  if p_conversa is not null and not exists(select 1 from privado.whatsapp_conversas where id=p_conversa and organizacao_id=org) then
    raise exception 'Conversa não encontrada' using errcode='P0002';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.aberta desc,x.humano desc,x.ultima desc,x.id),'[]'::jsonb) into resultado
  from (
    select c.id,c.numero,coalesce(u.nome,'Sem loja') as loja,c.unidade_id=v_turno as turno,
      case when u.status='ativa' and public.tem_permissao('crm.atender',u.id) and public.tem_permissao('crm.gerir',u.id)
        then u.id end as unidade_resposta,
      coalesce(c.ultima_entrada_em>now()-interval '24 hours',false) as janela,
      c.situacao='aberta' as aberta,c.pede_humano as humano,c.ultima_mensagem_em as ultima,
      privado.whatsapp_nome(c.atendente_id) as atendente,
      (select coalesce(jsonb_agg(to_jsonb(y) order by y.id),'[]'::jsonb)
       from (select m.id,m.direcao,m.tipo,m.criado_em,m.situacao,
          case when p_conversa is null then left(m.texto,90) else m.texto end as texto
         from privado.whatsapp_mensagens m where m.conversa_id=c.id and m.organizacao_id=org
         order by m.id desc limit (case when p_conversa is null then 1 else 200 end)) y) as mensagens
    from privado.whatsapp_conversas c left join public.unidades u on u.id=c.unidade_id and u.organizacao_id=org
    where c.organizacao_id=org and (p_conversa is null or c.id=p_conversa)
    order by (c.situacao='aberta') desc,c.pede_humano desc,c.ultima_mensagem_em desc,c.id
    limit 31 offset (case when p_conversa is null then p_pagina*30 else 0 end)
  ) x;
  return resultado;
end;
$$;
create function public.atendimento_responder_rede(p_unidade uuid, p_conversa uuid, p_texto text, p_chave text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_conversa privado.whatsapp_conversas;
  v_texto text := btrim(coalesce(p_texto, ''), E' \t\r\n');
  v_id bigint;
begin
  if v_eu is null or p_unidade is null or not exists(
    select 1 from public.unidades turno join public.unidades alvo on alvo.organizacao_id=turno.organizacao_id
    where turno.id=public.unidade_atual() and alvo.id=p_unidade and alvo.status='ativa'
      and privado.dono_da_organizacao(turno.organizacao_id)
      and turno.organizacao_id in (select privado.organizacoes_com_permissao('crm.gerir'))
      and public.tem_permissao('crm.atender',turno.id)
      and public.tem_permissao('crm.atender',alvo.id) and public.tem_permissao('crm.gerir',alvo.id)
  ) then raise exception 'Loja não autorizada' using errcode='42501'; end if;
  select c.* into v_conversa from privado.whatsapp_conversas c join public.unidades u
    on c.unidade_id=u.id and c.organizacao_id=u.organizacao_id
    where c.id=p_conversa and c.unidade_id=p_unidade for update of c;
  if not found then raise exception 'Conversa indisponível nesta loja' using errcode='P0002'; end if;
  v_id := privado.whatsapp_mensagem_da_chave(v_conversa.organizacao_id, p_chave, v_conversa.id);
  if v_id is not null then
    if not exists(select 1 from privado.whatsapp_mensagens m
        where m.id=v_id and m.autor_id=v_eu and m.tipo='texto' and m.texto=v_texto)
    then raise exception 'Chave divergente' using errcode='OR004'; end if;
    return v_id;
  end if;
  if length(v_texto) not between 1 and 4096 then
    raise exception 'Escreva a resposta (até 4.096 letras)' using errcode = '22023';
  end if;
  if v_conversa.ultima_entrada_em is null or v_conversa.ultima_entrada_em <= now() - interval '24 hours' then
    raise exception 'A janela de 24 horas está fechada: o cliente não escreveu nas últimas 24 horas; use um modelo aprovado' using errcode = 'OR071';
  end if;
  v_conversa := privado.whatsapp_conversa_para_agir(v_conversa);
  insert into privado.whatsapp_mensagens (organizacao_id, conversa_id, direcao, tipo, texto, situacao, autor_id, chave)
  values (v_conversa.organizacao_id, v_conversa.id, 'saida', 'texto', v_texto, 'na_fila', v_eu, trim(p_chave))
  returning id into v_id;
  update privado.whatsapp_conversas c set ultima_mensagem_em = now(), aguardando_desde = null, pede_humano = false, modo = 'humano'
  where c.id = v_conversa.id;
  return v_id;
end;
$$;
revoke all on function public.atendimento_responder_rede(uuid,uuid,text,text) from public,anon;
grant execute on function public.atendimento_responder_rede(uuid,uuid,text,text) to authenticated;
