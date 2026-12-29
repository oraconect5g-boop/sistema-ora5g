-- NOVAS vendas: Pix de maquininha somente Mercado Pago. A regra original de terminal opcional (20261229130000) permanece.
-- Não muda dados, históricos, estornos, conciliação nem o Pix direto.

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
revoke all on function privado.validar_tender_manual(jsonb, text, bigint, int) from public, anon, authenticated;
