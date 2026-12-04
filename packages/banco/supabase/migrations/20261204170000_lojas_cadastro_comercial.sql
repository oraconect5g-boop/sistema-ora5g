-- ORG-ELEG (04/12, etapa 2 do roteiro do proprietário): a tela Lojas passa a ler a liberação para vender pela MESMA
-- regra do banco (privado.unidade_com_cadastro_comercial, a do gatilho OR038), sem repetir a regra no app e sem
-- mostrar o documento comercial, que é privado. Só quem gere as lojas da organização lê (a trava da lojas_da_rede).
-- Só leitura: nenhuma tabela, dado, permissão de tabela ou regra de venda muda.
-- Reversão: drop function public.lojas_cadastro_comercial(); (a tela volta a deduzir só pelo CNPJ próprio).
create function public.lojas_cadastro_comercial()
returns table (id uuid, cnpj_proprio boolean, documento_comercial boolean, referencia_comercial_id uuid, cadastro_comercial boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id,
    u.cnpj is not null,
    exists (select 1 from privado.referencias_comerciais rc where rc.unidade_id = u.id and rc.organizacao_id = u.organizacao_id),
    u.unidade_referencia_comercial_id,
    privado.unidade_com_cadastro_comercial(u)
  from public.unidades u
  where privado.gere_lojas_da_organizacao(u.organizacao_id)
  order by u.id;
$$;
comment on function public.lojas_cadastro_comercial() is
  'ORG-ELEG: para cada loja de quem gere a rede, se tem CNPJ próprio, se tem documento comercial próprio, para qual loja aponta a referência comercial e se o banco a libera para vender (a regra do OR038). Nunca devolve o número do documento.';
revoke all on function public.lojas_cadastro_comercial() from public, anon;
grant execute on function public.lojas_cadastro_comercial() to authenticated;
