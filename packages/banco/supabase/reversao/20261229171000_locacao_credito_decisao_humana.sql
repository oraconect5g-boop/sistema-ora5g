-- A reversão só é segura antes de qualquer alçada/decisão real. Nunca descarte a trilha.
do $$ begin
 if exists(select 1 from privado.locacao_credito_decisoes) or exists(select 1 from privado.locacao_credito_alcadas) then
   raise exception 'Há decisões ou alçadas registradas; preserve o histórico' using errcode='55000';
 end if;
end $$;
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
  v_recebimento uuid;
  v_valor bigint;
  v_anterior privado.locacao_recebimentos;
  n int;
begin
  v_c := privado.locacao_contrato_da_loja(p_contrato, 'locacao.vender');
  -- Valor explicitamente registrado pelo operador; não presumir quitação pelo preço do plano.
  if jsonb_typeof(p_pagamento -> 'valor_centavos') is distinct from 'number'
     or (p_pagamento ->> 'valor_centavos') !~ '^[0-9]{1,7}$' then
    raise exception 'Informe o valor recebido em centavos' using errcode = '22023';
  end if;
  v_valor := (p_pagamento ->> 'valor_centavos')::bigint;
  if v_valor <> v_c.caucao_centavos + v_c.valor_mensal_centavos then
    raise exception 'Valor recebido não corresponde à caução e primeira mensalidade' using errcode = '22023';
  end if;
  if v_c.situacao = 'ativo' then
    select r.* into v_anterior from privado.locacao_recebimentos r where r.contrato_id=v_c.id and r.origem='entrega';
    if not found or v_c.assinatura_referencia is distinct from v_assinatura
       or v_anterior.meio is distinct from v_meio or v_anterior.referencia is distinct from v_referencia
       or v_anterior.valor_centavos is distinct from v_valor then
      raise exception 'Reenvio de entrega com conteúdo diferente' using errcode = 'OR004';
    end if;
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
  v_recebimento := privado.locacao_registrar_recebimento(v_c,v_meio,v_referencia,v_valor,v_hoje,'entrega');
  perform set_config('ora.motivo', 'Entrega do aparelho alugado (LOC-b)', true);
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
  insert into privado.locacao_alocacoes(recebimento_id,parcela_id,valor_centavos)
  select v_recebimento,p.id,p.valor_centavos from public.locacao_parcelas p
  where p.contrato_id=v_c.id and p.situacao='paga';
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

create or replace function public.locacao_contrato(p_contrato uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.locacao_contratos;
  v_hoje date := privado.locacao_hoje();
  v_parcelas jsonb;
begin
  select c.* into v_c from public.locacao_contratos c where c.id = p_contrato;
  if not found or (select auth.uid()) is null or v_c.unidade_id is distinct from (select public.unidade_atual())
     or not (coalesce((select public.tem_permissao('locacao.vender', v_c.unidade_id)), false)
             or coalesce((select public.tem_permissao('locacao.gerir', v_c.unidade_id)), false)) then
    raise exception 'Contrato não encontrado' using errcode = 'P0002';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'tipo', p.tipo, 'numero', p.numero, 'vencimento', p.vencimento, 'valor_centavos', p.valor_centavos,
      'situacao', p.situacao, 'pago_em', p.pago_em, 'valor_pago_centavos', p.valor_pago_centavos, 'meio', p.meio,
      'dias_atraso', case when p.situacao = 'aberta' and p.vencimento < v_hoje then v_hoje - p.vencimento else 0 end,
      'valor_atualizado_centavos', case when p.situacao = 'aberta'
        then privado.locacao_valor_atualizado(p.valor_centavos, v_c.multa_bp, v_c.juros_mes_bp, greatest(v_hoje - p.vencimento, 0))
        else null end)
    order by p.tipo, p.numero), '[]'::jsonb)
  into v_parcelas
  from public.locacao_parcelas p where p.contrato_id = v_c.id;
  return jsonb_build_object(
    'id', v_c.id, 'numero', v_c.numero, 'situacao', v_c.situacao, 'cliente_id', v_c.cliente_id,
    'cliente_nome', (select cl.nome from public.clientes cl where cl.id = v_c.cliente_id),
    'plano_id', v_c.plano_id, 'variante_nome', (select va.nome from public.variantes va where va.id = v_c.variante_id),
    'imei', (select i.imei from public.itens_serializados i where i.id = v_c.item_serializado_id),
    'valor_mensal_centavos', v_c.valor_mensal_centavos, 'prazo_meses', v_c.prazo_meses, 'caucao_centavos', v_c.caucao_centavos,
    'multa_bp', v_c.multa_bp, 'juros_mes_bp', v_c.juros_mes_bp, 'versao_contrato', v_c.versao_contrato,
    'dia_vencimento', v_c.dia_vencimento, 'inicio', v_c.inicio, 'entregue_em', v_c.entregue_em, 'devolvido_em', v_c.devolvido_em,
    'condicao_devolucao', v_c.condicao_devolucao, 'motivo', v_c.motivo, 'parcelas', v_parcelas,
    'recebimentos', case when coalesce((select public.tem_permissao('locacao.gerir',v_c.unidade_id)),false) then
      (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'meio',r.meio,'referencia',r.referencia,
        'origem',r.origem,'valor_centavos',r.valor_centavos,'pago_em',r.pago_em,
        'desfeito',d.recebimento_id is not null,'tipo_compensacao',d.tipo,'comprovante_compensacao',d.comprovante,
        'alocacoes',(select jsonb_agg(jsonb_build_object('parcela_id',a.parcela_id,'valor_centavos',a.valor_centavos) order by a.parcela_id)
          from privado.locacao_alocacoes a where a.recebimento_id=r.id)) order by r.registrado_em,r.id),'[]'::jsonb)
       from privado.locacao_recebimentos r left join privado.locacao_recebimentos_desfeitos d on d.recebimento_id=r.id
       where r.contrato_id=v_c.id and r.organizacao_id=v_c.organizacao_id)
      else '[]'::jsonb end,
    'caucao_restituicoes', case when coalesce((select public.tem_permissao('locacao.gerir',v_c.unidade_id)),false) then
      (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'valor_centavos',d.valor_centavos,
        'meio',d.meio,'referencia',d.referencia,'restituido_em',d.restituido_em,
        'motivo',d.motivo,'autorizacao',d.autorizacao) order by d.registrado_em,d.id),'[]'::jsonb)
       from privado.locacao_caucoes_restituidas d where d.contrato_id=v_c.id and d.organizacao_id=v_c.organizacao_id)
      else '[]'::jsonb end,
    'opcao_compra', jsonb_build_object('modalidade',v_c.compra_modalidade,'valor_centavos',v_c.compra_centavos,
      'mensalidades_quitadas_registro', (select count(*) from public.locacao_parcelas p where p.contrato_id=v_c.id and p.tipo='mensalidade' and p.situacao='paga'),
      'pedido', (select jsonb_build_object('id',o.id,'solicitado_em',o.registrado_em,'situacao','aguardando_conferencia')
        from privado.locacao_pedidos_compra o where o.contrato_id=v_c.id),
      'transferencia_automatica',false),
    'preparacao_transferencia',case when coalesce((select public.tem_permissao('locacao.gerir',v_c.unidade_id)),false)
      then privado.locacao_preparacao_transferencia(v_c) else null end);
end;
$$;

drop function public.locacao_credito_decidir(uuid,text,text,text),public.locacao_credito_alcada_definir(uuid,uuid,boolean,text),public.locacao_credito_alcadas();
drop function privado.locacao_credito_estado_de(public.locacao_contratos),privado.locacao_credito_autoridade(uuid,uuid),privado.locacao_credito_condicoes(public.locacao_contratos);
drop table privado.locacao_credito_decisoes,privado.locacao_credito_alcadas;
