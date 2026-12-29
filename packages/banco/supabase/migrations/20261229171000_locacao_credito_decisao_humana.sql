-- J11: decisão humana de crédito da proposta existente. Nenhuma alçada inicial é concedida.
-- Dono da rede ou gerente com vínculo vigente e alçada explícita para a loja do turno.
-- Não cria score, documentos, biometria, cobrança, entrega, nem altera fatos históricos.
create table privado.locacao_credito_alcadas (
  vinculo_id uuid not null references public.vinculos(id),
  unidade_id uuid not null references public.unidades(id),
  organizacao_id uuid not null references public.organizacoes(id),
  ativo boolean not null,
  definido_por uuid not null references public.perfis_usuario(id),
  definido_em timestamptz not null default now(),
  motivo text not null check(length(trim(motivo)) between 3 and 200 and motivo !~ '[<>]'),
  primary key(vinculo_id,unidade_id)
);
create index locacao_credito_alcadas_unidade on privado.locacao_credito_alcadas(unidade_id);
create index locacao_credito_alcadas_organizacao on privado.locacao_credito_alcadas(organizacao_id);
create index locacao_credito_alcadas_definido_por on privado.locacao_credito_alcadas(definido_por);
comment on table privado.locacao_credito_alcadas is 'Alçada individual de gerente, acesso só por função autorizada do Dono; RLS ligado.';
alter table privado.locacao_credito_alcadas enable row level security;
revoke all on privado.locacao_credito_alcadas from public,anon,authenticated;

create table privado.locacao_credito_decisoes (
  contrato_id uuid primary key references public.locacao_contratos(id),
  organizacao_id uuid not null references public.organizacoes(id),
  unidade_id uuid not null references public.unidades(id),
  decisao text not null check(decisao in ('aprovada','reprovada')),
  condicoes jsonb not null check(jsonb_typeof(condicoes)='object'),
  decidido_por uuid not null references public.perfis_usuario(id),
  vinculo_id uuid not null references public.vinculos(id),
  decidido_em timestamptz not null default now(),
  motivo text not null check(length(trim(motivo)) between 3 and 200 and motivo !~ '[<>]')
);
create index locacao_credito_decisoes_organizacao on privado.locacao_credito_decisoes(organizacao_id);
create index locacao_credito_decisoes_unidade on privado.locacao_credito_decisoes(unidade_id);
create index locacao_credito_decisoes_decidido_por on privado.locacao_credito_decisoes(decidido_por);
create index locacao_credito_decisoes_vinculo on privado.locacao_credito_decisoes(vinculo_id);
comment on table privado.locacao_credito_decisoes is 'Decisão humana imutável com acesso só por função de locação; RLS ligado.';
alter table privado.locacao_credito_decisoes enable row level security;
revoke all on privado.locacao_credito_decisoes from public,anon,authenticated;
create trigger locacao_credito_decisoes_imutavel before update or delete on privado.locacao_credito_decisoes for each row execute function privado.so_insercao();
create trigger locacao_credito_decisoes_sem_truncate before truncate on privado.locacao_credito_decisoes for each statement execute function privado.so_insercao();

create function privado.locacao_credito_condicoes(c public.locacao_contratos)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('contrato',c.id,'organizacao',c.organizacao_id,'unidade',c.unidade_id,'cliente',c.cliente_id,
    'variante',c.variante_id,'item',c.item_serializado_id,'plano',c.plano_id,'mensalidade',c.valor_mensal_centavos,
    'prazo',c.prazo_meses,'caucao',c.caucao_centavos,'multa',c.multa_bp,'juros',c.juros_mes_bp,'dia',c.dia_vencimento,
    'versao',c.versao_contrato,'compra_modalidade',c.compra_modalidade,'compra_centavos',c.compra_centavos);
$$;
revoke all on function privado.locacao_credito_condicoes(public.locacao_contratos) from public,anon,authenticated;

-- Revalida depois da trava pelo relógio atual. O vínculo exato, não um papel genérico, é a autoridade.
create function privado.locacao_credito_autoridade(p_organizacao uuid,p_unidade uuid)
returns uuid language sql volatile security definer set search_path='' as $$
 select v.id from public.vinculos v join public.perfis_usuario pf on pf.id=v.usuario_id and pf.status='ativo'
 join public.papeis pa on pa.codigo=v.papel and pa.ativo
 join public.organizacoes o on o.id=v.organizacao_id and o.status='ativa'
 join public.unidades u on u.id=p_unidade and u.organizacao_id=o.id and u.status='ativa'
 where v.usuario_id=(select auth.uid()) and v.organizacao_id=p_organizacao
   and p_unidade=(select public.unidade_atual())
   and v.inicio<=clock_timestamp() and (v.fim is null or v.fim>clock_timestamp())
   and (v.escopo='organizacao' or (v.escopo='unidade' and v.unidade_id=p_unidade))
   and ((v.papel='dono' and v.escopo='organizacao') or (v.papel='gerente' and exists (
     select 1 from privado.locacao_credito_alcadas a where a.vinculo_id=v.id and a.unidade_id=p_unidade
       and a.organizacao_id=p_organizacao and a.ativo)))
 order by (v.papel='dono') desc,v.id limit 1;
$$;
revoke all on function privado.locacao_credito_autoridade(uuid,uuid) from public,anon,authenticated;

create function public.locacao_credito_alcadas()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  u uuid := (select public.unidade_atual());
  org uuid;
  ator_vinculo uuid;
begin
  select x.organizacao_id into org from public.unidades x where x.id=u;
  ator_vinculo:=privado.locacao_credito_autoridade(org,u);
  if not exists(select 1 from public.vinculos v where v.id=ator_vinculo and v.papel='dono') then
    raise exception 'Somente Dono da rede define alçada de crédito' using errcode='42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('vinculo',v.id,'nome',p.nome,'ativo',coalesce(a.ativo,false)) order by p.nome,v.id),'[]'::jsonb)
    from public.vinculos v join public.perfis_usuario p on p.id=v.usuario_id and p.status='ativo'
    join public.papeis pa on pa.codigo=v.papel and pa.ativo
    left join privado.locacao_credito_alcadas a on a.vinculo_id=v.id and a.unidade_id=u and a.organizacao_id=org
    where v.organizacao_id=org and v.papel='gerente' and v.inicio<=clock_timestamp() and (v.fim is null or v.fim>clock_timestamp())
      and (v.escopo='organizacao' or v.unidade_id=u));
end;
$$;

create function public.locacao_credito_alcada_definir(p_vinculo uuid,p_unidade uuid,p_ativo boolean,p_motivo text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare
  v public.vinculos;
  org uuid;
  ator_vinculo uuid;
  motivo text:=btrim(coalesce(p_motivo,''));
  anterior boolean;
  trava_ator bigint;
  trava_gerente bigint;
begin
  perform privado.exigir_autenticacao_recente();
  select x.organizacao_id into org from public.unidades x where x.id=p_unidade;
  ator_vinculo:=privado.locacao_credito_autoridade(org,p_unidade);
  if not exists(select 1 from public.vinculos x where x.id=ator_vinculo and x.papel='dono') then
    raise exception 'Somente Dono da rede define alçada de crédito' using errcode='42501';
  end if;
  if p_ativo is null or length(motivo) not between 3 and 200 or motivo~'[<>]' then
    raise exception 'Informe autorização e motivo sem dados pessoais' using errcode='22023';
  end if;
  select x.* into v from public.vinculos x where x.id=p_vinculo and x.organizacao_id=org and x.papel='gerente';
  if not found then raise exception 'Vínculo de gerente não encontrado' using errcode='P0002';end if;
  if v.usuario_id=(select auth.uid()) then raise exception 'Ninguém autoriza a própria alçada' using errcode='42501';end if;
  -- Mesma trava de revogação de vínculo para ator e gerente, em ordem estável. Não modifica vínculos.
  trava_ator:=privado.trava_da_chave('equipe_caixa',org,(select auth.uid())::text);
  trava_gerente:=privado.trava_da_chave('equipe_caixa',org,v.usuario_id::text);
  perform pg_advisory_xact_lock(least(trava_ator,trava_gerente));
  if trava_ator<>trava_gerente then perform pg_advisory_xact_lock(greatest(trava_ator,trava_gerente));end if;
  select x.* into v from public.vinculos x where x.id=p_vinculo and x.organizacao_id=org and x.papel='gerente' for update;
  ator_vinculo:=privado.locacao_credito_autoridade(org,p_unidade);
  if not exists(select 1 from public.vinculos x where x.id=ator_vinculo and x.papel='dono') then
    raise exception 'Somente Dono da rede define alçada de crédito' using errcode='42501';
  end if;
  if v.id is null or v.inicio>clock_timestamp() or (v.fim is not null and v.fim<=clock_timestamp())
    or (v.escopo<>'organizacao' and v.unidade_id is distinct from p_unidade)
    or not exists(select 1 from public.perfis_usuario x where x.id=v.usuario_id and x.status='ativo')
    or not exists(select 1 from public.papeis x where x.codigo='gerente' and x.ativo) then
    raise exception 'Vínculo de gerente vigente nesta loja não encontrado' using errcode='P0002';
  end if;
  select a.ativo into anterior from privado.locacao_credito_alcadas a where a.vinculo_id=v.id and a.unidade_id=p_unidade;
  if coalesce(anterior,false)=p_ativo then return p_ativo;end if;
  insert into privado.locacao_credito_alcadas(vinculo_id,unidade_id,organizacao_id,ativo,definido_por,motivo)
  values(v.id,p_unidade,org,p_ativo,(select auth.uid()),motivo)
  on conflict(vinculo_id,unidade_id) do update set ativo=excluded.ativo,definido_por=excluded.definido_por,definido_em=now(),motivo=excluded.motivo;
  insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,antes,depois,motivo,origem)
  values((select auth.uid()),p_unidade,org,'locacao.credito_alcada_definida','locacao_credito_alcada',v.id::text,
    jsonb_build_object('ativo',coalesce(anterior,false)),jsonb_build_object('ativo',p_ativo),motivo,'aplicacao');
  return p_ativo;
end;
$$;

-- A ficha entrega o estado e o etag da MESMA linha lida, não uma segunda consulta possivelmente divergente.
create function privado.locacao_credito_estado_de(c public.locacao_contratos)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  d privado.locacao_credito_decisoes;
  autorizado boolean;
  estado text;
begin
  autorizado:=privado.locacao_credito_autoridade(c.organizacao_id,c.unidade_id) is not null;
  select x.* into d from privado.locacao_credito_decisoes x where x.contrato_id=c.id;
  estado:=case when d.contrato_id is null and c.situacao='proposta' then 'aguardando'
    when d.contrato_id is null then 'historico_sem_decisao'
    when d.condicoes is distinct from privado.locacao_credito_condicoes(c) then 'desatualizada' else d.decisao end;
  return jsonb_build_object('estado',estado,'pode_decidir',autorizado and c.situacao='proposta' and d.contrato_id is null,
    'etag',case when autorizado and c.situacao='proposta' then md5(privado.locacao_credito_condicoes(c)::text) end,
    'motivo',case when autorizado then d.motivo end);
end;
$$;
revoke all on function privado.locacao_credito_estado_de(public.locacao_contratos) from public,anon,authenticated;

create function public.locacao_credito_decidir(p_contrato uuid,p_decisao text,p_motivo text,p_etag text)
returns text language plpgsql volatile security definer set search_path='' as $$
declare
  c public.locacao_contratos;
  d privado.locacao_credito_decisoes;
  ator uuid:=(select auth.uid());
  autoridade uuid;
  condicoes jsonb;
  motivo text:=btrim(coalesce(p_motivo,''));
begin
  select x.* into c from public.locacao_contratos x where x.id=p_contrato;
  if not found or c.unidade_id is distinct from (select public.unidade_atual()) then
    raise exception 'Proposta não encontrada' using errcode='P0002';
  end if;
  autoridade:=privado.locacao_credito_autoridade(c.organizacao_id,c.unidade_id);
  if autoridade is null then raise exception 'Sem alçada de decisão de crédito' using errcode='42501';end if;
  if p_decisao is null or p_decisao not in ('aprovada','reprovada') or length(motivo) not between 3 and 200 or motivo~'[<>]' then
    raise exception 'Informe decisão e motivo sem dados pessoais' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa',c.organizacao_id,ator::text));
  c:=privado.locacao_contrato_da_loja(p_contrato,'locacao.vender');
  autoridade:=privado.locacao_credito_autoridade(c.organizacao_id,c.unidade_id);
  if autoridade is null then raise exception 'Sem alçada de decisão de crédito' using errcode='42501';end if;
  -- A confirmação ocorre depois da revalidação de alçada sob trava; revogado não recebe OR033.
  perform privado.exigir_autenticacao_recente();
  condicoes:=privado.locacao_credito_condicoes(c);
  if p_etag is distinct from md5(condicoes::text) then raise exception 'A proposta mudou; confira as condições' using errcode='OR004';end if;
  select x.* into d from privado.locacao_credito_decisoes x where x.contrato_id=c.id;
  if found then
    if d.decisao=p_decisao and d.motivo=motivo and d.decidido_por=ator and d.condicoes=condicoes then return d.decisao;end if;
    raise exception 'Já existe decisão registrada; preserve o histórico e refaça a proposta' using errcode='OR004';
  end if;
  if c.situacao<>'proposta' then raise exception 'Somente uma proposta pode receber decisão' using errcode='OR092';end if;
  insert into privado.locacao_credito_decisoes(contrato_id,organizacao_id,unidade_id,decisao,condicoes,decidido_por,vinculo_id,motivo)
  values(c.id,c.organizacao_id,c.unidade_id,p_decisao,condicoes,ator,autoridade,motivo);
  insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,motivo,origem)
  values(ator,c.unidade_id,c.organizacao_id,'locacao.credito_decidido','locacao_credito_decisao',c.id::text,jsonb_build_object('estado',p_decisao),motivo,'aplicacao');
  return p_decisao;
end;
$$;

revoke all on function public.locacao_credito_alcadas(),public.locacao_credito_alcada_definir(uuid,uuid,boolean,text),public.locacao_credito_decidir(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.locacao_credito_alcadas(),public.locacao_credito_alcada_definir(uuid,uuid,boolean,text),public.locacao_credito_decidir(uuid,text,text,text) to authenticated;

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
  if not exists (select 1 from privado.locacao_credito_decisoes d where d.contrato_id=v_c.id
      and d.organizacao_id=v_c.organizacao_id and d.unidade_id=v_c.unidade_id and d.decisao='aprovada'
      and d.condicoes=privado.locacao_credito_condicoes(v_c)) then
    raise exception 'Crédito ainda não aprovado para estas condições da proposta' using errcode='OR092';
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
    'credito', privado.locacao_credito_estado_de(v_c),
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
