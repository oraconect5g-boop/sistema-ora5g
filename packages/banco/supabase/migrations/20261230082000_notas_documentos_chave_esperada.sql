-- J06: snapshot de chave do vínculo novo; histórico não é inferido.
alter table public.notas_documentos add column chave_acesso_no_vinculo text
  check(chave_acesso_no_vinculo is null or chave_acesso_no_vinculo ~ '^[0-9]{44}$');
comment on column public.notas_documentos.chave_acesso_no_vinculo is
  'Chave vigente no ato do vínculo, não é atestação do conteúdo; NULL em documentos anteriores sem prova.';

create function privado.notas_anexar_documento_na_chave(p_pedido uuid, p_tipo text, p_caminho text, p_sha256 text, p_protocolo text, p_chave_esperada text, p_legado boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos;
  v_turno uuid;
  v_protocolo text := nullif(regexp_replace(coalesce(p_protocolo, ''), '[^0-9]', '', 'g'), '');
  meta jsonb;
  existente public.notas_documentos;
  v_bytes int;
  novo uuid;
begin
  -- O alvo da nota determina a unidade esperada; trava o contexto antes de travar a nota.
  select u.id into v_turno from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=(select auth.uid())
    and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_turno is null then raise exception 'Pedido de nota não encontrado' using errcode='P0002'; end if;
  pedido:=privado.nota_para_aprovar(p_pedido);
  if pedido.unidade_id is distinct from v_turno then raise exception 'Pedido de nota não encontrado' using errcode='P0002'; end if;
  if pedido.situacao <> 'emitida' then
    raise exception 'Anexe o documento depois de registrar a emissão pela chave de acesso' using errcode = '22023';
  end if;
  if not p_legado and (p_chave_esperada is null or p_chave_esperada !~ '^[0-9]{44}$' or p_chave_esperada is distinct from pedido.chave_acesso) then
    raise exception 'A chave da nota mudou durante o envio; reabra e confira o documento' using errcode='OR004';
  end if;
  if p_tipo is null or p_tipo not in ('pdf', 'xml') then
    raise exception 'Tipo de documento inválido: PDF ou XML' using errcode = '22023';
  end if;
  if p_caminho is null or p_caminho !~ ('^' || pedido.organizacao_id || '/' || pedido.unidade_id || '/' || pedido.id || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || p_tipo || '$') then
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
  select o.metadata into meta from storage.objects o where o.bucket_id='notas' and o.name=p_caminho for share;
  if meta is null then
    raise exception 'O arquivo não chegou ao Storage' using errcode='P0002';
  end if;
  if (p_tipo='pdf' and (meta->>'mimetype') is distinct from 'application/pdf')
     or (p_tipo='xml' and not coalesce((meta->>'mimetype') in ('application/xml','text/xml'),false)) then
    raise exception 'O arquivo no Storage não é do tipo informado' using errcode='22023';
  end if;
  if not coalesce((meta->>'size') ~ '^[1-9][0-9]{0,6}$',false) then
    raise exception 'Tamanho do arquivo no Storage inválido' using errcode='22023';
  end if;
  v_bytes:=(meta->>'size')::int;
  if v_bytes>5242880 then raise exception 'Tamanho do arquivo no Storage inválido' using errcode='22023'; end if;
  select * into existente from public.notas_documentos d where d.caminho=p_caminho;
  if found then
    -- Protocolo omitido não altera a declaração vigente; um valor informado deve ser o já registrado.
    if existente.pedido_id is distinct from pedido.id or existente.organizacao_id is distinct from pedido.organizacao_id
       or existente.unidade_id is distinct from pedido.unidade_id or existente.tipo is distinct from p_tipo
       or existente.chave_acesso_no_vinculo is null or existente.chave_acesso_no_vinculo is distinct from pedido.chave_acesso
       or existente.sha256 is distinct from p_sha256 or existente.bytes is distinct from v_bytes
       or (v_protocolo is not null and pedido.protocolo is distinct from v_protocolo) then
      raise exception 'Dados do documento divergentes; confira antes de reenviar' using errcode='OR004';
    end if;
    return existente.id;
  end if;
  if p_legado then
    raise exception 'Atualize a tela antes de guardar documento; este fluxo não informa a chave conferida' using errcode='OR004';
  end if;
  perform set_config('ora.motivo', format('Documento da nota (%s) da venda: pedido nº %s', upper(p_tipo), pedido.numero), true);
  update public.notas_documentos d set substituido_em = now() where d.pedido_id = pedido.id and d.tipo = p_tipo and d.substituido_em is null;
  insert into public.notas_documentos (organizacao_id, unidade_id, pedido_id, tipo, caminho, bytes, sha256, enviado_por, chave_acesso_no_vinculo)
  values (pedido.organizacao_id, pedido.unidade_id, pedido.id, p_tipo, p_caminho, v_bytes, p_sha256, (select auth.uid()), pedido.chave_acesso)
  returning id into novo;
  if v_protocolo is not null and pedido.protocolo is null then
    update public.notas_pedidos p set protocolo = v_protocolo, atualizado_em = now() where p.id = pedido.id;
  end if;
  return novo;
end;
$$;
revoke all on function privado.notas_anexar_documento_na_chave(uuid,text,text,text,text,text,boolean) from public, anon, authenticated, service_role;

create or replace function public.notas_anexar_documento(p_pedido uuid,p_tipo text,p_caminho text,p_sha256 text,p_protocolo text)
returns uuid language sql volatile security definer set search_path = '' as $$
  select privado.notas_anexar_documento_na_chave(p_pedido,p_tipo,p_caminho,p_sha256,p_protocolo,null,true);
$$;
revoke all on function public.notas_anexar_documento(uuid,text,text,text,text) from public,anon;
grant execute on function public.notas_anexar_documento(uuid,text,text,text,text) to authenticated;

create function public.notas_anexar_documento_na_chave(p_pedido uuid,p_tipo text,p_caminho text,p_sha256 text,p_protocolo text,p_chave_esperada text)
returns uuid language sql volatile security definer set search_path = '' as $$
  select privado.notas_anexar_documento_na_chave(p_pedido,p_tipo,p_caminho,p_sha256,p_protocolo,p_chave_esperada,false);
$$;
revoke all on function public.notas_anexar_documento_na_chave(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.notas_anexar_documento_na_chave(uuid,text,text,text,text,text) to authenticated;
