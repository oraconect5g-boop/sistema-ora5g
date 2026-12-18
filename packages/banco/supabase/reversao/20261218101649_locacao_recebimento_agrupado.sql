do $$
begin
  if exists(select 1 from privado.locacao_recebimentos where origem='agrupado') then
    raise exception 'Há recebimentos agrupados; reversão exige plano de dados';
  end if;
end;
$$;
drop function public.locacao_recebimento_agrupado(uuid,text,text,bigint,date,uuid[]);
alter table privado.locacao_recebimentos drop constraint locacao_recebimentos_origem_check;
alter table privado.locacao_recebimentos add constraint locacao_recebimentos_origem_check
  check (origem in ('entrega','parcela'));
