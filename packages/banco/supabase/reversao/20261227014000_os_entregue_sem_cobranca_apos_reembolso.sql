-- Reverte 20261227014000: volta public.os_entregar de 20261114202336 (copiado literalmente). Nenhum dado muda.

create or replace function public.os_entregar(p_os uuid, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  v_numero bigint;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  if not coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao = 'entregue' then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.venda_id is null then
    raise exception 'Cobre o conserto no PDV antes de entregar' using errcode = '22023';
  end if;
  if os.local <> 'loja' then
    raise exception 'A ordem de serviço não está no ponto deste passo (está %)', replace(os.local, '_', ' ') using errcode = '22023';
  end if;
  select v.numero into v_numero from public.vendas v where v.id = os.venda_id;
  perform set_config('ora.motivo', coalesce(v_obs, 'Ordem de serviço entregue ao cliente'), true);
  update public.ordens_servico o set
    situacao = 'entregue', local = 'com_cliente', encerrada_em = now(),
    motivo_encerramento = 'Entregue ao cliente, cobrada na venda nº ' || v_numero, atualizada_em = now()
  where o.id = os.id;
  perform privado.os_evento(os, 'entregue_ao_cliente', 'loja', 'com_cliente', v_obs, false, v_unidade);
  return true;
end;
$$;
