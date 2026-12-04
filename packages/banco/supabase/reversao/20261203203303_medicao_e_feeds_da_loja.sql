-- Reversão do lote INTEG-MG (a medição dos anúncios e os feeds da loja online). Só para banco sem dados reais: as
-- decisões dos visitantes e os eventos da medição somem com as tabelas.
drop function if exists public.medicao_resultado(text, jsonb);
drop function if exists public.medicao_a_enviar(text, int);
drop function if exists public.loja_feed_produtos(uuid);
drop function if exists public.loja_medicao_registrar(uuid, uuid, jsonb);
drop function if exists public.loja_medicao_consentir(uuid, uuid, boolean, text);
drop function if exists privado.medicao_apagar_identificadores();
drop function if exists privado.gtin_valido(text);
drop function if exists privado.loja_online_no_ar(uuid);
drop function if exists privado.medicao_consentida(uuid, uuid);
drop table if exists privado.loja_medicao_envios;
drop table if exists privado.loja_medicao_eventos;
drop table if exists privado.loja_medicao_consentimentos;
