-- Decisão explícita e rastreável. Sem ação a reserva não vence.
create table privado.avarias_encaminhadas (
  reserva_id uuid primary key references public.estoque_reservas(id),
  transferencia_id uuid unique references public.transferencias(id),
  decidido_por uuid not null references public.perfis_usuario(id),
  motivo text not null check (length(trim(motivo)) between 3 and 450),
  decidido_em timestamptz not null default now()
);
create index avarias_por_responsavel on privado.avarias_encaminhadas(decidido_por);
comment on table privado.avarias_encaminhadas is 'Acesso só pela função avaria_encaminhar e pelos gatilhos de custódia.';
alter table privado.avarias_encaminhadas enable row level security;
revoke all on privado.avarias_encaminhadas from public, anon, authenticated;

create or replace function privado.proteger_avaria() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.situacao = 'liberada' and exists (
    select 1 from privado.avarias_encaminhadas a where a.reserva_id = old.id
      and a.transferencia_id is null and a.decidido_por = (select auth.uid())
  ) then
    return new;
  end if;
  raise exception 'Avaria bloqueada na loja até decisão da gerência' using errcode = '42501';
end;
$$;

create function public.avaria_encaminhar(p_reserva uuid, p_motivo text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  loja uuid := (select public.unidade_atual());
  usuario uuid := (select auth.uid());
  r public.estoque_reservas;
  anterior privado.avarias_encaminhadas;
  destinos uuid[];
  pedido uuid;
  motivo_limpo text := nullif(trim(p_motivo), '');
begin
  if usuario is null or loja is null
    or not coalesce(public.tem_permissao('venda.cancelar', loja), false)
    or not coalesce(public.tem_permissao('estoque.transferir', loja), false) then
    raise exception 'Somente a gerência da loja pode encaminhar avarias' using errcode = '42501';
  end if;
  if motivo_limpo is null or length(motivo_limpo) not between 3 and 450 then
    raise exception 'Informe o motivo do encaminhamento' using errcode = '22023';
  end if;
  select * into r from public.estoque_reservas x
  where x.id = p_reserva and x.unidade_id = loja and x.origem = 'avaria';
  if not found then
    raise exception 'Avaria não encontrada' using errcode = 'P0002';
  end if;
  if r.item_serializado_id is not null then
    perform 1 from public.itens_serializados where id = r.item_serializado_id for update;
  end if;
  select * into r from public.estoque_reservas where id = p_reserva for update;
  select * into anterior from privado.avarias_encaminhadas where reserva_id = p_reserva;
  if found then
    if anterior.decidido_por = usuario and anterior.motivo = motivo_limpo then
      return anterior.transferencia_id;
    end if;
    raise exception 'Decisão já registrada' using errcode = 'OR004';
  end if;
  select array_agg(u.id) into destinos from public.unidades u
  where u.organizacao_id = r.organizacao_id and u.tipo = 'excecao' and u.status = 'ativa';
  if coalesce(cardinality(destinos), 0) <> 1 then
    raise exception 'Confira o cadastro do local DEFEITOS' using errcode = 'OR080';
  end if;
  insert into privado.avarias_encaminhadas(reserva_id, decidido_por, motivo)
  values (r.id, usuario, motivo_limpo);
  if not privado.encerrar_reserva(r.id, 'liberada') then
    raise exception 'Avaria já tratada' using errcode = 'OR004';
  end if;
  pedido := public.transferencia_solicitar(loja, destinos[1], r.variante_id, r.quantidade,
    'Avaria conferida pela gerência: ' || motivo_limpo, 'avaria:' || gen_random_uuid());
  if r.item_serializado_id is not null then
    perform public.transferencia_separar(pedido, array[r.item_serializado_id]);
  end if;
  update privado.avarias_encaminhadas set transferencia_id = pedido where reserva_id = r.id;
  return pedido;
end;
$$;
revoke all on function public.avaria_encaminhar(uuid, text) from public, anon;
grant execute on function public.avaria_encaminhar(uuid, text) to authenticated;

-- O encerramento comum já liberou a reserva da transferência. Repor o bloqueio antes do commit.
create function privado.rebloquear_avaria() returns trigger
language plpgsql set search_path = '' as $$
declare
  r public.estoque_reservas;
begin
  select x.* into r from privado.avarias_encaminhadas a
  join public.estoque_reservas x on x.id = a.reserva_id where a.transferencia_id = new.id;
  if found then
    perform privado.bloquear_avaria(r.unidade_id, r.variante_id, r.item_serializado_id, r.quantidade,
      split_part(r.chave_idempotencia, ':', 2) || ':reaberta:' || new.id);
  end if;
  return new;
end;
$$;
revoke all on function privado.rebloquear_avaria() from public, anon, authenticated;
create trigger rebloquear_avaria after update of situacao on public.transferencias
  for each row when (new.situacao in ('cancelada','recusada') and old.situacao <> new.situacao)
  execute function privado.rebloquear_avaria();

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
  if r.origem = 'transferencia' and exists (
    select 1 from privado.avarias_encaminhadas a join public.transferencias t on t.id = a.transferencia_id
    where t.reserva_id = r.id or exists (
      select 1 from public.transferencia_itens i where i.transferencia_id = t.id and i.reserva_id = r.id)
  ) then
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
