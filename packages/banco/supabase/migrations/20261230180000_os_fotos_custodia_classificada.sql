-- J13: classificação sem inferir fotos antigas. Fase ancorada no evento da custódia física.
alter table public.os_fotos add column lado text, add column fase text,
  add column custodia_evento_id bigint references public.os_eventos(id),
  add constraint os_fotos_classificacao_coerente check (
    (lado is null and fase is null and custodia_evento_id is null) or
    (lado is not null and lado in ('frente','verso','outro') and fase is not null and fase in ('entrada','retorno') and custodia_evento_id is not null)
  );
create index os_fotos_custodia_evento on public.os_fotos(custodia_evento_id);
drop policy os_fotos_ler on storage.objects;
drop policy os_fotos_enviar on storage.objects;

create policy os_fotos_ler on storage.objects for select to authenticated using (
  bucket_id='os' and exists(select 1 from public.os_fotos f join public.ordens_servico o on o.id=f.os_id
    where f.caminho=storage.objects.name and f.organizacao_id=o.organizacao_id
      and f.caminho like o.organizacao_id::text||'/'||o.unidade_id::text||'/'||o.id::text||'/%')
);
create policy os_fotos_enviar on storage.objects for insert to authenticated with check (
  bucket_id='os' and exists(select 1 from public.ordens_servico o
    where o.unidade_id=(select public.unidade_atual()) and o.situacao='aberta' and o.local='loja'
      and (select public.tem_permissao('os.abrir',o.unidade_id))
      and storage.objects.name ~ ('^'||o.organizacao_id||'/'||o.unidade_id||'/'||o.id||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'))
);

create function privado.os_anexar_foto_classificada(p_os uuid,p_caminho text,p_sha256 text,p_lado text,p_evento_esperado bigint,p_unidade_esperada uuid,p_legado boolean)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare
  v_usuario uuid:=(select auth.uid());
  v_sessao uuid:=(select privado.sessao_atual());
  v_unidade uuid;
  v_org uuid;
  v_evento public.os_eventos;
  v_fase text;
  v_agora timestamptz;
  v_vinculo uuid;
  os public.ordens_servico;
  meta jsonb;
  existente public.os_fotos;
  nova uuid;
  v_bytes int;
begin
  select u.id,u.organizacao_id into v_unidade,v_org
    from public.contexto_sessao c join public.unidades u on u.id=c.unidade_atual_id
    where c.sessao_id=v_sessao and c.usuario_id=v_usuario and u.id=(select public.unidade_atual()) and u.status='ativa'
    for share of c,u;
  if v_unidade is null or (not p_legado and p_unidade_esperada is distinct from v_unidade)
     or not coalesce(public.tem_permissao('os.abrir',v_unidade),false) then
    raise exception 'Ordem de serviço não encontrada' using errcode='P0002';
  end if;
  select * into os from public.ordens_servico o where o.id=p_os and o.unidade_id=v_unidade and o.organizacao_id=v_org for update;
  if os.id is null then raise exception 'Ordem de serviço não encontrada' using errcode='P0002'; end if;
  if p_caminho is null or p_caminho !~ ('^'||v_org||'/'||v_unidade||'/'||os.id||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
    raise exception 'Caminho da foto fora do padrão desta ordem de serviço' using errcode='22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or (not p_legado and (p_lado is null or p_lado not in ('frente','verso','outro') or p_evento_esperado is null)) then
    raise exception 'Confira os dados da foto' using errcode='22023';
  end if;
  select o.metadata into meta from storage.objects o where o.bucket_id='os' and o.name=p_caminho for share;
  if meta is null then raise exception 'A foto não chegou ao Storage' using errcode='P0002'; end if;
  if (meta->>'mimetype') is distinct from (case split_part(p_caminho,'.',2) when 'jpg' then 'image/jpeg' when 'png' then 'image/png' when 'webp' then 'image/webp' end)
     or not coalesce((meta->>'size') ~ '^[1-9][0-9]{0,6}$',false) then
    raise exception 'O arquivo guardado não é uma foto válida' using errcode='22023';
  end if;
  v_bytes:=(meta->>'size')::int;
  if v_bytes>5242880 then raise exception 'O arquivo guardado não é uma foto válida' using errcode='22023'; end if;
  select x.id into v_vinculo from public.vinculos x join public.papeis pa on pa.codigo=x.papel and pa.ativo
    join public.papel_permissoes pp on pp.papel=x.papel and pp.permissao='os.abrir'
    join public.perfis_usuario pf on pf.id=x.usuario_id and pf.status='ativo'
    join public.organizacoes org on org.id=x.organizacao_id and org.status='ativa'
    where x.usuario_id=v_usuario and x.organizacao_id=v_org and x.inicio<=clock_timestamp() and (x.fim is null or x.fim>clock_timestamp())
      and (x.escopo='organizacao' or (x.escopo='unidade' and x.unidade_id=v_unidade))
    order by x.id limit 1 for share of x,pa,pp,pf,org;
  perform 1 from auth.sessions s where s.id=v_sessao and s.user_id=v_usuario for share;
  v_agora:=clock_timestamp();
  if not found or v_vinculo is null or not exists(select 1 from auth.sessions s where s.id=v_sessao and s.user_id=v_usuario and privado.turno_valido(s.created_at,v_agora) and (s.not_after is null or s.not_after>v_agora))
     or not coalesce(public.tem_permissao('os.abrir',v_unidade),false)
     or not exists(select 1 from public.vinculos x where x.id=v_vinculo and x.inicio<=v_agora and (x.fim is null or x.fim>v_agora)) then
    raise exception 'Ordem de serviço não encontrada nesta loja' using errcode='P0002';
  end if;
  select * into existente from public.os_fotos f where f.caminho=p_caminho;
  if found then
    if existente.os_id is distinct from os.id or existente.organizacao_id is distinct from v_org
       or existente.sha256 is distinct from p_sha256 or existente.bytes is distinct from v_bytes
       or existente.tipo is distinct from (meta->>'mimetype') or existente.enviada_por is distinct from v_usuario
       or (not p_legado and (existente.lado is distinct from p_lado or existente.custodia_evento_id is distinct from p_evento_esperado)) then
      raise exception 'Dados da foto divergentes; confira antes de reenviar' using errcode='OR004';
    end if;
    return existente.id;
  end if;
  if p_legado then raise exception 'Atualize a tela para guardar a foto classificada' using errcode='OR004'; end if;
  if os.situacao<>'aberta' or os.local<>'loja' then raise exception 'A ordem de serviço não está em custódia na loja' using errcode='22023'; end if;
  -- A OS é travada por toda mutação de custódia; evento exato evita ABA entre retornos.
  select * into v_evento from public.os_eventos e where e.os_id=os.id and e.organizacao_id=v_org
    and e.tipo in ('aberta','enviada_ao_tecnico','recebida_pelo_tecnico','devolvida_pelo_tecnico','recebida_na_loja','devolvida_ao_cliente','cancelada')
    order by e.id desc limit 1;
  v_fase:=case v_evento.tipo when 'aberta' then 'entrada' when 'recebida_na_loja' then 'retorno' end;
  if v_fase is null or v_evento.id is distinct from p_evento_esperado or v_evento.local_para is distinct from 'loja'
     or v_evento.unidade_id is distinct from v_unidade then
    raise exception 'A custódia da ordem mudou; reabra a tela antes de guardar foto' using errcode='OR004';
  end if;
  if (select count(*) from public.os_fotos f where f.os_id=os.id)>=8 then
    raise exception 'Esta ordem de serviço já tem 8 fotos' using errcode='22023';
  end if;
  insert into public.os_fotos(organizacao_id,os_id,caminho,tipo,bytes,sha256,enviada_por,lado,fase,custodia_evento_id)
    values(v_org,os.id,p_caminho,meta->>'mimetype',v_bytes,p_sha256,v_usuario,p_lado,v_fase,v_evento.id) returning id into nova;
  perform privado.os_evento(os,'foto',null,null,null,false,v_unidade);
  return nova;
end $$;
revoke all on function privado.os_anexar_foto_classificada(uuid,text,text,text,bigint,uuid,boolean) from public,anon,authenticated,service_role;
create or replace function public.os_anexar_foto(p_os uuid,p_caminho text,p_sha256 text)
returns uuid language sql volatile security definer set search_path='' as $$
  select privado.os_anexar_foto_classificada(p_os,p_caminho,p_sha256,null,null,null,true);
$$;
create function public.os_anexar_foto_classificada(p_os uuid,p_caminho text,p_sha256 text,p_lado text,p_evento_esperado bigint,p_unidade_esperada uuid)
returns uuid language sql volatile security definer set search_path='' as $$
  select privado.os_anexar_foto_classificada(p_os,p_caminho,p_sha256,p_lado,p_evento_esperado,p_unidade_esperada,false);
$$;
revoke all on function public.os_anexar_foto_classificada(uuid,text,text,text,bigint,uuid) from public,anon,service_role;
grant execute on function public.os_anexar_foto_classificada(uuid,text,text,text,bigint,uuid) to authenticated;
