-- =============================================================================
-- Estorno da entrada só pelo dono (S1, decisão do proprietário registrada no plano de 26/12/2026)
--
-- O gerente continua registrando a entrada (estoque.receber); estornar passa a exigir também estoque.ajustar, que no
-- papel padrão só o dono tem (o mesmo de aprovar o ajuste pedido pelo gerente). Quem recebe mas não ajusta ouve 42501
-- com a mensagem; quem nem recebe nesta loja segue com P0002. O resto da função é o mesmo de 20261115102535.
-- Nada muda em dados: as entradas já estornadas continuam como estão.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

create or replace function public.estoque_estornar_entrada(p_entrada uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := privado.exigir_motivo(p_motivo);
  v_variante uuid;
  v_volta bigint;
  v_entrada public.entradas_estoque;
  v_linha public.entrada_itens;
  v_item public.itens_serializados;
  v_id uuid;
  v_saldo public.estoque_saldos;
begin
  select * into v_entrada from public.entradas_estoque e where e.id = p_entrada for update;
  if not found or not public.tem_permissao('estoque.receber', v_entrada.unidade_id) then
    raise exception 'Entrada não encontrada para você' using errcode = 'P0002';
  end if;
  if not public.tem_permissao('estoque.ajustar', v_entrada.unidade_id) then
    raise exception 'Só o dono estorna a entrada: peça a ele, com o motivo' using errcode = '42501';
  end if;
  if v_entrada.situacao = 'estornada' then
    return 'ja_estornada';
  end if;
  perform set_config('ora.motivo', format('Estorno da entrada nº %s: %s', v_entrada.numero, v_motivo), true);
  for v_linha in select * from public.entrada_itens i where i.entrada_id = v_entrada.id order by i.linha loop
    if cardinality(v_linha.itens) > 0 then
      foreach v_id in array v_linha.itens loop
        select * into v_item from public.itens_serializados i where i.id = v_id for update;
        if not v_item.em_estoque or v_item.unidade_id <> v_entrada.unidade_id or v_item.situacao <> 'disponivel' then
          raise exception 'O IMEI/ICCID % não está livre nesta loja (vendido, reservado ou transferido): o estorno não é possível',
            coalesce(v_item.imei, v_item.iccid) using errcode = 'OR002';
        end if;
        perform privado.lancar_movimento(v_entrada.unidade_id, v_linha.variante_id, -1, 'ajuste', v_id, v_motivo, 'estorno_entrada',
          v_entrada.id::text, format('estorno:%s:%s', v_entrada.id, v_id), (select auth.uid()));
      end loop;
    else
      select * into v_saldo from public.estoque_saldos s where s.unidade_id = v_entrada.unidade_id and s.variante_id = v_linha.variante_id for update;
      if coalesce(v_saldo.quantidade, 0) - coalesce(v_saldo.reservado, 0) < v_linha.quantidade then
        raise exception 'Não há quantidade livre para estornar a linha % (já vendida, reservada ou transferida)', v_linha.linha using errcode = 'OR001';
      end if;
      perform privado.lancar_movimento(v_entrada.unidade_id, v_linha.variante_id, -v_linha.quantidade, 'ajuste', null, v_motivo, 'estorno_entrada',
        v_entrada.id::text, format('estorno:%s:%s', v_entrada.id, v_linha.linha), (select auth.uid()));
    end if;
  end loop;
  update public.entradas_estoque e set situacao = 'estornada', estornado_por = (select auth.uid()), estornado_em = now(), motivo_estorno = v_motivo
  where e.id = v_entrada.id;
  -- CAT-008b: o custo das variações desta entrada volta ao que o histórico diz sem ela (se a entrada era a última a
  -- definir o custo, volta o anterior; se outra coisa definiu depois, nada muda; sem custo anterior, o atual fica).
  for v_variante in
    select distinct i.variante_id from public.entrada_itens i where i.entrada_id = v_entrada.id and i.custo_unitario_centavos is not null
  loop
    v_volta := privado.custo_pelo_historico(v_variante);
    if v_volta is not null and v_volta is distinct from privado.custo_atual(v_variante) then
      insert into public.custos (organizacao_id, variante_id, valor_centavos, inicio, origem, referencia, criado_por)
      values (v_entrada.organizacao_id, v_variante, v_volta, clock_timestamp(), 'estorno', format('estorno:entrada:%s', v_entrada.numero), (select auth.uid()));
    end if;
  end loop;
  return 'estornada';
end;
$$;
