-- Somente acompanhamento. Registrar contato não liquida nem altera uma parcela.
create table privado.cobranca_contatos (
 id bigint generated always as identity primary key,
 unidade_id uuid not null references public.unidades(id),
 origem text not null check(origem in ('locacao','propria')),
 parcela uuid not null,
 resultado text not null check(resultado in ('contato','sem_resposta','promessa','contestacao')),
 retorno date not null,
 registrado_em timestamptz not null default now(),
 responsavel uuid not null references public.perfis_usuario(id),
 chave uuid not null unique
);
comment on table privado.cobranca_contatos is 'Acesso só por funções da loja do turno.';
alter table privado.cobranca_contatos enable row level security;
revoke all on privado.cobranca_contatos from public, anon, authenticated;
create index cobranca_ultimo on privado.cobranca_contatos(unidade_id,origem,parcela,id desc);
create index cobranca_autor on privado.cobranca_contatos(responsavel);

create view privado.cobranca_vencidas with (security_invoker=true) as
 select c.unidade_id, 'locacao'::text as origem,p.id as parcela,c.id as contrato,c.numero::text as referencia,
 c.cliente_id,p.numero,p.vencimento,p.valor_centavos as principal,
 privado.locacao_valor_atualizado(p.valor_centavos,c.multa_bp,c.juros_mes_bp,privado.locacao_hoje()-p.vencimento) as atualizado
 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id and c.organizacao_id=p.organizacao_id
 where c.situacao in ('ativo','encerrado') and p.tipo='mensalidade' and p.situacao='aberta' and p.vencimento<privado.locacao_hoje();
revoke all on privado.cobranca_vencidas from public,anon,authenticated;

create function public.cobranca_fila(p_pagina integer default 0)
returns table(origem text,parcela uuid,contrato uuid,referencia text,cliente_id uuid,cliente text,numero integer,vencimento date,
 principal bigint,atualizado bigint,ultimo text,retorno date,aguardar boolean,contatos bigint)
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
 if auth.uid() is null or u is null or not coalesce(public.tem_permissao('locacao.gerir',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 if p_pagina is null or p_pagina not between 0 and 10000 then raise exception 'Página inválida' using errcode='22023'; end if;
 return query
 select v.origem,v.parcela,v.contrato,v.referencia,v.cliente_id,c.nome,v.numero,v.vencimento,v.principal,v.atualizado,
 a.resultado,a.retorno,coalesce(a.retorno>privado.locacao_hoje(),false),coalesce(a.total,0)
 from privado.cobranca_vencidas v join public.clientes c on c.id=v.cliente_id
 left join lateral (select x.resultado,x.retorno,count(*) over() as total from privado.cobranca_contatos x
 where x.unidade_id=u and x.origem=v.origem and x.parcela=v.parcela order by x.id desc limit 1) a on true
 where v.unidade_id=u
 order by 13,coalesce(a.retorno,v.vencimento),v.vencimento,v.origem,v.parcela limit 31 offset p_pagina*30;
end;
$$;

create function public.cobranca_registrar(p_origem text,p_parcela uuid,p_resultado text,p_retorno date,p_chave uuid,p_contatos bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual(); eu uuid:=auth.uid(); anterior privado.cobranca_contatos; novo bigint;
begin
 if eu is null or u is null or not coalesce(public.tem_permissao('locacao.gerir',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 if p_origem='locacao' then
   perform 1 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id
   where p.id=p_parcela and c.unidade_id=u for update of p;
 else raise exception 'Origem inválida' using errcode='22023'; end if;
 if not found then raise exception 'Parcela não encontrada' using errcode='P0002'; end if;
 select * into anterior from privado.cobranca_contatos where chave=p_chave;
 if found then
  if (anterior.responsavel,anterior.unidade_id,anterior.parcela,anterior.origem,anterior.resultado,anterior.retorno)
    is distinct from (eu,u,p_parcela,p_origem,p_resultado,p_retorno) then raise exception 'Chave divergente' using errcode='23505'; end if;
  return anterior.id;
 end if;
 if not exists(select 1 from privado.cobranca_vencidas v where v.unidade_id=u and v.parcela=p_parcela and v.origem=p_origem)
 or p_contatos is distinct from (select count(*) from privado.cobranca_contatos where unidade_id=u and origem=p_origem and parcela=p_parcela)
 then raise exception 'Atualize a fila' using errcode='55000'; end if;
 if p_retorno is null or p_retorno<privado.locacao_hoje() or p_chave is null
 or p_resultado is null or p_resultado not in ('contato','sem_resposta','promessa','contestacao')
 then raise exception 'Resultado ou retorno inválido' using errcode='22023'; end if;
 insert into privado.cobranca_contatos(unidade_id,origem,parcela,resultado,retorno,responsavel,chave)
 values(u,p_origem,p_parcela,p_resultado,p_retorno,eu,p_chave) returning id into novo;
 return novo;
end;
$$;
revoke all on function public.cobranca_fila(integer),public.cobranca_registrar(text,uuid,text,date,uuid,bigint) from public,anon;
grant execute on function public.cobranca_fila(integer),public.cobranca_registrar(text,uuid,text,date,uuid,bigint) to authenticated;
