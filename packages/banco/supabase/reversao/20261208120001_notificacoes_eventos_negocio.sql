-- Reversão de 20261208120001_notificacoes_eventos_negocio.sql
drop trigger if exists os_eventos_aviso on public.os_eventos;
drop trigger if exists loja_pedidos_aviso on public.loja_pedidos;
drop function if exists privado.aviso_da_os();
drop function if exists privado.aviso_do_pedido_site();
alter table privado.avisos drop constraint avisos_tipo_check;
alter table privado.avisos add constraint avisos_tipo_check
  check (tipo in ('desconto', 'nota', 'saida_caixa', 'teste'));
