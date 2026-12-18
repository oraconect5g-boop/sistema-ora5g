-- Só banco descartável sem fatos LOC-b. Preservar trilha financeira e caixa quando há dados.
do $$
begin
  if exists(select 1 from privado.locacao_recebimentos) then
    raise exception 'Há recebimentos LOC-b; reversão exige plano de dados';
  end if;
end;
$$;
create or replace function public.locacao_contrato_entregar(p_contrato uuid, p_assinatura_referencia text, p_pagamento jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_c public.locacao_contratos;
  v_item public.itens_serializados;
  v_assinatura text := btrim(coalesce(p_assinatura_referencia, ''));
  v_meio text := p_pagamento ->> 'meio';
  v_referencia text := btrim(coalesce(p_pagamento ->> 'referencia', ''));
  v_hoje date := privado.locacao_hoje();
  v_movimento bigint;
  n int;
begin
  v_c := privado.locacao_contrato_da_loja(p_contrato, 'locacao.vender');
  if v_c.situacao = 'ativo' then
    return jsonb_build_object('id', v_c.id, 'numero', v_c.numero, 'situacao', v_c.situacao, 'repetida', true);
  end if;
  if v_c.situacao <> 'proposta' then
    raise exception 'Este contrato não está em proposta (%)', v_c.situacao using errcode = 'OR092';
  end if;
  if length(v_assinatura) not between 3 and 200 or v_assinatura ~ '[<>]' then
    raise exception 'Informe o comprovante do contrato assinado pelo cliente' using errcode = '22023';
  end if;
  if v_meio is null or v_meio not in ('pix', 'picpay', 'dinheiro', 'cartao', 'asaas', 'outro') then
    raise exception 'Informe como o cliente pagou a entrada' using errcode = '22023';
  end if;
  if length(v_referencia) not between 3 and 120 or v_referencia ~ '[<>]' then
    raise exception 'Informe a referência do pagamento da entrada' using errcode = '22023';
  end if;
  select i.* into v_item from public.itens_serializados i where i.id = v_c.item_serializado_id;
  if not v_item.em_estoque or v_item.situacao <> 'disponivel' or v_item.unidade_id <> v_c.unidade_id then
    raise exception 'Este aparelho não está mais livre no estoque da loja (%)', v_item.situacao using errcode = 'OR002';
  end if;
  perform set_config('ora.motivo', 'Entrega do aparelho alugado (LOC-a)', true);
  v_movimento := privado.lancar_movimento(v_c.unidade_id, v_c.variante_id, -1, 'locacao_saida', v_c.item_serializado_id,
    'Locação: contrato nº ' || v_c.numero, 'locacao', v_c.id::text, 'locacao:saida:' || v_c.id, v_usuario);
  if v_c.caucao_centavos > 0 then
    insert into public.locacao_parcelas (organizacao_id, contrato_id, tipo, numero, vencimento, valor_centavos, situacao,
      pago_em, valor_pago_centavos, meio, referencia, baixa_por, baixa_em)
    values (v_c.organizacao_id, v_c.id, 'caucao', 0, v_hoje, v_c.caucao_centavos, 'paga',
      v_hoje, v_c.caucao_centavos, v_meio, v_referencia, v_usuario, now());
  end if;
  insert into public.locacao_parcelas (organizacao_id, contrato_id, tipo, numero, vencimento, valor_centavos, situacao,
    pago_em, valor_pago_centavos, meio, referencia, baixa_por, baixa_em)
  values (v_c.organizacao_id, v_c.id, 'mensalidade', 1, v_hoje, v_c.valor_mensal_centavos, 'paga',
    v_hoje, v_c.valor_mensal_centavos, v_meio, v_referencia, v_usuario, now());
  for n in 2 .. v_c.prazo_meses loop
    insert into public.locacao_parcelas (organizacao_id, contrato_id, tipo, numero, vencimento, valor_centavos)
    values (v_c.organizacao_id, v_c.id, 'mensalidade', n, privado.locacao_vencimento(v_hoje, v_c.dia_vencimento, n), v_c.valor_mensal_centavos);
  end loop;
  update public.locacao_contratos c
  set situacao = 'ativo', assinatura_referencia = v_assinatura, inicio = v_hoje, entregue_por = v_usuario, entregue_em = now(),
      movimento_saida_id = v_movimento, atualizado_em = now()
  where c.id = v_c.id
  returning c.* into v_c;
  return jsonb_build_object('id', v_c.id, 'numero', v_c.numero, 'situacao', v_c.situacao, 'inicio', v_c.inicio,
    'proximo_vencimento', privado.locacao_vencimento(v_hoje, v_c.dia_vencimento, 2));
end;
$$;

create or replace function public.locacao_parcela_baixar(p_parcela uuid, p_meio text, p_referencia text, p_valor_centavos bigint, p_pago_em date)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_p public.locacao_parcelas;
  v_c public.locacao_contratos;
  v_referencia text := btrim(coalesce(p_referencia, ''));
begin
  select p.* into v_p from public.locacao_parcelas p where p.id = p_parcela for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  v_c := privado.locacao_contrato_da_loja(v_p.contrato_id, 'locacao.gerir');
  if p_meio is null or p_meio not in ('pix', 'picpay', 'dinheiro', 'cartao', 'asaas', 'outro') then
    raise exception 'Informe como o cliente pagou' using errcode = '22023';
  end if;
  if length(v_referencia) not between 3 and 120 or v_referencia ~ '[<>]' then
    raise exception 'Informe a referência do pagamento' using errcode = '22023';
  end if;
  if p_valor_centavos is null or p_valor_centavos < v_p.valor_centavos or p_valor_centavos > v_p.valor_centavos * 2 then
    raise exception 'Valor recebido inválido (a parcela, com a multa e os juros se houver)' using errcode = '22023';
  end if;
  if p_pago_em is null or p_pago_em > privado.locacao_hoje() or p_pago_em < v_c.inicio then
    raise exception 'Dia do pagamento inválido' using errcode = '22023';
  end if;
  if v_p.situacao = 'paga' then
    if v_p.referencia = v_referencia and v_p.meio = p_meio and v_p.valor_pago_centavos = p_valor_centavos and v_p.pago_em = p_pago_em then
      return 'paga';
    end if;
    raise exception 'Esta parcela já tem baixa' using errcode = 'OR092';
  end if;
  if v_p.situacao <> 'aberta' then
    raise exception 'Esta parcela foi cancelada' using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', 'Baixa da parcela da locação (LOC-a)', true);
  update public.locacao_parcelas p
  set situacao = 'paga', pago_em = p_pago_em, valor_pago_centavos = p_valor_centavos, meio = p_meio, referencia = v_referencia,
      baixa_por = v_usuario, baixa_em = now(), atualizado_em = now()
  where p.id = v_p.id;
  return 'paga';
end;
$$;

create or replace function public.locacao_parcela_desfazer(p_parcela uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_p public.locacao_parcelas;
  v_motivo text;
begin
  select p.* into v_p from public.locacao_parcelas p where p.id = p_parcela for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  perform privado.locacao_contrato_da_loja(v_p.contrato_id, 'locacao.gerir');
  v_motivo := privado.exigir_motivo(p_motivo);
  if v_p.situacao = 'aberta' then
    return 'aberta';
  end if;
  if v_p.situacao <> 'paga' or v_p.id_no_provedor is not null then
    raise exception 'Esta baixa não se desfaz por aqui' using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  update public.locacao_parcelas p
  set situacao = 'aberta', pago_em = null, valor_pago_centavos = null, meio = null, referencia = null, baixa_por = null,
      baixa_em = null, atualizado_em = now()
  where p.id = v_p.id;
  return 'aberta';
end;
$$;

drop function privado.locacao_registrar_recebimento(public.locacao_contratos,text,text,bigint,date,text);
drop table privado.locacao_recebimentos_desfeitos;
drop table privado.locacao_alocacoes;
drop table privado.locacao_recebimentos;
