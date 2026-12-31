-- J10 / ORA-CONNECT-010: reserva atômica somente dos pares autorizados. A fila normal não muda.
create function public.connect_worker_reservar_recargas_exatas(
  p_organizacao uuid, p_ids uuid[], p_uuids text[])
returns table (operacao_id uuid, uuid_externo text)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  n int := cardinality(p_ids);
  travadas int;
  instante timestamptz;
begin
  if p_organizacao is null or n is null or n not between 1 and 50
     or cardinality(p_uuids) is distinct from n
     or array_ndims(p_ids) is distinct from 1 or array_ndims(p_uuids) is distinct from 1
     or (select count(distinct x) from unnest(p_ids) x) <> n
     or (select count(distinct lower(x)) from unnest(p_uuids) x) <> n
     or exists(select 1 from unnest(p_uuids) x where x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Lote de reconsulta inválido' using errcode='22023';
  end if;

  -- Não pular um lock e não trocar por outro alvo. A ordem independe da ordem da prévia.
  perform o.id from public.connect_operacoes o
    where o.organizacao_id=p_organizacao and o.id=any(p_ids)
    order by o.id for update nowait;
  get diagnostics travadas = row_count;
  instante := clock_timestamp();
  if travadas <> n or exists (
    select 1 from unnest(p_ids,p_uuids) as alvo(id,uuid)
    join public.connect_operacoes o on o.id=alvo.id
    where o.organizacao_id is distinct from p_organizacao or o.tipo <> 'recarga'
      or o.situacao <> 'aguardando_operadora' or o.uuid_externo is distinct from alvo.uuid
      or o.proxima_consulta_em is null or o.proxima_consulta_em > instante
  ) or exists (
    -- O índice histórico é textual. Não consultar UUID que já identifica OUTRA operação da rede,
    -- inclusive com caixa diferente; isto não trava terceiros nem normaliza o índice legado.
    select 1 from public.connect_operacoes o
    join unnest(p_uuids) alvo(uuid) on lower(o.uuid_externo)=lower(alvo.uuid)
    where o.organizacao_id=p_organizacao and not (o.id=any(p_ids))
  ) then
    raise exception 'Lote de reconsulta divergente' using errcode='22023';
  end if;

  -- Somente após a validação de TODOS os pares sob trava.
  update public.connect_operacoes o set proxima_consulta_em=instante+interval '5 minutes'
    where o.organizacao_id=p_organizacao and o.id=any(p_ids);
  return query select alvo.id,alvo.uuid from unnest(p_ids,p_uuids) with ordinality as alvo(id,uuid,ordem)
    order by alvo.ordem;
end;
$$;
revoke all on function public.connect_worker_reservar_recargas_exatas(uuid,uuid[],text[]) from public, anon, authenticated;
grant execute on function public.connect_worker_reservar_recargas_exatas(uuid,uuid[],text[]) to service_role;
