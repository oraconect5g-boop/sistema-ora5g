-- =============================================================================
-- Lote LOC-a (14/12/2026; a locação de aparelhos com MDM, fase 1 de 6 do desenho "Ora 5G: locação de aparelhos com MDM",
-- aprovado pelo proprietário em 14/12: "Aprovar e começar"). A locação é um contrato de aluguel do aparelho (prestação de
-- serviço), não uma venda: o aparelho continua da Ora, sai do estoque de venda para "locado" e volta pela devolução.
-- Esta fase é a base no banco:
--   * public.locacao_planos: o modelo (a variação do aparelho), a mensalidade, o prazo, a caução, a multa e os juros do atraso
--     e a versão do contrato. Só o dono cadastra (locacao.planos). A multa vai até 2% (CDC, art. 52, § 1º) e os juros até 1%
--     ao mês; os valores do contrato são copiados do plano na proposta (mudar o plano não muda contrato feito);
--   * public.locacao_contratos: a proposta (o cliente, a loja, o aparelho pelo IMEI e o dia do vencimento), a entrega (o
--     comprovante do contrato assinado, a saída do estoque pelo livro e as parcelas), a devolução (a volta pelo livro, a
--     condição do aparelho e as parcelas futuras canceladas) e o cancelamento da proposta;
--   * public.locacao_parcelas: a caução (se houver) e as mensalidades, com a baixa (o meio, a referência, quem e quando). A
--     caução e a primeira mensalidade são pagas na entrega; as outras vencem no dia escolhido, a segunda pelo menos 20 dias
--     depois da entrega. A baixa manual é da gerência (locacao.gerir); a cobrança pela Asaas entra no lote seguinte (o
--     id_no_provedor fica reservado para ela);
--   * estoque: tipos novos no livro, "locacao_saida" (-1) e "locacao_retorno" (+1), sempre com o contrato como referência, e a
--     situação "locado" do aparelho; a volta pode ser em qualquer loja da rede;
--   * leitura: os planos, os contratos da loja do turno, o contrato com as parcelas (os dias de atraso e o valor com a multa e
--     os juros, só informativo) e a carteira a receber por loja (vencido por faixa, a vencer e o recebido no mês).
-- Fica para os lotes seguintes (o desenho, seção 11): a análise do cliente, a cobrança pela Asaas, o WhatsApp, o MDM
-- (Android e Apple Business), a devolução da caução, as telas. Nada aqui gera cobrança, mensagem ou trava.
-- Erros: 42501 sem permissão; P0002 não achado para quem pede; OR002 e OR005 do estoque (o aparelho não está livre);
-- OR004 a chave repetida com outro conteúdo; OR092 a situação do contrato ou da parcela não permite o passo.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Permissões
-- -----------------------------------------------------------------------------
do $$
begin
  perform set_config('ora.motivo', 'Locação de aparelhos, fase 1 (LOC-a, 14/12/2026)', true);
  insert into public.permissoes (codigo, descricao, modulo) values
    ('locacao.vender', 'Fazer a proposta de locação de aparelho e entregar o aparelho alugado na loja', 'locacao'),
    ('locacao.gerir', 'Dar baixa nas parcelas da locação, receber a devolução e ver a carteira a receber', 'locacao'),
    ('locacao.planos', 'Cadastrar os planos de locação (só o dono)', 'locacao');
  insert into public.papel_permissoes (papel, permissao) values
    ('dono', 'locacao.vender'), ('gerente', 'locacao.vender'), ('vendedor', 'locacao.vender'),
    ('dono', 'locacao.gerir'), ('gerente', 'locacao.gerir'),
    ('dono', 'locacao.planos');
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Estoque: a saída e a volta da locação no livro, e o aparelho "locado"
-- -----------------------------------------------------------------------------
alter table public.itens_serializados drop constraint itens_serializados_situacao_check;
alter table public.itens_serializados add constraint itens_serializados_situacao_check
  check (situacao in ('disponivel', 'reservado', 'vendido', 'em_transito', 'em_assistencia', 'baixado', 'locado'));

alter table public.estoque_movimentos drop constraint estoque_movimentos_tipo_check;
alter table public.estoque_movimentos add constraint estoque_movimentos_tipo_check check (tipo in (
  'entrada_importacao', 'entrada_compra', 'ajuste_conciliacao', 'ajuste', 'perda',
  'venda', 'devolucao', 'transferencia_saida', 'transferencia_entrada', 'consumo_os', 'consumo_os_estorno',
  'locacao_saida', 'locacao_retorno'
));
alter table public.estoque_movimentos drop constraint movimento_sinal_do_tipo;
alter table public.estoque_movimentos add constraint movimento_sinal_do_tipo check (
  (tipo in ('entrada_importacao', 'entrada_compra', 'devolucao', 'transferencia_entrada', 'consumo_os_estorno', 'locacao_retorno') and quantidade > 0)
  or (tipo in ('venda', 'perda', 'transferencia_saida', 'consumo_os', 'locacao_saida') and quantidade < 0)
  or tipo in ('ajuste', 'ajuste_conciliacao')
);
alter table public.estoque_movimentos add constraint movimento_da_locacao_tem_referencia check (
  tipo not in ('locacao_saida', 'locacao_retorno') or (referencia_tipo = 'locacao' and referencia_id is not null)
);

-- O livro: a mesma função do R1 (20261112033713), com a volta da locação aceita em qualquer loja e a saída da locação
-- deixando o aparelho "locado".
create or replace function privado.validar_movimento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tipo text := privado.tipo_da_variante(new.variante_id);
  item public.itens_serializados;
begin
  if tipo in ('aparelho', 'chip') then
    if new.item_serializado_id is null then
      raise exception 'Aparelho e chip movimentam pelo IMEI/ICCID' using errcode = '23514';
    end if;
    -- Trava do item: duas entradas (ou saídas) simultâneas do mesmo aparelho esperam uma pela
    -- outra, e a segunda vê a posição já mudada pela primeira.
    select * into item from public.itens_serializados i where i.id = new.item_serializado_id for update;
    if not found or item.variante_id <> new.variante_id or item.organizacao_id <> new.organizacao_id then
      raise exception 'O item não é desta variação' using errcode = '23514';
    end if;
    if new.quantidade = 1 then
      if item.em_estoque then
        raise exception 'Este IMEI/ICCID já está no estoque: a entrada não conta duas vezes' using errcode = 'OR005';
      end if;
      if item.unidade_id <> new.unidade_id and new.tipo not in ('transferencia_entrada', 'devolucao', 'locacao_retorno')
         -- R1 (REV-NOV-004): a reentrada de uma identidade cuja última saída foi o estorno do recebimento pode
         -- corrigir a loja (o gatilho roda antes de gravar: o último lançamento visível ainda é o estorno).
         and not (new.referencia_tipo is not distinct from 'reentrada' and new.tipo in ('entrada_compra', 'entrada_importacao')
                  and privado.item_saiu_por_estorno_de_entrada(item.id)) then
        raise exception 'O item não está nesta loja' using errcode = '23514';
      end if;
      update public.itens_serializados
      set em_estoque = true, unidade_id = new.unidade_id, situacao = 'disponivel'
      where id = item.id;
    else
      if not item.em_estoque or item.unidade_id <> new.unidade_id then
        raise exception 'Este IMEI/ICCID não está no estoque desta loja' using errcode = 'OR005';
      end if;
      -- Item reservado só sai pela venda ou pela transferência que consumiu a reserva (nunca com
      -- reserva ativa). Transferência: ADR-007 (#60).
      if item.situacao = 'reservado' and (new.tipo not in ('venda', 'transferencia_saida') or exists (
           select 1 from public.estoque_reservas r
           where r.item_serializado_id = item.id and r.situacao = 'ativa')) then
        raise exception 'Este IMEI/ICCID está reservado: encerre a reserva antes' using errcode = 'OR002';
      end if;
      update public.itens_serializados
      set em_estoque = false,
          situacao = case new.tipo when 'venda' then 'vendido' when 'transferencia_saida' then 'em_transito'
                                   when 'locacao_saida' then 'locado' else 'baixado' end
      where id = item.id;
    end if;
  elsif tipo = 'acessorio' then
    if new.item_serializado_id is not null then
      raise exception 'Acessório movimenta por quantidade' using errcode = '23514';
    end if;
  else
    raise exception 'Este tipo de item não tem estoque' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Tabelas
-- -----------------------------------------------------------------------------
create table public.locacao_planos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  nome text not null check (length(trim(nome)) between 3 and 60 and nome !~ '[<>]'),
  variante_id uuid not null,
  valor_mensal_centavos bigint not null check (valor_mensal_centavos between 1000 and 2000000),
  prazo_meses int not null check (prazo_meses between 3 and 36),
  caucao_centavos bigint not null default 0 check (caucao_centavos between 0 and 2000000),
  multa_bp int not null default 200 check (multa_bp between 0 and 200),
  juros_mes_bp int not null default 100 check (juros_mes_bp between 0 and 100),
  versao_contrato text not null check (length(trim(versao_contrato)) between 2 and 40 and versao_contrato ~ '^[A-Za-z0-9._ -]+$'),
  ativo boolean not null default true,
  criado_por uuid not null references public.perfis_usuario (id),
  atualizado_por uuid not null references public.perfis_usuario (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  foreign key (variante_id, organizacao_id) references public.variantes (id, organizacao_id)
);
comment on table public.locacao_planos is
  'LOC-a: os planos de locação de aparelho (modelo, mensalidade, prazo, caução, multa e juros do atraso, versão do contrato). Acesso só pelas funções da locação (RLS ligado, sem política).';
create unique index locacao_planos_nome on public.locacao_planos (organizacao_id, lower(nome));
create index locacao_planos_organizacao on public.locacao_planos (organizacao_id);
create index locacao_planos_variante on public.locacao_planos (variante_id, organizacao_id);
create index locacao_planos_criado_por on public.locacao_planos (criado_por);
create index locacao_planos_atualizado_por on public.locacao_planos (atualizado_por);
create trigger locacao_planos_auditar after insert or update on public.locacao_planos
  for each row execute function privado.auditar_mudanca();
alter table public.locacao_planos enable row level security;
revoke all on public.locacao_planos from public, anon, authenticated;

create table public.locacao_contratos (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid not null,
  cliente_id uuid not null,
  plano_id uuid not null references public.locacao_planos (id),
  variante_id uuid not null,
  item_serializado_id uuid not null,
  valor_mensal_centavos bigint not null check (valor_mensal_centavos between 1000 and 2000000),
  prazo_meses int not null check (prazo_meses between 3 and 36),
  caucao_centavos bigint not null check (caucao_centavos between 0 and 2000000),
  multa_bp int not null check (multa_bp between 0 and 200),
  juros_mes_bp int not null check (juros_mes_bp between 0 and 100),
  versao_contrato text not null,
  dia_vencimento int not null check (dia_vencimento between 1 and 28),
  situacao text not null default 'proposta' check (situacao in ('proposta', 'ativo', 'encerrado', 'cancelado')),
  chave text not null check (length(trim(chave)) between 1 and 120),
  criado_por uuid not null references public.perfis_usuario (id),
  criado_em timestamptz not null default now(),
  assinatura_referencia text check (assinatura_referencia is null or (length(trim(assinatura_referencia)) between 3 and 200 and assinatura_referencia !~ '[<>]')),
  inicio date,
  entregue_por uuid references public.perfis_usuario (id),
  entregue_em timestamptz,
  movimento_saida_id bigint references public.estoque_movimentos (id),
  devolvido_na_unidade_id uuid references public.unidades (id),
  devolvido_por uuid references public.perfis_usuario (id),
  devolvido_em timestamptz,
  condicao_devolucao text check (condicao_devolucao is null or condicao_devolucao in ('seminovo', 'avariado')),
  movimento_retorno_id bigint references public.estoque_movimentos (id),
  cancelado_por uuid references public.perfis_usuario (id),
  cancelado_em timestamptz,
  motivo text check (motivo is null or length(trim(motivo)) between 3 and 300),
  atualizado_em timestamptz not null default now(),
  unique (organizacao_id, chave),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  foreign key (variante_id, organizacao_id) references public.variantes (id, organizacao_id),
  foreign key (cliente_id, organizacao_id) references public.clientes (id, organizacao_id),
  foreign key (item_serializado_id, organizacao_id) references public.itens_serializados (id, organizacao_id),
  constraint locacao_contrato_entregue check (
    (situacao in ('ativo', 'encerrado')) = (entregue_em is not null)
    and (entregue_em is null) = (entregue_por is null) and (entregue_em is null) = (inicio is null)
    and (entregue_em is null) = (movimento_saida_id is null) and (entregue_em is null) = (assinatura_referencia is null)),
  constraint locacao_contrato_devolvido check (
    (situacao = 'encerrado') = (devolvido_em is not null)
    and (devolvido_em is null) = (devolvido_por is null) and (devolvido_em is null) = (movimento_retorno_id is null)
    and (devolvido_em is null) = (condicao_devolucao is null) and (devolvido_em is null) = (devolvido_na_unidade_id is null)),
  constraint locacao_contrato_cancelado check (
    (situacao = 'cancelado') = (cancelado_em is not null) and (cancelado_em is null) = (cancelado_por is null)),
  constraint locacao_contrato_motivo check (situacao not in ('encerrado', 'cancelado') or motivo is not null)
);
comment on table public.locacao_contratos is
  'LOC-a: os contratos de locação de aparelho (a proposta, a entrega com o contrato assinado e a saída do estoque, a devolução e o cancelamento). O aparelho continua da Ora. Acesso só pelas funções da locação (RLS ligado, sem política).';
-- Um aparelho tem no máximo um contrato em andamento.
create unique index locacao_contratos_item_em_andamento on public.locacao_contratos (item_serializado_id) where situacao in ('proposta', 'ativo');
create index locacao_contratos_item on public.locacao_contratos (item_serializado_id, organizacao_id);
create index locacao_contratos_da_loja on public.locacao_contratos (unidade_id, organizacao_id, situacao);
create index locacao_contratos_cliente on public.locacao_contratos (cliente_id, organizacao_id);
create index locacao_contratos_plano on public.locacao_contratos (plano_id);
create index locacao_contratos_variante on public.locacao_contratos (variante_id, organizacao_id);
create index locacao_contratos_criado_por on public.locacao_contratos (criado_por);
create index locacao_contratos_entregue_por on public.locacao_contratos (entregue_por) where entregue_por is not null;
create index locacao_contratos_saida on public.locacao_contratos (movimento_saida_id) where movimento_saida_id is not null;
create index locacao_contratos_devolvido_na on public.locacao_contratos (devolvido_na_unidade_id) where devolvido_na_unidade_id is not null;
create index locacao_contratos_devolvido_por on public.locacao_contratos (devolvido_por) where devolvido_por is not null;
create index locacao_contratos_retorno on public.locacao_contratos (movimento_retorno_id) where movimento_retorno_id is not null;
create index locacao_contratos_cancelado_por on public.locacao_contratos (cancelado_por) where cancelado_por is not null;
create trigger locacao_contratos_auditar after insert or update on public.locacao_contratos
  for each row execute function privado.auditar_mudanca();
alter table public.locacao_contratos enable row level security;
revoke all on public.locacao_contratos from public, anon, authenticated;
revoke all on sequence public.locacao_contratos_numero_seq from public, anon, authenticated;

create table public.locacao_parcelas (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  contrato_id uuid not null references public.locacao_contratos (id),
  tipo text not null check (tipo in ('caucao', 'mensalidade')),
  numero int not null check (numero between 0 and 36),
  vencimento date not null,
  valor_centavos bigint not null check (valor_centavos between 1 and 2000000),
  situacao text not null default 'aberta' check (situacao in ('aberta', 'paga', 'cancelada')),
  pago_em date,
  valor_pago_centavos bigint check (valor_pago_centavos is null or valor_pago_centavos between 1 and 4000000),
  meio text check (meio is null or meio in ('pix', 'picpay', 'dinheiro', 'cartao', 'asaas', 'outro')),
  referencia text check (referencia is null or (length(trim(referencia)) between 3 and 120 and referencia !~ '[<>]')),
  baixa_por uuid references public.perfis_usuario (id),
  baixa_em timestamptz,
  id_no_provedor text unique check (id_no_provedor is null or id_no_provedor ~ '^[A-Za-z0-9_-]{1,80}$'),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (contrato_id, tipo, numero),
  constraint locacao_parcela_numero check ((tipo = 'caucao') = (numero = 0)),
  constraint locacao_parcela_baixa check (
    (situacao = 'paga') = (pago_em is not null) and (pago_em is null) = (valor_pago_centavos is null)
    and (pago_em is null) = (meio is null) and (pago_em is null) = (referencia is null)
    and (pago_em is null) = (baixa_por is null) and (pago_em is null) = (baixa_em is null))
);
comment on table public.locacao_parcelas is
  'LOC-a: a caução e as mensalidades de cada contrato de locação, com a baixa (meio, referência, quem e quando). Acesso só pelas funções da locação (RLS ligado, sem política).';
create index locacao_parcelas_organizacao on public.locacao_parcelas (organizacao_id);
create index locacao_parcelas_abertas on public.locacao_parcelas (organizacao_id, vencimento) where situacao = 'aberta';
create index locacao_parcelas_baixa_por on public.locacao_parcelas (baixa_por) where baixa_por is not null;
create trigger locacao_parcelas_auditar after insert or update on public.locacao_parcelas
  for each row execute function privado.auditar_mudanca();
alter table public.locacao_parcelas enable row level security;
revoke all on public.locacao_parcelas from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Apoio
-- -----------------------------------------------------------------------------
-- O dia de hoje em São Paulo (o vencimento e o atraso contam pelo dia da loja).
create or replace function privado.locacao_hoje()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'America/Sao_Paulo')::date; $$;
revoke all on function privado.locacao_hoje() from public, anon, authenticated;

-- O vencimento da parcela n: a 1ª no dia da entrega; da 2ª em diante, no dia escolhido, a 2ª pelo menos 20 dias depois da
-- entrega e cada uma das seguintes um mês depois da anterior (o dia vai até 28, então todo mês tem o dia).
create or replace function privado.locacao_vencimento(p_inicio date, p_dia int, p_n int)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v date;
begin
  if p_n <= 1 then
    return p_inicio;
  end if;
  v := make_date(extract(year from p_inicio)::int, extract(month from p_inicio)::int, p_dia);
  while v < p_inicio + 20 loop
    v := (v + interval '1 month')::date;
  end loop;
  return (v + make_interval(months => p_n - 2))::date;
end;
$$;
revoke all on function privado.locacao_vencimento(date, int, int) from public, anon, authenticated;

-- O valor da parcela em atraso, só informativo: a multa uma vez e os juros simples por dia (o mês com 30 dias).
create or replace function privado.locacao_valor_atualizado(p_valor bigint, p_multa_bp int, p_juros_mes_bp int, p_dias int)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case when p_dias <= 0 then p_valor
    else p_valor + round(p_valor * p_multa_bp / 10000.0)::bigint + round(p_valor * p_juros_mes_bp / 10000.0 * p_dias / 30.0)::bigint end;
$$;
revoke all on function privado.locacao_valor_atualizado(bigint, int, int, int) from public, anon, authenticated;

-- O contrato da loja do turno, travado, para quem tem a permissão nela. Sem isso: P0002 (não é seu).
create or replace function privado.locacao_contrato_da_loja(p_contrato uuid, p_permissao text)
returns public.locacao_contratos
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.locacao_contratos;
begin
  select c.* into v_c from public.locacao_contratos c where c.id = p_contrato for update;
  if not found or (select auth.uid()) is null or v_c.unidade_id is distinct from (select public.unidade_atual())
     or not coalesce((select public.tem_permissao(p_permissao, v_c.unidade_id)), false) then
    raise exception 'Contrato não encontrado' using errcode = 'P0002';
  end if;
  return v_c;
end;
$$;
revoke all on function privado.locacao_contrato_da_loja(uuid, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Planos (o dono)
-- -----------------------------------------------------------------------------
-- p_plano nulo cria; com o id, altera (os contratos já feitos guardam os valores da proposta). p_dados: nome, variante_id,
-- valor_mensal_centavos, prazo_meses, caucao_centavos, multa_bp, juros_mes_bp, versao_contrato e ativo.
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
  if exists (select 1 from public.locacao_planos p where p.organizacao_id = v_organizacao and lower(p.nome) = lower(v_nome)
             and p.id is distinct from p_plano) then
    raise exception 'Já existe um plano com este nome' using errcode = '23505';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  if p_plano is null then
    insert into public.locacao_planos (organizacao_id, nome, variante_id, valor_mensal_centavos, prazo_meses, caucao_centavos,
      multa_bp, juros_mes_bp, versao_contrato, ativo, criado_por, atualizado_por)
    values (v_organizacao, v_nome, v_variante, v_valor, v_prazo, v_caucao, v_multa, v_juros, v_versao, v_ativo, v_usuario, v_usuario)
    returning id into v_id;
  else
    update public.locacao_planos p
    set nome = v_nome, variante_id = v_variante, valor_mensal_centavos = v_valor, prazo_meses = v_prazo, caucao_centavos = v_caucao,
        multa_bp = v_multa, juros_mes_bp = v_juros, versao_contrato = v_versao, ativo = v_ativo,
        atualizado_por = v_usuario, atualizado_em = now()
    where p.id = p_plano
    returning p.id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.locacao_plano_salvar(uuid, jsonb, text) from public, anon;
grant execute on function public.locacao_plano_salvar(uuid, jsonb, text) to authenticated;

-- Os planos da rede, para quem faz a proposta na loja do turno (ou cadastra os planos).
create or replace function public.locacao_planos(p_somente_ativos boolean default true)
returns table (id uuid, nome text, variante_id uuid, variante_nome text, valor_mensal_centavos bigint, prazo_meses int,
  caucao_centavos bigint, multa_bp int, juros_mes_bp int, versao_contrato text, ativo boolean)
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
         p.juros_mes_bp, p.versao_contrato, p.ativo
  from public.locacao_planos p
  join public.unidades u on u.id = v_unidade and u.organizacao_id = p.organizacao_id
  join public.variantes va on va.id = p.variante_id
  where p.ativo or not coalesce(p_somente_ativos, true)
  order by p.nome;
end;
$$;
revoke all on function public.locacao_planos(boolean) from public, anon;
grant execute on function public.locacao_planos(boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Contrato: proposta, entrega, cancelamento e devolução
-- -----------------------------------------------------------------------------
-- A proposta na loja do turno: um cliente ativo da rede, um plano ativo e um aparelho do modelo do plano, livre no estoque
-- da loja. O aparelho não fica reservado: a entrega confere de novo. A mesma chave devolve a mesma proposta.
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
  select p.* into v_plano from public.locacao_planos p where p.id = p_plano and p.organizacao_id = v_organizacao;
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
    valor_mensal_centavos, prazo_meses, caucao_centavos, multa_bp, juros_mes_bp, versao_contrato, dia_vencimento, chave, criado_por)
  values (v_organizacao, v_unidade, p_cliente, p_plano, v_plano.variante_id, p_item, v_plano.valor_mensal_centavos,
    v_plano.prazo_meses, v_plano.caucao_centavos, v_plano.multa_bp, v_plano.juros_mes_bp, v_plano.versao_contrato,
    p_dia_vencimento, p_chave, v_usuario)
  returning * into v_novo;
  return jsonb_build_object('id', v_novo.id, 'numero', v_novo.numero, 'situacao', v_novo.situacao);
end;
$$;
revoke all on function public.locacao_contrato_criar(uuid, uuid, uuid, int, text) from public, anon;
grant execute on function public.locacao_contrato_criar(uuid, uuid, uuid, int, text) to authenticated;

-- A entrega: o comprovante do contrato assinado pelo cliente (o id do documento assinado), a saída do aparelho pelo livro,
-- as parcelas e a baixa da caução e da 1ª mensalidade, pagas na hora (p_pagamento: meio e referência). Repetir a entrega do
-- contrato já ativo devolve o mesmo.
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
  n int;
begin
  v_c := privado.locacao_contrato_da_loja(p_contrato, 'locacao.vender');
  if v_c.situacao = 'ativo' then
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
  perform set_config('ora.motivo', 'Entrega do aparelho alugado (LOC-a)', true);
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
revoke all on function public.locacao_contrato_entregar(uuid, text, jsonb) from public, anon;
grant execute on function public.locacao_contrato_entregar(uuid, text, jsonb) to authenticated;

-- Cancelar a proposta (antes da entrega): quem fez a proposta ou a gerência da loja, com o motivo.
create or replace function public.locacao_contrato_cancelar(p_contrato uuid, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_c public.locacao_contratos;
  v_motivo text;
begin
  select c.* into v_c from public.locacao_contratos c where c.id = p_contrato for update;
  if not found or v_usuario is null or v_c.unidade_id is distinct from (select public.unidade_atual())
     or not ((v_c.criado_por = v_usuario and coalesce((select public.tem_permissao('locacao.vender', v_c.unidade_id)), false))
             or coalesce((select public.tem_permissao('locacao.gerir', v_c.unidade_id)), false)) then
    raise exception 'Contrato não encontrado' using errcode = 'P0002';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if v_c.situacao = 'cancelado' then
    return v_c.situacao;
  end if;
  if v_c.situacao <> 'proposta' then
    raise exception 'Só a proposta se cancela; o contrato entregue termina pela devolução' using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  update public.locacao_contratos c
  set situacao = 'cancelado', cancelado_por = v_usuario, cancelado_em = now(), motivo = v_motivo, atualizado_em = now()
  where c.id = v_c.id;
  return 'cancelado';
end;
$$;
revoke all on function public.locacao_contrato_cancelar(uuid, text) from public, anon;
grant execute on function public.locacao_contrato_cancelar(uuid, text) to authenticated;

-- A devolução, na loja do turno (qualquer loja da rede onde a pessoa gere a locação; a do contrato ou outra): o aparelho
-- volta pelo livro com a condição conferida, as mensalidades em aberto que ainda não venceram são canceladas e as vencidas
-- continuam a receber. O contrato termina.
create or replace function public.locacao_contrato_devolver(p_contrato uuid, p_condicao text, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_c public.locacao_contratos;
  v_motivo text;
  v_movimento bigint;
  v_hoje date := privado.locacao_hoje();
  v_canceladas int;
  v_em_aberto bigint;
begin
  select c.* into v_c from public.locacao_contratos c where c.id = p_contrato for update;
  if not found or v_usuario is null or v_unidade is null
     or not exists (select 1 from public.unidades u where u.id = v_unidade and u.organizacao_id = v_c.organizacao_id and u.tipo = 'loja_fisica')
     or not coalesce((select public.tem_permissao('locacao.gerir', v_unidade)), false) then
    raise exception 'Contrato não encontrado' using errcode = 'P0002';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if p_condicao is null or p_condicao not in ('seminovo', 'avariado') then
    raise exception 'Informe a condição do aparelho devolvido (seminovo ou avariado)' using errcode = '22023';
  end if;
  if v_c.situacao = 'encerrado' then
    return jsonb_build_object('id', v_c.id, 'situacao', v_c.situacao, 'repetida', true);
  end if;
  if v_c.situacao <> 'ativo' then
    raise exception 'Só o contrato entregue recebe a devolução (%)', v_c.situacao using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  v_movimento := privado.lancar_movimento(v_unidade, v_c.variante_id, 1, 'locacao_retorno', v_c.item_serializado_id,
    'Devolução da locação: contrato nº ' || v_c.numero, 'locacao', v_c.id::text, 'locacao:retorno:' || v_c.id, v_usuario);
  update public.itens_serializados i set condicao = p_condicao where i.id = v_c.item_serializado_id;
  update public.locacao_parcelas p set situacao = 'cancelada', atualizado_em = now()
  where p.contrato_id = v_c.id and p.situacao = 'aberta' and p.vencimento > v_hoje;
  get diagnostics v_canceladas = row_count;
  select coalesce(sum(p.valor_centavos), 0) into v_em_aberto from public.locacao_parcelas p
  where p.contrato_id = v_c.id and p.situacao = 'aberta';
  update public.locacao_contratos c
  set situacao = 'encerrado', devolvido_na_unidade_id = v_unidade, devolvido_por = v_usuario, devolvido_em = now(),
      condicao_devolucao = p_condicao, movimento_retorno_id = v_movimento, motivo = v_motivo, atualizado_em = now()
  where c.id = v_c.id;
  return jsonb_build_object('id', v_c.id, 'situacao', 'encerrado', 'parcelas_canceladas', v_canceladas,
    'em_aberto_centavos', v_em_aberto);
end;
$$;
revoke all on function public.locacao_contrato_devolver(uuid, text, text) from public, anon;
grant execute on function public.locacao_contrato_devolver(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Parcelas: a baixa manual e o desfazer (a gerência da loja do contrato)
-- -----------------------------------------------------------------------------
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
  v_referencia text := btrim(coalesce(p_referencia, ''));
begin
  select p.* into v_p from public.locacao_parcelas p where p.id = p_parcela for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  v_c := privado.locacao_contrato_da_loja(v_p.contrato_id, 'locacao.gerir');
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
  perform set_config('ora.motivo', 'Baixa da parcela da locação (LOC-a)', true);
  update public.locacao_parcelas p
  set situacao = 'paga', pago_em = p_pago_em, valor_pago_centavos = p_valor_centavos, meio = p_meio, referencia = v_referencia,
      baixa_por = v_usuario, baixa_em = now(), atualizado_em = now()
  where p.id = v_p.id;
  return 'paga';
end;
$$;
revoke all on function public.locacao_parcela_baixar(uuid, text, text, bigint, date) from public, anon;
grant execute on function public.locacao_parcela_baixar(uuid, text, text, bigint, date) to authenticated;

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
begin
  select p.* into v_p from public.locacao_parcelas p where p.id = p_parcela for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  perform privado.locacao_contrato_da_loja(v_p.contrato_id, 'locacao.gerir');
  v_motivo := privado.exigir_motivo(p_motivo);
  if v_p.situacao = 'aberta' then
    return 'aberta';
  end if;
  if v_p.situacao <> 'paga' or v_p.id_no_provedor is not null then
    raise exception 'Esta baixa não se desfaz por aqui' using errcode = 'OR092';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  update public.locacao_parcelas p
  set situacao = 'aberta', pago_em = null, valor_pago_centavos = null, meio = null, referencia = null, baixa_por = null,
      baixa_em = null, atualizado_em = now()
  where p.id = v_p.id;
  return 'aberta';
end;
$$;
revoke all on function public.locacao_parcela_desfazer(uuid, text) from public, anon;
grant execute on function public.locacao_parcela_desfazer(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Leitura
-- -----------------------------------------------------------------------------
-- Os contratos da loja do turno (p_situacao nulo: todos), com a próxima parcela e o atraso.
create or replace function public.locacao_contratos(p_situacao text default null)
returns table (id uuid, numero bigint, situacao text, cliente_id uuid, cliente_nome text, variante_nome text, imei text,
  valor_mensal_centavos bigint, inicio date, proximo_vencimento date, parcelas_em_atraso int, em_atraso_centavos bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_hoje date := privado.locacao_hoje();
begin
  if (select auth.uid()) is null or v_unidade is null
     or not (coalesce((select public.tem_permissao('locacao.vender', v_unidade)), false)
             or coalesce((select public.tem_permissao('locacao.gerir', v_unidade)), false)) then
    raise exception 'Sem permissão para ver as locações desta loja' using errcode = '42501';
  end if;
  return query
  select c.id, c.numero, c.situacao, c.cliente_id, cl.nome, va.nome, i.imei, c.valor_mensal_centavos, c.inicio,
    (select min(p.vencimento) from public.locacao_parcelas p where p.contrato_id = c.id and p.situacao = 'aberta' and p.vencimento >= v_hoje),
    (select count(*)::int from public.locacao_parcelas p where p.contrato_id = c.id and p.situacao = 'aberta' and p.vencimento < v_hoje),
    (select coalesce(sum(p.valor_centavos), 0)::bigint from public.locacao_parcelas p where p.contrato_id = c.id and p.situacao = 'aberta' and p.vencimento < v_hoje)
  from public.locacao_contratos c
  join public.clientes cl on cl.id = c.cliente_id
  join public.variantes va on va.id = c.variante_id
  join public.itens_serializados i on i.id = c.item_serializado_id
  where c.unidade_id = v_unidade and (p_situacao is null or c.situacao = p_situacao)
  order by c.numero desc
  limit 500;
end;
$$;
revoke all on function public.locacao_contratos(text) from public, anon;
grant execute on function public.locacao_contratos(text) to authenticated;

-- O contrato com as parcelas: os dias de atraso e o valor com a multa e os juros (informativo).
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
    'condicao_devolucao', v_c.condicao_devolucao, 'motivo', v_c.motivo, 'parcelas', v_parcelas);
end;
$$;
revoke all on function public.locacao_contrato(uuid) from public, anon;
grant execute on function public.locacao_contrato(uuid) to authenticated;

-- A carteira a receber por loja: o vencido por faixa de atraso, o que vence nos próximos 30 dias e depois, e o recebido no
-- mês. p_unidade nula: as lojas onde a pessoa gere a locação (o dono, a rede; a gerência, a loja do turno).
create or replace function public.locacao_carteira(p_unidade uuid default null)
returns table (unidade_id uuid, unidade_nome text, grupo text, quantidade int, valor_centavos bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hoje date := privado.locacao_hoje();
  v_organizacao uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_lojas uuid[];
begin
  if (select auth.uid()) is null or v_organizacao is null then
    raise exception 'Sem permissão para ver a carteira da locação' using errcode = '42501';
  end if;
  select array_agg(u.id) into v_lojas from public.unidades u
  where u.organizacao_id = v_organizacao and (p_unidade is null or u.id = p_unidade)
    and coalesce((select public.tem_permissao('locacao.gerir', u.id)), false);
  if v_lojas is null then
    raise exception 'Sem permissão para ver a carteira da locação' using errcode = '42501';
  end if;
  return query
  with parcelas as (
    select c.unidade_id, p.*,
      case
        when p.situacao = 'paga' then case when date_trunc('month', p.pago_em) = date_trunc('month', v_hoje) then 'recebido_no_mes' end
        when p.situacao <> 'aberta' then null
        when p.vencimento >= v_hoje then case when p.vencimento <= v_hoje + 30 then 'a_vencer_30_dias' else 'a_vencer_depois' end
        when v_hoje - p.vencimento <= 5 then 'vencido_ate_5_dias'
        when v_hoje - p.vencimento <= 15 then 'vencido_6_a_15_dias'
        when v_hoje - p.vencimento <= 30 then 'vencido_16_a_30_dias'
        else 'vencido_mais_de_30_dias'
      end as grupo
    from public.locacao_parcelas p join public.locacao_contratos c on c.id = p.contrato_id
    where c.unidade_id = any (v_lojas)
  )
  select x.unidade_id, u.nome, x.grupo, count(*)::int,
    sum(case when x.grupo = 'recebido_no_mes' then x.valor_pago_centavos else x.valor_centavos end)::bigint
  from parcelas x join public.unidades u on u.id = x.unidade_id
  where x.grupo is not null
  group by x.unidade_id, u.nome, x.grupo
  order by u.nome, x.grupo;
end;
$$;
revoke all on function public.locacao_carteira(uuid) from public, anon;
grant execute on function public.locacao_carteira(uuid) to authenticated;
