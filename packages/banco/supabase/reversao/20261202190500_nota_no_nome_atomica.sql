do $$
begin
  if exists (select 1 from public.notas_pedidos p
             where p.complemento_atomico and p.situacao not in ('emitida', 'cancelada')) then
    raise exception 'Reconcilie os pedidos B2 pendentes antes de reverter a migração';
  end if;
end;
$$;

drop function public.nota_no_nome_completar(uuid, uuid, jsonb, text);
drop trigger nota_b2_exigir_dono on public.notas_pedidos;
drop function privado.nota_b2_exigir_dono();
alter table public.notas_pedidos drop column complemento_atomico;
