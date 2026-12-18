create table privado.credito_assinado (
 id uuid primary key default gen_random_uuid(),
 organizacao_id uuid not null, unidade_id uuid not null, cliente_id uuid not null,
 referencia text not null check(referencia ~ '^[A-Z0-9][A-Z0-9./_-]{0,79}$'),
 assinado_em date not null, registrado_por uuid not null references public.perfis_usuario(id),
 criado_em timestamptz not null default now(), unique (organizacao_id,referencia),
 foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
 foreign key(cliente_id,organizacao_id) references public.clientes(id,organizacao_id)
);
create index credito_loja on privado.credito_assinado(unidade_id,organizacao_id);
create index credito_cliente on privado.credito_assinado(cliente_id,organizacao_id);
create index credito_autor on privado.credito_assinado(registrado_por);
create table privado.credito_parcelas (
 id uuid primary key default gen_random_uuid(), contrato_id uuid not null references privado.credito_assinado(id),
 numero integer not null check(numero>0), vencimento date not null, principal bigint not null check(principal between 1 and 9007199254740991),
 unique(contrato_id,numero), quitacao text, quitada_em date, confirmado_por uuid references public.perfis_usuario(id),
 registrado_em timestamptz, check(num_nonnulls(quitacao,quitada_em,confirmado_por,registrado_em) in (0,4))
);
create index credito_quitacao_autor on privado.credito_parcelas(confirmado_por);
create index credito_abertas on privado.credito_parcelas(vencimento) where quitada_em is null;
alter table privado.credito_assinado enable row level security;
alter table privado.credito_parcelas enable row level security;
comment on table privado.credito_assinado is 'Acesso só por funções da gerência da loja. Contratos assinados fora do PDV.';
comment on table privado.credito_parcelas is 'Acesso só por funções da gerência da loja. Sem impacto no caixa.';
revoke all on privado.credito_assinado,privado.credito_parcelas from public,anon,authenticated;

create function privado.gerir_credito(u uuid) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(u=public.unidade_atual() and public.tem_permissao('cliente.buscar',u) and public.tem_permissao('locacao.gerir',u)
 and exists(select 1 from public.unidades l join privado.vinculos_vigentes() v on v.organizacao_id=l.organizacao_id
 where l.id=u and l.status='ativa' and v.papel in ('gerente','dono') and (v.escopo='organizacao' or v.unidade_id=u)),false);
$$;
revoke all on function privado.gerir_credito(uuid) from public,anon,authenticated;

create function public.credito_cadastrar(p_cliente uuid,p_referencia text,p_assinatura date,p_parcelas jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual(); org uuid; cid uuid; x jsonb; d date; n int:=0; anterior date;
begin
 if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
 select l.organizacao_id into org from public.unidades l join public.clientes c on c.organizacao_id=l.organizacao_id
 where l.id=u and c.id=p_cliente and c.situacao='ativo';
 if org is null or p_assinatura is null or not isfinite(p_assinatura) or p_assinatura>privado.locacao_hoje()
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

create function public.credito_do_cliente(p_cliente uuid)
returns table(contrato uuid,referencia text,assinatura date,parcela uuid,numero integer,vencimento date,centavos bigint,quitada date)
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
 if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
 return query select c.id,c.referencia,c.assinado_em,p.id,p.numero,p.vencimento,p.principal,p.quitada_em
 from privado.credito_assinado c join privado.credito_parcelas p on p.contrato_id=c.id
 where c.unidade_id=u and c.cliente_id=p_cliente order by c.criado_em desc,c.id,p.numero;
end;
$$;

create function public.credito_confirmar_quitacao(p_cliente uuid,p_parcela uuid,p_data date,p_comprovante text)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
 if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
 if p_data is null or not isfinite(p_data) or p_data>privado.locacao_hoje()
 or p_comprovante is null or trim(p_comprovante) !~ '^[A-Za-z0-9./_-]{3,100}$'
 then raise exception 'Confira a quitação' using errcode='22023'; end if;
 update privado.credito_parcelas p set quitacao=trim(p_comprovante),quitada_em=p_data,confirmado_por=auth.uid(),registrado_em=now()
 from privado.credito_assinado c where c.id=p.contrato_id and c.unidade_id=u and c.cliente_id=p_cliente
 and p.id=p_parcela and p.quitada_em is null and p_data>=c.assinado_em;
 if not found then raise exception 'Parcela indisponível' using errcode='P0002'; end if;
end;
$$;
revoke all on function public.credito_cadastrar(uuid,text,date,jsonb),public.credito_do_cliente(uuid),public.credito_confirmar_quitacao(uuid,uuid,date,text) from public,anon;
grant execute on function public.credito_cadastrar(uuid,text,date,jsonb),public.credito_do_cliente(uuid),public.credito_confirmar_quitacao(uuid,uuid,date,text) to authenticated;
create or replace view privado.cobranca_vencidas with (security_invoker=true) as
 select c.unidade_id, 'locacao'::text as origem,p.id as parcela,c.id as contrato,c.numero::text as referencia,
 c.cliente_id,p.numero,p.vencimento,p.valor_centavos as principal,
 privado.locacao_valor_atualizado(p.valor_centavos,c.multa_bp,c.juros_mes_bp,privado.locacao_hoje()-p.vencimento) as atualizado
 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id and c.organizacao_id=p.organizacao_id
 where c.situacao in ('ativo','encerrado') and p.tipo='mensalidade' and p.situacao='aberta' and p.vencimento<privado.locacao_hoje()
 union all
 select c.unidade_id,'propria'::text,p.id,c.id,c.referencia,c.cliente_id,p.numero,p.vencimento,p.principal,p.principal
 from privado.credito_assinado c join privado.credito_parcelas p on p.contrato_id=c.id
 where p.quitada_em is null and p.vencimento<privado.locacao_hoje() and privado.gerir_credito(c.unidade_id);
revoke all on privado.cobranca_vencidas from public,anon,authenticated;

create or replace function public.cobranca_registrar(p_origem text,p_parcela uuid,p_resultado text,p_retorno date,p_chave uuid,p_contatos bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual(); eu uuid:=auth.uid(); anterior privado.cobranca_contatos; novo bigint;
begin
 if eu is null or u is null or not coalesce(public.tem_permissao('locacao.gerir',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 if p_origem='locacao' then
   perform 1 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id
   where p.id=p_parcela and c.unidade_id=u for update of p;
 elsif p_origem='propria' and privado.gerir_credito(u) then
   perform 1 from privado.credito_parcelas p join privado.credito_assinado c on c.id=p.contrato_id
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
