-- Reversão somente antes do uso: não descarta marcador que ainda restringe uma escolha.
-- Preserve trilha, contexto e vínculos. Após uso, corrigir para frente.
lock table public.contexto_sessao in access exclusive mode;
do $guard$ begin
  if (select md5(prosrc) from pg_catalog.pg_proc where oid='public.selecionar_unidade(uuid)'::regprocedure) is distinct from 'ff446f4d24536e021320a932424f8208' then
    raise exception 'Definição da seleção mudou; reverta as dependências antes' using errcode='55000';
  end if;
  if exists(select 1 from public.contexto_sessao where unidade_vendedor_do_turno is not null) then
    raise exception 'Já há seleção de vendedor vinculada à sessão; corrigir para frente' using errcode='55000';
  end if;
end $guard$;
create or replace function public.selecionar_unidade(p_unidade uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  sessao uuid := (select privado.sessao_atual());
  anterior uuid;
begin
  if usuario is null or sessao is null then
    raise exception 'Sessão não identificada' using errcode = '42501';
  end if;
  if not (select privado.sessao_no_turno()) then
    insert into public.auditoria (usuario_id, unidade_id, acao, alvo_tipo, alvo_id, origem)
    values (usuario, p_unidade,
            case when exists (select 1 from auth.sessions s where s.id = sessao and s.user_id <> usuario)
                 then 'sessao.de_outro_usuario' else 'sessao.fora_do_turno' end,
            'sessao', sessao::text, 'selecionar_unidade');
    return false;
  end if;
  if p_unidade is null or p_unidade not in (select privado.unidades_visiveis()) then
    insert into public.auditoria (usuario_id, unidade_id, acao, alvo_tipo, alvo_id, origem)
    values (usuario, p_unidade, 'sessao.unidade_negada', 'unidade', p_unidade::text, 'selecionar_unidade');
    return false;
  end if;

  select c.unidade_atual_id into anterior from public.contexto_sessao c where c.sessao_id = sessao;

  insert into public.contexto_sessao as c (sessao_id, usuario_id, unidade_atual_id)
  values (sessao, usuario, p_unidade)
  on conflict (sessao_id) do update
    set unidade_atual_id = excluded.unidade_atual_id, trocado_em = now()
    where c.usuario_id = excluded.usuario_id;
  if not found then
    insert into public.auditoria (usuario_id, unidade_id, acao, alvo_tipo, alvo_id, origem)
    values (usuario, p_unidade, 'sessao.de_outro_usuario', 'sessao', sessao::text, 'selecionar_unidade');
    return false;
  end if;

  update public.perfis_usuario set ultimo_acesso_em = now() where id = usuario;

  insert into public.auditoria (usuario_id, unidade_id, acao, alvo_tipo, alvo_id, antes, depois, origem)
  values (usuario, p_unidade, 'sessao.unidade_selecionada', 'unidade', p_unidade::text,
          case when anterior is null then null else jsonb_build_object('unidade_id', anterior) end,
          jsonb_build_object('unidade_id', p_unidade), 'selecionar_unidade');
  return true;
end;
$$;

alter table public.contexto_sessao drop column unidade_vendedor_do_turno;
