-- LOC-e: registro manual de restituição expressamente autorizada da caução.
-- Não determina direito, prazo, retenção, desconto, compensação de dívida nem opção de compra.
-- O valor caucionado permanece fato histórico; a restituição é um evento separado, sem reabrir parcela.
create table privado.locacao_caucoes_restituidas (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes(id),
  contrato_id uuid not null references public.locacao_contratos(id),
  recebimento_id uuid not null references privado.locacao_recebimentos(id),
  valor_centavos bigint not null check(valor_centavos between 1 and 2000000),
  meio text not null check(meio in ('pix','picpay','dinheiro','cartao','asaas','outro')),
  referencia text not null check(length(referencia) between 3 and 120 and referencia !~ '[<>]'),
  chave text not null check(length(chave) between 3 and 120),
  motivo text not null check(length(trim(motivo)) between 3 and 300),
  autorizacao text not null check(length(autorizacao) between 3 and 120 and autorizacao !~ '[<>]'),
  restituido_em date not null,
  registrado_em timestamptz not null default now(),
  ator uuid not null references public.perfis_usuario(id),
  caixa_movimento_id bigint unique references public.caixa_movimentos(id),
  unique(organizacao_id,chave),
  unique(organizacao_id,meio,referencia),
  check ((meio='dinheiro')=(caixa_movimento_id is not null))
);
create index locacao_caucoes_restituidas_contrato on privado.locacao_caucoes_restituidas(contrato_id);
create index locacao_caucoes_restituidas_recebimento on privado.locacao_caucoes_restituidas(recebimento_id);
create index locacao_caucoes_restituidas_ator on privado.locacao_caucoes_restituidas(ator);
comment on table privado.locacao_caucoes_restituidas is 'LOC-e: fatos de restituição manual, acesso só pelas funções autorizadas.';
alter table privado.locacao_caucoes_restituidas enable row level security;
revoke all on privado.locacao_caucoes_restituidas from public,anon,authenticated;
create trigger locacao_caucoes_restituidas_imutavel before update or delete on privado.locacao_caucoes_restituidas
for each row execute function privado.so_insercao();
create trigger locacao_caucoes_restituidas_sem_truncate before truncate on privado.locacao_caucoes_restituidas
for each statement execute function privado.so_insercao();

create or replace function public.locacao_caucao_restituir(p_contrato uuid,p_valor_centavos bigint,
  p_meio text,p_referencia text,p_restituido_em date,p_motivo text,p_autorizacao text,p_chave text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_c public.locacao_contratos;
  v_d privado.locacao_caucoes_restituidas;
  v_caixa public.caixas;
  v_id uuid := gen_random_uuid();
  v_recebimento uuid;
  v_caucionado bigint;
  v_restituido bigint;
  v_mov bigint;
  v_motivo text;
  v_ref text := btrim(coalesce(p_referencia,''));
  v_aut text := btrim(coalesce(p_autorizacao,''));
  v_chave text := btrim(coalesce(p_chave,''));
begin
  v_c:=privado.locacao_contrato_da_loja(p_contrato,'locacao.gerir');
  -- Recorte conservador: registro pelo proprietário na loja de origem.
  if not coalesce(public.tem_permissao('locacao.planos',v_c.unidade_id),false) then
    raise exception 'Restituição exige autorização do proprietário' using errcode='42501';
  end if;
  if p_valor_centavos is null or p_valor_centavos not between 1 and 2000000
     or p_meio is null or p_meio not in ('pix','picpay','dinheiro','cartao','asaas','outro')
     or length(v_ref) not between 3 and 120 or v_ref ~ '[<>]'
     or length(v_aut) not between 3 and 120 or v_aut ~ '[<>]'
     or length(v_chave) not between 3 and 120 or p_restituido_em is null then
    raise exception 'Informe valor, data, meio, comprovante, autorização e chave' using errcode='22023';
  end if;
  v_motivo:=privado.exigir_motivo(p_motivo);
  select d.* into v_d from privado.locacao_caucoes_restituidas d
    where d.organizacao_id=v_c.organizacao_id and d.chave=v_chave;
  if found then
    if v_d.contrato_id=v_c.id and v_d.valor_centavos=p_valor_centavos
       and v_d.meio=p_meio and v_d.referencia=v_ref and v_d.restituido_em=p_restituido_em
       and v_d.motivo=v_motivo and v_d.autorizacao=v_aut then
      return jsonb_build_object('id',v_d.id,'valor_centavos',v_d.valor_centavos,'repetida',true);
    end if;
    raise exception 'Chave de restituição já utilizada' using errcode='OR004';
  end if;
  if v_c.situacao<>'encerrado' or v_c.devolvido_em is null
     or p_restituido_em < (v_c.devolvido_em at time zone 'America/Sao_Paulo')::date
     or p_restituido_em > privado.locacao_hoje() then
    raise exception 'Registre após a devolução conferida do aparelho' using errcode='OR092';
  end if;
  select r.id,a.valor_centavos into v_recebimento,v_caucionado
  from privado.locacao_recebimentos r
  join privado.locacao_alocacoes a on a.recebimento_id=r.id
  join public.locacao_parcelas p on p.id=a.parcela_id
  where r.contrato_id=v_c.id and r.organizacao_id=v_c.organizacao_id and r.origem='entrega'
    and p.contrato_id=v_c.id and p.organizacao_id=v_c.organizacao_id and p.tipo='caucao'
    and p.situacao='paga' and p.valor_pago_centavos=a.valor_centavos
    and not exists(select 1 from privado.locacao_recebimentos_desfeitos d where d.recebimento_id=r.id);
  if not found then raise exception 'Caução recebida não comprovada' using errcode='OR092';end if;
  select coalesce(sum(d.valor_centavos),0) into v_restituido
    from privado.locacao_caucoes_restituidas d where d.contrato_id=v_c.id;
  if p_valor_centavos > v_caucionado-v_restituido then
    raise exception 'Valor excede o saldo da caução recebida' using errcode='22023';
  end if;
  if p_meio='dinheiro' then
    if p_restituido_em<>privado.locacao_hoje() then
      raise exception 'Numerário deve ser registrado na data do caixa' using errcode='22023';
    end if;
    if not coalesce(public.tem_permissao('caixa.conferir',v_c.unidade_id),false) then
      raise exception 'Sem permissão para compensar numerário' using errcode='42501';
    end if;
    v_caixa:=privado.meu_caixa_aberto();
    if v_caixa.organizacao_id<>v_c.organizacao_id or v_caixa.unidade_id<>v_c.unidade_id then
      raise exception 'Caixa não pertence ao contrato' using errcode='P0002';
    end if;
    if privado.dinheiro_no_caixa(v_caixa.id)<p_valor_centavos then
      raise exception 'Caixa sem saldo para restituição' using errcode='23514';
    end if;
    insert into public.caixa_movimentos(organizacao_id,caixa_id,tipo,meio,valor_centavos,motivo,usuario_id,chave_idempotencia)
    values(v_c.organizacao_id,v_caixa.id,'estorno','dinheiro',-p_valor_centavos,
      'Restituição caução locação nº '||v_c.numero||': '||v_motivo,(select auth.uid()),'locacao:caucao:'||v_id)
    returning id into v_mov;
  end if;
  -- Comprovante externo é declaração do operador, não confirmação/ordem ao fornecedor.
  insert into privado.locacao_caucoes_restituidas(id,organizacao_id,contrato_id,recebimento_id,
    valor_centavos,meio,referencia,chave,motivo,autorizacao,restituido_em,ator,caixa_movimento_id)
  values(v_id,v_c.organizacao_id,v_c.id,v_recebimento,p_valor_centavos,p_meio,v_ref,v_chave,
    v_motivo,v_aut,p_restituido_em,(select auth.uid()),v_mov);
  return jsonb_build_object('id',v_id,'valor_centavos',p_valor_centavos,'repetida',false);
exception when unique_violation then
  raise exception 'Referência ou chave de restituição já registrada' using errcode='OR004';
end;
$$;
revoke all on function public.locacao_caucao_restituir(uuid,bigint,text,text,date,text,text,text) from public,anon;
grant execute on function public.locacao_caucao_restituir(uuid,bigint,text,text,date,text,text,text) to authenticated;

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
      else '[]'::jsonb end);
end;
$$;
