-- J01: Dono define a alocação. Preserva vínculos múltiplos e o turno de segurança existente.
-- Marcador derivado, por sessão, sem backfill e sem nova alçada; não é escala/ponto nem libera unidade.
alter table public.contexto_sessao add column unidade_vendedor_do_turno uuid;
comment on column public.contexto_sessao.unidade_vendedor_do_turno is
  'Última escolha seller-only desta sessão, enquanto vínculo vigente; derivado, não concede acesso ou marca jornada.';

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
  v_marcada uuid;
  v_anterior_so_vendedor boolean;
  v_destino_so_vendedor boolean;
  v_org_destino uuid;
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
  -- Serializa inclusive as duas primeiras escolhas concorrentes, quando ainda não há linha.
  perform pg_advisory_xact_lock(pg_catalog.hashtextextended('ora5g:selecionar_unidade:' || sessao::text, 0));
  select c.unidade_atual_id,c.unidade_vendedor_do_turno into anterior,v_marcada
  from public.contexto_sessao c where c.sessao_id=sessao and c.usuario_id=usuario for update;
  -- A espera pode ter terminado após o turno, not_after ou a revogação da sessão.
  -- now() é o começo da transação: confira também o relógio após obter ambas as travas.
  if not (select privado.sessao_no_turno()) or not exists (
    select 1 from auth.sessions s where s.id=sessao and s.user_id=usuario
      and privado.turno_valido(s.created_at,clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp())
  ) then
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

  -- A escolha é de vendedor apenas quando nenhum outro vínculo vigente realmente abrange a unidade.
  -- Papel de gestão em outra rede não libera troca entre duas lojas em que a pessoa só vende.
  with sole as (
    select u.id from public.unidades u
    where u.id in (anterior,p_unidade) and u.status='ativa'
      and exists(select 1 from privado.vinculos_vigentes() v
        where v.papel='vendedor' and v.escopo='unidade' and v.unidade_id=u.id and v.organizacao_id=u.organizacao_id)
      and not exists(select 1 from privado.vinculos_vigentes() v
        where v.papel<>'vendedor' and v.organizacao_id=u.organizacao_id and
          (v.escopo='organizacao' or (v.escopo='unidade' and v.unidade_id=u.id)))
  )
  select exists(select 1 from sole where id=anterior), exists(select 1 from sole where id=p_unidade)
  into v_anterior_so_vendedor,v_destino_so_vendedor;
  -- Migração sem backfill: a unidade atual, quando ainda comprovadamente seller-only, inicia o marcador.
  if v_marcada is null and v_anterior_so_vendedor then v_marcada:=anterior; end if;
  if v_destino_so_vendedor then
    -- Se o Dono encerrou a alocação anterior ou ela não está mais vigente, o vendedor pode escolher uma loja
    -- ainda autorizada. Jamais se concede acesso pelo marcador, que só impede outra seleção no mesmo turno.
    if v_marcada is not null and v_marcada is distinct from p_unidade and exists(
      select 1 from privado.vinculos_vigentes() v where v.papel='vendedor' and v.escopo='unidade'
        and v.unidade_id=v_marcada
    ) then
      select u.organizacao_id into v_org_destino from public.unidades u where u.id=p_unidade;
      insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,antes,motivo,origem)
      values(usuario,p_unidade,v_org_destino,'sessao.troca_vendedor_negada','unidade',p_unidade::text,
        case when exists(select 1 from public.unidades u where u.id=v_marcada and u.organizacao_id=v_org_destino)
          then jsonb_build_object('unidade_id',v_marcada) end,
        'A loja do vendedor já foi escolhida nesta sessão; solicite a alocação ao Dono.','selecionar_unidade');
      return false;
    end if;
    v_marcada:=p_unidade;
  end if;

  insert into public.contexto_sessao as c (sessao_id, usuario_id, unidade_atual_id, unidade_vendedor_do_turno)
  values (sessao, usuario, p_unidade, v_marcada)
  on conflict (sessao_id) do update
    set unidade_atual_id = excluded.unidade_atual_id, unidade_vendedor_do_turno=excluded.unidade_vendedor_do_turno, trocado_em = now()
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
