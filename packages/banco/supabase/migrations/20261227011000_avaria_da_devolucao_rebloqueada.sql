-- =============================================================================
-- J03/J04 / achado 1 da auditoria Codex de c6393a16 (27/12): a devolução no balcão (public.devolver_itens,
-- 20261218101628) abre a transferência do avariado para o DEFEITOS direto, sem privado.avarias_encaminhadas. Cancelada
-- ou recusada (só antes do envio, com o item ainda na loja), a transferência soltava a reserva, e o gatilho
-- rebloquear_avaria (20261218102949) só conhecia as encaminhadas: o avariado voltava ao disponível e podia ser vendido.
--
-- A chave da transferência NÃO prova a origem (quem pede uma transferência escolhe a chave). A prova é uma relação
-- privada escrita SÓ por privado.avariado_para_defeitos:
--   * privado.avarias_da_devolucao (transferencia_id PK, devolucao_item_id UNIQUE): sem acesso de anon/authenticated;
--   * privado.avariado_para_defeitos: o mesmo texto de 20261218101628 mais, depois de separar e antes de restaurar o
--     motivo, a conferência da transferência criada (rede, loja de origem, DEFEITOS exato, variante, IMEI/ICCID,
--     quantidade e quem pediu) contra a linha avariada da devolução, e o vínculo;
--   * privado.rebloquear_avaria: o mesmo ramo das encaminhadas, mais o ramo da devolução: cancelada ou recusada, repõe o
--     bloqueio de avaria (privado.bloquear_avaria) na loja de origem, uma vez (a situação só muda uma vez);
--   * public.liberar_reserva: a reserva da transferência vinculada também só sai pela decisão em Transferências.
-- Não muda a devolução, o reembolso, o livro nem a S4 (adiada).
-- LEGADO: as transferências de devolução avariada anteriores a esta migração NÃO são vinculadas (não se adivinha por
-- chave). Antes da liberação, conciliar à parte, só leitura, pelas provas imutáveis (movimento de devolução, auditoria,
-- chave, identidades, quantidade, motivo, solicitante e data); inconclusivo fica registrado, sem mexer em saldo.
-- Reversão: supabase/reversao/<mesmo nome>.sql (recusa com vínculo gravado; vazia, volta os três textos vigentes).
-- =============================================================================

create table privado.avarias_da_devolucao (
  transferencia_id uuid primary key references public.transferencias (id),
  devolucao_item_id bigint not null unique references public.venda_devolucao_itens (id),
  vinculado_em timestamptz not null default now()
);
alter table privado.avarias_da_devolucao enable row level security;
revoke all on privado.avarias_da_devolucao from public, anon, authenticated;
comment on table privado.avarias_da_devolucao is 'Escrita só por privado.avariado_para_defeitos; lida pelos gatilhos de custódia e por liberar_reserva.';

create or replace function privado.avariado_para_defeitos(p_devolucao public.venda_devolucoes, p_item public.venda_itens, p_quantidade int)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  motivo_antes text := current_setting('ora.motivo', true);
  defeitos uuid[];
  transferencia uuid;
  linha_devolvida bigint;
  criada public.transferencias;
begin
  select array_agg(u.id order by u.id) into defeitos from public.unidades u
  where u.organizacao_id = p_devolucao.organizacao_id and u.tipo = 'excecao' and u.status = 'ativa';
  if coalesce(cardinality(defeitos), 0) <> 1 then
    raise exception 'O item avariado vai para o DEFEITOS: a rede precisa de um só local DEFEITOS ativo (tem %). Acerte o cadastro em Gestão → Lojas antes de devolver como avariado',
      coalesce(cardinality(defeitos), 0) using errcode = 'OR080';
  end if;
  transferencia := public.transferencia_solicitar(p_devolucao.unidade_id, defeitos[1], p_item.variante_id, p_quantidade,
    left('Devolução nº ' || p_devolucao.numero || ', item avariado para o DEFEITOS: ' || p_devolucao.motivo, 500),
    'devolucao:' || p_devolucao.id || ':avariado:' || p_item.id);
  if p_item.item_serializado_id is not null then
    perform public.transferencia_separar(transferencia, array[p_item.item_serializado_id]);
  end if;
  -- 27/12: a proveniência gravada só aqui (privado.avarias_da_devolucao), depois de conferir a transferência criada.
  select di.id into linha_devolvida from public.venda_devolucao_itens di
  where di.devolucao_id = p_devolucao.id and di.venda_item_id = p_item.id and di.condicao = 'avariado' and di.quantidade = p_quantidade;
  select * into criada from public.transferencias t where t.id = transferencia;
  if linha_devolvida is null or criada.organizacao_id <> p_devolucao.organizacao_id or criada.origem_id <> p_devolucao.unidade_id
     or criada.destino_id <> defeitos[1] or criada.variante_id <> p_item.variante_id or criada.quantidade <> p_quantidade
     or criada.solicitado_por is distinct from (select auth.uid())
     or (select count(*) from public.transferencia_itens i where i.transferencia_id = transferencia)
        <> (case when p_item.item_serializado_id is null then 0 else 1 end)
     or (p_item.item_serializado_id is not null and not exists (
          select 1 from public.transferencia_itens i where i.transferencia_id = transferencia and i.item_serializado_id = p_item.item_serializado_id)) then
    raise exception 'A transferência do avariado não confere com a devolução' using errcode = '23514';
  end if;
  insert into privado.avarias_da_devolucao (transferencia_id, devolucao_item_id) values (transferencia, linha_devolvida);
  perform set_config('ora.motivo', coalesce(motivo_antes, ''), true);
  return transferencia;
end;
$$;

create or replace function privado.rebloquear_avaria() returns trigger
language plpgsql set search_path = '' as $$
declare
  r public.estoque_reservas;
begin
  select x.* into r from privado.avarias_encaminhadas a
  join public.estoque_reservas x on x.id = a.reserva_id where a.transferencia_id = new.id;
  if found then
    perform privado.bloquear_avaria(r.unidade_id, r.variante_id, r.item_serializado_id, r.quantidade,
      split_part(r.chave_idempotencia, ':', 2) || ':reaberta:' || new.id);
  elsif exists (select 1 from privado.avarias_da_devolucao d where d.transferencia_id = new.id) then
    -- 27/12: a transferência que a devolução avariada abriu (proveniência gravada por avariado_para_defeitos).
    perform privado.bloquear_avaria(new.origem_id, new.variante_id,
      (select i.item_serializado_id from public.transferencia_itens i where i.transferencia_id = new.id), new.quantidade,
      'devolucao-reaberta:' || new.id);
  end if;
  return new;
end;
$$;

create or replace function public.liberar_reserva(p_reserva uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  r public.estoque_reservas;
begin
  select * into r from public.estoque_reservas x where x.id = p_reserva;
  if not found or not (select public.tem_permissao('venda.registrar', r.unidade_id)) then
    raise exception 'Reserva não encontrada' using errcode = 'P0002';
  end if;
  if r.origem = 'transferencia' and (exists (
    select 1 from privado.avarias_encaminhadas a join public.transferencias t on t.id = a.transferencia_id
    where t.reserva_id = r.id or exists (
      select 1 from public.transferencia_itens i where i.transferencia_id = t.id and i.reserva_id = r.id)
  ) or exists (
    select 1 from privado.avarias_da_devolucao a join public.transferencias t on t.id = a.transferencia_id
    where t.reserva_id = r.id or exists (
      select 1 from public.transferencia_itens i where i.transferencia_id = t.id and i.reserva_id = r.id)
  )) then
    raise exception 'Resolva a avaria em Transferências' using errcode = '42501';
  end if;
  if r.criado_por is distinct from usuario and not (select public.tem_permissao('reserva.liberar_outros', r.unidade_id)) then
    raise exception 'Só quem reservou, ou a gerência da loja, libera esta reserva' using errcode = '42501';
  end if;
  if not privado.encerrar_reserva(r.id, 'liberada') then
    return false;
  end if;
  if r.criado_por is distinct from usuario then
    insert into public.auditoria (usuario_id, unidade_id, acao, alvo_tipo, alvo_id, antes, origem)
    values (usuario, r.unidade_id, 'estoque.reserva_de_outro_liberada', 'estoque_reservas', r.id::text,
            jsonb_build_object('criado_por', r.criado_por, 'variante_id', r.variante_id,
                               'item_serializado_id', r.item_serializado_id, 'quantidade', r.quantidade),
            'liberar_reserva');
  end if;
  return true;
end;
$$;
