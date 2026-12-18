-- Apenas ensaio vazio. Não apagar o histórico de pedidos.
do $$ begin if exists(select 1 from privado.encomendas) then raise exception 'Preserve o histórico de encomendas'; end if; end $$;
drop function public.encomenda_registrar(uuid,text,uuid),public.encomendas_da_loja(integer),public.encomenda_encerrar(uuid);
drop table privado.encomendas;
