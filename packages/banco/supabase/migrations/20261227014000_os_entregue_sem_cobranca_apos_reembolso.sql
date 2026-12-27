-- =============================================================================
-- Achado 6 da auditoria Codex de c6393a16 (27/12, J13/J08): devolver só a linha do conserto (reembolso integral) mantém a
-- venda concluída e a OS ligada a ela; a entrega registrava "cobrada na venda nº N".
--   * public.os_entregar: a entrega continua (o aparelho é do cliente); com a linha do conserto (venda_itens.os_id) devolvida
--     por inteiro, o encerramento diz "sem nova cobrança: devolução integral do conserto da venda nº N registrada" (a
--     devolução registrada, não a prova de que o estorno externo foi pago; revisão J13 de 27/12). O texto é o vigente
--     (20261114202336) mais só esse trecho.
-- Reversão: supabase/reversao/<mesmo nome>.sql volta o texto vigente.
-- =============================================================================

create or replace function public.os_entregar(p_os uuid, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  v_numero bigint;
  v_reembolsado boolean;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  if not coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao = 'entregue' then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.venda_id is null then
    raise exception 'Cobre o conserto no PDV antes de entregar' using errcode = '22023';
  end if;
  if os.local <> 'loja' then
    raise exception 'A ordem de serviço não está no ponto deste passo (está %)', replace(os.local, '_', ' ') using errcode = '22023';
  end if;
  select v.numero into v_numero from public.vendas v where v.id = os.venda_id;
  -- 27/12 (achado 6): o conserto devolvido por inteiro (reembolsado) não é registrado como cobrado. O aparelho volta ao
  -- cliente do mesmo jeito; o encerramento diz o que aconteceu.
  select coalesce(sum(d.quantidade), 0) >= i.quantidade into v_reembolsado
  from public.venda_itens i left join public.venda_devolucao_itens d on d.venda_item_id = i.id
  where i.venda_id = os.venda_id and i.os_id = os.id
  group by i.id, i.quantidade;
  perform set_config('ora.motivo', coalesce(v_obs, 'Ordem de serviço entregue ao cliente'), true);
  update public.ordens_servico o set
    situacao = 'entregue', local = 'com_cliente', encerrada_em = now(),
    motivo_encerramento = case when coalesce(v_reembolsado, false)
      then 'Entregue ao cliente, sem nova cobrança: devolução integral do conserto da venda nº ' || v_numero || ' registrada'
      else 'Entregue ao cliente, cobrada na venda nº ' || v_numero end,
    atualizada_em = now()
  where o.id = os.id;
  perform privado.os_evento(os, 'entregue_ao_cliente', 'loja', 'com_cliente', v_obs, false, v_unidade);
  return true;
end;
$$;
