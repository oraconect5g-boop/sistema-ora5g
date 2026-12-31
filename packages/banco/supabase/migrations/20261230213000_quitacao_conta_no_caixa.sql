-- D037: despesa avulsa versus quitação integral de parcela já lançada. Sem inferir vínculos históricos.
alter table public.caixa_saidas add column finalidade text not null default 'nao_classificada' check(finalidade in ('nao_classificada','avulsa','conta')),
 add column conta_pagar_id uuid unique references public.contas_a_pagar(id),
 add column conta_versao timestamptz, add column conta_vencimento date;
alter table public.caixa_saidas add constraint saida_vinculo_conta_completo check (
 (conta_pagar_id is not null) = (finalidade='conta' and situacao='autorizada')
 and (conta_pagar_id is null) = (conta_versao is null) and (conta_pagar_id is null) = (conta_vencimento is null));
comment on column public.caixa_saidas.finalidade is 'Não classificada = legado, sem inferência de vínculo. Conta requer quitação atômica da parcela.';
create or replace function public.caixa_pedir_saida_classificada(p_valor bigint, p_motivo text, p_chave text, p_finalidade text, p_unidade_esperada uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g');
  v_caixa public.caixas;
  v_existente public.caixa_saidas;
  v_id uuid; v_unidade uuid;
begin
  select u.id into v_unidade from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
   where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=(select auth.uid())
   and u.id=(select public.unidade_atual()) and u.status='ativa' for share of cs,u;
  if v_unidade is null or p_unidade_esperada is distinct from v_unidade then raise exception 'Loja do turno mudou' using errcode='42501'; end if;
  if (select public.unidade_atual()) is null or not (select public.tem_permissao('caixa.abrir', (select public.unidade_atual()))) then
    raise exception 'Sem permissão para mexer em caixa nesta loja' using errcode = '42501';
  end if;
  if p_finalidade is null or p_finalidade not in ('avulsa','conta') then raise exception 'Finalidade inválida' using errcode='22023'; end if;
  if p_valor is null or p_valor <= 0 then
    raise exception 'Valor inválido' using errcode = '22023';
  end if;
  if length(v_motivo) not between 3 and 200 then
    raise exception 'Informe o motivo da saída (de 3 a 200 letras)' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) = 0 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  v_caixa := privado.meu_caixa_aberto();
  perform pg_advisory_xact_lock(privado.trava_da_chave('caixa_saidas', v_caixa.organizacao_id, p_chave));
  if not exists(select 1 from auth.sessions x where x.id=(select privado.sessao_atual()) and x.user_id=(select auth.uid())
      and privado.turno_valido(x.created_at,clock_timestamp()) and (x.not_after is null or x.not_after>clock_timestamp()))
      or not coalesce(public.tem_permissao('caixa.abrir',v_unidade),false) then raise exception 'Loja do turno indisponível' using errcode='42501'; end if;
  select * into v_existente from public.caixa_saidas s where s.organizacao_id = v_caixa.organizacao_id and s.chave = p_chave;
  if found then
    if v_existente.caixa_id <> v_caixa.id or v_existente.valor_centavos <> p_valor or v_existente.motivo <> v_motivo or v_existente.finalidade is distinct from p_finalidade then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return v_existente.id;
  end if;
  if privado.dinheiro_no_caixa(v_caixa.id) < p_valor then
    raise exception 'A saída passa do dinheiro que há no caixa' using errcode = '23514';
  end if;
  perform set_config('ora.motivo', 'Pedido de saída do caixa: ' || v_motivo, true);
  insert into public.caixa_saidas (organizacao_id, unidade_id, caixa_id, valor_centavos, motivo, chave, pedida_por, finalidade)
  values (v_caixa.organizacao_id, v_caixa.unidade_id, v_caixa.id, p_valor, v_motivo, p_chave, (select auth.uid()), p_finalidade)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.caixa_pedir_saida_classificada(bigint,text,text,text,uuid) from public,anon;
grant execute on function public.caixa_pedir_saida_classificada(bigint,text,text,text,uuid) to authenticated;
create or replace function public.caixa_decidir_saida(p_saida uuid, p_autorizar boolean, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := nullif(regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g'), '');
  v_s public.caixa_saidas;
  v_caixa public.caixas;
  v_movimento bigint;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  select * into v_s from public.caixa_saidas s where s.id = p_saida for update;
  if v_s.id is null or not public.tem_permissao('caixa.conferir', v_s.unidade_id) then
    raise exception 'Pedido de saída não encontrado para você' using errcode = 'P0002';
  end if;
  if v_s.pedida_por = (select auth.uid()) then
    raise exception 'Quem pediu a saída não autoriza a própria saída' using errcode = '42501';
  end if;
  if p_autorizar is null then
    raise exception 'Diga se autoriza ou nega' using errcode = '22023';
  end if;
  if v_motivo is not null and length(v_motivo) not between 3 and 200 then
    raise exception 'O motivo tem de 3 a 200 letras' using errcode = '22023';
  end if;
  if p_autorizar and v_s.finalidade='conta' then raise exception 'Escolha a parcela da conta para quitar' using errcode='22023'; end if;
  if v_s.situacao <> 'pendente' then
    -- Repetir a mesma decisão não muda nada; outra decisão sobre pedido já decidido é recusada.
    if (p_autorizar and v_s.situacao = 'autorizada') or (not p_autorizar and v_s.situacao = 'negada') then
      return v_s.situacao;
    end if;
    raise exception 'Pedido de saída já decidido' using errcode = '22023';
  end if;

  if not p_autorizar then
    if v_motivo is null then
      raise exception 'Diga o motivo de negar a saída' using errcode = '22023';
    end if;
    perform set_config('ora.motivo', 'Saída do caixa negada: ' || v_motivo, true);
    update public.caixa_saidas s set situacao = 'negada', decidida_por = (select auth.uid()), decidida_em = now(), motivo_decisao = v_motivo
    where s.id = v_s.id;
    return 'negada';
  end if;

  -- A mesma trava do fechamento: ou a saída entra antes e o fechamento a desconta, ou o caixa já fechou.
  select * into v_caixa from public.caixas c where c.id = v_s.caixa_id for update;
  if v_caixa.situacao <> 'aberto' then
    raise exception 'O caixa já foi fechado: negue o pedido ou peça de novo num caixa aberto' using errcode = '22023';
  end if;
  if privado.dinheiro_no_caixa(v_caixa.id) < v_s.valor_centavos then
    raise exception 'A saída passa do dinheiro que há no caixa' using errcode = '23514';
  end if;
  perform set_config('ora.motivo', 'Saída do caixa autorizada: ' || v_s.motivo, true);
  insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, motivo, usuario_id, chave_idempotencia)
  values (v_s.organizacao_id, v_caixa.id, 'saida_autorizada', 'dinheiro', -v_s.valor_centavos, 'Saída autorizada: ' || v_s.motivo, (select auth.uid()), 'saida:' || v_s.id)
  returning id into v_movimento;
  update public.caixa_saidas s set situacao = 'autorizada', decidida_por = (select auth.uid()), decidida_em = now(), motivo_decisao = v_motivo, movimento_id = v_movimento
  where s.id = v_s.id;
  return 'autorizada';
end;
$$;
create or replace function public.conta_pagar_pagar(p_conta uuid, p_pago_em date, p_valor_pago bigint, p_referencia text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_c public.contas_a_pagar;
  v_referencia text := regexp_replace(trim(coalesce(p_referencia, '')), '\s+', ' ', 'g');
begin
  select * into v_c from public.contas_a_pagar c where c.id = p_conta for update;
  if v_c.id is null or not privado.pode_gerir_conta_pagar(v_c.organizacao_id, v_c.unidade_id) then
    raise exception 'Conta a pagar não encontrada para você' using errcode = 'P0002';
  end if;
  if exists(select 1 from public.caixa_saidas s where s.conta_pagar_id=v_c.id) then raise exception 'Pagamento vinculado ao caixa; não registre novamente' using errcode='OR030'; end if;
  if v_c.situacao = 'cancelada' then
    raise exception 'Conta cancelada: não há o que pagar' using errcode = '22023';
  end if;
  if length(v_referencia) not between 3 and 80 then
    raise exception 'Informe a referência do pagamento (de 3 a 80 letras): comprovante, autenticação ou linha do extrato' using errcode = '22023';
  end if;
  -- Juros ou desconto mudam o valor pago; mais que o dobro da conta é engano de digitação.
  if p_valor_pago is null or p_valor_pago < 1 or p_valor_pago > v_c.valor_centavos * 2 then
    raise exception 'O valor pago vai de R$ 0,01 até o dobro do valor da conta' using errcode = '22023';
  end if;
  if p_pago_em is null or p_pago_em > v_hoje or p_pago_em < v_hoje - 366 then
    raise exception 'A data do pagamento vai de um ano atrás até hoje' using errcode = '22023';
  end if;
  if v_c.situacao = 'paga' then
    if v_c.paga_em = p_pago_em and v_c.valor_pago_centavos = p_valor_pago and v_c.referencia_pagamento = v_referencia then
      return false;
    end if;
    raise exception 'Pagamento já registrado: desfaça antes de mudar' using errcode = 'OR030';
  end if;
  perform set_config('ora.motivo', 'Conta paga: ' || v_referencia, true);
  update public.contas_a_pagar c
  set situacao = 'paga', paga_em = p_pago_em, valor_pago_centavos = p_valor_pago, referencia_pagamento = v_referencia,
      paga_por = (select auth.uid()), atualizada_em = now()
  where c.id = v_c.id;
  return true;
end;
$$;
create or replace function public.conta_pagar_desfazer_pagamento(p_conta uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := privado.exigir_motivo(p_motivo);
  v_c public.contas_a_pagar;
begin
  select * into v_c from public.contas_a_pagar c where c.id = p_conta for update;
  if v_c.id is null or not privado.pode_gerir_conta_pagar(v_c.organizacao_id, v_c.unidade_id) then
    raise exception 'Conta a pagar não encontrada para você' using errcode = 'P0002';
  end if;
  if exists(select 1 from public.caixa_saidas s where s.conta_pagar_id=v_c.id) then raise exception 'Pagamento vinculado ao caixa; requer devolução física comprovada' using errcode='55000'; end if;
  if v_c.situacao <> 'paga' then
    return false;
  end if;
  perform set_config('ora.motivo', 'Pagamento da conta desfeito: ' || v_motivo, true);
  update public.contas_a_pagar c
  set situacao = 'aberta', paga_em = null, valor_pago_centavos = null, referencia_pagamento = null, paga_por = null, atualizada_em = now()
  where c.id = v_c.id;
  return true;
end;
$$;
create or replace function public.caixa_quitar_conta(p_saida uuid,p_conta uuid,p_valor bigint,p_vencimento date,p_versao timestamptz,p_unidade_esperada uuid)
returns text language plpgsql volatile security definer set search_path='' as $$
declare
 v_s public.caixa_saidas; v_caixa public.caixas; v_c public.contas_a_pagar; v_movimento bigint; v_agora timestamptz;
 v_usuario uuid:=(select auth.uid()); v_unidade uuid; v_org uuid;
begin
 perform privado.exigir_autenticacao_recente();
 -- Contexto antes de saída, caixa e conta. Nenhuma outra loja/rede, nem autoaprovação.
 select u.id,u.organizacao_id into v_unidade,v_org from public.contexto_sessao cs
 join public.unidades u on u.id=cs.unidade_atual_id where cs.sessao_id=(select privado.sessao_atual())
 and cs.usuario_id=v_usuario and u.id=(select public.unidade_atual()) and u.status='ativa' for share of cs,u;
 if v_unidade is null or p_unidade_esperada is distinct from v_unidade
   or not coalesce(public.tem_permissao('caixa.conferir',v_unidade),false)
   or not coalesce(privado.pode_gerir_conta_pagar(v_org,v_unidade),false) then
   raise exception 'Sem permissão para quitar conta nesta loja' using errcode='42501'; end if;
 select * into v_s from public.caixa_saidas where id=p_saida for update;
 if v_s.id is null or v_s.unidade_id is distinct from v_unidade or v_s.organizacao_id is distinct from v_org then
   raise exception 'Pedido de saída não encontrado para você' using errcode='P0002'; end if;
 if v_s.pedida_por=v_usuario then raise exception 'Quem pediu não autoriza a própria saída' using errcode='42501'; end if;
 if not exists(select 1 from auth.sessions x where x.id=(select privado.sessao_atual()) and x.user_id=v_usuario
      and privado.turno_valido(x.created_at,clock_timestamp()) and (x.not_after is null or x.not_after>clock_timestamp()))
   or not coalesce(public.tem_permissao('caixa.conferir',v_unidade),false) or not coalesce(privado.pode_gerir_conta_pagar(v_org,v_unidade),false) then
   raise exception 'Sem permissão para quitar conta nesta loja' using errcode='42501'; end if;
 if not privado.nota_pdf_autenticacao_recente(clock_timestamp()) then raise exception 'Confirme sua identidade novamente' using errcode='OR033'; end if;
 if v_s.finalidade<>'conta' then raise exception 'Pedido não é quitação de conta' using errcode='22023'; end if;
 if v_s.situacao='autorizada' and v_s.conta_pagar_id=p_conta and v_s.valor_centavos=p_valor
   and v_s.conta_vencimento=p_vencimento and v_s.conta_versao=p_versao then return 'autorizada'; end if;
 if v_s.situacao<>'pendente' then raise exception 'Pedido de saída já decidido' using errcode='22023'; end if;
 select * into v_caixa from public.caixas where id=v_s.caixa_id for update;
 if v_caixa.situacao<>'aberto' then raise exception 'O caixa já foi fechado' using errcode='22023'; end if;
 select * into v_c from public.contas_a_pagar where id=p_conta for update;
 if v_c.id is null or v_c.organizacao_id is distinct from v_org or v_c.unidade_id is distinct from v_unidade then
   raise exception 'Conta não encontrada nesta loja' using errcode='P0002'; end if;
 if v_c.situacao<>'aberta' or v_c.atualizada_em is distinct from p_versao or v_c.vencimento is distinct from p_vencimento
    or v_c.valor_centavos is distinct from p_valor or v_s.valor_centavos is distinct from p_valor then
   raise exception 'Confira a parcela aberta e o valor integral vigente' using errcode='22023'; end if;
 -- Revalida os vínculos e a sessão após qualquer espera; a data real é capturada uma vez.
 v_agora:=clock_timestamp();
 if not privado.nota_pdf_autenticacao_recente(v_agora) then raise exception 'Confirme sua identidade novamente' using errcode='OR033'; end if;
 if not coalesce(public.tem_permissao('caixa.conferir',v_unidade),false) or not coalesce(privado.pode_gerir_conta_pagar(v_org,v_unidade),false)
   or not exists(select 1 from auth.sessions x where x.id=(select privado.sessao_atual()) and x.user_id=v_usuario
      and privado.turno_valido(x.created_at,v_agora) and (x.not_after is null or x.not_after>v_agora)) then
   raise exception 'Sem permissão para quitar conta nesta loja' using errcode='42501'; end if;
 if privado.dinheiro_no_caixa(v_caixa.id)<v_s.valor_centavos then raise exception 'A saída passa do dinheiro que há no caixa' using errcode='23514'; end if;
 perform set_config('ora.motivo','Quitação integral de conta pela saída autorizada: '||v_s.motivo,true);
 insert into public.caixa_movimentos(organizacao_id,caixa_id,tipo,meio,valor_centavos,motivo,usuario_id,chave_idempotencia,ocorrido_em)
 values(v_org,v_caixa.id,'saida_autorizada','dinheiro',-v_s.valor_centavos,'Quitação de conta: '||v_s.motivo,v_usuario,'saida:'||v_s.id,v_agora) returning id into v_movimento;
 update public.caixa_saidas set situacao='autorizada',decidida_por=v_usuario,decidida_em=v_agora,movimento_id=v_movimento,
   conta_pagar_id=v_c.id,conta_versao=v_c.atualizada_em,conta_vencimento=v_c.vencimento where id=v_s.id;
 perform set_config('ora.motivo','Conta quitada pela saída de caixa '||v_s.id,true);
 update public.contas_a_pagar set situacao='paga',paga_em=(v_agora at time zone 'America/Sao_Paulo')::date,
   valor_pago_centavos=v_s.valor_centavos,referencia_pagamento='Saída de caixa '||v_s.id,paga_por=v_usuario,atualizada_em=v_agora where id=v_c.id;
 return 'autorizada';
end;
$$;
revoke all on function public.caixa_quitar_conta(uuid,uuid,bigint,date,timestamptz,uuid) from public,anon;
grant execute on function public.caixa_quitar_conta(uuid,uuid,bigint,date,timestamptz,uuid) to authenticated;
create or replace function public.resultado_do_mes(p_mes date, p_unidade uuid default null, p_meses integer default 6)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_mes_atual date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_mes date := date_trunc('month', p_mes)::date;
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_primeiro date;
  v_depois date;
  v_inicio timestamptz;
  v_fim timestamptz;
  resultado jsonb;
begin
  -- Todas as partes, em papel de organização: sem uma delas, a regra de leitura esconderia parte dos
  -- números e o resultado sairia errado sem aviso.
  if v_org is null or exists (
    select 1 from unnest(array['resultado.ver', 'venda.ver_todas', 'custo.ver', 'conta_pagar.gerir', 'caixa.conferir']) as p (codigo)
    where v_org not in (select privado.organizacoes_com_permissao(p.codigo))
  ) then
    raise exception 'Sem permissão para ver o resultado do mês' using errcode = '42501';
  end if;
  if p_unidade is not null and not exists (select 1 from public.unidades u where u.id = p_unidade and u.organizacao_id = v_org) then
    raise exception 'Sem permissão para ver o resultado desta loja' using errcode = '42501';
  end if;
  if p_mes is null or v_mes > v_mes_atual or v_mes < (v_mes_atual - interval '24 months')::date then
    raise exception 'Mês inválido: do mês atual até 24 meses atrás' using errcode = '22023';
  end if;
  if p_meses is null or p_meses not between 1 and 12 then
    raise exception 'Série inválida: de 1 a 12 meses' using errcode = '22023';
  end if;
  v_primeiro := (v_mes - make_interval(months => p_meses - 1))::date;
  v_depois := (v_mes + interval '1 month')::date;
  v_inicio := v_primeiro::timestamp at time zone 'America/Sao_Paulo';
  v_fim := v_depois::timestamp at time zone 'America/Sao_Paulo';

  with
  meses as (
    select (v_primeiro + make_interval(months => g.i))::date as mes from generate_series(0, p_meses - 1) as g (i)
  ),
  -- Os fatos de venda da rede inteira (a divisão das despesas da rede precisa de todas as lojas).
  concluidas as (
    select v.id, v.unidade_id, date_trunc('month', v.concluida_em at time zone 'America/Sao_Paulo')::date as mes,
      v.total_centavos, coalesce(v.desconto_centavos, 0) as desconto
    from public.vendas v
    where v.organizacao_id = v_org and v.concluida_em >= v_inicio and v.concluida_em < v_fim
  ),
  canceladas as (
    select v.id, v.unidade_id, date_trunc('month', v.cancelada_em at time zone 'America/Sao_Paulo')::date as mes, v.total_centavos
    from public.vendas v
    where v.organizacao_id = v_org and v.situacao = 'cancelada' and v.concluida_em is not null
      and v.cancelada_em >= v_inicio and v.cancelada_em < v_fim
  ),
  devolucoes as (
    select d.id, v.unidade_id, date_trunc('month', d.criado_em at time zone 'America/Sao_Paulo')::date as mes, d.valor_centavos
    from public.venda_devolucoes d
    join public.vendas v on v.id = d.venda_id
    where v.organizacao_id = v_org and d.criado_em >= v_inicio and d.criado_em < v_fim
  ),
  vendas_mes as (
    select c.mes, c.unidade_id, count(*) as vendas, sum(c.total_centavos) as vendido, sum(c.desconto) as descontos
    from concluidas c group by 1, 2
  ),
  canceladas_mes as (select x.mes, x.unidade_id, sum(x.total_centavos) as valor from canceladas x group by 1, 2),
  devolucoes_mes as (select d.mes, d.unidade_id, sum(d.valor_centavos) as valor from devolucoes d group by 1, 2),
  -- Custo gravado no item quando ele entrou na venda (como margem_painel).
  custos_vendidos as (
    select c.mes, c.unidade_id,
      coalesce(sum(k.custo_unitario_centavos * i.quantidade), 0) as custo,
      coalesce(sum(i.preco_unitario_centavos * i.quantidade - i.desconto_centavos) filter (where k.item_id is not null), 0) as com_custo,
      coalesce(sum(i.preco_unitario_centavos * i.quantidade - i.desconto_centavos) filter (where k.item_id is null), 0) as sem_custo,
      coalesce(sum(i.quantidade) filter (where k.item_id is null), 0) as itens_sem_custo
    from concluidas c
    join public.venda_itens i on i.venda_id = c.id
    left join public.venda_itens_custos k on k.item_id = i.id
    group by 1, 2
  ),
  custos_cancelados as (
    select x.mes, x.unidade_id, sum(k.custo_unitario_centavos * i.quantidade) as custo
    from canceladas x
    join public.venda_itens i on i.venda_id = x.id
    join public.venda_itens_custos k on k.item_id = i.id
    group by 1, 2
  ),
  custos_devolvidos as (
    select d.mes, d.unidade_id, sum(k.custo_unitario_centavos * di.quantidade) as custo
    from devolucoes d
    join public.venda_devolucao_itens di on di.devolucao_id = d.id
    join public.venda_itens_custos k on k.item_id = di.venda_item_id
    group by 1, 2
  ),
  -- Os meios que se conciliam com o extrato: a mesma lista de privado.meio_liquidavel (que o teste confere).
  taxas_mes as (
    select c.mes, c.unidade_id,
      coalesce(sum(p.valor_centavos - p.valor_liquido_centavos) filter (where p.conciliado_em is not null), 0) as taxas,
      count(*) filter (where p.conciliado_em is not null) as conciliados,
      count(*) filter (where p.conciliado_em is null) as a_conciliar,
      coalesce(sum(p.valor_centavos) filter (where p.conciliado_em is null), 0) as a_conciliar_valor
    from concluidas c
    join public.venda_pagamentos p on p.venda_id = c.id
    where p.situacao = 'confirmado' and p.meio in ('pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'cartao_indeterminado', 'pix_maquininha_indeterminado')
    group by 1, 2
  ),
  -- FIN-002a: a taxa das financeiras (PayJoy, Aiva) observada no repasse: o valor financiado menos o que a financeira
  -- repassou, nas contas com o repasse registrado, no mês da venda (como a de cartão e Pix). A conta ainda sem repasse é
  -- contada à parte (a taxa dela ainda não se conhece). A venda cancelada sai, como no cartão e no Pix: o pagamento
  -- dela não está mais "confirmado", e o acerto com a financeira fica no estorno.
  financeiras_mes as (
    select c.mes, c.unidade_id,
      coalesce(sum(r.valor_centavos - r.valor_recebido_centavos) filter (where r.situacao = 'recebida'), 0) as taxas_financeiras,
      count(*) filter (where r.situacao = 'recebida') as recebidas,
      count(*) filter (where r.situacao = 'aberta') as a_receber,
      coalesce(sum(r.valor_centavos - r.parcial_centavos) filter (where r.situacao = 'aberta'), 0) as a_receber_valor
    from concluidas c
    join public.contas_a_receber r on r.venda_id = c.id
    join public.venda_pagamentos p on p.id = r.pagamento_id
    where p.situacao = 'confirmado' and r.situacao in ('aberta', 'recebida')
    group by 1, 2
  ),
  -- Contas a pagar pelo mês do vencimento: a paga pelo valor pago, a aberta pelo valor; cancelada não entra.
  contas as (
    select date_trunc('month', c.vencimento)::date as mes, c.unidade_id, c.categoria_id, k.nome as categoria, k.entra_no_resultado as entra,
      c.situacao, case when c.situacao = 'paga' then c.valor_pago_centavos else c.valor_centavos end as valor
    from public.contas_a_pagar c
    join public.contas_pagar_categorias k on k.id = c.categoria_id
    where c.organizacao_id = v_org and c.situacao <> 'cancelada' and c.vencimento >= v_primeiro and c.vencimento < v_depois
  ),
  despesas_mes as (
    select x.mes, x.unidade_id, sum(x.valor) as valor, coalesce(sum(x.valor) filter (where x.situacao = 'aberta'), 0) as em_aberto
    from contas x where x.entra and x.unidade_id is not null group by 1, 2
  ),
  rede_mes as (
    select m.mes,
      coalesce(sum(x.valor), 0) as despesas_rede,
      coalesce(sum(x.valor) filter (where x.situacao = 'aberta'), 0) as rede_em_aberto
    from meses m left join contas x on x.mes = m.mes and x.entra and x.unidade_id is null
    group by m.mes
  ),
  saidas_mes as (
    select date_trunc('month', s.decidida_em at time zone 'America/Sao_Paulo')::date as mes, s.unidade_id,
      count(*) as quantidade, sum(s.valor_centavos) as valor
    from public.caixa_saidas s
    where s.organizacao_id = v_org and s.situacao = 'autorizada' and s.conta_pagar_id is null and s.decidida_em >= v_inicio and s.decidida_em < v_fim
    group by 1, 2
  ),
  perdas_mes as (
    select date_trunc('month', p.ocorrido_em at time zone 'America/Sao_Paulo')::date as mes,
      p.unidade_id, sum(p.quantidade::bigint * p.custo_unitario_centavos) as custo
    from public.perdas_avaria p
    where p.organizacao_id=v_org and p.movimento_id is not null and p.ocorrido_em>=v_inicio and p.ocorrido_em<v_fim
    group by 1,2
  ),
  chaves as (
    select mes, unidade_id from vendas_mes
    union select mes, unidade_id from canceladas_mes
    union select mes, unidade_id from devolucoes_mes
    union select mes, unidade_id from despesas_mes
    union select mes, unidade_id from saidas_mes
    union select mes, unidade_id from perdas_mes
  ),
  lojas_mes as (
    select k.mes, k.unidade_id,
      coalesce(v.vendas, 0) as vendas,
      coalesce(v.vendido, 0) + coalesce(v.descontos, 0) as bruto,
      coalesce(v.descontos, 0) as descontos,
      coalesce(v.vendido, 0) as vendido,
      coalesce(d.valor, 0) as devolvido,
      coalesce(x.valor, 0) as cancelado,
      coalesce(v.vendido, 0) - coalesce(d.valor, 0) - coalesce(x.valor, 0) as receita_liquida,
      coalesce(cv.custo, 0) as custo_vendido,
      coalesce(cd.custo, 0) as custo_devolvido,
      coalesce(cc.custo, 0) as custo_cancelado,
      coalesce(cv.custo, 0) - coalesce(cd.custo, 0) - coalesce(cc.custo, 0) as cmv,
      coalesce(cv.com_custo, 0) as vendido_com_custo,
      coalesce(cv.sem_custo, 0) as vendido_sem_custo,
      coalesce(cv.itens_sem_custo, 0) as itens_sem_custo,
      -- As taxas do mês: as de cartão e Pix (na conciliação) e as das financeiras (no repasse).
      coalesce(t.taxas, 0) + coalesce(f.taxas_financeiras, 0) as taxas,
      coalesce(t.taxas, 0) as taxas_cartao_pix,
      coalesce(f.taxas_financeiras, 0) as taxas_financeiras,
      coalesce(f.recebidas, 0) as financeiras_recebidas,
      coalesce(f.a_receber, 0) as financeiras_a_receber,
      coalesce(f.a_receber_valor, 0) as financeiras_a_receber_valor,
      coalesce(t.conciliados, 0) as pagamentos_conciliados,
      coalesce(t.a_conciliar, 0) as a_conciliar,
      coalesce(t.a_conciliar_valor, 0) as a_conciliar_valor,
      coalesce(e.valor, 0) as despesas,
      coalesce(e.em_aberto, 0) as despesas_em_aberto,
      coalesce(s.quantidade, 0) as saidas_quantidade,
      coalesce(s.valor, 0) as saidas_caixa,
      coalesce(pe.custo, 0) as perda_avaria
    from chaves k
    left join vendas_mes v on v.mes = k.mes and v.unidade_id = k.unidade_id
    left join devolucoes_mes d on d.mes = k.mes and d.unidade_id = k.unidade_id
    left join canceladas_mes x on x.mes = k.mes and x.unidade_id = k.unidade_id
    left join custos_vendidos cv on cv.mes = k.mes and cv.unidade_id = k.unidade_id
    left join custos_devolvidos cd on cd.mes = k.mes and cd.unidade_id = k.unidade_id
    left join custos_cancelados cc on cc.mes = k.mes and cc.unidade_id = k.unidade_id
    left join taxas_mes t on t.mes = k.mes and t.unidade_id = k.unidade_id
    left join financeiras_mes f on f.mes = k.mes and f.unidade_id = k.unidade_id
    left join despesas_mes e on e.mes = k.mes and e.unidade_id = k.unidade_id
    left join saidas_mes s on s.mes = k.mes and s.unidade_id = k.unidade_id
    left join perdas_mes pe on pe.mes=k.mes and pe.unidade_id=k.unidade_id
  ),
  -- Divisão das despesas da rede pela receita líquida de cada loja no mês, em centavos, fechando exata.
  pesos_mes as (
    select l.mes, sum(greatest(l.receita_liquida, 0)) as total from lojas_mes l group by l.mes
  ),
  partes as (
    select l.mes, l.unidade_id, greatest(l.receita_liquida, 0) as peso, p.total, r.despesas_rede,
      case when p.total > 0 then div(r.despesas_rede::numeric * greatest(l.receita_liquida, 0), p.total) else 0 end as piso,
      case when p.total > 0 then mod(r.despesas_rede::numeric * greatest(l.receita_liquida, 0), p.total) else 0 end as resto
    from lojas_mes l
    join pesos_mes p on p.mes = l.mes
    join rede_mes r on r.mes = l.mes
  ),
  rateio as (
    select q.mes, q.unidade_id, q.peso,
      (q.piso + case when q.total > 0 and q.posicao <= q.sobra then 1 else 0 end)::bigint as rateio
    from (
      select x.*, row_number() over (partition by x.mes order by x.resto desc, x.unidade_id) as posicao,
        x.despesas_rede - sum(x.piso) over (partition by x.mes) as sobra
      from partes x
    ) q
  ),
  lojas as (
    select l.*, a.peso, a.rateio,
      l.receita_liquida - l.cmv as margem_bruta,
      l.receita_liquida - l.cmv - l.taxas - l.despesas - l.saidas_caixa - l.perda_avaria - a.rateio as resultado
    from lojas_mes l
    join rateio a on a.mes = l.mes and a.unidade_id = l.unidade_id
  ),
  -- O escopo pedido, mês a mês (meses sem fato saem com zeros).
  escopo as (
    select m.mes,
      coalesce(sum(l.vendas), 0) as vendas, coalesce(sum(l.bruto), 0) as bruto, coalesce(sum(l.descontos), 0) as descontos,
      coalesce(sum(l.vendido), 0) as vendido, coalesce(sum(l.devolvido), 0) as devolvido, coalesce(sum(l.cancelado), 0) as cancelado,
      coalesce(sum(l.receita_liquida), 0) as receita_liquida,
      coalesce(sum(l.custo_vendido), 0) as custo_vendido, coalesce(sum(l.custo_devolvido), 0) as custo_devolvido,
      coalesce(sum(l.custo_cancelado), 0) as custo_cancelado, coalesce(sum(l.cmv), 0) as cmv,
      coalesce(sum(l.margem_bruta), 0) as margem_bruta,
      coalesce(sum(l.perda_avaria), 0) as perda_avaria,
      coalesce(sum(l.vendido_com_custo), 0) as vendido_com_custo, coalesce(sum(l.vendido_sem_custo), 0) as vendido_sem_custo,
      coalesce(sum(l.itens_sem_custo), 0) as itens_sem_custo,
      coalesce(sum(l.taxas), 0) as taxas, coalesce(sum(l.taxas_cartao_pix), 0) as taxas_cartao_pix,
      coalesce(sum(l.taxas_financeiras), 0) as taxas_financeiras, coalesce(sum(l.financeiras_recebidas), 0) as financeiras_recebidas,
      coalesce(sum(l.financeiras_a_receber), 0) as financeiras_a_receber,
      coalesce(sum(l.financeiras_a_receber_valor), 0) as financeiras_a_receber_valor,
      coalesce(sum(l.pagamentos_conciliados), 0) as pagamentos_conciliados,
      coalesce(sum(l.a_conciliar), 0) as a_conciliar, coalesce(sum(l.a_conciliar_valor), 0) as a_conciliar_valor,
      coalesce(sum(l.despesas), 0) as despesas, coalesce(sum(l.despesas_em_aberto), 0) as despesas_em_aberto,
      coalesce(sum(l.saidas_quantidade), 0) as saidas_quantidade, coalesce(sum(l.saidas_caixa), 0) as saidas_caixa,
      coalesce(sum(l.rateio), 0) as rateio, coalesce(sum(l.peso), 0) as peso
    from meses m
    left join lojas l on l.mes = m.mes and (p_unidade is null or l.unidade_id = p_unidade)
    group by m.mes
  ),
  final as (
    select e.*,
      case when p_unidade is null then r.despesas_rede else e.rateio end as rede,
      case when p_unidade is null then r.rede_em_aberto else 0 end as rede_em_aberto,
      case when p_unidade is null then r.despesas_rede - e.rateio else 0 end as nao_dividido,
      coalesce(p.total, 0) as peso_da_rede,
      e.margem_bruta - e.taxas - e.despesas - e.saidas_caixa - e.perda_avaria - case when p_unidade is null then r.despesas_rede else e.rateio end as resultado
    from escopo e
    join rede_mes r on r.mes = e.mes
    left join pesos_mes p on p.mes = e.mes
  )
  select jsonb_build_object(
    'mes', v_mes,
    'hoje', v_hoje,
    'em_andamento', v_mes = v_mes_atual,
    'unidade', p_unidade,
    'linhas', (select to_jsonb(f) - 'mes' - 'rateio' from final f where f.mes = v_mes),
    'meses', (select jsonb_agg(jsonb_build_object('mes', f.mes, 'receita_liquida', f.receita_liquida, 'cmv', f.cmv, 'taxas', f.taxas,
                'despesas', f.despesas, 'saidas_caixa', f.saidas_caixa, 'perda_avaria', f.perda_avaria, 'rede', f.rede, 'resultado', f.resultado) order by f.mes)
              from final f),
    'por_categoria', coalesce((
      select jsonb_agg(jsonb_build_object('categoria', x.categoria_id, 'nome', x.categoria, 'valor', x.valor, 'em_aberto', x.em_aberto)
                       order by x.valor desc, x.categoria)
      from (
        select c.categoria_id, c.categoria, sum(c.valor) as valor, coalesce(sum(c.valor) filter (where c.situacao = 'aberta'), 0) as em_aberto
        from contas c
        where c.mes = v_mes and c.entra and (case when p_unidade is null then true else c.unidade_id = p_unidade end)
        group by 1, 2
      ) x), '[]'::jsonb),
    'fora_do_resultado', coalesce((
      select jsonb_agg(jsonb_build_object('categoria', x.categoria_id, 'nome', x.categoria, 'valor', x.valor) order by x.valor desc, x.categoria)
      from (
        select c.categoria_id, c.categoria, sum(c.valor) as valor
        from contas c
        where c.mes = v_mes and not c.entra and (case when p_unidade is null then true else c.unidade_id = p_unidade end)
        group by 1, 2
      ) x), '[]'::jsonb),
    'por_loja', case when p_unidade is null then coalesce((
      select jsonb_agg(jsonb_build_object('unidade', l.unidade_id, 'nome', u.nome, 'receita_liquida', l.receita_liquida, 'cmv', l.cmv,
                         'margem_bruta', l.margem_bruta, 'taxas', l.taxas, 'taxas_cartao_pix', l.taxas_cartao_pix,
                         'taxas_financeiras', l.taxas_financeiras, 'despesas', l.despesas, 'saidas_caixa', l.saidas_caixa,
                         'rede', l.rateio, 'perda_avaria', l.perda_avaria, 'resultado', l.resultado)
                       order by l.resultado desc, u.nome, l.unidade_id)
      from lojas l left join public.unidades u on u.id = l.unidade_id
      where l.mes = v_mes), '[]'::jsonb) else '[]'::jsonb end,
    'lojas', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome, u.id)
      from public.unidades u where u.organizacao_id = v_org and u.status = 'ativa'), '[]'::jsonb)
  ) into resultado;

  return resultado;
end;
$$;
