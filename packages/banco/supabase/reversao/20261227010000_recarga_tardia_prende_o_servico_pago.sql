-- Tira a trava do serviço pago já recarregado (20261227010000). Volta o comportamento anterior: o serviço da recarga
-- cancelada com confirmação tardia pode ser usado de novo. Nenhum dado é alterado.
drop trigger if exists connect_operacoes_servico_ja_recarregado on public.connect_operacoes;
drop function if exists privado.connect_servico_ja_recarregado();
