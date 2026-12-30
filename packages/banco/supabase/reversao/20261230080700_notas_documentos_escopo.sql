-- Restaura políticas e função anteriores sem apagar documentos.
drop policy notas_documentos_ler on storage.objects;
drop policy notas_documentos_enviar on storage.objects;
create policy notas_documentos_ler on storage.objects for select to authenticated
  using (bucket_id = 'notas'
         and (storage.foldername(name))[3] in (select p.id::text from public.notas_pedidos p));
create policy notas_documentos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'notas'
              and array_length(storage.foldername(name), 1) = 3
              and (storage.foldername(name))[2] in (select u::text from privado.unidades_com_permissao('nota.aprovar') as u));

create or replace function public.notas_anexar_documento(p_pedido uuid, p_tipo text, p_caminho text, p_sha256 text, p_protocolo text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos := privado.nota_para_aprovar(p_pedido);
  v_protocolo text := nullif(regexp_replace(coalesce(p_protocolo, ''), '[^0-9]', '', 'g'), '');
  meta jsonb;
  existente uuid;
  novo uuid;
begin
  if pedido.situacao <> 'emitida' then
    raise exception 'Anexe o documento depois de registrar a emissão pela chave de acesso' using errcode = '22023';
  end if;
  if p_tipo is null or p_tipo not in ('pdf', 'xml') then
    raise exception 'Tipo de documento inválido: PDF ou XML' using errcode = '22023';
  end if;
  if p_caminho is null or p_caminho !~ ('^' || pedido.organizacao_id || '/' || pedido.unidade_id || '/' || pedido.id || '/[0-9a-f-]{36}\.' || p_tipo || '$') then
    raise exception 'Caminho do documento fora do padrão desta nota' using errcode = '22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Resumo SHA-256 do documento inválido' using errcode = '22023';
  end if;
  if v_protocolo is not null and v_protocolo !~ '^[0-9]{15}$' then
    raise exception 'Protocolo de autorização inválido: 15 dígitos' using errcode = '22023';
  end if;
  if v_protocolo is not null and pedido.protocolo is not null and pedido.protocolo <> v_protocolo then
    raise exception 'Esta nota já tem outro protocolo registrado' using errcode = '22023';
  end if;
  select id into existente from public.notas_documentos d where d.caminho = p_caminho;
  if found then
    return existente;
  end if;
  select o.metadata into meta from storage.objects o where o.bucket_id = 'notas' and o.name = p_caminho;
  if meta is null then
    raise exception 'O arquivo não chegou ao Storage' using errcode = 'P0002';
  end if;
  if (p_tipo = 'pdf' and meta ->> 'mimetype' <> 'application/pdf')
     or (p_tipo = 'xml' and meta ->> 'mimetype' not in ('application/xml', 'text/xml')) then
    raise exception 'O arquivo no Storage não é do tipo informado' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', format('Documento da nota (%s) da venda: pedido nº %s', upper(p_tipo), pedido.numero), true);
  update public.notas_documentos d set substituido_em = now() where d.pedido_id = pedido.id and d.tipo = p_tipo and d.substituido_em is null;
  insert into public.notas_documentos (organizacao_id, unidade_id, pedido_id, tipo, caminho, bytes, sha256, enviado_por)
  values (pedido.organizacao_id, pedido.unidade_id, pedido.id, p_tipo, p_caminho, (meta ->> 'size')::int, p_sha256, (select auth.uid()))
  returning id into novo;
  if v_protocolo is not null and pedido.protocolo is null then
    update public.notas_pedidos p set protocolo = v_protocolo, atualizado_em = now() where p.id = pedido.id;
  end if;
  return novo;
end;
$$;
revoke all on function public.notas_anexar_documento(uuid, text, text, text, text) from public, anon;
grant execute on function public.notas_anexar_documento(uuid, text, text, text, text) to authenticated;
