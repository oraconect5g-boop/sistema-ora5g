-- =============================================================================
-- J10 / P0 da auditoria Codex de c6393a16 (27/12): a recarga pelo LINK encerrada pelo dono que depois recebe a confirmação
-- da Nogle (conferencia_tardia, 20261218102942) continuava "cancelada", e o índice connect_item_de_venda_uma_vez exclui as
-- canceladas: o mesmo serviço pago no caixa podia ir de novo para a Nogle (cobrança dupla).
--
-- Agora o serviço pago fica preso a essa recarga: privado.connect_servico_ja_recarregado, antes de inserir uma operação
-- com venda_item_id, recusa (OR013) se há operação cancelada do mesmo item com conferencia_tardia. Ela lê a cancelada com
-- FOR SHARE: se o worker está gravando o alerta naquele instante (FOR UPDATE), a inserção espera e vê o alerta.
-- Não retroage: se o novo pedido já existia quando a confirmação tardia chegou, o alerta continua sendo gravado na
-- cancelada (como antes) e o pedido novo não é mexido. Não muda o índice, a cancelada, a produção nem o worker.
-- A liberação do item depois da conferência na Nogle não existe ainda (decisão pendente): até lá, o item segue preso.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

create or replace function privado.connect_servico_ja_recarregado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tardia uuid;
begin
  if new.venda_item_id is null then
    return new;
  end if;
  perform 1 from public.connect_operacoes o
  where o.venda_item_id = new.venda_item_id and o.situacao = 'cancelada'
  for share;
  select o.id into v_tardia from public.connect_operacoes o
  where o.venda_item_id = new.venda_item_id and o.situacao = 'cancelada'
    and (o.evidencia ->> 'conferencia_tardia') = 'true'
  limit 1;
  if v_tardia is not null then
    raise exception 'Este serviço pago já teve a recarga confirmada pela Nogle depois do encerramento: confira na Nogle antes de repetir'
      using errcode = 'OR013';
  end if;
  return new;
end;
$$;
revoke all on function privado.connect_servico_ja_recarregado() from public, anon, authenticated;

create trigger connect_operacoes_servico_ja_recarregado before insert on public.connect_operacoes
  for each row execute function privado.connect_servico_ja_recarregado();
