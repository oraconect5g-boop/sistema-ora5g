do $$
begin
  if exists (select 1 from privado.notas_destinatarios d join public.notas_pedidos p on p.id = d.pedido_id
             where d.complemento_atomico and p.situacao not in ('emitida', 'cancelada')) then
    raise exception 'Reconcilie os pedidos B2 pendentes antes de reverter a migração';
  end if;
end;
$$;

drop function public.nota_no_nome_completar(uuid, uuid, jsonb, text);
drop trigger nota_b2_exigir_dono on public.notas_pedidos;
drop function privado.nota_b2_exigir_dono();
alter table privado.notas_destinatarios drop column complemento_atomico;
