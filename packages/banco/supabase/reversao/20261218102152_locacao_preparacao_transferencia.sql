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
      'transferencia_automatica',false));
end;
$$;

drop function privado.locacao_preparacao_transferencia(public.locacao_contratos);
