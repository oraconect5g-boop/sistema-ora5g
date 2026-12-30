-- J14: entrada operacional explícita, uma por sessão. Não é ponto ou jornada.
create table privado.entradas_operacionais (
 id uuid primary key default gen_random_uuid(), sessao_id uuid not null unique,
 usuario_id uuid not null references public.perfis_usuario(id), unidade_id uuid not null,
 organizacao_id uuid not null references public.organizacoes(id), registrada_em timestamptz not null,
 foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id)
);
create index entradas_operacionais_usuario on privado.entradas_operacionais(usuario_id);
create index entradas_operacionais_unidade_org on privado.entradas_operacionais(unidade_id,organizacao_id);
create index entradas_operacionais_org on privado.entradas_operacionais(organizacao_id);
alter table privado.entradas_operacionais enable row level security;
comment on table privado.entradas_operacionais is 'Acesso só por função; evento explícito, não jornada nem folha. Sem FK a auth.sessions para conservar histórico.';
revoke all on table privado.entradas_operacionais from public,anon,authenticated,service_role;

create or replace function public.entrada_operacional_atual(p_unidade_esperada uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_usuario uuid:=(select auth.uid()); v_sessao uuid:=(select privado.sessao_atual()); v_entrada privado.entradas_operacionais;
begin
 if v_usuario is null or v_sessao is null or p_unidade_esperada is null
 or p_unidade_esperada is distinct from (select public.unidade_atual())
 or not exists(select 1 from privado.vinculos_vigentes() v where v.papel='vendedor' and v.escopo='unidade' and v.unidade_id=p_unidade_esperada) then
  raise exception 'Entrada operacional reservada ao vendedor da loja do turno' using errcode='42501';
 end if;
 select * into v_entrada from privado.entradas_operacionais where sessao_id=v_sessao and usuario_id=v_usuario;
 if not found then return jsonb_build_object('estado','sem_entrada'); end if;
 if v_entrada.unidade_id is distinct from p_unidade_esperada then return jsonb_build_object('estado','outra_loja'); end if;
 return jsonb_build_object('estado','registrada','registrada_em',v_entrada.registrada_em);
end;
$$;
revoke all on function public.entrada_operacional_atual(uuid) from public,anon;
grant execute on function public.entrada_operacional_atual(uuid) to authenticated;

create or replace function public.entrada_operacional_registrar(p_unidade_esperada uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 v_usuario uuid:=(select auth.uid()); v_sessao uuid:=(select privado.sessao_atual()); v_unidade uuid; v_org uuid; v_entrada privado.entradas_operacionais;
begin
 -- Serializa seleção da loja e retries da entrada no mesmo contexto.
 select u.id,u.organizacao_id into v_unidade,v_org
 from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
 where cs.sessao_id=v_sessao and cs.usuario_id=v_usuario and u.id=(select public.unidade_atual()) and u.status='ativa'
 for update of cs;
 if v_usuario is null or v_sessao is null or v_unidade is null or p_unidade_esperada is distinct from v_unidade
 or not exists(select 1 from privado.vinculos_vigentes() v where v.papel='vendedor' and v.escopo='unidade' and v.unidade_id=v_unidade and v.organizacao_id=v_org) then
  raise exception 'Entrada operacional reservada ao vendedor da loja do turno' using errcode='42501';
 end if;
 -- A alocação/encerramento do vendedor usa a mesma trava da pessoa na rede.
 perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa',v_org,v_usuario::text));
 if not exists(select 1 from public.vinculos v where v.usuario_id=v_usuario and v.papel='vendedor' and v.escopo='unidade'
   and v.unidade_id=v_unidade and v.organizacao_id=v_org and v.inicio<=clock_timestamp() and (v.fim is null or v.fim>clock_timestamp()))
   or not exists(select 1 from privado.vinculos_vigentes() v where v.papel='vendedor' and v.unidade_id=v_unidade and v.organizacao_id=v_org)
   or not exists(select 1 from auth.sessions s where s.id=v_sessao and s.user_id=v_usuario and privado.turno_valido(s.created_at,clock_timestamp())
     and (s.not_after is null or s.not_after>clock_timestamp())) then
   raise exception 'Entrada operacional reservada ao vendedor da loja do turno' using errcode='42501';
 end if;
 select * into v_entrada from privado.entradas_operacionais where sessao_id=v_sessao and usuario_id=v_usuario;
 if found then
  if v_entrada.unidade_id is distinct from v_unidade then return jsonb_build_object('estado','outra_loja'); end if;
 else
  insert into privado.entradas_operacionais(sessao_id,usuario_id,unidade_id,organizacao_id,registrada_em)
  values(v_sessao,v_usuario,v_unidade,v_org,clock_timestamp()) returning * into v_entrada;
  insert into public.auditoria(ocorrido_em,usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,origem)
  values(v_entrada.registrada_em,v_usuario,v_unidade,v_org,'equipe.entrada_operacional','entrada_operacional',v_entrada.id::text,'aplicacao');
 end if;
 return jsonb_build_object('estado','registrada','registrada_em',v_entrada.registrada_em);
end;
$$;
revoke all on function public.entrada_operacional_registrar(uuid) from public,anon;
grant execute on function public.entrada_operacional_registrar(uuid) to authenticated;
