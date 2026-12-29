-- =============================================================================
-- Terminal cadastrado é opcional (decisão do proprietário de 29/12/2026). O meio já diz qual maquininha foi usada
-- (cartao_picpay, pix_mercado_pago...), e o comprovante identifica o pagamento.
--   * privado.validar_tender_manual: deixa de exigir a maquininha cadastrada no cartão com bandeira e no Mercado Pago. A
--     bandeira, a modalidade, as parcelas, o Simp e o acréscimo seguem iguais. Texto vigente (20261126224000) menos esse
--     trecho. Pix PicPay não entra em nova venda; Pix de maquininha novo somente Mercado Pago.
--   * privado.terminal_do_pagamento: sem maquininha informada, passa, também na loja que tem alguma cadastrada. A
--     informada (uma tela aberta antes da troca) continua conferida e gravada. Texto vigente (20261111201342) menos a
--     recusa.
-- Nenhum dado muda: public.terminais, venda_pagamentos.terminal_id e o histórico ficam como estão.
-- Reversão: supabase/reversao/<mesmo nome>.sql volta os dois textos vigentes.
-- =============================================================================

create or replace function privado.validar_tender_manual(p jsonb, meio text, principal bigint, parcelas int)
returns void language plpgsql immutable set search_path = ''
as $$
declare
  cartao boolean := meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago');
  modalidade text := p ->> 'modalidade_cartao';
  bandeira text := p ->> 'bandeira_cartao';
  juros text := p ->> 'acrescimo_cliente_centavos';
  vezes int := coalesce(parcelas, 1);
  acrescimo bigint;
begin
  -- Só a validação de uma NOVA venda: o meio histórico continua em extratos, estornos e relatórios.
  if meio = 'pix_picpay' or (meio in ('payjoy','aiva') and p ->> 'meio_entrada' = 'pix_picpay') then
    raise exception 'Pix na maquininha: somente Mercado Pago; Pix direto é outra forma' using errcode = 'OR009';
  end if;
  if not cartao then
    if modalidade is not null or bandeira is not null or juros is not null then
      raise exception 'Bandeira, modalidade e acréscimo só no cartão manual' using errcode = 'OR009';
    end if;
    return;
  end if;

  if (modalidade is null) <> (bandeira is null)
      or (meio = 'cartao_mercado_pago' and modalidade is null)
      or (modalidade is not null and modalidade not in ('credito', 'debito'))
      or (bandeira is not null and bandeira not in ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'simp', 'outra'))
      or (bandeira = 'simp' and (meio <> 'cartao_mercado_pago' or modalidade <> 'credito')) then
    raise exception 'Bandeira ou modalidade de cartão inválida' using errcode = 'OR009';
  end if;
  if vezes not between 1 and (case when modalidade = 'debito' then 1 when bandeira = 'simp' then 6 else 18 end) then
    raise exception 'Quantidade de parcelas fora do limite do cartão' using errcode = 'OR009';
  end if;
  if juros is not null and (jsonb_typeof(p -> 'acrescimo_cliente_centavos') <> 'number' or juros !~ '^[0-9]{1,16}$') then
    raise exception 'Acréscimo da maquininha inválido' using errcode = 'OR009';
  end if;
  acrescimo := coalesce(juros::bigint, 0);
  if (acrescimo > 0 and acrescimo > 9007199254740991 - principal)
     or (bandeira is distinct from 'simp' and (acrescimo > 0) <> (vezes >= 13)) then
    raise exception 'Confira o acréscimo da maquininha' using errcode = 'OR009';
  end if;
end;
$$;

create or replace function privado.terminal_do_pagamento(p_unidade uuid, p_meio text, p_terminal text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_provedor text := privado.meio_provedor(p_meio);
  v_terminal uuid;
begin
  if v_provedor is null then
    if nullif(p_terminal, '') is not null then
      raise exception 'Este meio não usa maquininha' using errcode = 'OR009';
    end if;
    return null;
  end if;
  if nullif(p_terminal, '') is null then
    return null;
  end if;
  begin
    v_terminal := p_terminal::uuid;
  exception when others then
    raise exception 'Maquininha inválida' using errcode = 'OR009';
  end;
  if not exists (select 1 from public.terminais t where t.id = v_terminal and t.unidade_id = p_unidade and t.provedor = v_provedor and t.ativo) then
    raise exception 'Maquininha inválida para este pagamento: tem que ser desta loja, ativa e do mesmo provedor' using errcode = 'OR009';
  end if;
  return v_terminal;
end;
$$;
revoke all on function privado.validar_tender_manual(jsonb, text, bigint, int), privado.terminal_do_pagamento(uuid, text, text) from public, anon, authenticated;
