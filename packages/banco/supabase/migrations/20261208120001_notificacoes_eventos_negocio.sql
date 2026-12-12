-- =============================================================================
-- OS-005 (lote OS-005, 12/12/2026): gatilhos de notificação no celular para eventos
-- de negócio. A infraestrutura de Web Push (PWA-b, ADR-014, privado.avisos) já existe
-- para descontos, notas e saídas de caixa. Aqui se amplia para:
--
--   * pedido_site    — pedido do site reservado (cliente retira na loja)
--   * os_pronta      — assistência/serviço concluído (pronto para retirada)
--   * orcamento_pronto — orçamento da OS respondido pelo cliente
--   * os_entregue    — aparelho entregue ao cliente pela loja
--
-- Novos tipos na constraint check de privado.avisos.tipo.
-- Gatilhos AFTER INSERT em os_eventos e loja_pedidos: cada evento de negócio
-- arma o aviso na mesma transação, idempotente (unique tipo + alvo_id).
-- O worker dos avisos (executar-avisos.ts) pega a fila e envia.
-- Nenhuma mudança em dado existente; os novos tipos convivem com os antigos.
-- Reversão: supabase/reversao/20261208120001_notificacoes_eventos_negocio.sql
-- =============================================================================

-- 1) Novos tipos na constraint
alter table privado.avisos drop constraint avisos_tipo_check;
alter table privado.avisos add constraint avisos_tipo_check
  check (tipo in ('desconto', 'nota', 'saida_caixa', 'teste', 'pedido_site', 'os_pronta', 'orcamento_pronto', 'os_entregue'));

-- 2) Gatilho: pedido do site reservado → aviso para a loja
create or replace function privado.aviso_do_pedido_site()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.situacao = 'reservado' then
    perform privado.enfileirar_aviso(
      new.organizacao_id, new.unidade_id, 'pedido_site', new.id, new.id,
      'venda.registrar',
      'Pedido do site reservado',
      format('%s: pedido nº %s reservado pelo site para retirada',
             (select u.nome from public.unidades u where u.id = new.unidade_id), new.numero),
      '/reservas-do-site'
    );
  end if;
  return null;
end;
$$;
revoke all on function privado.aviso_do_pedido_site() from public, anon, authenticated;
create trigger loja_pedidos_aviso after insert on public.loja_pedidos
  for each row execute function privado.aviso_do_pedido_site();

-- 3) Gatilho: evento da OS → aviso conforme o tipo
create or replace function privado.aviso_da_os()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tipo_aviso text;
  v_titulo text;
  v_corpo text;
  v_permissao text;
  v_caminho text;
  v_numero bigint;
begin
  if new.tipo in ('servico_concluido', 'orcamento', 'entregue_ao_cliente') then
    select o.numero, u.nome into v_numero, v_corpo
      from public.ordens_servico o join public.unidades u on u.id = o.unidade_id
      where o.id = new.os_id;
    if v_numero is null then return null; end if;

    if new.tipo = 'servico_concluido' then
      v_tipo_aviso := 'os_pronta';
      v_titulo := 'Assistência pronta para retirada';
      v_permissao := 'os.gerir';
      v_caminho := '/os';
    elsif new.tipo = 'orcamento' then
      v_tipo_aviso := 'orcamento_pronto';
      v_titulo := 'Orçamento respondido pelo cliente';
      v_permissao := 'os.gerir';
      v_caminho := '/os';
    elsif new.tipo = 'entregue_ao_cliente' then
      v_tipo_aviso := 'os_entregue';
      v_titulo := 'Aparelho entregue';
      v_permissao := 'os.entregar';
      v_caminho := '/os';
    end if;

    perform privado.enfileirar_aviso(
      (select organizacao_id from public.ordens_servico where id = new.os_id),
      (select unidade_id from public.ordens_servico where id = new.os_id),
      v_tipo_aviso, new.id, new.id, v_permissao,
      v_titulo,
      format('%s: OS nº %s — %s', v_corpo, v_numero, lower(v_titulo)),
      v_caminho
    );
  end if;
  return null;
end;
$$;
revoke all on function privado.aviso_da_os() from public, anon, authenticated;
create trigger os_eventos_aviso after insert on public.os_eventos
  for each row execute function privado.aviso_da_os();
