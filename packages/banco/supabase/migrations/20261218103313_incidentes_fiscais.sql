-- Estados operacionais, sem mudar o ciclo fiscal, transmitir ou gerar outra chave.
create table privado.incidentes_fiscais(
 id bigint generated always as identity primary key,
 pedido_id uuid not null references public.notas_pedidos(id),
 usuario_id uuid not null references public.perfis_usuario(id),
 etapa text not null check(etapa in ('falha','contingencia','retomada')),
 motivo text not null check(length(trim(motivo)) between 5 and 300),
 registrado_em timestamptz not null default now()
);
create index incidentes_pedido on privado.incidentes_fiscais(pedido_id,id desc);
create index incidentes_autor on privado.incidentes_fiscais(usuario_id);
create trigger incidentes_historico before update or delete on privado.incidentes_fiscais
 for each row execute function privado.so_insercao();
alter table privado.incidentes_fiscais enable row level security;
revoke all on privado.incidentes_fiscais from public, anon, authenticated;
comment on table privado.incidentes_fiscais is 'Acesso só por funções do dono na loja. Histórico de conferências manuais do emissor.';

create function public.notas_incidente(p_pedido uuid,p_etapa text,p_motivo text,p_anterior bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 p public.notas_pedidos:=privado.nota_para_aprovar(p_pedido);
 anterior privado.incidentes_fiscais; novo bigint;
begin
 if auth.uid() is null or not coalesce(privado.dono_da_organizacao(p.organizacao_id),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 perform privado.exigir_autenticacao_recente();
 if p.situacao<>'aprovada' or p.chave_acesso is not null or p.aprovado_por is null
 then raise exception 'Apenas pedido aprovado sem chave' using errcode='22023'; end if;
 if p_etapa is null or p_etapa not in ('falha','contingencia','retomada')
 or p_motivo is null or length(trim(p_motivo)) not between 5 and 300 or p_motivo ~ '[<>]'
 then raise exception 'Informe o motivo' using errcode='22023'; end if;
 select * into anterior from privado.incidentes_fiscais where pedido_id=p.id order by id desc limit 1;
 if coalesce(anterior.id,0) is distinct from p_anterior
 or p_etapa=anterior.etapa or (p_etapa='retomada' and anterior.id is null)
 then raise exception 'Atualize a fila e confira a última ocorrência' using errcode='22023'; end if;
 insert into privado.incidentes_fiscais(pedido_id,usuario_id,etapa,motivo)
 values(p.id,auth.uid(),p_etapa,trim(p_motivo)) returning id into novo;
 return novo;
end;
$$;

create function public.notas_incidentes(p_pedidos uuid[])
returns table(pedido uuid,evento bigint,etapa text,motivo text,registrado_em timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
 if auth.uid() is null or u is null or not coalesce(public.tem_permissao('nota.aprovar',u),false)
 then raise exception 'Sem acesso' using errcode='42501';end if;
 return query select distinct on (p.id) p.id,i.id,i.etapa,i.motivo,i.registrado_em
 from public.notas_pedidos p join privado.incidentes_fiscais i on i.pedido_id=p.id
 where p.unidade_id=u and p.id=any(p_pedidos) and privado.dono_da_organizacao(p.organizacao_id)
 order by p.id,i.id desc;
end;
$$;
revoke all on function public.notas_incidente(uuid,text,text,bigint),public.notas_incidentes(uuid[]) from public,anon;
grant execute on function public.notas_incidente(uuid,text,text,bigint),public.notas_incidentes(uuid[]) to authenticated;
