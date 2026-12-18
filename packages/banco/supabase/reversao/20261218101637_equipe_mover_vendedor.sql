-- Reversão de 20261215140000_equipe_mover_vendedor (T5e, ORA-ORG-002): saem as duas funções e a permissão
-- equipe.mover_vendedor (do dono e do gerente). Os vínculos já mudados de loja ficam como estão: reverter não desfaz a
-- mudança (a loja nova continua aberta e a velha, encerrada). A auditoria fica (só inserção). Depois dela, mudar o vendedor
-- de loja volta a ser encerrar e dar a loja nova, do dono e do administrador.
drop function public.equipe_mover_vendedor(uuid, uuid, text);
drop function public.equipe_vendedores_da_loja(uuid);

do $$
begin
  perform set_config('ora.motivo', 'Reversão: mudar a loja do vendedor (T5e, ORA-ORG-002)', true);
  delete from public.papel_permissoes where permissao = 'equipe.mover_vendedor';
  delete from public.permissoes where codigo = 'equipe.mover_vendedor';
end;
$$;
