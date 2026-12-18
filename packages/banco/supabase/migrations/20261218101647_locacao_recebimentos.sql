-- LOC-b: registro manual e atômico de recebimentos. Não confirma transação de provedor.
-- LOC-a ainda não aplicada no ambiente compartilhado. Não inventar fatos financeiros para dados anteriores.
do $$
begin
  if exists (select 1 from public.locacao_parcelas where situacao = 'paga') then
    raise exception 'Locações anteriores exigem conciliação antes da migração LOC-b';
  end if;
end;
$$;

create table privado.locacao_recebimentos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes(id),
  contrato_id uuid not null references public.locacao_contratos(id),
  meio text not null check (meio in ('pix','picpay','dinheiro','cartao','asaas','outro')),
  referencia text not null check (length(referencia) between 3 and 120 and referencia !~ '[<>]'),
  valor_centavos bigint not null check (valor_centavos between 1 and 4000000),
  pago_em date not null,
  origem text not null check (origem in ('entrega','parcela')),
  registrado_por uuid not null references public.perfis_usuario(id),
  registrado_em timestamptz not null default now(),
  caixa_movimento_id bigint unique references public.caixa_movimentos(id),
  unique (organizacao_id, meio, referencia),
  check ((meio = 'dinheiro') = (caixa_movimento_id is not null))
);
create index locacao_recebimentos_contrato on privado.locacao_recebimentos(contrato_id);
create index locacao_recebimentos_ator on privado.locacao_recebimentos(registrado_por);
comment on table privado.locacao_recebimentos is 'LOC-b: comprovantes manuais; acesso só pelas funções de locação.';
alter table privado.locacao_recebimentos enable row level security;
revoke all on privado.locacao_recebimentos from public, anon, authenticated;
create trigger locacao_recebimentos_imutavel before update or delete on privado.locacao_recebimentos
for each row execute function privado.so_insercao();
create trigger locacao_recebimentos_sem_truncate before truncate on privado.locacao_recebimentos
for each statement execute function privado.so_insercao();

create table privado.locacao_alocacoes (
  recebimento_id uuid not null references privado.locacao_recebimentos(id),
  parcela_id uuid not null references public.locacao_parcelas(id),
  valor_centavos bigint not null check (valor_centavos > 0),
  primary key (recebimento_id, parcela_id)
);
create index locacao_alocacoes_parcela on privado.locacao_alocacoes(parcela_id);
comment on table privado.locacao_alocacoes is 'LOC-b: destinação imutável do recebimento, só pelas funções autorizadas.';
alter table privado.locacao_alocacoes enable row level security;
revoke all on privado.locacao_alocacoes from public, anon, authenticated;
create trigger locacao_alocacoes_imutavel before update or delete on privado.locacao_alocacoes
for each row execute function privado.so_insercao();
create trigger locacao_alocacoes_sem_truncate before truncate on privado.locacao_alocacoes
for each statement execute function privado.so_insercao();

create table privado.locacao_recebimentos_desfeitos (
  recebimento_id uuid primary key references privado.locacao_recebimentos(id),
  motivo text not null check (length(trim(motivo)) between 3 and 300),
  ator uuid not null references public.perfis_usuario(id),
  registrado_em timestamptz not null default now()
);
create index locacao_recebimentos_desfeitos_ator on privado.locacao_recebimentos_desfeitos(ator);
comment on table privado.locacao_recebimentos_desfeitos is 'LOC-b: correção manual de baixa não monetária, só pelas funções autorizadas.';
alter table privado.locacao_recebimentos_desfeitos enable row level security;
revoke all on privado.locacao_recebimentos_desfeitos from public, anon, authenticated;
create trigger locacao_recebimentos_desfeitos_imutavel before update or delete on privado.locacao_recebimentos_desfeitos
for each row execute function privado.so_insercao();
create trigger locacao_recebimentos_desfeitos_sem_truncate before truncate on privado.locacao_recebimentos_desfeitos
for each statement execute function privado.so_insercao();

-- Chamador público verifica sessão, loja, permissão e trava o contrato antes de chamar.
-- Sem privilégio para API, sem envio a fornecedor. A referência é única de modo conservador por rede/meio;
-- futura integração usará identificador de transação validado, conta e ambiente do provedor.
create function privado.locacao_registrar_recebimento(p_c public.locacao_contratos, p_meio text,
  p_referencia text, p_valor bigint, p_dia date, p_origem text)
returns uuid language plpgsql volatile set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_caixa public.caixas;
  v_mov bigint;
begin
  if p_meio not in ('pix','picpay','dinheiro','cartao','asaas','outro') or p_meio is null
     or p_referencia is null or length(p_referencia) not between 3 and 120 or p_referencia ~ '[<>]'
     or p_valor is null or p_valor not between 1 and 4000000 or p_dia is null then
    raise exception 'Recebimento inválido' using errcode = '22023';
  end if;
  if p_meio = 'dinheiro' then
    if p_dia <> privado.locacao_hoje() then
      raise exception 'Numerário deve ser registrado na data do caixa' using errcode = '22023';
    end if;
    v_caixa := privado.meu_caixa_aberto();
    if v_caixa.organizacao_id <> p_c.organizacao_id or v_caixa.unidade_id <> p_c.unidade_id then
      raise exception 'Caixa não pertence ao contrato' using errcode = 'P0002';
    end if;
    insert into public.caixa_movimentos(organizacao_id,caixa_id,tipo,meio,valor_centavos,motivo,usuario_id,chave_idempotencia)
    values(p_c.organizacao_id,v_caixa.id,'recebimento','dinheiro',p_valor,'Locação contrato nº '||p_c.numero,
      (select auth.uid()),'locacao:recebimento:'||v_id) returning id into v_mov;
  end if;
  insert into privado.locacao_recebimentos(id,organizacao_id,contrato_id,meio,referencia,valor_centavos,pago_em,origem,registrado_por,caixa_movimento_id)
  values(v_id,p_c.organizacao_id,p_c.id,p_meio,p_referencia,p_valor,p_dia,p_origem,(select auth.uid()),v_mov);
  return v_id;
exception when unique_violation then
  raise exception 'Referência de recebimento já registrada; confira a alocação existente' using errcode = 'OR004';
end;
$$;
revoke all on function privado.locacao_registrar_recebimento(public.locacao_contratos,text,text,bigint,date,text) from public,anon,authenticated;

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
  v_recebimento uuid;
  v_referencia text := btrim(coalesce(p_referencia, ''));
begin
  -- Ordem única: contrato, parcela, caixa; a devolução também trava o contrato primeiro.
  v_c := privado.locacao_contrato_da_loja((select p.contrato_id from public.locacao_parcelas p where p.id=p_parcela), 'locacao.gerir');
  select p.* into v_p from public.locacao_parcelas p where p.id=p_parcela and p.contrato_id=v_c.id for update;
  if not found then raise exception 'Parcela não encontrada' using errcode='P0002'; end if;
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
  v_recebimento := privado.locacao_registrar_recebimento(v_c,p_meio,v_referencia,p_valor_centavos,p_pago_em,'parcela');
  perform set_config('ora.motivo', 'Baixa da parcela da locação (LOC-b)', true);
  update public.locacao_parcelas p
  set situacao = 'paga', pago_em = p_pago_em, valor_pago_centavos = p_valor_centavos, meio = p_meio, referencia = v_referencia,
      baixa_por = v_usuario, baixa_em = now(), atualizado_em = now()
  where p.id = v_p.id;
  insert into privado.locacao_alocacoes(recebimento_id,parcela_id,valor_centavos) values(v_recebimento,p_parcela,p_valor_centavos);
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
  v_c public.locacao_contratos;
  v_r privado.locacao_recebimentos;
begin
  -- Ordem única: contrato, parcela, caixa; a devolução também trava o contrato primeiro.
  v_c := privado.locacao_contrato_da_loja((select p.contrato_id from public.locacao_parcelas p where p.id=p_parcela), 'locacao.gerir');
  select p.* into v_p from public.locacao_parcelas p where p.id=p_parcela and p.contrato_id=v_c.id for update;
  if not found then raise exception 'Parcela não encontrada' using errcode='P0002'; end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if v_p.situacao = 'aberta' then
    return 'aberta';
  end if;
  if v_p.situacao <> 'paga' or v_p.id_no_provedor is not null then
    raise exception 'Esta baixa não se desfaz por aqui' using errcode = 'OR092';
  end if;
  select r.* into v_r from privado.locacao_recebimentos r
  join privado.locacao_alocacoes a on a.recebimento_id=r.id
  where a.parcela_id=p_parcela
    and not exists(select 1 from privado.locacao_recebimentos_desfeitos x where x.recebimento_id=r.id);
  if not found or v_r.origem <> 'parcela' or v_r.meio='dinheiro' then
    raise exception 'Baixa de entrega ou numerário exige fluxo próprio de compensação' using errcode='OR092';
  end if;
  insert into privado.locacao_recebimentos_desfeitos(recebimento_id,motivo,ator)
  values(v_r.id,v_motivo,(select auth.uid()));
  perform set_config('ora.motivo', v_motivo, true);
  update public.locacao_parcelas p
  set situacao = 'aberta', pago_em = null, valor_pago_centavos = null, meio = null, referencia = null, baixa_por = null,
      baixa_em = null, atualizado_em = now()
  where p.id = v_p.id;
  return 'aberta';
end;
$$;
