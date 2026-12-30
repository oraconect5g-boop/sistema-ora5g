-- Só sem fatos novos, na mesma transação.
lock table public.os_fotos in access exclusive mode;
do $$ begin
  if exists(select 1 from public.os_fotos where custodia_evento_id is not null) then
    raise exception 'Reversão destrutiva recusada: fotos classificadas já existem' using errcode='55000';
  end if;
end $$;
drop function public.os_anexar_foto_classificada(uuid,text,text,text,bigint,uuid);
create or replace function public.os_anexar_foto(p_os uuid, p_caminho text, p_sha256 text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  meta jsonb;
  existente uuid;
  nova uuid;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  if os.id is null or os.unidade_id is distinct from v_unidade or not (select public.tem_permissao('os.abrir', v_unidade)) then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if p_caminho is null or p_caminho !~ ('^' || os.organizacao_id || '/' || os.unidade_id || '/' || os.id || '/[0-9a-f-]{36}\.(jpg|png|webp)$') then
    raise exception 'Caminho da foto fora do padrão desta ordem de serviço' using errcode = '22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Resumo SHA-256 da foto inválido' using errcode = '22023';
  end if;
  select f.id into existente from public.os_fotos f where f.caminho = p_caminho;
  if found then
    return existente;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if (select count(*) from public.os_fotos f where f.os_id = os.id) >= 8 then
    raise exception 'Esta ordem de serviço já tem 8 fotos' using errcode = '22023';
  end if;
  select o.metadata into meta from storage.objects o where o.bucket_id = 'os' and o.name = p_caminho;
  if meta is null then
    raise exception 'A foto não chegou ao Storage' using errcode = 'P0002';
  end if;
  if coalesce(meta ->> 'mimetype', '') not in ('image/jpeg', 'image/png', 'image/webp')
     or coalesce(meta ->> 'size', '') !~ '^[0-9]{1,8}$' or (meta ->> 'size')::int not between 1 and 5242880 then
    raise exception 'O arquivo guardado não é uma foto válida' using errcode = '22023';
  end if;
  insert into public.os_fotos (organizacao_id, os_id, caminho, tipo, bytes, sha256, enviada_por)
  values (os.organizacao_id, os.id, p_caminho, meta ->> 'mimetype', (meta ->> 'size')::int, p_sha256, (select auth.uid()))
  returning id into nova;
  perform privado.os_evento(os, 'foto', null, null, null, false, v_unidade);
  return nova;
end;
$$;
drop function privado.os_anexar_foto_classificada(uuid,text,text,text,bigint,uuid,boolean);
drop policy os_fotos_ler on storage.objects;
drop policy os_fotos_enviar on storage.objects;
create policy os_fotos_ler on storage.objects for select to authenticated
  using (bucket_id = 'os' and (storage.foldername(name))[3] in (select o.id::text from public.ordens_servico o));
create policy os_fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'os'
              and array_length(storage.foldername(name), 1) = 3
              and (storage.foldername(name))[2] in (select u::text from privado.unidades_com_permissao('os.abrir') as u));
alter table public.os_fotos drop constraint os_fotos_classificacao_coerente, drop column custodia_evento_id, drop column fase, drop column lado;
