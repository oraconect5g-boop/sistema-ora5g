-- Reversão da central de integrações do Dono (INTEG-CENTRAL; ADR-026). Apaga do Vault os segredos que a central gravou
-- (o postgres apaga em vault.secrets; o valor colado pelo Dono não fica órfão no cofre), as funções, as tabelas e a
-- permissão integracoes.chaves. A auditoria fica (só inserção). Depois da reversão, os workers voltam a ler só o
-- ambiente deles (o leitor do cofre trata a função que não existe como "sem cofre").
delete from vault.secrets s where s.id in (select c.segredo_id from privado.integracoes_chaves c);
drop function public.integracoes_relatar(uuid, jsonb);
drop function public.integracoes_cofre_ler(uuid, text[]);
drop function public.integracoes_central();
drop function public.integracoes_gravar_chave(text, text);
drop function privado.integracoes_nome_valido(text);
drop table privado.integracoes_relatos;
drop table privado.integracoes_chaves;
do $$
begin
  perform set_config('ora.motivo', 'Reversão da central de integrações do Dono (ADR-026)', true);
  delete from public.papel_permissoes where permissao = 'integracoes.chaves';
  delete from public.permissoes where codigo = 'integracoes.chaves';
end;
$$;
