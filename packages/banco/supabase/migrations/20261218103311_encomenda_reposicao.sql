-- A reposição só é considerada ao terminar a transação de estoque.
alter table privado.encomendas add column venda_id uuid unique references public.vendas(id);
create function privado.encomenda_aviso(e privado.encomendas, r public.estoque_reservas) returns void
language plpgsql security definer set search_path='' as $$
declare
 modelo uuid; telefone_cliente text; cliente text; produto text; loja text;
 contato privado.whatsapp_contatos; conversa privado.whatsapp_conversas;
begin
 if not coalesce(privado.cliente_pode_contatar(e.cliente_id,'whatsapp','servico'),false) then return; end if;
 select m.id into modelo from privado.whatsapp_modelos m
 where m.organizacao_id=r.organizacao_id and m.finalidade='pedido' and m.nome='encomenda_disponivel'
 and m.situacao_na_meta='APPROVED' and m.categoria='UTILITY' and m.formato='NAMED' and m.idioma='pt_BR'
 and m.parametros=array['cliente','produto','loja','validade']
 and exists(select 1 from privado.whatsapp_numeros n where n.organizacao_id=m.organizacao_id);
 if modelo is null then return; end if;
 select d.telefone,c.nome,v.nome,l.nome into telefone_cliente,cliente,produto,loja
 from public.clientes c join privado.cliente_dados d on d.cliente_id=c.id
 join public.variantes v on v.id=e.variante_id and v.organizacao_id=c.organizacao_id
 join public.unidades l on l.id=e.unidade_id and l.organizacao_id=c.organizacao_id
 where c.id=e.cliente_id and c.situacao='ativo' and c.organizacao_id=r.organizacao_id;
 if telefone_cliente is null then return; end if;
 select * into contato from privado.whatsapp_contatos k where k.organizacao_id=r.organizacao_id
 and k.telefone=telefone_cliente order by (k.cliente_id is not distinct from e.cliente_id) desc,k.criado_em limit 1 for update nowait;
 if not found then
  insert into privado.whatsapp_contatos(organizacao_id,wa_id,telefone,cliente_id)
  values(r.organizacao_id,'55'||telefone_cliente,telefone_cliente,e.cliente_id) returning * into contato;
 elsif contato.cliente_id is distinct from e.cliente_id then return;
 end if;
 select * into conversa from privado.whatsapp_conversas c where c.contato_id=contato.id and c.situacao='aberta' for update nowait;
 if not found then
  insert into privado.whatsapp_conversas(organizacao_id,unidade_id,contato_id,origem)
  values(r.organizacao_id,e.unidade_id,contato.id,'loja') returning * into conversa;
 elsif conversa.unidade_id is distinct from e.unidade_id or conversa.organizacao_id<>r.organizacao_id then return;
 end if;
 perform privado.whatsapp_modelo_na_fila(conversa,modelo,jsonb_build_array(cliente,produto,loja,
   to_char(r.expira_em at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')),'encomenda:'||e.id::text);
end;
$$;
revoke all on function privado.encomenda_aviso(privado.encomendas,public.estoque_reservas) from public,anon,authenticated;

create function privado.encomenda_reposicao() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 e privado.encomendas; r public.estoque_reservas; item uuid; tipo text; livres int;
begin
 if not exists(select 1 from privado.encomendas x where x.unidade_id=new.unidade_id and x.variante_id=new.variante_id
  and x.encerrada_em is null and x.reserva_id is null) then return null; end if;
 select s.quantidade-s.reservado,p.tipo into livres,tipo from public.estoque_saldos s
 join public.variantes v on v.id=s.variante_id and v.organizacao_id=s.organizacao_id and v.ativa
 join public.produtos p on p.id=v.produto_id and p.ativo
 join public.unidades l on l.id=s.unidade_id and l.status='ativa'
 where s.unidade_id=new.unidade_id and s.variante_id=new.variante_id and s.organizacao_id=new.organizacao_id;
 if not found or livres<=0 or tipo not in ('chip','aparelho','acessorio') then return null; end if;
 for e in select x.* from privado.encomendas x join public.clientes c on c.id=x.cliente_id and c.organizacao_id=new.organizacao_id
  where x.unidade_id=new.unidade_id and x.variante_id=new.variante_id and c.situacao='ativo' and c.telefone_mascara is not null
   and x.encerrada_em is null and x.reserva_id is null order by x.criada_em,x.id limit livres for update of x nowait
 loop
  item:=null;
  if tipo in ('chip','aparelho') then
   select i.id into item from public.itens_serializados i where i.unidade_id=e.unidade_id and i.variante_id=e.variante_id
    and i.situacao='disponivel' and i.em_estoque order by i.criado_em,i.id limit 1 for update skip locked;
   exit when item is null;
   update public.itens_serializados set situacao='reservado' where id=item;
  end if;
  update public.estoque_saldos set reservado=reservado+1,atualizado_em=now()
   where unidade_id=e.unidade_id and variante_id=e.variante_id and quantidade>reservado;
  if not found then raise exception 'Saldo mudou' using errcode='OR001'; end if;
  insert into public.estoque_reservas(organizacao_id,unidade_id,variante_id,item_serializado_id,quantidade,origem,chave_idempotencia,expira_em)
   values(new.organizacao_id,e.unidade_id,e.variante_id,item,1,'pdv','encomenda:'||gen_random_uuid()::text,now()+interval '24 hours') returning * into r;
  update privado.encomendas set reserva_id=r.id where id=e.id;
  begin
   perform privado.encomenda_aviso(e,r);
  exception when others then
   raise warning 'Aviso de encomenda pendente (%)',sqlstate;
  end;
 end loop;
 return null;
exception when lock_not_available or deadlock_detected or sqlstate 'OR001' then
 raise warning 'Reposição pendente de conferência (%)',sqlstate;
 return null;
end;
$$;
revoke all on function privado.encomenda_reposicao() from public,anon,authenticated;
create constraint trigger encomenda_entrada after insert on public.estoque_saldos
 deferrable initially deferred for each row when (new.quantidade>new.reservado)
 execute function privado.encomenda_reposicao();
create constraint trigger encomenda_reposicao after update on public.estoque_saldos
 deferrable initially deferred for each row when ((new.quantidade>old.quantidade or new.reservado<old.reservado) and new.quantidade>new.reservado)
 execute function privado.encomenda_reposicao();

create function public.encomenda_atender(p_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare e privado.encomendas; r public.estoque_reservas; venda uuid; u uuid:=public.unidade_atual();
begin
 if auth.uid() is null or u is null or not coalesce(public.tem_permissao('venda.registrar',u)
   and public.tem_permissao('crm.atender',u) and public.tem_permissao('cliente.buscar',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 select * into e from privado.encomendas x where x.id=p_id and x.unidade_id=u
  and (x.responsavel=auth.uid() or public.tem_permissao('crm.gerir',u)) for update;
 if not found then raise exception 'Encomenda não encontrada' using errcode='P0002'; end if;
 if e.venda_id is not null and e.encerrada_por=auth.uid() then return e.venda_id; end if;
 if e.encerrada_em is not null or exists(select 1 from public.vendas v where v.vendedor_id=auth.uid()
    and v.unidade_id=u and v.situacao in ('rascunho','aguardando_aprovacao'))
 then raise exception 'Confira a venda aberta' using errcode='55000'; end if;
 select * into r from public.estoque_reservas s where s.id=e.reserva_id and s.unidade_id=u and s.variante_id=e.variante_id
  and s.situacao='ativa' and s.expira_em>now() and exists(select 1 from public.clientes c where c.id=e.cliente_id and c.situacao='ativo');
 if not found or not privado.encerrar_reserva(r.id,'liberada') then raise exception 'Reserva indisponível' using errcode='22023'; end if;
 venda:=public.criar_venda('encomenda:'||gen_random_uuid()::text);
 update public.vendas set cliente_id=e.cliente_id where id=venda;
 perform public.adicionar_item(venda,e.variante_id,r.item_serializado_id,1,'encomenda:'||gen_random_uuid()::text);
 update privado.encomendas set venda_id=venda,encerrada_em=now(),encerrada_por=auth.uid() where id=e.id;
 return venda;
end;
$$;
revoke all on function public.encomenda_atender(uuid) from public,anon;
grant execute on function public.encomenda_atender(uuid) to authenticated;

create function privado.encomenda_conferir_venda() returns trigger
language plpgsql security definer set search_path='' as $$
declare e privado.encomendas;
begin
 select * into e from privado.encomendas where venda_id=new.id;
 if not found then return new; end if;
 if new.cliente_id is distinct from e.cliente_id or not exists(
  select 1 from public.venda_itens i join public.estoque_reservas r on r.id=e.reserva_id
  where i.venda_id=new.id and i.variante_id=e.variante_id and i.item_serializado_id is not distinct from r.item_serializado_id
 ) then raise exception 'Confira o cliente e o produto da encomenda' using errcode='22023'; end if;
 return new;
end;
$$;
revoke all on function privado.encomenda_conferir_venda() from public,anon,authenticated;
create trigger encomenda_conferir_venda before update of situacao on public.vendas
 for each row when (new.situacao='concluida' and old.situacao<>'concluida')
 execute function privado.encomenda_conferir_venda();
