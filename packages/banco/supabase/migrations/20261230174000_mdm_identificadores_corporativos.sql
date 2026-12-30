-- Rejeita identificadores pessoais na entrada e preserva a trava do turno.
create or replace function public.mdm_registrar_ativo(p_patrimonio text,p_plataforma text,p_termo text,p_corporativo boolean,p_chave text,p_unidade_esperada uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid;
  v_org uuid;
  v_ativo public.mdm_ativos;
begin
  -- A troca do turno usa UPDATE nesta mesma linha; releitura após espera rejeita a tela antiga.
  select u.id,u.organizacao_id into v_unidade,v_org
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=v_usuario
    and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_usuario is null or v_unidade is null or not coalesce(public.tem_permissao('mdm.cadastrar',v_unidade),false) then
    raise exception 'Cadastro MDM reservado ao dono da unidade do turno' using errcode='42501';
  end if;
  if p_unidade_esperada is distinct from v_unidade then
    raise exception 'A loja do turno mudou; reabra o cadastro na loja correta' using errcode='42501';
  end if;
  if v_org is null then raise exception 'Unidade indisponível' using errcode='42501'; end if;
  if p_corporativo is distinct from true or p_patrimonio is null or (p_patrimonio !~ '^[A-Z0-9-]{3,40}$' or p_patrimonio !~ '[A-Z0-9]')
    or privado.cpf_valido(replace(p_patrimonio, '-', '')) or privado.imei_valido(replace(p_patrimonio, '-', ''))
    or p_plataforma is null or p_plataforma not in ('android','apple')
    or p_termo is null or p_termo !~ '^[A-Z0-9-]{6,64}$' or p_termo !~ '[A-Z0-9]'
    or privado.cpf_valido(replace(p_termo, '-', '')) or privado.imei_valido(replace(p_termo, '-', ''))
    or p_chave is null or p_chave !~ '^[a-zA-Z0-9-]{12,80}$' then
    raise exception 'Confira patrimônio, plataforma e declaração de aparelho corporativo' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(privado.trava_da_chave('mdm_ativo',v_org,p_chave));
  select * into v_ativo from public.mdm_ativos where organizacao_id=v_org and chave=p_chave;
  if found then
    if v_ativo.unidade_id is distinct from v_unidade or v_ativo.registrado_por is distinct from v_usuario
      or v_ativo.patrimonio is distinct from p_patrimonio or v_ativo.plataforma is distinct from p_plataforma
      or v_ativo.termo_referencia is distinct from p_termo then
      raise exception 'Chave de cadastro utilizada com outros dados' using errcode='OR004';
    end if;
  else
    insert into public.mdm_ativos(organizacao_id,unidade_id,patrimonio,plataforma,termo_referencia,declaracao_corporativa,chave,registrado_por)
      values(v_org,v_unidade,p_patrimonio,p_plataforma,p_termo,true,p_chave,v_usuario) returning * into v_ativo;
    insert into public.auditoria(usuario_id,unidade_id,acao,alvo_tipo,alvo_id,motivo,origem)
      values(v_usuario,v_unidade,'mdm.ativo_registrado','mdm_ativo',v_ativo.id::text,'Declaração corporativa; inscrição não verificada','mdm_registrar_ativo');
  end if;
  return jsonb_build_object('id',v_ativo.id,'patrimonio',v_ativo.patrimonio,'plataforma',v_ativo.plataforma,'situacao',v_ativo.situacao);
end $$;
revoke all on function public.mdm_registrar_ativo(text,text,text,boolean,text,uuid) from public,anon;
grant execute on function public.mdm_registrar_ativo(text,text,text,boolean,text,uuid) to authenticated;
