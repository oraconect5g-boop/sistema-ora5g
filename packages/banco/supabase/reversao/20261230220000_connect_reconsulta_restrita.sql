-- Reversão somente da RPC aditiva; não altera fatos nem prazos já reservados.
drop function public.connect_worker_reservar_recargas_exatas(uuid,uuid[],text[]);
