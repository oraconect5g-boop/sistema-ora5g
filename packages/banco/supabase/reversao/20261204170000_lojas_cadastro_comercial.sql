-- Reversão de 20261204170000_lojas_cadastro_comercial (ORG-ELEG): sai só a leitura da liberação para vender na tela Lojas.
-- Nenhum dado muda; a tela volta a deduzir pelo CNPJ próprio (o app trata a função ausente).
drop function public.lojas_cadastro_comercial();
