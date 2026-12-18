-- ADR-004, 16/12. Avaria em custódia na loja, sem transferência ou prazo.
alter table public.estoque_reservas drop constraint estoque_reservas_origem_check;
alter table public.estoque_reservas add constraint estoque_reservas_origem_check
  check (origem in ('pdv', 'online', 'transferencia', 'marketplace', 'avaria'));

-- Nem liberar_reserva nem o consumo por uma venda podem decidir o destino.
create function privado.proteger_avaria() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Avaria bloqueada na loja até decisão da gerência' using errcode = '42501';
end;
$$;
revoke all on function privado.proteger_avaria() from public, anon, authenticated;
create trigger proteger_avaria before update or delete on public.estoque_reservas
  for each row when (old.origem = 'avaria' and old.situacao = 'ativa')
  execute function privado.proteger_avaria();

create function privado.bloquear_avaria(p_loja uuid, p_variante uuid, p_serial uuid, p_qtd int, p_chave text)
returns void language plpgsql set search_path = '' as $$
declare
  rede uuid;
begin
  if p_serial is not null then
    update public.itens_serializados set situacao = 'reservado'
    where id = p_serial and unidade_id = p_loja and variante_id = p_variante
      and em_estoque and situacao = 'disponivel' and condicao = 'avariado';
    if not found then
      raise exception 'Identificador indisponível para bloqueio' using errcode = 'OR002';
    end if;
  end if;
  update public.estoque_saldos set reservado = reservado + p_qtd, atualizado_em = now()
  where unidade_id = p_loja and variante_id = p_variante and quantidade - reservado >= p_qtd
  returning organizacao_id into rede;
  if not found then
    raise exception 'Saldo insuficiente para bloqueio' using errcode = 'OR001';
  end if;
  insert into public.estoque_reservas (organizacao_id, unidade_id, variante_id, item_serializado_id,
    quantidade, origem, chave_idempotencia, expira_em, criado_por)
  values (rede, p_loja, p_variante, p_serial, p_qtd, 'avaria', 'avaria:' || p_chave, 'infinity', (select auth.uid()));
end;
$$;
revoke all on function privado.bloquear_avaria(uuid, uuid, uuid, int, text) from public, anon, authenticated;

create or replace function public.conferir_retorno(p_retorno uuid, p_recebido boolean, p_identificador text, p_condicao text, p_observacao text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  retorno public.venda_retornos;
  venda public.vendas;
  item public.venda_itens;
  serial public.itens_serializados;
  digitos text := regexp_replace(coalesce(p_identificador, ''), '[^0-9]', '', 'g');
  observacao_limpa text := nullif(left(trim(coalesce(p_observacao, '')), 500), '');
begin
  select * into retorno from public.venda_retornos r where r.id = p_retorno;
  if not found or retorno.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('venda.cancelar', retorno.unidade_id)) then
    raise exception 'Retorno não encontrado' using errcode = 'P0002';
  end if;
  if p_recebido is null then
    raise exception 'Diga se o item voltou' using errcode = '22023';
  end if;
  if p_recebido and (p_condicao is null or p_condicao not in ('novo', 'seminovo', 'avariado')) then
    raise exception 'Condição do item: novo, seminovo ou avariado' using errcode = '22023';
  end if;
  if not p_recebido and (observacao_limpa is null or length(observacao_limpa) < 10) then
    raise exception 'Explique por que o item não voltou (pelo menos 10 caracteres)' using errcode = '22023';
  end if;
  select * into venda from public.vendas v where v.id = retorno.venda_id for update;
  select * into item from public.venda_itens i where i.id = retorno.venda_item_id;
  if item.item_serializado_id is not null then
    select * into serial from public.itens_serializados s where s.id = item.item_serializado_id for update;
  end if;
  select * into retorno from public.venda_retornos r where r.id = p_retorno for update;
  if retorno.situacao <> 'pendente' then
    if (p_recebido and retorno.situacao = 'recebido' and retorno.condicao = p_condicao)
       or (not p_recebido and retorno.situacao = 'nao_recebido') then
      return retorno.situacao;
    end if;
    raise exception 'Este retorno já foi conferido de outro jeito' using errcode = 'OR004';
  end if;
  perform set_config('ora.motivo', 'Retorno da venda nº ' || venda.numero || ': ' || retorno.motivo, true);
  if not p_recebido then
    update public.venda_retornos r
    set situacao = 'nao_recebido', conferido_por = usuario, conferido_em = now(), observacao = observacao_limpa
    where r.id = retorno.id;
    return 'nao_recebido';
  end if;
  -- Identidade: o IMEI/ICCID na mão é o do item vendido. Chip com ativação viva é barrado pelo
  -- gatilho do item (OR013): chip usado não volta como virgem.
  if serial.id is not null and (digitos = '' or digitos not in (coalesce(serial.imei, ''), coalesce(serial.imei2, ''), coalesce(serial.iccid, ''))) then
    raise exception 'Confira o IMEI/ICCID: o item devolvido precisa ser o que foi vendido' using errcode = '22023';
  end if;
  perform privado.lancar_movimento(retorno.unidade_id, item.variante_id, retorno.quantidade, 'devolucao', item.item_serializado_id,
    'Retorno conferido da venda nº ' || venda.numero || ': ' || retorno.motivo, 'venda', venda.id::text,
    'venda:' || venda.id || ':retorno:' || item.id, usuario);
  if serial.id is not null then
    update public.itens_serializados s set condicao = p_condicao where s.id = serial.id;
  end if;
  if p_condicao = 'avariado' then
    perform privado.bloquear_avaria(retorno.unidade_id, item.variante_id, item.item_serializado_id,
      retorno.quantidade, 'retorno:' || retorno.id);
  end if;
  update public.venda_retornos r
  set situacao = 'recebido', conferido_por = usuario, conferido_em = now(), condicao = p_condicao, observacao = observacao_limpa
  where r.id = retorno.id;
  return 'recebido';
end;
$$;

create or replace function public.loja_devolucao_aprovar(p_devolucao uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  v public.loja_devolucoes;
  v_pg public.loja_pagamentos;
  v_pedido public.loja_pedidos;
  v_venda public.vendas;
  v_devolucao public.venda_devolucoes;
  v_item public.venda_itens;
  v_unidade public.loja_devolucao_unidades;
  v_reserva public.loja_reservas;
  v_nota public.notas_pedidos;
  v_motivo text;
  v_estornado boolean;
begin
  perform privado.exigir_autenticacao_recente();
  v := privado.devolucao_do_site_para_a_loja(p_devolucao, 'venda.cancelar');
  if v.situacao in ('reembolso_aprovado', 'reembolsada') then
    return jsonb_build_object('devolucao', v.id, 'numero', v.numero, 'situacao', v.situacao, 'repetida', true);
  end if;
  if v.situacao = 'recusada' then
    raise exception 'Esta devolução foi recusada' using errcode = '22023';
  end if;
  if v.venda_id is not null and v.situacao <> 'recebida' then
    raise exception 'Confira todas as unidades antes de aprovar o reembolso' using errcode = '22023';
  end if;
  select * into v_pg from public.loja_pagamentos pg where pg.id = v.pagamento_id for update;
  if v_pg.situacao not in ('pago', 'estornado') then
    raise exception 'O pagamento pelo site deste pedido não está pago: confira a conciliação' using errcode = '22023';
  end if;
  v_estornado := v_pg.situacao = 'estornado';
  v_motivo := 'Desistência nº ' || v.numero || ' pelo site (direito de arrependimento, art. 49 do CDC)';
  perform set_config('ora.motivo', 'Reembolso aprovado: ' || v_motivo, true);

  if v.venda_id is not null then
    select * into v_venda from public.vendas x where x.id = v.venda_id for update;
    if v_venda.situacao <> 'concluida' then
      raise exception 'A venda deste pedido não está concluída: resolva pelo PDV' using errcode = '22023';
    end if;
    if exists (select 1 from public.loja_devolucao_unidades u join public.venda_devolucao_itens di on di.venda_item_id = u.venda_item_id
               where u.devolucao_id = v.id) then
      raise exception 'Um item deste pedido já foi devolvido no balcão: resolva pelo PDV' using errcode = '22023';
    end if;
    -- Os itens serializados em ordem de id (como public.devolver_itens).
    perform 1 from public.itens_serializados s
    where s.id in (select i.item_serializado_id from public.loja_devolucao_unidades u join public.venda_itens i on i.id = u.venda_item_id
                   where u.devolucao_id = v.id and i.item_serializado_id is not null)
    order by s.id for update;
    insert into public.venda_devolucoes (organizacao_id, unidade_id, venda_id, chave, conteudo, motivo, valor_centavos, caixa_id, criado_por)
    values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, 'arrependimento:' || v.id,
            md5(concat_ws('|', 'arrependimento', v.id, v.valor_centavos)), v_motivo, v.valor_centavos, null, usuario)
    returning * into v_devolucao;
    for v_unidade in select u.* from public.loja_devolucao_unidades u where u.devolucao_id = v.id order by u.id loop
      select * into v_item from public.venda_itens i where i.id = v_unidade.venda_item_id;
      insert into public.venda_devolucao_itens (devolucao_id, venda_item_id, quantidade, valor_centavos, condicao)
      values (v_devolucao.id, v_item.id, v_unidade.quantidade,
              greatest(v_item.preco_unitario_centavos * v_unidade.quantidade - v_item.desconto_centavos, 0), v_unidade.condicao);
      perform privado.lancar_movimento(v_venda.unidade_id, v_item.variante_id, v_unidade.quantidade, 'devolucao', v_item.item_serializado_id,
        'Devolução nº ' || v_devolucao.numero || ': ' || v_motivo, 'devolucao', v_devolucao.id::text,
        'devolucao:' || v_devolucao.id || ':item:' || v_item.id, usuario);
      if v_item.item_serializado_id is not null then
        update public.itens_serializados s set condicao = v_unidade.condicao where s.id = v_item.item_serializado_id;
      end if;
      if v_unidade.condicao = 'avariado' then
        perform privado.bloquear_avaria(v_venda.unidade_id, v_item.variante_id, v_item.item_serializado_id,
          v_unidade.quantidade, 'site:' || v_unidade.id);
      end if;
    end loop;
    insert into public.venda_devolucao_reembolsos (devolucao_id, meio, valor_centavos) values (v_devolucao.id, 'link_pagamento', v.valor_centavos);
    insert into public.estornos_externos (organizacao_id, unidade_id, venda_id, devolucao_id, meio, valor_centavos, solicitado_por,
      situacao, confirmado_por, confirmado_em, comprovante, observacao)
    values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, v_devolucao.id, 'link_pagamento', v.valor_centavos, usuario,
      case when v_estornado then 'confirmado' else 'pendente' end, case when v_estornado then usuario end,
      case when v_estornado then now() end, case when v_estornado then privado.comprovante_do_estorno_do_site(v_pg) end,
      'Estorno pelo provedor do pagamento pelo site (desistência nº ' || v.numero || '); confirmado pela consulta ao provedor');
    update public.vendas x set devolvido_centavos = x.devolvido_centavos + v.valor_centavos where x.id = v_venda.id;
    -- Fiscal (como public.devolver_itens): nota emitida pede a nota de devolução; nota ainda não emitida recebe o aviso.
    select * into v_nota from public.notas_pedidos np where np.venda_id = v_venda.id and np.tipo = 'venda' and np.situacao <> 'cancelada';
    if found then
      if v_nota.situacao = 'emitida' then
        insert into public.notas_pedidos (organizacao_id, unidade_id, venda_id, venda_concluida_em, solicitado_por, chave, tipo, devolucao_id, observacao)
        values (v_venda.organizacao_id, v_venda.unidade_id, v_venda.id, now(), usuario, 'devolucao:' || v_devolucao.id, 'devolucao', v_devolucao.id,
                'Nota de devolução da devolução nº ' || v_devolucao.numero || ' (nota de origem ' || v_nota.chave_acesso || ')')
        returning * into v_nota;
        perform privado.nota_evento(v_nota, 'pedida', 'Devolução nº ' || v_devolucao.numero);
      else
        update public.notas_pedidos np
        set observacao = left(concat_ws(' · ', np.observacao, 'Devolução nº ' || v_devolucao.numero || ' antes da emissão: emitir só os itens que ficaram'), 500),
            atualizado_em = now()
        where np.id = v_nota.id;
        perform privado.nota_evento(v_nota, 'ajustada_por_devolucao', 'Devolução nº ' || v_devolucao.numero);
      end if;
    end if;
  else
    -- Antes da retirada: o pedido ainda reservado se cancela e cada unidade volta ao disponível (a venda aberta no PDV,
    -- se houver, se cancela lá depois do estorno: OR048).
    select * into v_pedido from public.loja_pedidos p where p.id = v.pedido_id for update;
    if v_pedido.situacao = 'reservado' then
      for v_reserva in select r.* from public.loja_reservas r where r.pedido_id = v_pedido.id and r.situacao = 'ativa' order by r.numero for update loop
        perform privado.encerrar_reserva(v_reserva.estoque_reserva_id, 'liberada');
        update public.loja_reservas r
        set situacao = 'cancelada', cancelada_em = now(), cancelada_por = usuario, motivo_cancelamento = left(v_motivo, 200)
        where r.id = v_reserva.id;
      end loop;
      update public.loja_pedidos p
      set situacao = 'cancelado', cancelado_em = now(), cancelado_por = usuario, motivo_cancelamento = left(v_motivo, 200)
      where p.id = v_pedido.id;
    end if;
  end if;

  update public.loja_devolucoes d
  set situacao = case when v_estornado then 'reembolsada' else 'reembolso_aprovado' end, aprovada_em = now(), aprovada_por = usuario,
      reembolsada_em = case when v_estornado then now() end, venda_devolucao_id = v_devolucao.id
  where d.id = v.id;
  if not v_estornado then
    if v_pg.provedor = 'picpay' then
      -- A fila da PicPay que já existe: as mesmas colunas do public.picpay_estorno_pedir (o estorno já em curso fica).
      update public.loja_pagamentos pg
      set estorno_situacao = 'pedido', estorno_pedido_em = now(), estorno_pedido_por = usuario, estorno_motivo = left(v_motivo, 200),
          ultima_falha = null, atualizado_em = now()
      where pg.id = v_pg.id and pg.estorno_situacao is null;
    else
      insert into privado.devolucao_estornos_asaas (devolucao_id, organizacao_id, unidade_id, pagamento_id, valor_centavos, pedido_por, pedido_motivo)
      values (v.id, v.organizacao_id, v.unidade_id, v_pg.id, v.valor_centavos, usuario, left(v_motivo, 200));
    end if;
  end if;
  return jsonb_build_object('devolucao', v.id, 'numero', v.numero, 'situacao', case when v_estornado then 'reembolsada' else 'reembolso_aprovado' end,
    'venda_devolucao', v_devolucao.numero, 'repetida', false);
end;
$$;

create or replace function public.locacao_contrato_devolver(p_contrato uuid, p_condicao text, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_c public.locacao_contratos;
  v_motivo text;
  v_movimento bigint;
  v_hoje date := privado.locacao_hoje();
  v_canceladas int;
  v_em_aberto bigint;
begin
  select c.* into v_c from public.locacao_contratos c where c.id = p_contrato for update;
  if not found or v_usuario is null or v_unidade is null
     or not exists (select 1 from public.unidades u where u.id = v_unidade and u.organizacao_id = v_c.organizacao_id and u.tipo = 'loja_fisica')
     or not coalesce((select public.tem_permissao('locacao.gerir', v_unidade)), false) then
    raise exception 'Contrato não encontrado' using errcode = 'P0002';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if p_condicao is null or p_condicao not in ('seminovo', 'avariado') then
    raise exception 'Informe a condição do aparelho devolvido (seminovo ou avariado)' using errcode = '22023';
  end if;
  if v_c.situacao = 'encerrado' then
    return jsonb_build_object('id', v_c.id, 'situacao', v_c.situacao, 'repetida', true);
  end if;
  if v_c.situacao <> 'ativo' then
    raise exception 'Só o contrato entregue recebe a devolução (%)', v_c.situacao using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  v_movimento := privado.lancar_movimento(v_unidade, v_c.variante_id, 1, 'locacao_retorno', v_c.item_serializado_id,
    'Devolução da locação: contrato nº ' || v_c.numero, 'locacao', v_c.id::text, 'locacao:retorno:' || v_c.id, v_usuario);
  update public.itens_serializados i set condicao = p_condicao where i.id = v_c.item_serializado_id;
  if p_condicao = 'avariado' then
    perform privado.bloquear_avaria(v_unidade, v_c.variante_id, v_c.item_serializado_id,
      1, 'locacao:' || v_c.id);
  end if;
  update public.locacao_parcelas p set situacao = 'cancelada', atualizado_em = now()
  where p.contrato_id = v_c.id and p.situacao = 'aberta' and p.vencimento > v_hoje;
  get diagnostics v_canceladas = row_count;
  select coalesce(sum(p.valor_centavos), 0) into v_em_aberto from public.locacao_parcelas p
  where p.contrato_id = v_c.id and p.situacao = 'aberta';
  update public.locacao_contratos c
  set situacao = 'encerrado', devolvido_na_unidade_id = v_unidade, devolvido_por = v_usuario, devolvido_em = now(),
      condicao_devolucao = p_condicao, movimento_retorno_id = v_movimento, motivo = v_motivo, atualizado_em = now()
  where c.id = v_c.id;
  return jsonb_build_object('id', v_c.id, 'situacao', 'encerrado', 'parcelas_canceladas', v_canceladas,
    'em_aberto_centavos', v_em_aberto);
end;
$$;
