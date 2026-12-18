drop trigger encomenda_conferir_venda on public.vendas;
drop function privado.encomenda_conferir_venda();
drop trigger encomenda_entrada on public.estoque_saldos;
drop trigger encomenda_reposicao on public.estoque_saldos;
drop function privado.encomenda_reposicao();
drop function privado.encomenda_aviso(privado.encomendas,public.estoque_reservas);
drop function public.encomenda_atender(uuid);
alter table privado.encomendas drop column venda_id;
