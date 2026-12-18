-- Reversão de 20261215100000_nota_aprovar_so_o_dono (ORA-FISC-002): o gerente volta a ter nota.aprovar (a aprovação e a
-- fila de notas da loja), como na fundação (20261107140352). Nenhum pedido muda. A auditoria grava a volta com o motivo.
do $$
begin
  perform set_config('ora.motivo', 'Reversão de ORA-FISC-002: o gerente volta a aprovar nota', true);
  insert into public.papel_permissoes (papel, permissao) values ('gerente', 'nota.aprovar') on conflict do nothing;
end;
$$;
