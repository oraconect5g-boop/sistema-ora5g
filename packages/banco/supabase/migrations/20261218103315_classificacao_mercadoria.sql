-- Histórico por loja e variante. O formato não prova a adequação tributária.
create table privado.classificacoes_mercadorias(
 id bigint generated always as identity primary key,
 unidade_id uuid not null references public.unidades(id),
 variante_id uuid not null references public.variantes(id),
 pedido_id uuid not null references public.notas_pedidos(id),
 ncm text not null check(ncm ~ '^[0-9]{8}$' and ncm<>'00000000'),
 unidade_comercial text not null check(unidade_comercial ~ '^[A-Z0-9]{1,6}$'),
 usuario_id uuid not null references public.perfis_usuario(id),
 registrado_em timestamptz not null default now()
);
create index classificacoes_loja on privado.classificacoes_mercadorias(unidade_id,variante_id,id desc);
create index classificacoes_variante on privado.classificacoes_mercadorias(variante_id);
create index classificacoes_pedido on privado.classificacoes_mercadorias(pedido_id);
create index classificacoes_autor on privado.classificacoes_mercadorias(usuario_id);
create trigger classificacoes_historico before update or delete on privado.classificacoes_mercadorias
 for each row execute function privado.so_insercao();
alter table privado.classificacoes_mercadorias enable row level security;
revoke all on privado.classificacoes_mercadorias from public,anon,authenticated;
comment on table privado.classificacoes_mercadorias is 'Acesso só por funções fiscais do dono. Manter o histórico por loja e produto.';

create function public.notas_mercadorias(p_pedido uuid)
returns table(variante uuid,sku text,produto text,versao bigint,ncm text,unidade text)
language sql stable security definer set search_path='' as $$
 select distinct v.id,v.sku,v.nome,coalesce(x.id,0),x.ncm,x.unidade_comercial
 from public.notas_pedidos p join public.venda_itens i on i.venda_id=p.venda_id
 join public.variantes v on v.id=i.variante_id and v.organizacao_id=p.organizacao_id
 left join lateral (select c.* from privado.classificacoes_mercadorias c
  where c.unidade_id=p.unidade_id and c.variante_id=v.id order by c.id desc limit 1) x on true
 where p.id=p_pedido and p.unidade_id=public.unidade_atual() and p.situacao in ('aguardando_aprovacao','aprovada','correcao_solicitada')
 and i.tipo in ('chip','aparelho','acessorio') and public.tem_permissao('nota.aprovar',p.unidade_id)
 and privado.dono_da_organizacao(p.organizacao_id) order by v.sku;
$$;

create function public.notas_classificar(p_pedido uuid,p_variante uuid,p_versao bigint,p_ncm text,p_unidade text)
returns bigint language plpgsql security definer set search_path='' as $$
declare p public.notas_pedidos:=privado.nota_para_aprovar(p_pedido); item record; novo bigint;
begin
 perform privado.exigir_autenticacao_recente();
 perform pg_advisory_xact_lock(privado.trava_da_chave('classificacao_fiscal',p.unidade_id,p_variante::text));
 select * into item from public.notas_mercadorias(p.id) where variante=p_variante;
 if not found then raise exception 'Mercadoria não encontrada' using errcode='P0002'; end if;
 if p_ncm is null or p_ncm !~ '^[0-9]{8}$' or p_ncm='00000000' or p_unidade is null or upper(trim(p_unidade)) !~ '^[A-Z0-9]{1,6}$'
 then raise exception 'Confira NCM e unidade' using errcode='22023';end if;
 if item.ncm=p_ncm and item.unidade=upper(trim(p_unidade)) then return item.versao;end if;
 if item.versao is distinct from p_versao then raise exception 'Cadastro alterado' using errcode='55000'; end if;
 insert into privado.classificacoes_mercadorias(unidade_id,variante_id,pedido_id,ncm,unidade_comercial,usuario_id)
 values(p.unidade_id,p_variante,p.id,p_ncm,upper(trim(p_unidade)),auth.uid()) returning id into novo;
 return novo;
end;
$$;
revoke all on function public.notas_mercadorias(uuid),public.notas_classificar(uuid,uuid,bigint,text,text) from public,anon;
grant execute on function public.notas_mercadorias(uuid),public.notas_classificar(uuid,uuid,bigint,text,text) to authenticated;
