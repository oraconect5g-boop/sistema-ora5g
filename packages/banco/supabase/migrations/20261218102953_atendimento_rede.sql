-- ORA-WHATS-002: a visão do dono é somente leitura. Não altera a autorização de envio.
create function public.atendimento_rede(p_pagina integer default 0, p_conversa uuid default null)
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
revoke all on function public.atendimento_rede(integer,uuid) from public,anon;
grant execute on function public.atendimento_rede(integer,uuid) to authenticated;
