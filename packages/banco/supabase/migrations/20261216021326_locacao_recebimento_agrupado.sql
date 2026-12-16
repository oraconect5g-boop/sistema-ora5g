-- LOC-c: um recebimento manual, várias mensalidades do mesmo contrato.
-- Não confirmar pagamento por fornecedor nem usar o excesso como baixa presumida.
alter table privado.locacao_recebimentos drop constraint locacao_recebimentos_origem_check;
alter table privado.locacao_recebimentos add constraint locacao_recebimentos_origem_check
  check (origem in ('entrega','parcela','agrupado'));

create or replace function public.locacao_recebimento_agrupado(p_contrato uuid, p_meio text,
  p_referencia text, p_valor_centavos bigint, p_pago_em date, p_parcelas uuid[])
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_c public.locacao_contratos;
  v_r privado.locacao_recebimentos;
  v_p public.locacao_parcelas;
  v_ref text := btrim(coalesce(p_referencia,''));
  v_ids uuid[];
  v_anteriores uuid[];
  v_recebimento uuid;
  v_esperado bigint := 0;
  v_valor bigint;
  v_qtd int := 0;
begin
  v_c := privado.locacao_contrato_da_loja(p_contrato,'locacao.gerir');
  if p_parcelas is null or array_ndims(p_parcelas) is distinct from 1
     or cardinality(p_parcelas) not between 2 and 36
     or exists(select 1 from unnest(p_parcelas) x where x is null)
     or cardinality(p_parcelas) <> (select count(distinct x) from unnest(p_parcelas) x) then
    raise exception 'Informe entre 2 e 36 mensalidades distintas' using errcode='22023';
  end if;
  if p_meio is null or p_meio not in ('pix','picpay','dinheiro','cartao','asaas','outro')
     or length(v_ref) not between 3 and 120 or v_ref ~ '[<>]'
     or p_valor_centavos is null or p_valor_centavos not between 1 and 4000000
     or p_pago_em is null or v_c.inicio is null
     or p_pago_em < v_c.inicio or p_pago_em > privado.locacao_hoje() then
    raise exception 'Dados do recebimento inválidos' using errcode='22023';
  end if;
  select array_agg(x order by x) into v_ids from unnest(p_parcelas) x;
  -- O contrato serializa as baixas individuais, agrupadas e devoluções.
  select r.* into v_r from privado.locacao_recebimentos r
  where r.organizacao_id=v_c.organizacao_id and r.meio=p_meio and r.referencia=v_ref;
  if found then
    select array_agg(a.parcela_id order by a.parcela_id) into v_anteriores
    from privado.locacao_alocacoes a where a.recebimento_id=v_r.id;
    if v_r.contrato_id=v_c.id and v_r.origem='agrupado'
       and v_r.valor_centavos=p_valor_centavos and v_r.pago_em=p_pago_em
       and v_anteriores=v_ids
       and not exists(select 1 from privado.locacao_recebimentos_desfeitos d where d.recebimento_id=v_r.id) then
      return jsonb_build_object('id',v_r.id,'valor_centavos',v_r.valor_centavos,'parcelas',cardinality(v_ids),'repetida',true);
    end if;
    raise exception 'Referência já registrada; confira o recebimento' using errcode='OR004';
  end if;
  for v_p in select p.* from public.locacao_parcelas p
    where p.contrato_id=v_c.id and p.organizacao_id=v_c.organizacao_id and p.id=any(v_ids)
    order by p.id for update
  loop
    if v_p.tipo <> 'mensalidade' or v_p.situacao <> 'aberta' then
      raise exception 'Só mensalidades abertas podem receber baixa agrupada' using errcode='OR092';
    end if;
    -- Mesma fórmula já versionada no LOC-a; data do pagamento, não data do processamento.
    v_valor := privado.locacao_valor_atualizado(v_p.valor_centavos,v_c.multa_bp,v_c.juros_mes_bp,p_pago_em-v_p.vencimento);
    if v_valor > 4000000 then
      raise exception 'Encargos fora do limite operacional; conferir contrato' using errcode='22023';
    end if;
    v_esperado := v_esperado+v_valor;
    v_qtd := v_qtd+1;
  end loop;
  if v_qtd <> cardinality(v_ids) then
    raise exception 'Mensalidade não encontrada no contrato' using errcode='P0002';
  end if;
  if v_esperado <> p_valor_centavos then
    raise exception 'Valor não cobre exatamente as mensalidades selecionadas' using errcode='22023';
  end if;
  v_recebimento := privado.locacao_registrar_recebimento(v_c,p_meio,v_ref,p_valor_centavos,p_pago_em,'agrupado');
  perform set_config('ora.motivo','Baixa agrupada de mensalidades (LOC-c)',true);
  insert into privado.locacao_alocacoes(recebimento_id,parcela_id,valor_centavos)
  select v_recebimento,p.id,privado.locacao_valor_atualizado(p.valor_centavos,v_c.multa_bp,v_c.juros_mes_bp,p_pago_em-p.vencimento)
  from public.locacao_parcelas p where p.contrato_id=v_c.id and p.id=any(v_ids);
  update public.locacao_parcelas p set situacao='paga',pago_em=p_pago_em,
    valor_pago_centavos=a.valor_centavos,meio=p_meio,referencia=v_ref,baixa_por=(select auth.uid()),
    baixa_em=now(),atualizado_em=now()
  from privado.locacao_alocacoes a
  where a.recebimento_id=v_recebimento and a.parcela_id=p.id and p.contrato_id=v_c.id;
  return jsonb_build_object('id',v_recebimento,'valor_centavos',p_valor_centavos,'parcelas',v_qtd,'repetida',false);
end;
$$;
revoke all on function public.locacao_recebimento_agrupado(uuid,text,text,bigint,date,uuid[]) from public,anon;
grant execute on function public.locacao_recebimento_agrupado(uuid,text,text,bigint,date,uuid[]) to authenticated;
