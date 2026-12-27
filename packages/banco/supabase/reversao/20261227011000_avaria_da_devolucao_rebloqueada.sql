-- Reverte 20261227011000. Recusa (55000) se já há vínculo gravado: a reversão apagaria a prova de origem das avarias
-- em quarentena (decida antes). Vazia, volta os textos vigentes antes dela (avariado_para_defeitos de 20261218101628;
-- rebloquear_avaria e liberar_reserva de 20261218102949) e tira a relação. Rodar numa transação só.
do $chk$
begin
  lock table privado.avarias_da_devolucao in access exclusive mode;
  if exists (select 1 from privado.avarias_da_devolucao) then
    raise exception 'Há avaria de devolução vinculada: a reversão apagaria a prova de origem. Decida antes.' using errcode = '55000';
  end if;
end;
$chk$;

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

drop table privado.avarias_da_devolucao;
