alter table privado.encomendas add column reserva_id uuid unique references public.estoque_reservas(id);
create index encomendas_por_produto on privado.encomendas(unidade_id,variante_id,criada_em,id) where encerrada_em is null and reserva_id is null;

create function public.encomenda_reservar(p_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare
 u uuid:=public.unidade_atual(); e privado.encomendas; r public.estoque_reservas;
 item uuid; tipo text; org uuid; produto text; cliente text; loja text; modelo uuid;
 v_chave text:='encomenda:'||p_id::text; conversa uuid;
begin
 if auth.uid() is null or u is null or not coalesce(public.tem_permissao('venda.registrar',u)
   and public.tem_permissao('cliente.buscar',u) and public.tem_permissao('crm.atender',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 select * into e from privado.encomendas x where x.id=p_id and x.unidade_id=u and x.encerrada_em is null
 and (x.responsavel=auth.uid() or public.tem_permissao('crm.gerir',u)) for update;
 if not found then raise exception 'Encomenda não encontrada' using errcode='P0002'; end if;
 select p.tipo,v.nome,l.organizacao_id,c.nome,l.nome into tipo,produto,org,cliente,loja
 from public.unidades l join public.variantes v on v.organizacao_id=l.organizacao_id
 join public.produtos p on p.id=v.produto_id join public.clientes c on c.organizacao_id=l.organizacao_id
 where l.id=u and v.id=e.variante_id and v.ativa and p.ativo and c.id=e.cliente_id and c.situacao='ativo' and c.telefone_mascara is not null;
 if not found then raise exception 'Cadastro indisponível' using errcode='22023'; end if;
 if e.reserva_id is null then
   perform pg_advisory_xact_lock(privado.trava_da_chave('encomendas',u,e.variante_id::text));
   if exists(select 1 from privado.encomendas x join public.clientes c on c.id=x.cliente_id and c.situacao='ativo' and c.telefone_mascara is not null
    where x.unidade_id=u and x.variante_id=e.variante_id and x.encerrada_em is null and x.reserva_id is null
      and (x.criada_em,x.id)<(e.criada_em,e.id)) then raise exception 'Há encomenda anterior' using errcode='55000'; end if;
   perform privado.expirar_reservas(u,e.variante_id);
   if tipo in ('aparelho','chip') then
     select i.id into item from public.itens_serializados i where i.unidade_id=u and i.variante_id=e.variante_id and i.situacao='disponivel' and i.em_estoque
       order by i.criado_em,i.id limit 1 for update skip locked;
     if item is null then raise exception 'Sem saldo' using errcode='OR001'; end if;
   end if;
   e.reserva_id:=public.reservar_estoque(e.variante_id,1,item,'encomenda:'||gen_random_uuid()::text,'pdv',120);
   update public.estoque_reservas set expira_em=criado_em+interval '24 hours' where id=e.reserva_id;
   update privado.encomendas set reserva_id=e.reserva_id where id=e.id;
 end if;
 select * into r from public.estoque_reservas where id=e.reserva_id for update;
 if r.situacao<>'ativa' or r.expira_em<=now() then return 'expirada'; end if;
 if exists(select 1 from privado.whatsapp_mensagens m where m.organizacao_id=org and m.chave=v_chave) then return 'registrada'; end if;
 if not coalesce(privado.cliente_pode_contatar(e.cliente_id,'whatsapp','servico'),false) then return 'consentimento'; end if;
 select m.id into modelo from privado.whatsapp_modelos m where m.organizacao_id=org and m.finalidade='pedido'
   and m.nome='encomenda_disponivel' and m.situacao_na_meta='APPROVED' and m.categoria='UTILITY'
   and m.parametros=array['cliente','produto','loja','validade'] and m.formato='NAMED' and m.idioma='pt_BR';
 if modelo is null then return 'modelo'; end if;
 begin
   conversa:=public.atendimento_iniciar(e.cliente_id,modelo,jsonb_build_array(cliente,produto,loja,
     to_char(r.expira_em at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')),v_chave);
   if not exists(select 1 from privado.whatsapp_conversas c where c.id=conversa and c.unidade_id=u)
    then raise exception 'Outra loja' using errcode='22023'; end if;
 exception when sqlstate 'OR072' then return 'consentimento';
 when others then return 'pendente';
 end;
 return 'fila';
end;
$$;
revoke all on function public.encomenda_reservar(uuid) from public,anon;
grant execute on function public.encomenda_reservar(uuid) to authenticated;

create function privado.encomenda_liberar() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform privado.encerrar_reserva(new.reserva_id,'liberada');
 return new;
end;
$$;
revoke all on function privado.encomenda_liberar() from public,anon,authenticated;
create trigger encomenda_liberar after update of encerrada_em on privado.encomendas
 for each row when (new.encerrada_em is not null and old.encerrada_em is null and new.reserva_id is not null)
 execute function privado.encomenda_liberar();

create or replace function public.whatsapp_worker_saidas(p_phone_number_id text, p_limite int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organizacao uuid := (select n.organizacao_id from privado.whatsapp_numeros n where n.phone_number_id = p_phone_number_id);
  v_mensagem privado.whatsapp_mensagens;
  v_conversa privado.whatsapp_conversas;
  v_contato privado.whatsapp_contatos;
  v_modelo privado.whatsapp_modelos;
  v_motivo text;
  v_lote jsonb := '[]'::jsonb;
begin
  if v_organizacao is null then
    return v_lote;
  end if;
  update privado.whatsapp_mensagens m set situacao = 'desconhecida', enviando_desde = null, atualizado_em = now(),
    erro = 'O envio não terminou: conferir com a Meta antes de mandar de novo'
  where m.organizacao_id = v_organizacao and m.situacao = 'enviando' and m.enviando_desde < now() - interval '5 minutes';
  for v_mensagem in
    select * from privado.whatsapp_mensagens m where m.organizacao_id = v_organizacao and m.situacao = 'na_fila'
    order by m.id limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update skip locked
  loop
    select * into v_conversa from privado.whatsapp_conversas c where c.id = v_mensagem.conversa_id;
    select * into v_contato from privado.whatsapp_contatos k where k.id = v_conversa.contato_id;
    v_motivo := null;
    if v_mensagem.tipo = 'texto' then
      if v_conversa.ultima_entrada_em is null or v_conversa.ultima_entrada_em <= now() - interval '24 hours' then
        v_motivo := 'A janela de 24 horas fechou antes do envio: nada foi enviado; use um modelo';
      end if;
    else
      select * into v_modelo from privado.whatsapp_modelos mo where mo.id = v_mensagem.modelo_id;
      if v_modelo.categoria is distinct from 'UTILITY' or v_modelo.situacao_na_meta is distinct from 'APPROVED' or v_modelo.finalidade is null then
        v_motivo := 'O modelo deixou de servir (aprovação ou finalidade): nada foi enviado';
      elsif v_contato.cliente_id is null or not privado.cliente_pode_contatar(v_contato.cliente_id, 'whatsapp',
              case v_modelo.finalidade when 'pos_venda' then 'pos_venda' else 'servico' end) then
        v_motivo := 'Sem o consentimento do cliente na hora do envio: nada foi enviado';
      end if;
    end if;
    if v_mensagem.chave like 'encomenda:%' and not exists(
      select 1 from privado.encomendas e join public.estoque_reservas r on r.id=e.reserva_id
      join privado.cliente_dados d on d.cliente_id=e.cliente_id
      where 'encomenda:'||e.id::text=v_mensagem.chave and e.encerrada_em is null
       and e.cliente_id=v_contato.cliente_id and d.telefone=v_contato.telefone
       and e.unidade_id=v_conversa.unidade_id and r.organizacao_id=v_organizacao
       and r.situacao='ativa' and r.expira_em>now() and v_modelo.finalidade='pedido'
    ) then v_motivo:='Reserva ou contato sem validade. Aviso não enviado.'; end if;
    if v_motivo is not null then
      update privado.whatsapp_mensagens m set situacao = 'falhou', erro = v_motivo, atualizado_em = now() where m.id = v_mensagem.id;
      continue;
    end if;
    update privado.whatsapp_mensagens m set situacao = 'enviando', enviando_desde = now(), tentativas = m.tentativas + 1, atualizado_em = now()
    where m.id = v_mensagem.id;
    v_lote := v_lote || jsonb_build_array(jsonb_build_object(
      'id', v_mensagem.id, 'wa_id', v_contato.wa_id, 'usuario', v_contato.usuario_whatsapp, 'tipo', v_mensagem.tipo,
      'texto', case when v_mensagem.tipo = 'texto' then v_mensagem.texto end,
      'modelo', case when v_mensagem.tipo = 'modelo' then jsonb_build_object('nome', v_modelo.nome, 'idioma', v_modelo.idioma,
                  'formato', v_modelo.formato, 'parametros', to_jsonb(v_modelo.parametros)) end,
      'valores', v_mensagem.parametros));
  end loop;
  return v_lote;
end;
$$;
drop function public.encomendas_da_loja(integer);
create function public.encomendas_da_loja(p_pagina integer default 0)
returns table(id uuid,cliente_id uuid,cliente text,sku text,produto text,criada_em timestamptz,disponivel boolean,reservada_ate timestamptz,estado text,aviso text)
language sql stable security definer set search_path='' as $$
 select e.id,e.cliente_id,c.nome,v.sku,v.nome,e.criada_em,
   (r.id is null and c.situacao='ativo' and c.telefone_mascara is not null and v.ativa and p.ativo and coalesce(s.quantidade>s.reservado,false)) as livre,r.expira_em,
   case when r.situacao='ativa' and r.expira_em<=now() then 'expirada' else r.situacao end,wm.situacao
 from privado.encomendas e join public.clientes c on c.id=e.cliente_id
 join public.variantes v on v.id=e.variante_id join public.produtos p on p.id=v.produto_id
 left join public.estoque_saldos s on s.unidade_id=e.unidade_id and s.variante_id=e.variante_id
 left join public.estoque_reservas r on r.id=e.reserva_id
 left join privado.whatsapp_mensagens wm on wm.organizacao_id=v.organizacao_id and wm.chave='encomenda:'||e.id::text
 where e.unidade_id=(select public.unidade_atual()) and e.encerrada_em is null
 and public.tem_permissao('cliente.buscar',e.unidade_id) and public.tem_permissao('crm.atender',e.unidade_id)
 and (e.responsavel=(select auth.uid()) or public.tem_permissao('crm.gerir',e.unidade_id))
 and p_pagina between 0 and 10000
 order by livre desc,e.criada_em,e.id limit 31 offset (greatest(0,least(p_pagina,10000))*30);
$$;
revoke all on function public.encomendas_da_loja(integer) from public,anon;
grant execute on function public.encomendas_da_loja(integer) to authenticated;
