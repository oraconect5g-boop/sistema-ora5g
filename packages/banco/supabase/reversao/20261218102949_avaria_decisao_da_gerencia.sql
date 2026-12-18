do $$
begin
  if exists (select 1 from privado.avarias_encaminhadas) then
    raise exception 'Há decisões de avaria. Preserve o histórico antes de reverter.';
  end if;
end;
$$;

drop trigger rebloquear_avaria on public.transferencias;
drop function privado.rebloquear_avaria();
drop function public.avaria_encaminhar(uuid, text);
create or replace function privado.proteger_avaria() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Avaria bloqueada na loja até decisão da gerência' using errcode = '42501';
end;
$$;
drop table privado.avarias_encaminhadas;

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
