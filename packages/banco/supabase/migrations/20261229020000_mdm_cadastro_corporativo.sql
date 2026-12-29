-- MDM-F1 (PLAN-07, J11/J15): cadastro patrimonial declarado, não inscrição.
-- Não há comunicação com aparelhos, fornecedor, contratos de locação ou pagamentos.
do $$
begin
  perform set_config('ora.motivo','Cadastro MDM corporativo, sem controle remoto',true);
  insert into public.permissoes(codigo,descricao,modulo) values
    ('mdm.consultar','Consultar ativos corporativos da loja do turno','mdm'),
    ('mdm.cadastrar','Cadastrar patrimônio corporativo declarado (só dono)','mdm');
  insert into public.papel_permissoes(papel,permissao) values
    ('dono','mdm.consultar'),('gerente','mdm.consultar'),('dono','mdm.cadastrar');
end $$;

create table public.mdm_ativos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null,
  unidade_id uuid not null,
  patrimonio text not null check (patrimonio ~ '^[A-Z0-9-]{3,40}$' and patrimonio ~ '[A-Z0-9]'),
  plataforma text not null check (plataforma in ('android','apple')),
  termo_referencia text not null check (termo_referencia ~ '^[A-Z0-9-]{6,64}$'),
  declaracao_corporativa boolean not null check (declaracao_corporativa),
  -- Não há caminho para marcar inscrito nesta fase: declaração não é prova do provedor.
  situacao text not null default 'inscricao_nao_verificada' check (situacao = 'inscricao_nao_verificada'),
  chave text not null check (chave ~ '^[a-zA-Z0-9-]{12,80}$'),
  registrado_por uuid not null references public.perfis_usuario(id),
  criado_em timestamptz not null default now(),
  foreign key (unidade_id, organizacao_id) references public.unidades(id, organizacao_id),
  unique (organizacao_id, patrimonio),
  unique (organizacao_id, chave)
);
-- Índices das duas FKs (a unidade é também o filtro de todas as leituras).
create index mdm_ativos_registrado_por on public.mdm_ativos(registrado_por);
create index mdm_ativos_unidade_organizacao on public.mdm_ativos(unidade_id, organizacao_id);
alter table public.mdm_ativos enable row level security;
create policy mdm_ativos_ler on public.mdm_ativos for select to authenticated using (
  unidade_id = (select public.unidade_atual()) and
  (select public.tem_permissao('mdm.consultar', unidade_id))
);
revoke all on public.mdm_ativos from public, anon, authenticated;
grant select (id,unidade_id,patrimonio,plataforma,situacao) on public.mdm_ativos to authenticated;

create function public.mdm_registrar_ativo(p_patrimonio text,p_plataforma text,p_termo text,p_corporativo boolean,p_chave text,p_unidade_esperada uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_org uuid;
  v_ativo public.mdm_ativos;
begin
  if v_usuario is null or v_unidade is null or not coalesce(public.tem_permissao('mdm.cadastrar',v_unidade),false) then
    raise exception 'Cadastro MDM reservado ao dono da unidade do turno' using errcode='42501';
  end if;
  if p_unidade_esperada is distinct from v_unidade then
    raise exception 'A loja do turno mudou; reabra o cadastro na loja correta' using errcode='42501';
  end if;
  select organizacao_id into v_org from public.unidades where id=v_unidade and status='ativa';
  if v_org is null then raise exception 'Unidade indisponível' using errcode='42501'; end if;
  if p_corporativo is distinct from true or p_patrimonio is null or (p_patrimonio !~ '^[A-Z0-9-]{3,40}$' or p_patrimonio !~ '[A-Z0-9]')
    or p_plataforma is null or p_plataforma not in ('android','apple')
    or p_termo is null or p_termo !~ '^[A-Z0-9-]{6,64}$'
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

create function public.mdm_listar_ativos()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if (select auth.uid()) is null or v_unidade is null or not coalesce(public.tem_permissao('mdm.consultar',v_unidade),false) then
    raise exception 'Consulta MDM sem permissão na loja do turno' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.patrimonio,a.id) from (
    select id,patrimonio,plataforma,situacao from public.mdm_ativos where unidade_id=v_unidade order by patrimonio,id limit 500
  ) a),'[]'::jsonb);
end $$;
revoke all on function public.mdm_listar_ativos() from public,anon;
grant execute on function public.mdm_listar_ativos() to authenticated;
