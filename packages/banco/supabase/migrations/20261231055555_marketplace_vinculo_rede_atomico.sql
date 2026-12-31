-- J12: vínculo de conta entre redes deve ser atômico mesmo sob concorrência.
create or replace function public.marketplace_worker_autorizacao_concluir(p_autorizacao uuid, p_contas jsonb, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido privado.marketplace_autorizacoes;
  c jsonb;
  conta privado.marketplace_contas;
  contas uuid[] := '{}';
  chave bigint;
begin
  select * into pedido from privado.marketplace_autorizacoes x where x.id = p_autorizacao for update;
  if not found then
    raise exception 'Pedido de conexão não encontrado' using errcode = 'P0002';
  end if;
  if pedido.situacao <> 'recebida' then
    return jsonb_build_object('situacao', pedido.situacao, 'repetido', true);
  end if;
  if p_motivo is not null then
    if p_motivo !~ '^[a-z_]{3,80}$' then
      raise exception 'Motivo inválido' using errcode = '22023';
    end if;
    update privado.marketplace_autorizacoes x set situacao = 'falhou', motivo = p_motivo, codigo = null, verificador = null, concluida_em = now()
    where x.id = pedido.id;
    return jsonb_build_object('situacao', 'falhou', 'repetido', false);
  end if;
  if p_contas is null or jsonb_typeof(p_contas) <> 'array' or jsonb_array_length(p_contas) not between 1 and 20 then
    raise exception 'Contas da conexão inválidas' using errcode = '22023';
  end if;
  -- Unicidade da conta é global por canal, não por organização. Só as chaves deste lote
  -- são travadas; ordenar os hashes evita deadlock com lotes de ordem inversa.
  for chave in select distinct pg_catalog.hashtextextended('marketplace_conta:' || pedido.canal || ':' || (e ->> 'conta_externa'), 0)
    from jsonb_array_elements(p_contas) e where e ->> 'conta_externa' is not null order by 1
  loop
    perform pg_catalog.pg_advisory_xact_lock(chave);
  end loop;
  -- A conta já ligada a outra rede não muda de rede.
  if exists (select 1 from jsonb_array_elements(p_contas) e join privado.marketplace_contas x on x.canal = pedido.canal and x.conta_externa = e ->> 'conta_externa'
             where x.organizacao_id <> pedido.organizacao_id) then
    update privado.marketplace_autorizacoes x set situacao = 'falhou', motivo = 'conta_de_outra_rede', codigo = null, verificador = null, concluida_em = now()
    where x.id = pedido.id;
    return jsonb_build_object('situacao', 'falhou', 'repetido', false);
  end if;
  begin
    for c in select * from jsonb_array_elements(p_contas) loop
      insert into privado.marketplace_contas as x (organizacao_id, canal, conta_externa, nome, cifra_da_loja, situacao, acesso_cifrado, renovacao_cifrado,
        acesso_vence_em, renovacao_vence_em, motivo, conectada_por, conectada_em, atualizada_em)
      values (pedido.organizacao_id, pedido.canal, c ->> 'conta_externa', nullif(btrim(left(coalesce(c ->> 'nome', ''), 120)), ''), c ->> 'cifra_da_loja',
        'conectada', c ->> 'acesso_cifrado', c ->> 'renovacao_cifrado', (c ->> 'acesso_vence_em')::timestamptz, (c ->> 'renovacao_vence_em')::timestamptz,
        null, pedido.criada_por, now(), now())
      on conflict (canal, conta_externa) do update
        set nome = coalesce(excluded.nome, x.nome), cifra_da_loja = coalesce(excluded.cifra_da_loja, x.cifra_da_loja), situacao = 'conectada',
          acesso_cifrado = excluded.acesso_cifrado, renovacao_cifrado = excluded.renovacao_cifrado, acesso_vence_em = excluded.acesso_vence_em,
          renovacao_vence_em = excluded.renovacao_vence_em, motivo = null, conectada_por = excluded.conectada_por, conectada_em = now(), atualizada_em = now()
      where x.organizacao_id = excluded.organizacao_id
      returning * into conta;
      if not found then
        -- Mesmo com escritor que não participa da trava, nenhuma credencial passa
        -- entre redes. A exceção interna desfaz todos os vínculos/auditorias deste lote.
        raise sqlstate 'OR099';
      end if;
      contas := contas || conta.id;
      insert into public.auditoria (usuario_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
      values (pedido.criada_por, pedido.organizacao_id, 'marketplace_contas.conectada', 'marketplace_contas', conta.id::text,
        jsonb_build_object('canal', conta.canal, 'conta_externa', conta.conta_externa, 'nome', conta.nome), 'worker');
    end loop;
  exception when sqlstate 'OR099' then
    update privado.marketplace_autorizacoes x set situacao = 'falhou', motivo = 'conta_de_outra_rede', codigo = null, verificador = null, concluida_em = now()
    where x.id = pedido.id;
    return jsonb_build_object('situacao', 'falhou', 'repetido', false);
  when check_violation or invalid_datetime_format or datetime_field_overflow or invalid_text_representation or not_null_violation then
    raise exception 'Contas da conexão inválidas' using errcode = '22023';
  end;
  update privado.marketplace_autorizacoes x set situacao = 'trocada', codigo = null, verificador = null, conta_id = contas[1], concluida_em = now()
  where x.id = pedido.id;
  return jsonb_build_object('situacao', 'trocada', 'contas', to_jsonb(contas), 'repetido', false);
end;
$$;
