-- J04: transporte de UMA leitura cifrada para a busca de um rascunho, sem efeito no estoque.
-- Nenhum identificador em claro, foto, capacidade em URL ou grant de tabela. TTL absoluto de 2 minutos.
create table privado.transferencia_leitura_temporaria (
  enviar_hash bytea primary key,
  receber_hash bytea not null unique,
  usuario_id uuid not null,
  sessao_id uuid not null unique,
  unidade_id uuid not null,
  organizacao_id uuid not null,
  origem_id uuid not null,
  destino_id uuid not null,
  selecao_em timestamptz not null,
  rascunho text not null,
  expira_em timestamptz not null,
  cifra text,
  sessao_envio_id uuid,
  selecao_envio_em timestamptz
);
create index transferencia_leitura_expira on privado.transferencia_leitura_temporaria(expira_em);
alter table privado.transferencia_leitura_temporaria enable row level security;
revoke all on privado.transferencia_leitura_temporaria from public,anon,authenticated,service_role;

create function public.transferencia_leitura(p_acao text,p_dados jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  u uuid := (select auth.uid());
  s uuid := (select privado.sessao_atual());
  loja uuid := (select public.unidade_atual());
  org uuid;
  selecao timestamptz;
  chave text := p_dados->>'chave';
  receber text := p_dados->>'receber';
  v_rascunho text := p_dados->>'rascunho';
  v_cifra text := p_dados->>'cifra';
  origem uuid;
  destino uuid;
  h bytea;
  r privado.transferencia_leitura_temporaria;
  prazo timestamptz;
begin
  if u is null or s is null or loja is null or not coalesce(public.tem_permissao('estoque.consultar',loja),false) then
    raise exception 'Leitura indisponível para esta sessão' using errcode='42501';
  end if;
  select organizacao_id into org from public.unidades where id=loja and status='ativa';
  select trocado_em into selecao from public.contexto_sessao where sessao_id=s and usuario_id=u and unidade_atual_id=loja;
  if org is null or selecao is null then raise exception 'Leitura indisponível para esta sessão' using errcode='42501'; end if;
  if p_acao not in ('criar','enviar','estado','ler','revogar') or p_acao is null or
     coalesce(jsonb_typeof(p_dados),'')<>'object' or coalesce(chave,'') !~ '^[0-9a-f]{64}$' then
    raise exception 'Dados de leitura inválidos' using errcode='22023';
  end if;
  h:=pg_catalog.sha256(pg_catalog.convert_to(chave,'UTF8'));
  if p_acao='criar' then
    if coalesce(receber,'') !~ '^[0-9a-f]{64}$' or receber=chave or coalesce(v_rascunho,'') !~ '^[0-9a-f]{64}$' or
       coalesce(p_dados->>'origem','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or
       coalesce(p_dados->>'destino','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Dados de leitura inválidos' using errcode='22023';
    end if;
    origem:=(p_dados->>'origem')::uuid; destino:=(p_dados->>'destino')::uuid;
    if loja not in (origem,destino) or origem=destino or
       (select count(*) from public.unidades x where x.id in (origem,destino) and x.organizacao_id=org and x.status='ativa'
        and x.tipo in ('loja_fisica','deposito','excecao'))<>2 then
      raise exception 'Leitura indisponível para estas lojas' using errcode='42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(privado.trava_da_chave('transferencia_leitura',loja,s::text));
    -- Limpeza oportunista só dos envelopes expirados; não toca dados comerciais. Nunca há identificador em claro.
    delete from privado.transferencia_leitura_temporaria where expira_em<=clock_timestamp() or sessao_id=s;
    prazo:=clock_timestamp()+interval '2 minutes';
    insert into privado.transferencia_leitura_temporaria(enviar_hash,receber_hash,usuario_id,sessao_id,unidade_id,organizacao_id,
      origem_id,destino_id,selecao_em,rascunho,expira_em)
      values(h,pg_catalog.sha256(pg_catalog.convert_to(receber,'UTF8')),u,s,loja,org,origem,destino,selecao,v_rascunho,prazo);
    return jsonb_build_object('estado','aguardando');
  end if;
  -- Mesmo usuário/loja/rede e duas capacidades distintas; a busca fica vinculada à sessão que criou o envelope.
  if p_acao='enviar' then
    select * into r from privado.transferencia_leitura_temporaria x
      where x.enviar_hash=h and x.usuario_id=u and x.unidade_id=loja and x.organizacao_id=org and x.sessao_id<>s for update;
  else
    select * into r from privado.transferencia_leitura_temporaria x
      where x.receber_hash=h and x.usuario_id=u and x.unidade_id=loja and x.organizacao_id=org and x.sessao_id=s and x.rascunho=v_rascunho for update;
  end if;
  if not found then raise exception 'Leitura indisponível para esta sessão' using errcode='42501'; end if;
  -- A sessão criadora ainda existe, está no turno e não mudou de loja (nem foi e voltou).
  if r.expira_em<=clock_timestamp() or not exists (
      select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
      where a.id=r.sessao_id and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=r.selecao_em
        and privado.turno_valido(a.created_at,now()) and (a.not_after is null or a.not_after>now())
    ) or (r.sessao_envio_id is not null and not exists (
      select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
      where a.id=r.sessao_envio_id and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=r.selecao_envio_em
        and privado.turno_valido(a.created_at,now()) and (a.not_after is null or a.not_after>now())
    )) or (select count(*) from public.unidades x where x.id in (r.origem_id,r.destino_id) and x.organizacao_id=org and x.status='ativa')<>2 then
    delete from privado.transferencia_leitura_temporaria where enviar_hash=r.enviar_hash;
    return jsonb_build_object('estado','encerrada');
  end if;
  if p_acao='revogar' then
    delete from privado.transferencia_leitura_temporaria where enviar_hash=r.enviar_hash;
    return jsonb_build_object('estado','encerrada');
  elsif p_acao='enviar' then
    if coalesce(v_cifra,'') !~ '^[0-9a-f]{24}\.[0-9a-f]+$' or length(v_cifra) not between 59 and 537 or length(v_cifra)%2<>1 then
      raise exception 'Leitura cifrada inválida' using errcode='22023';
    end if;
    if r.cifra is not null and (r.cifra<>v_cifra or r.sessao_envio_id<>s or r.selecao_envio_em<>selecao) then
      raise exception 'Este pareamento já tem uma leitura' using errcode='42501';
    end if;
    update privado.transferencia_leitura_temporaria x set cifra=v_cifra,sessao_envio_id=s,selecao_envio_em=selecao where x.enviar_hash=r.enviar_hash;
    return jsonb_build_object('estado','enviada');
  end if;
  if r.cifra is null then return jsonb_build_object('estado','aguardando'); end if;
  if p_acao='estado' then return jsonb_build_object('estado','pronta'); end if;
  -- Consumo atômico: segundo leitor/replay não recebe nada, nem mesmo se a resposta anterior se perder.
  delete from privado.transferencia_leitura_temporaria where enviar_hash=r.enviar_hash;
  return jsonb_build_object('estado','recebida','cifra',r.cifra);
end $$;
revoke all on function public.transferencia_leitura(text,jsonb) from public,anon,service_role;
grant execute on function public.transferencia_leitura(text,jsonb) to authenticated;
