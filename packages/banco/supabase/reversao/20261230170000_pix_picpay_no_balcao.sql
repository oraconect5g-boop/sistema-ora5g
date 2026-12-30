-- Volta a recusar o Pix PicPay em venda nova. Não apaga nem reclassifica pagamento já lançado sem código.
-- A conclusão já trava vendas FOR UPDATE antes de validar o tender. Esperar só pelo INSERT seria tarde.
-- NOWAIT recusa uma reversão concorrente sem bloquear o caixa; as duas travas valem até o fim da transação.
lock table public.vendas in exclusive mode nowait;
lock table public.venda_pagamentos in share mode nowait;
do $$ begin
  if exists (select 1 from public.venda_pagamentos p where p.meio = 'pix_picpay' and p.comprovante is null) then
    raise exception 'Há Pix PicPay lançado sem código; preserve as regras e o histórico' using errcode = '55000';
  end if;
end $$;
create or replace function privado.meio_com_comprovante(p_meio text)
returns boolean language sql immutable set search_path = ''
as $$ select p_meio in ('pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'vale_troca'); $$;

create or replace function privado.validar_tender_manual(p jsonb, meio text, principal bigint, parcelas int)
returns void language plpgsql immutable set search_path = ''
as $$
declare
  cartao boolean := meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado');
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
  if (cartao or meio in ('pix_mercado_pago','pix_maquininha_indeterminado'))
     and nullif(trim(p->>'comprovante'),'') is not null and length(trim(p->>'comprovante')) not between 4 and 60 then
    raise exception 'Comprovante informado inválido' using errcode='OR009';
  end if;
  if not cartao then
    if modalidade is not null or bandeira is not null or juros is not null then
      raise exception 'Bandeira, modalidade e acréscimo só no cartão manual' using errcode = 'OR009';
    end if;
    return;
  end if;

  -- Formato legado conhecido com NSU continua válido; nova linha simplificada exige modalidade e parcelas.
  if (modalidade is null and (bandeira is not null or meio in ('cartao_mercado_pago','cartao_indeterminado')
       or length(trim(coalesce(p->>'comprovante',''))) < 4))
      or (modalidade is not null and parcelas is null and (meio='cartao_indeterminado' or length(trim(coalesce(p->>'comprovante',''))) < 4))
      or (modalidade is not null and modalidade not in ('credito', 'debito'))
      or (bandeira is not null and bandeira not in ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'simp', 'outra'))
      or (bandeira = 'simp' and (meio <> 'cartao_mercado_pago' or modalidade <> 'credito')) then
    raise exception 'Bandeira ou modalidade de cartão inválida' using errcode = 'OR009';
  end if;
  if meio = 'cartao_indeterminado' and nullif(p->>'terminal','') is not null then
    raise exception 'Identifique o provedor antes de informar terminal' using errcode='OR009';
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
