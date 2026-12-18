-- CRM-005: intenção de uma unidade por cliente e SKU. Nenhum movimento ou mensagem.
create table privado.encomendas (
 id uuid primary key default gen_random_uuid(),
 unidade_id uuid not null references public.unidades(id),
 cliente_id uuid not null references public.clientes(id),
 variante_id uuid not null references public.variantes(id),
 responsavel uuid not null references public.perfis_usuario(id),
 criada_em timestamptz not null default now(),
 chave uuid not null unique,
 encerrada_em timestamptz,
 encerrada_por uuid references public.perfis_usuario(id),
 check ((encerrada_em is null)=(encerrada_por is null))
);
alter table privado.encomendas enable row level security;
revoke all on privado.encomendas from public,anon,authenticated;
comment on table privado.encomendas is 'CRM-005. Acesso só por funções da loja do turno.';
create unique index encomenda_aberta on privado.encomendas(unidade_id,cliente_id,variante_id) where encerrada_em is null;
create index encomendas_loja on privado.encomendas(unidade_id,criada_em);
create index encomendas_cliente on privado.encomendas(cliente_id);
create index encomendas_variante on privado.encomendas(variante_id);
create index encomendas_responsavel on privado.encomendas(responsavel);
create index encomendas_encerrada on privado.encomendas(encerrada_por);

create function public.encomenda_registrar(p_cliente uuid,p_sku text,p_chave uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare
 u uuid:=public.unidade_atual(); eu uuid:=auth.uid(); v uuid; anterior privado.encomendas;
begin
 if eu is null or u is null or not coalesce(public.tem_permissao('crm.atender',u) and public.tem_permissao('cliente.buscar',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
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

create function public.encomendas_da_loja(p_pagina integer default 0)
returns table(id uuid,cliente_id uuid,cliente text,sku text,produto text,criada_em timestamptz,disponivel boolean)
language sql stable security definer set search_path='' as $$
 select e.id,e.cliente_id,c.nome,v.sku,v.nome,e.criada_em,
   (c.situacao='ativo' and c.telefone_mascara is not null and v.ativa and p.ativo and coalesce(s.quantidade>s.reservado,false)) as livre
 from privado.encomendas e join public.clientes c on c.id=e.cliente_id
 join public.variantes v on v.id=e.variante_id join public.produtos p on p.id=v.produto_id
 left join public.estoque_saldos s on s.unidade_id=e.unidade_id and s.variante_id=e.variante_id
 where e.unidade_id=(select public.unidade_atual()) and e.encerrada_em is null
 and public.tem_permissao('cliente.buscar',e.unidade_id) and public.tem_permissao('crm.atender',e.unidade_id)
 and (e.responsavel=(select auth.uid()) or public.tem_permissao('crm.gerir',e.unidade_id))
 and p_pagina between 0 and 10000
 order by livre desc,e.criada_em,e.id limit 31 offset (greatest(0,least(p_pagina,10000))*30);
$$;
create function public.encomenda_encerrar(p_id uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
 update privado.encomendas e set encerrada_em=now(), encerrada_por=auth.uid()
 where e.id=p_id and e.unidade_id=public.unidade_atual() and e.encerrada_em is null
 and public.tem_permissao('crm.atender',e.unidade_id) and public.tem_permissao('cliente.buscar',e.unidade_id)
 and (e.responsavel=auth.uid() or public.tem_permissao('crm.gerir',e.unidade_id));
 if not found then raise exception 'Encomenda indisponível' using errcode='P0002'; end if;
end; $$;
revoke all on function public.encomenda_registrar(uuid,text,uuid),public.encomendas_da_loja(integer),public.encomenda_encerrar(uuid) from public,anon;
grant execute on function public.encomenda_registrar(uuid,text,uuid),public.encomendas_da_loja(integer),public.encomenda_encerrar(uuid) to authenticated;
