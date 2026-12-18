-- LOC-m: impedir novas propostas de catálogo inativo sem apagar contratos existentes.
create or replace function public.locacao_plano_salvar(p_plano uuid, p_dados jsonb, p_motivo text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_motivo text;
  v_atual public.locacao_planos;
  v_id uuid;
  v_nome text := btrim(coalesce(p_dados ->> 'nome', ''));
  v_variante uuid;
  v_valor bigint;
  v_prazo int;
  v_caucao bigint;
  v_multa int;
  v_juros int;
  v_versao text := btrim(coalesce(p_dados ->> 'versao_contrato', ''));
  v_compra_modalidade text;
  v_compra_centavos bigint;
  v_ativo boolean := coalesce((p_dados ->> 'ativo')::boolean, true);
begin
  if v_usuario is null or v_unidade is null or not coalesce((select public.tem_permissao('locacao.planos', v_unidade)), false) then
    raise exception 'Sem permissão para cadastrar planos de locação' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if p_plano is not null then
    select p.* into v_atual from public.locacao_planos p where p.id = p_plano and p.organizacao_id = v_organizacao for update;
    if not found then
      raise exception 'Plano não encontrado' using errcode = 'P0002';
    end if;
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados do plano inválidos' using errcode = '22023';
  end if;
  begin
    v_variante := (p_dados ->> 'variante_id')::uuid;
    v_valor := (p_dados ->> 'valor_mensal_centavos')::bigint;
    v_prazo := (p_dados ->> 'prazo_meses')::int;
    v_caucao := coalesce((p_dados ->> 'caucao_centavos')::bigint, 0);
    v_multa := coalesce((p_dados ->> 'multa_bp')::int, 200);
    v_juros := coalesce((p_dados ->> 'juros_mes_bp')::int, 100);
  exception when others then
    raise exception 'Dados do plano inválidos' using errcode = '22023';
  end;
  -- Omissão preserva condições existentes; nulo explícito remove opção apenas do plano futuro.
  v_compra_modalidade:=v_atual.compra_modalidade;
  v_compra_centavos:=v_atual.compra_centavos;
  if p_dados ? 'compra_modalidade' or p_dados ? 'compra_centavos' then
    if not (p_dados ? 'compra_modalidade' and p_dados ? 'compra_centavos') then
      raise exception 'Informe modalidade e preço de exercício juntos' using errcode='22023';
    end if;
    v_compra_modalidade:=p_dados->>'compra_modalidade';
    if p_dados->'compra_centavos'='null'::jsonb then v_compra_centavos:=null;
    elsif jsonb_typeof(p_dados->'compra_centavos')='number' and (p_dados->>'compra_centavos') ~ '^[0-9]{1,7}$' then
      v_compra_centavos:=(p_dados->>'compra_centavos')::bigint;
    else raise exception 'Preço de exercício inválido' using errcode='22023'; end if;
  end if;
  if (v_compra_modalidade is null) <> (v_compra_centavos is null)
     or (v_compra_modalidade is not null and (v_compra_modalidade not in ('incluido_na_ultima','residual_separado')
        or v_compra_centavos not between 0 and 2000000
        or (v_compra_modalidade='incluido_na_ultima' and v_compra_centavos>v_valor)
        or (v_compra_modalidade='residual_separado' and v_compra_centavos=0))) then
    raise exception 'Condições de compra inválidas' using errcode='22023';
  end if;
  if length(v_nome) not between 3 and 60 or v_nome ~ '[<>]' then
    raise exception 'Dê um nome ao plano (de 3 a 60 letras)' using errcode = '22023';
  end if;
  if v_valor is null or v_valor not between 1000 and 2000000 then
    raise exception 'Mensalidade inválida (de R$ 10 a R$ 20.000)' using errcode = '22023';
  end if;
  if v_prazo is null or v_prazo not between 3 and 36 then
    raise exception 'Prazo inválido (de 3 a 36 meses)' using errcode = '22023';
  end if;
  if v_caucao not between 0 and 2000000 then
    raise exception 'Caução inválida' using errcode = '22023';
  end if;
  if v_multa not between 0 and 200 then
    raise exception 'A multa do atraso vai até 2%%' using errcode = '22023';
  end if;
  if v_juros not between 0 and 100 then
    raise exception 'Os juros do atraso vão até 1%% ao mês' using errcode = '22023';
  end if;
  if length(v_versao) not between 2 and 40 or v_versao !~ '^[A-Za-z0-9._ -]+$' then
    raise exception 'Informe a versão do contrato (ex.: v1)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.variantes va join public.produtos pr on pr.id = va.produto_id
                 where va.id = v_variante and va.organizacao_id = v_organizacao and pr.tipo = 'aparelho') then
    raise exception 'Aparelho não encontrado no catálogo' using errcode = 'P0002';
  end if;
  -- Cadastro, troca de variante ou ativação exigem catálogo ativo.
  -- Um plano existente pode ser mantido inativo no SKU original sem reativar o catálogo.
  if v_ativo or p_plano is null or v_atual.variante_id is distinct from v_variante then
    perform 1 from public.variantes va join public.produtos pr on pr.id=va.produto_id
    where va.id=v_variante and va.organizacao_id=v_organizacao and pr.organizacao_id=v_organizacao
      and va.ativa and pr.ativo and pr.tipo='aparelho' for share of va,pr;
    if not found then raise exception 'Aparelho inativo no catálogo' using errcode='OR092';end if;
  end if;
  if exists (select 1 from public.locacao_planos p where p.organizacao_id = v_organizacao and lower(p.nome) = lower(v_nome)
             and p.id is distinct from p_plano) then
    raise exception 'Já existe um plano com este nome' using errcode = '23505';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  if p_plano is null then
    insert into public.locacao_planos (organizacao_id, nome, variante_id, valor_mensal_centavos, prazo_meses, caucao_centavos,
      multa_bp, juros_mes_bp, versao_contrato, ativo, criado_por, atualizado_por, compra_modalidade, compra_centavos)
    values (v_organizacao, v_nome, v_variante, v_valor, v_prazo, v_caucao, v_multa, v_juros, v_versao, v_ativo, v_usuario, v_usuario, v_compra_modalidade, v_compra_centavos)
    returning id into v_id;
  else
    update public.locacao_planos p
    set nome = v_nome, variante_id = v_variante, valor_mensal_centavos = v_valor, prazo_meses = v_prazo, caucao_centavos = v_caucao,
        multa_bp = v_multa, juros_mes_bp = v_juros, versao_contrato = v_versao, ativo = v_ativo,
        atualizado_por = v_usuario, atualizado_em = now(), compra_modalidade=v_compra_modalidade, compra_centavos=v_compra_centavos
    where p.id = p_plano
    returning p.id into v_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.locacao_contrato_criar(p_cliente uuid, p_plano uuid, p_item uuid, p_dia_vencimento int, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_plano public.locacao_planos;
  v_item public.itens_serializados;
  v_existente public.locacao_contratos;
  v_novo public.locacao_contratos;
begin
  if v_usuario is null or v_unidade is null or not coalesce((select public.tem_permissao('locacao.vender', v_unidade)), false) then
    raise exception 'Sem permissão para fazer locação nesta loja' using errcode = '42501';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 1 and 120 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if not exists (select 1 from public.clientes c where c.id = p_cliente and c.organizacao_id = v_organizacao and c.situacao = 'ativo') then
    raise exception 'Cliente não encontrado nesta rede' using errcode = 'P0002';
  end if;
  select p.* into v_plano from public.locacao_planos p where p.id = p_plano and p.organizacao_id = v_organizacao for share;
  if not found then
    raise exception 'Plano não encontrado' using errcode = 'P0002';
  end if;
  select i.* into v_item from public.itens_serializados i where i.id = p_item and i.organizacao_id = v_organizacao and i.unidade_id = v_unidade;
  if not found then
    raise exception 'Aparelho não encontrado nesta loja' using errcode = 'P0002';
  end if;
  if p_dia_vencimento is null or p_dia_vencimento not between 1 and 28 then
    raise exception 'Dia do vencimento de 1 a 28' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('locacao_contratos', v_organizacao, p_chave));
  select c.* into v_existente from public.locacao_contratos c where c.organizacao_id = v_organizacao and c.chave = p_chave;
  if found then
    if v_existente.cliente_id <> p_cliente or v_existente.plano_id <> p_plano or v_existente.item_serializado_id <> p_item
       or v_existente.dia_vencimento <> p_dia_vencimento or v_existente.unidade_id <> v_unidade or v_existente.criado_por <> v_usuario then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', v_existente.id, 'numero', v_existente.numero, 'situacao', v_existente.situacao, 'repetida', true);
  end if;
  if not v_plano.ativo then
    raise exception 'Este plano não está ativo' using errcode = 'OR092';
  end if;
  perform 1 from public.variantes va join public.produtos pr on pr.id=va.produto_id
    where va.id=v_plano.variante_id and va.organizacao_id=v_organizacao and pr.organizacao_id=v_organizacao
      and va.ativa and pr.ativo and pr.tipo='aparelho' for share of va,pr;
  if not found then raise exception 'Aparelho inativo no catálogo' using errcode='OR092';end if;
  if v_item.variante_id <> v_plano.variante_id then
    raise exception 'Este aparelho não é do modelo do plano' using errcode = '22023';
  end if;
  if not v_item.em_estoque or v_item.situacao <> 'disponivel' then
    raise exception 'Este aparelho não está livre no estoque (%)', v_item.situacao using errcode = 'OR002';
  end if;
  if exists (select 1 from public.locacao_contratos c where c.item_serializado_id = p_item and c.situacao in ('proposta', 'ativo')) then
    raise exception 'Este aparelho já tem um contrato de locação em andamento' using errcode = 'OR002';
  end if;
  perform set_config('ora.motivo', 'Proposta de locação (LOC-a)', true);
  insert into public.locacao_contratos (organizacao_id, unidade_id, cliente_id, plano_id, variante_id, item_serializado_id,
    valor_mensal_centavos, prazo_meses, caucao_centavos, multa_bp, juros_mes_bp, versao_contrato, dia_vencimento, chave, criado_por, compra_modalidade, compra_centavos)
  values (v_organizacao, v_unidade, p_cliente, p_plano, v_plano.variante_id, p_item, v_plano.valor_mensal_centavos,
    v_plano.prazo_meses, v_plano.caucao_centavos, v_plano.multa_bp, v_plano.juros_mes_bp, v_plano.versao_contrato,
    p_dia_vencimento, p_chave, v_usuario, v_plano.compra_modalidade, v_plano.compra_centavos)
  returning * into v_novo;
  return jsonb_build_object('id', v_novo.id, 'numero', v_novo.numero, 'situacao', v_novo.situacao);
end;
$$;

create or replace function public.locacao_planos(p_somente_ativos boolean default true)
returns table (id uuid, nome text, variante_id uuid, variante_nome text, valor_mensal_centavos bigint, prazo_meses int,
  caucao_centavos bigint, multa_bp int, juros_mes_bp int, versao_contrato text, ativo boolean, compra_modalidade text, compra_centavos bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if (select auth.uid()) is null or v_unidade is null
     or not (coalesce((select public.tem_permissao('locacao.vender', v_unidade)), false)
             or coalesce((select public.tem_permissao('locacao.planos', v_unidade)), false)) then
    raise exception 'Sem permissão para ver os planos de locação' using errcode = '42501';
  end if;
  return query
  select p.id, p.nome, p.variante_id, va.nome, p.valor_mensal_centavos, p.prazo_meses, p.caucao_centavos, p.multa_bp,
         p.juros_mes_bp, p.versao_contrato, p.ativo, p.compra_modalidade, p.compra_centavos
  from public.locacao_planos p
  join public.unidades u on u.id = v_unidade and u.organizacao_id = p.organizacao_id
  join public.variantes va on va.id = p.variante_id
  join public.produtos pr on pr.id=va.produto_id and pr.organizacao_id=p.organizacao_id
  where (p.ativo and va.ativa and pr.ativo and pr.tipo='aparelho') or not coalesce(p_somente_ativos, true)
  order by p.nome;
end;
$$;
