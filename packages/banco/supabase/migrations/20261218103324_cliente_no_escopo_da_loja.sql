-- ORA-ORG-004. Cliente de outra rede ou indisponível recebe a mesma recusa antes da validação dos campos.
create or replace function public.credito_cadastrar(p_cliente uuid,p_referencia text,p_assinatura date,p_parcelas jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual(); org uuid; cid uuid; x jsonb; d date; n int:=0; anterior date;
begin
 if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
 select l.organizacao_id into org from public.unidades l join public.clientes c on c.organizacao_id=l.organizacao_id
 where l.id=u and c.id=p_cliente and c.situacao='ativo';
 if org is null then raise exception 'Cliente indisponível' using errcode='P0002'; end if;
 if p_assinatura is null or not isfinite(p_assinatura) or p_assinatura>privado.locacao_hoje()
 or p_referencia is null or upper(trim(p_referencia)) !~ '^[A-Z0-9][A-Z0-9./_-]{0,79}$'
 or jsonb_typeof(p_parcelas) is distinct from 'array' or jsonb_array_length(p_parcelas)=0
 then raise exception 'Confira o contrato' using errcode='22023'; end if;
 insert into privado.credito_assinado(organizacao_id,unidade_id,cliente_id,referencia,assinado_em,registrado_por)
 values(org,u,p_cliente,upper(trim(p_referencia)),p_assinatura,auth.uid()) returning id into cid;
 for x in select value from jsonb_array_elements(p_parcelas) loop
  if coalesce(x->>'vencimento','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(x->>'centavos','') !~ '^[1-9][0-9]{0,15}$'
  then raise exception 'Parcela inválida' using errcode='22023'; end if;
  d:=(x->>'vencimento')::date;
  if d<p_assinatura or d<anterior then raise exception 'Confira a sequência de vencimentos' using errcode='22023'; end if;
  n:=n+1;
  insert into privado.credito_parcelas(contrato_id,numero,vencimento,principal) values(cid,n,d,(x->>'centavos')::bigint);
  anterior:=d;
 end loop;
 return cid;
end;
$$;
create or replace function public.encomenda_registrar(p_cliente uuid,p_sku text,p_chave uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare
 u uuid:=public.unidade_atual(); eu uuid:=auth.uid(); v uuid; anterior privado.encomendas;
begin
 if eu is null or u is null or not coalesce(public.tem_permissao('crm.atender',u) and public.tem_permissao('cliente.buscar',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 if not exists(select 1 from public.clientes c join public.unidades l on l.organizacao_id=c.organizacao_id
   where l.id=u and c.id=p_cliente and c.situacao='ativo')
 then raise exception 'Cliente indisponível' using errcode='P0002'; end if;
 if p_chave is null then raise exception 'Chave ausente' using errcode='22023'; end if;
 select va.id into v from public.unidades l join public.variantes va on va.organizacao_id=l.organizacao_id
 join public.produtos p on p.id=va.produto_id join public.clientes c on c.organizacao_id=l.organizacao_id
 where l.id=u and c.id=p_cliente and c.situacao='ativo' and c.telefone_mascara is not null
 and va.sku=trim(p_sku) and va.ativa and p.ativo and p.tipo in ('aparelho','acessorio','chip');
 if not found then raise exception 'Cliente ou SKU indisponível' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_chave::text,0));
 select * into anterior from privado.encomendas where chave=p_chave;
 if found then
   if anterior.unidade_id<>u or anterior.responsavel<>eu or anterior.variante_id<>v or anterior.cliente_id<>p_cliente
   then raise exception 'Chave em uso' using errcode='OR004'; end if;
   return anterior.id;
 end if;
 if exists(select 1 from public.estoque_saldos s where s.unidade_id=u and s.variante_id=v and s.quantidade>s.reservado)
 then raise exception 'Já disponível' using errcode='55000'; end if;
 insert into privado.encomendas(unidade_id,cliente_id,variante_id,responsavel,chave)
 values(u,p_cliente,v,eu,p_chave) returning id into v;
 return v;
end; $$;
