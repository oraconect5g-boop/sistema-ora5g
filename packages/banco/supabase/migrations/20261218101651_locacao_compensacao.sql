-- LOC-d: compensação integral de mensalidades manuais, não é ordem de pagamento ao provedor.
-- Entrada/caução e contratos encerrados requerem fluxo próprio; não reabrir obrigações indevidamente.
alter table privado.locacao_recebimentos_desfeitos
  add column tipo text not null default 'correcao_registro' check (tipo in ('correcao_registro','devolucao_confirmada')),
  add column comprovante text check (comprovante is null or (length(comprovante) between 3 and 120 and comprovante !~ '[<>]')),
  add column caixa_movimento_id bigint unique references public.caixa_movimentos(id),
  add constraint locacao_desfeito_prova check (tipo <> 'devolucao_confirmada' or comprovante is not null);

create or replace function public.locacao_recebimento_compensar(p_contrato uuid,p_recebimento uuid,
  p_tipo text,p_motivo text,p_comprovante text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_c public.locacao_contratos;
  v_r privado.locacao_recebimentos;
  v_d privado.locacao_recebimentos_desfeitos;
  v_caixa public.caixas;
  v_p record;
  v_motivo text;
  v_prova text := btrim(coalesce(p_comprovante,''));
  v_mov bigint;
  v_qtd int := 0;
  v_total bigint := 0;
begin
  v_c := privado.locacao_contrato_da_loja(p_contrato,'locacao.gerir');
  select r.* into v_r from privado.locacao_recebimentos r where r.id=p_recebimento
    and r.contrato_id=v_c.id and r.organizacao_id=v_c.organizacao_id;
  if not found then raise exception 'Recebimento não encontrado' using errcode='P0002'; end if;
  if p_tipo is null or p_tipo not in ('correcao_registro','devolucao_confirmada')
     or length(v_prova) not between 3 and 120 or v_prova ~ '[<>]' then
    raise exception 'Informe o tipo e a prova da compensação' using errcode='22023';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  -- Para numerário, usar também a autorização existente de conferência de caixa.
  if v_r.meio='dinheiro' and not coalesce(public.tem_permissao('caixa.conferir',v_c.unidade_id),false) then
    raise exception 'Sem permissão para compensar numerário' using errcode='42501';
  end if;
  select d.* into v_d from privado.locacao_recebimentos_desfeitos d where d.recebimento_id=v_r.id;
  if found then
    if v_d.tipo=p_tipo and v_d.motivo=v_motivo and v_d.comprovante is not distinct from v_prova then
      return jsonb_build_object('id',v_r.id,'repetida',true,'tipo',v_d.tipo,'valor_centavos',v_r.valor_centavos);
    end if;
    raise exception 'Recebimento já compensado com outros dados' using errcode='OR004';
  end if;
  if v_c.situacao <> 'ativo' or v_r.origem not in ('parcela','agrupado') then
    raise exception 'Entrada, caução ou contrato encerrado exigem tratamento próprio' using errcode='OR092';
  end if;
  -- Reabrir apenas obrigações que correspondem integralmente ao fato original, sob a trava do contrato.
  for v_p in select p.*,a.valor_centavos as alocado from privado.locacao_alocacoes a
    join public.locacao_parcelas p on p.id=a.parcela_id where a.recebimento_id=v_r.id
    order by p.id for update of p
  loop
    if v_p.contrato_id<>v_c.id or v_p.organizacao_id<>v_c.organizacao_id or v_p.tipo<>'mensalidade'
       or v_p.situacao<>'paga' or v_p.id_no_provedor is not null
       or v_p.meio is distinct from v_r.meio or v_p.referencia is distinct from v_r.referencia
       or v_p.valor_pago_centavos is distinct from v_p.alocado then
      raise exception 'Alocação não corresponde à baixa manual atual' using errcode='OR092';
    end if;
    v_qtd:=v_qtd+1;v_total:=v_total+v_p.alocado;
  end loop;
  if v_qtd=0 or v_total<>v_r.valor_centavos then
    raise exception 'Alocação incompleta; conferir o histórico' using errcode='OR092';
  end if;
  if v_r.meio='dinheiro' then
    v_caixa:=privado.meu_caixa_aberto();
    if v_caixa.organizacao_id<>v_c.organizacao_id or v_caixa.unidade_id<>v_c.unidade_id then
      raise exception 'Caixa não pertence ao contrato' using errcode='P0002';
    end if;
    -- Correção de lançamento errado somente no caixa original ainda aberto.
    if p_tipo='correcao_registro' and v_caixa.id is distinct from
       (select m.caixa_id from public.caixa_movimentos m where m.id=v_r.caixa_movimento_id) then
      raise exception 'Correção de caixa fechado exige conciliação específica' using errcode='OR092';
    end if;
    if privado.dinheiro_no_caixa(v_caixa.id)<v_total then
      raise exception 'Caixa sem saldo para compensação' using errcode='23514';
    end if;
    insert into public.caixa_movimentos(organizacao_id,caixa_id,tipo,meio,valor_centavos,motivo,usuario_id,chave_idempotencia)
    values(v_c.organizacao_id,v_caixa.id,'estorno','dinheiro',-v_total,
      'Compensação locação nº '||v_c.numero||': '||v_motivo,(select auth.uid()),'locacao:compensacao:'||v_r.id)
    returning id into v_mov;
  end if;
  -- Fora do numerário, a prova é declaração manual de conferência: não envia ordem de estorno.
  insert into privado.locacao_recebimentos_desfeitos(recebimento_id,motivo,ator,tipo,comprovante,caixa_movimento_id)
  values(v_r.id,v_motivo,(select auth.uid()),p_tipo,v_prova,v_mov);
  perform set_config('ora.motivo',v_motivo,true);
  update public.locacao_parcelas p set situacao='aberta',pago_em=null,valor_pago_centavos=null,
    meio=null,referencia=null,baixa_por=null,baixa_em=null,atualizado_em=now()
  from privado.locacao_alocacoes a where a.recebimento_id=v_r.id and p.id=a.parcela_id and p.contrato_id=v_c.id;
  return jsonb_build_object('id',v_r.id,'repetida',false,'tipo',p_tipo,'valor_centavos',v_total);
end;
$$;
revoke all on function public.locacao_recebimento_compensar(uuid,uuid,text,text,text) from public,anon;
grant execute on function public.locacao_recebimento_compensar(uuid,uuid,text,text,text) to authenticated;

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
      else '[]'::jsonb end);
end;
$$;
