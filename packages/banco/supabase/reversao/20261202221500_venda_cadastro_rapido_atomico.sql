-- Reverter primeiro o código web que usa esta RPC. Os cadastros e vínculos confirmados ficam.
drop function public.venda_cadastrar_cliente(uuid, jsonb, text);
