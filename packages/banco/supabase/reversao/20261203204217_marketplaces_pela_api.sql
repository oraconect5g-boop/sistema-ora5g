-- Reversão de 20261203204217_marketplaces_pela_api.sql (lote MKTPL-b; ADR-028).
-- Só para banco sem dados reais dos marketplaces pela API: os pedidos que vieram só pela API (sem importação por
-- arquivo) saem com os itens; as reservas dos anúncios são liberadas (as unidades voltam para a loja) e apagadas; as
-- contas, a fila, os eventos e os anúncios saem; a impressão da fila sai de privado.segredos_de_rotina.

drop function public.marketplace_autorizacao_iniciar(text, text, text);
drop function public.marketplace_autorizacao_receber(text, text, text);
drop function public.marketplace_contas_painel();
drop function public.marketplace_anuncio_salvar(uuid, text, uuid, text, text, bigint, int);
drop function public.marketplace_anuncio_encerrar(uuid);
drop function public.marketplace_aviso_receber(text, text, jsonb);
drop function public.marketplace_worker_ligar_fila(text, text);
drop function public.marketplace_worker_autorizacoes(text);
drop function public.marketplace_worker_autorizacao_concluir(uuid, jsonb, text);
drop function public.marketplace_worker_contas(text);
drop function public.marketplace_worker_conta_atualizar(uuid, jsonb, text, boolean);
drop function public.marketplace_worker_avisos(text, int);
drop function public.marketplace_worker_aviso_concluir(uuid, text, text);
drop function public.marketplace_worker_pedido_gravar(uuid, jsonb);
drop function public.marketplace_worker_consulta_feita(uuid, timestamptz);
drop function public.marketplace_worker_anuncios(text, int);
drop function public.marketplace_worker_anuncio_resultado(uuid, jsonb);

-- As unidades reservadas pelos anúncios voltam para a loja; as reservas deles saem.
select privado.encerrar_reserva(r.id, 'liberada') from public.estoque_reservas r where r.origem = 'marketplace' and r.situacao = 'ativa';
drop table privado.marketplace_anuncio_reservas;
delete from public.estoque_reservas r where r.origem = 'marketplace';
alter table public.estoque_reservas drop constraint estoque_reservas_origem_check;
alter table public.estoque_reservas add constraint estoque_reservas_origem_check
  check (origem in ('pdv', 'online', 'transferencia'));

drop function privado.marketplace_reservar_unidades(uuid, int, uuid);
drop function privado.marketplace_soltar_unidades(uuid, int);
drop function privado.marketplace_unidades_no_anuncio(uuid);
drop function privado.marketplace_rede_do_dono();

-- Os pedidos que vieram só pela API saem; os do arquivo ficam, sem a conta.
delete from public.marketplace_pedido_itens i using public.marketplace_pedidos m where i.pedido_id = m.id and m.importacao_id is null;
delete from public.marketplace_pedidos m where m.importacao_id is null;
alter table public.marketplace_pedidos drop constraint marketplace_pedidos_origem;
drop index public.marketplace_pedidos_conta;
alter table public.marketplace_pedidos drop column conta_id;
alter table public.marketplace_pedidos alter column importacao_id set not null;

drop table privado.marketplace_anuncios;
drop table privado.marketplace_eventos;
drop table privado.marketplace_avisos;
drop table privado.marketplace_autorizacoes;
drop table privado.marketplace_contas;
delete from privado.segredos_de_rotina s where s.nome in ('marketplace_aviso_mercado_livre', 'marketplace_aviso_shopee', 'marketplace_aviso_tiktok_shop');
