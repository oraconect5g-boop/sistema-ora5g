-- Reversão de 20261212120004_locais_e_consumo_estoque
drop function if exists public.consumir_estoque(uuid, uuid, int, text, uuid);
delete from public.papel_permissoes where permissao = 'estoque.consumir';
alter table public.produtos drop column if exists local_id;
drop table if exists public.locais;
