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
comment on table privado.transferencia_leitura_temporaria is
  'Envelope cifrado e efêmero de uma leitura (J04), acesso só por função: transferencia_leitura e expirar_leituras_transferencia. Sem identificador em claro; expiração imediata e coleta pelo cron.';


-- Expurgo independente do uso da tela: job próprio do cron já instalado (ROT-a).
-- TTL impede acesso imediatamente; coleta nominal a cada minuto enquanto o agendador estiver saudável.
create function privado.expirar_leituras_transferencia()
returns bigint language sql volatile security invoker set search_path='' as $$
  with removidas as (
    delete from privado.transferencia_leitura_temporaria where expira_em<=clock_timestamp() returning 1
  ) select count(*) from removidas;
$$;
revoke all on function privado.expirar_leituras_transferencia() from public,anon,authenticated,service_role;

-- Registrar somente a quantidade e o código de falha, pelo executor monitorado já existente.
insert into privado.rotinas(nome,descricao,frequencia,atrasada_apos) values
  ('expirar_leituras_transferencia','Expurgo de leituras temporárias da transferência','a cada minuto',interval '3 minutes');

create or replace function privado.rodar_rotina(p_rotina text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inicio timestamptz := clock_timestamp();
  v_quantidade int;
  v_erro text;
begin
  if p_rotina is null or not exists (select 1 from privado.rotinas r where r.nome = p_rotina) then
    raise exception 'Rotina desconhecida' using errcode = '22023';
  end if;
  -- Uma rodada por vez de cada rotina; a que chega enquanto outra roda fica registrada como pulada.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('ora5g.rotina.' || p_rotina, 0)) then
    insert into privado.rotinas_execucoes (rotina, iniciada_em, terminada_em, situacao)
    values (p_rotina, v_inicio, clock_timestamp(), 'pulada');
    return 'pulada';
  end if;
  begin
    case p_rotina
      when 'reservas_vencidas' then v_quantidade := privado.expirar_reservas();
      when 'limpeza_dos_registros' then v_quantidade := privado.limpar_registros_das_rotinas();
      when 'alertas_das_filas' then v_quantidade := privado.alertas_das_filas();
      when 'expirar_leituras_transferencia' then v_quantidade := privado.expirar_leituras_transferencia();
      else raise exception 'Rotina sem execução' using errcode = '22023';
    end case;
  exception when others or query_canceled then
    -- O que a rotina fez nesta rodada é desfeito; fica o registro da falha, só com o código. O tempo esgotado
    -- (query_canceled, que o "others" não pega) também fica registrado.
    get stacked diagnostics v_erro = returned_sqlstate;
    v_quantidade := null;
  end;
  insert into privado.rotinas_execucoes (rotina, iniciada_em, terminada_em, situacao, quantidade, erro)
  values (p_rotina, v_inicio, clock_timestamp(), case when v_erro is null then 'ok' else 'falha' end, v_quantidade, v_erro);
  return case when v_erro is null then 'ok' else 'falha' end;
end;
$$;


do $$
declare
  v_job bigint;
  v_nome constant text := 'ora5g-expirar-leituras-transferencia';
  v_comando constant text := 'select privado.rodar_rotina(''expirar_leituras_transferencia'')';
begin
  if pg_catalog.to_regclass('cron.job') is null or
     pg_catalog.to_regprocedure('cron.schedule(text,text,text)') is null or
     pg_catalog.to_regprocedure('cron.unschedule(text)') is null then
    raise exception 'Agendador de expurgo indisponível';
  end if;
  if not pg_catalog.has_function_privilege(current_user,'cron.schedule(text,text,text)','EXECUTE') or
     not pg_catalog.has_function_privilege(current_user,'cron.unschedule(text)','EXECUTE') then
    raise exception 'Agendador de expurgo sem permissão';
  end if;
  -- Não atualizar um job existente pelo nome: a migration exige a identidade nova.
  if exists(select 1 from cron.job where jobname=v_nome) then
    raise exception 'Nome de job do expurgo já ocupado';
  end if;
  v_job:=cron.schedule(v_nome,'* * * * *',v_comando);
  if not exists(select 1 from cron.job where jobid=v_job and jobname=v_nome and username=current_user
       and database=current_database() and active and schedule='* * * * *' and command=v_comando) then
    raise exception 'Job de expurgo não confirmado no banco e dono esperados';
  end if;
end $$;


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
    -- Uma criação por sessão, inclusive na troca de loja. Ordem: envelope, depois as linhas de sessão/contexto.
    perform pg_catalog.pg_advisory_xact_lock(privado.trava_da_chave('transferencia_leitura',s,'criar'));
    delete from privado.transferencia_leitura_temporaria where sessao_id=s;
    perform a.id from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
      where a.id=s and a.user_id=u and c.usuario_id=u order by a.id for share of a,c;
    -- Snapshot novo após aguardar uma seleção/revogação concorrente: não criar para a loja anterior.
    if loja is distinct from (select public.unidade_atual()) or
       not coalesce(public.tem_permissao('estoque.consultar',loja),false) or not exists(
         select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
         where a.id=s and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=selecao
           and privado.turno_valido(a.created_at,clock_timestamp()) and (a.not_after is null or a.not_after>clock_timestamp())
       ) then raise exception 'Leitura indisponível para esta sessão' using errcode='42501'; end if;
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
  -- Todas as operações travam primeiro o envelope e depois as sessões/contextos em ordem de ID.
  -- SHARE, e não KEY SHARE, conflita também com UPDATE da seleção de loja (sem alterar chave).
  perform a.id from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
    where a.id in (s,r.sessao_id,r.sessao_envio_id) and a.user_id=u and c.usuario_id=u
    order by a.id for share of a,c;
  -- Após esperar, conferir de novo o escopo e o relógio real das duas pontas.
  if loja is distinct from (select public.unidade_atual()) or
     not coalesce(public.tem_permissao('estoque.consultar',loja),false) or not exists (
       select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
       where a.id=s and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=selecao
         and privado.turno_valido(a.created_at,clock_timestamp()) and (a.not_after is null or a.not_after>clock_timestamp())
     ) or r.expira_em<=clock_timestamp() or not exists (
      select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
      where a.id=r.sessao_id and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=r.selecao_em
        and privado.turno_valido(a.created_at,clock_timestamp()) and (a.not_after is null or a.not_after>clock_timestamp())
    ) or (r.sessao_envio_id is not null and not exists (
      select 1 from auth.sessions a join public.contexto_sessao c on c.sessao_id=a.id
      where a.id=r.sessao_envio_id and a.user_id=u and c.usuario_id=u and c.unidade_atual_id=loja and c.trocado_em=r.selecao_envio_em
        and privado.turno_valido(a.created_at,clock_timestamp()) and (a.not_after is null or a.not_after>clock_timestamp())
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
