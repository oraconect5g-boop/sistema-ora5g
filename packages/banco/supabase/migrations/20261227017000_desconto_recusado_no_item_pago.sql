-- =============================================================================
-- J05 (complemento de 27/12 03h40): o item do pedido pago pelo site sai pelo preço pago. A conclusão já recusa o item pago
-- com desconto (20261227015000), mas a origem ainda aceitava o desconto positivo nele.
--   * public.aplicar_desconto: no item do pedido pago (venda_itens.loja_reserva_id), desconto positivo é recusado (OR048, a
--     mensagem do pedido pago pelo site); zerar continua valendo, para destravar o rascunho antigo que já tem desconto.
--     Texto vigente (20261108233546) mais só esse trecho.
-- Reversão: supabase/reversao/<mesmo nome>.sql volta o texto vigente.
-- =============================================================================

create or replace function public.aplicar_desconto(p_item uuid, p_desconto bigint)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  item public.venda_itens;
  venda public.vendas;
begin
  select * into item from public.venda_itens i where i.id = p_item;
  if not found then
    raise exception 'Item não encontrado' using errcode = 'P0002';
  end if;
  venda := privado.minha_venda_aberta(item.venda_id);
  if not (select public.tem_permissao('desconto.dar', venda.unidade_id)) and coalesce(p_desconto, 0) > 0 then
    raise exception 'Sem permissão para dar desconto' using errcode = '42501';
  end if;
  if p_desconto is null or p_desconto < 0 or p_desconto > item.preco_unitario_centavos * item.quantidade then
    raise exception 'Desconto inválido' using errcode = '22023';
  end if;
  -- J05 (27/12): o item do pedido pago pelo site não recebe desconto; zerar (destravar o antigo) continua valendo.
  if item.loja_reserva_id is not null and p_desconto > 0 then
    raise exception 'O item pago pelo site sai pelo preço pago: sem desconto' using errcode = 'OR048';
  end if;
  update public.venda_itens i set desconto_centavos = p_desconto where i.id = item.id returning * into item;
  update public.aprovacoes_desconto a set situacao = 'invalidada'
  where a.item_id = item.id and a.situacao in ('pendente', 'aprovada') and a.conteudo <> privado.conteudo_do_item(item);
  perform privado.atualizar_espera_de_aprovacao(venda.id);
  return case
    when p_desconto = 0 then 'sem_desconto'
    when privado.abaixo_do_custo(item) then 'abaixo_do_custo'
    when p_desconto <= privado.maximo_sem_aprovacao(item) then 'dentro_do_limite'
    else 'precisa_aprovacao' end;
end;
$$;
