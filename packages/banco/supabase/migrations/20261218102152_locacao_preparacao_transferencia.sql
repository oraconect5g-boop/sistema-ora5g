-- LOC-h: conferir os fatos existentes antes de uma futura transferência patrimonial.
-- Não autoriza transferência, não confirma liquidação externa, não altera estoque nem emite documento.
-- A função só é chamada pela ficha que já confere sessão e escopo do contrato.
create function privado.locacao_preparacao_transferencia(p_c public.locacao_contratos)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  v_pagas int;
  v_total int;
  v_coerentes int;
  v_encargos int;
  v_pedido boolean;
  v_posicao boolean;
  v_caucao bigint;
  v_restituicoes bigint;
  v_bloqueios text[]:=array[]::text[];
begin
  select exists(select 1 from privado.locacao_pedidos_compra o where o.contrato_id=p_c.id and o.organizacao_id=p_c.organizacao_id)
  into v_pedido;
  -- Cada mensalidade deve ter uma e somente uma alocação vigente, coerente com o recibo e a baixa.
  -- O total do recibo deve corresponder à soma de todas as suas destinações no mesmo contrato.
  with parcelas as (
    select p.* from public.locacao_parcelas p
    where p.contrato_id=p_c.id and p.organizacao_id=p_c.organizacao_id and p.tipo='mensalidade'
  ), conferidas as (
    select p.*,
      (select count(*)=1 and coalesce(bool_and(
        a.valor_centavos=p.valor_pago_centavos and r.meio=p.meio and r.referencia=p.referencia
        and r.pago_em=p.pago_em and r.contrato_id=p_c.id and r.organizacao_id=p_c.organizacao_id
        and r.valor_centavos=(select sum(a2.valor_centavos) from privado.locacao_alocacoes a2 where a2.recebimento_id=r.id)
        and not exists(select 1 from privado.locacao_alocacoes a3 join public.locacao_parcelas p3 on p3.id=a3.parcela_id
          where a3.recebimento_id=r.id and (p3.contrato_id<>p_c.id or p3.organizacao_id<>p_c.organizacao_id))
      ),false)
      from privado.locacao_alocacoes a join privado.locacao_recebimentos r on r.id=a.recebimento_id
      where a.parcela_id=p.id and not exists(select 1 from privado.locacao_recebimentos_desfeitos d where d.recebimento_id=r.id)
      ) as coerente
    from parcelas p
  )
  select count(*)::int,count(*) filter(where situacao='paga')::int,
    count(*) filter(where situacao='paga' and coerente and numero between 1 and p_c.prazo_meses)::int,
    count(*) filter(where situacao='paga' and valor_pago_centavos is distinct from
      privado.locacao_valor_atualizado(valor_centavos,p_c.multa_bp,p_c.juros_mes_bp,greatest(pago_em-vencimento,0)))::int
  into v_total,v_pagas,v_coerentes,v_encargos from conferidas;
  select exists(select 1 from public.itens_serializados i join public.estoque_movimentos m on m.id=p_c.movimento_saida_id
    where i.id=p_c.item_serializado_id and i.organizacao_id=p_c.organizacao_id and i.unidade_id=p_c.unidade_id
      and i.variante_id=p_c.variante_id and i.situacao='locado' and not i.em_estoque
      and m.organizacao_id=p_c.organizacao_id and m.item_serializado_id=i.id and m.unidade_id=p_c.unidade_id
      and m.tipo='locacao_saida' and m.quantidade=-1 and m.referencia_tipo='locacao' and m.referencia_id=p_c.id::text
      and not exists(select 1 from public.estoque_movimentos posterior where posterior.item_serializado_id=i.id and posterior.id>m.id))
  into v_posicao;
  select coalesce(sum(a.valor_centavos),0)::bigint into v_caucao
  from privado.locacao_alocacoes a join privado.locacao_recebimentos r on r.id=a.recebimento_id
    join public.locacao_parcelas p on p.id=a.parcela_id
  where r.contrato_id=p_c.id and r.organizacao_id=p_c.organizacao_id and r.origem='entrega'
    and p.contrato_id=p_c.id and p.organizacao_id=p_c.organizacao_id and p.tipo='caucao' and p.situacao='paga'
    and not exists(select 1 from privado.locacao_recebimentos_desfeitos d where d.recebimento_id=r.id);
  select coalesce(sum(d.valor_centavos),0)::bigint into v_restituicoes
  from privado.locacao_caucoes_restituidas d where d.contrato_id=p_c.id and d.organizacao_id=p_c.organizacao_id;
  if p_c.situacao<>'ativo' then v_bloqueios:=array_append(v_bloqueios,'contrato_nao_ativo');end if;
  if p_c.compra_modalidade is null then v_bloqueios:=array_append(v_bloqueios,'sem_opcao_contratada');end if;
  if not v_pedido then v_bloqueios:=array_append(v_bloqueios,'sem_manifestacao');end if;
  if v_total<>p_c.prazo_meses or v_pagas<>p_c.prazo_meses then v_bloqueios:=array_append(v_bloqueios,'mensalidades_pendentes');end if;
  if v_coerentes<>v_pagas then v_bloqueios:=array_append(v_bloqueios,'alocacoes_divergentes');end if;
  if v_encargos>0 then v_bloqueios:=array_append(v_bloqueios,'valores_a_conferir');end if;
  if not v_posicao then v_bloqueios:=array_append(v_bloqueios,'posicao_aparelho_divergente');end if;
  if p_c.compra_modalidade='residual_separado' then v_bloqueios:=array_append(v_bloqueios,'residual_sem_liquidacao');end if;
  if p_c.caucao_centavos<>v_caucao then v_bloqueios:=array_append(v_bloqueios,'caucao_a_conferir');end if;
  if v_caucao-v_restituicoes<>0 then v_bloqueios:=array_append(v_bloqueios,'destinacao_caucao_pendente');end if;
  -- Estas provas ainda não têm fonte autorizada nesta candidata.
  v_bloqueios:=v_bloqueios||array['conciliacao_externa_pendente','documento_fiscal_pendente','termo_transferencia_pendente','politica_comercial_pendente'];
  return jsonb_build_object('mensalidades_previstas',p_c.prazo_meses,'mensalidades_registradas_pagas',v_pagas,
    'mensalidades_com_alocacao_coerente',v_coerentes,'mensalidades_com_valor_a_conferir',v_encargos,
    'pedido_registrado',v_pedido,'posicao_aparelho_coerente',v_posicao,
    'caucao_registrada_centavos',v_caucao,'caucao_restituida_centavos',v_restituicoes,
    'caucao_sem_destinacao_centavos',v_caucao-v_restituicoes,
    'bloqueios',to_jsonb(v_bloqueios),'transferencia_autorizada',false);
end;
$$;
revoke all on function privado.locacao_preparacao_transferencia(public.locacao_contratos) from public,anon,authenticated;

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
