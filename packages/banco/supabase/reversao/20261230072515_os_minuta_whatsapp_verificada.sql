-- Remove apenas projeções aditivas; preserva trilha/auditoria, fatos e RPC antiga.
drop function public.os_minuta_whatsapp(uuid,text,uuid,uuid,text);
drop function public.os_cobranca_entrega(uuid);
drop function privado.os_fato_cobranca_entrega(public.ordens_servico);
