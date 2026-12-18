-- Reversão da locação de aparelhos, fase 1 (LOC-a). Só vale antes do uso: com contrato, aparelho "locado" ou lançamento
-- da locação no livro, a reversão para (o aparelho alugado não pode sumir do estoque nem voltar como livre sem a devolução).
-- Apaga as funções, as tabelas e as permissões locacao.*; o livro volta à versão do R1 (20261112033713) e os tipos e a
-- situação do estoque voltam aos do lote das peças da OS (20261114202444). A auditoria fica (só inserção).
do $$
begin
  if exists (select 1 from public.locacao_contratos)
     or exists (select 1 from public.estoque_movimentos m where m.tipo in ('locacao_saida', 'locacao_retorno'))
     or exists (select 1 from public.itens_serializados i where i.situacao = 'locado') then
    raise exception 'A locação já tem contratos ou lançamentos: a reversão não apaga contrato nem aparelho alugado' using errcode = '55000';
  end if;
end;
$$;
drop function public.locacao_carteira(uuid);
drop function public.locacao_contrato(uuid);
drop function public.locacao_contratos(text);
drop function public.locacao_parcela_desfazer(uuid, text);
drop function public.locacao_parcela_baixar(uuid, text, text, bigint, date);
drop function public.locacao_contrato_devolver(uuid, text, text);
drop function public.locacao_contrato_cancelar(uuid, text);
drop function public.locacao_contrato_entregar(uuid, text, jsonb);
drop function public.locacao_contrato_criar(uuid, uuid, uuid, int, text);
drop function public.locacao_planos(boolean);
drop function public.locacao_plano_salvar(uuid, jsonb, text);
drop function privado.locacao_contrato_da_loja(uuid, text);
drop function privado.locacao_valor_atualizado(bigint, int, int, int);
drop function privado.locacao_vencimento(date, int, int);
drop function privado.locacao_hoje();
drop table public.locacao_parcelas;
drop table public.locacao_contratos;
drop table public.locacao_planos;

alter table public.estoque_movimentos drop constraint movimento_da_locacao_tem_referencia;
alter table public.estoque_movimentos drop constraint movimento_sinal_do_tipo;
alter table public.estoque_movimentos add constraint movimento_sinal_do_tipo check (
  (tipo in ('entrada_importacao', 'entrada_compra', 'devolucao', 'transferencia_entrada', 'consumo_os_estorno') and quantidade > 0)
  or (tipo in ('venda', 'perda', 'transferencia_saida', 'consumo_os') and quantidade < 0)
  or tipo in ('ajuste', 'ajuste_conciliacao')
);
alter table public.estoque_movimentos drop constraint estoque_movimentos_tipo_check;
alter table public.estoque_movimentos add constraint estoque_movimentos_tipo_check check (tipo in (
  'entrada_importacao', 'entrada_compra', 'ajuste_conciliacao', 'ajuste', 'perda',
  'venda', 'devolucao', 'transferencia_saida', 'transferencia_entrada', 'consumo_os', 'consumo_os_estorno'
));
alter table public.itens_serializados drop constraint itens_serializados_situacao_check;
alter table public.itens_serializados add constraint itens_serializados_situacao_check
  check (situacao in ('disponivel', 'reservado', 'vendido', 'em_transito', 'em_assistencia', 'baixado'));

-- O livro na versão do R1 (20261112033713, seção 5), igual letra por letra.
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
      if item.unidade_id <> new.unidade_id and new.tipo not in ('transferencia_entrada', 'devolucao')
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
          situacao = case new.tipo when 'venda' then 'vendido' when 'transferencia_saida' then 'em_transito' else 'baixado' end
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

do $$
begin
  perform set_config('ora.motivo', 'Reversão da locação de aparelhos, fase 1 (LOC-a)', true);
  delete from public.papel_permissoes where permissao in ('locacao.vender', 'locacao.gerir', 'locacao.planos');
  delete from public.permissoes where codigo in ('locacao.vender', 'locacao.gerir', 'locacao.planos');
end;
$$;
