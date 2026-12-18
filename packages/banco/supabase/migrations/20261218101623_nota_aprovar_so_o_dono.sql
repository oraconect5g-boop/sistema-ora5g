-- =============================================================================
-- ORA-FISC-002 (15/12/2026): só o dono aprova nota fiscal. É a regra do dono de 28/11/2026 (no CLAUDE.md: "o vendedor
-- solicita no caixa e só o dono confirma internamente"), que prevalece sobre o "gerente ou dono" do ADR-002 e da DEC-U42.
-- O gerente perde a permissão nota.aprovar ("Aprovar e emitir nota fiscal"), que a fundação (20261107140352) dava ao dono
-- e ao gerente.
--
-- A mesma permissão abre a fila de notas inteira, e por ora o gerente perde tudo junto (provisório: se o dono quiser que o
-- gerente acompanhe a fila, registre a emissão feita fora, mande o PDF ou cancele, nasce uma permissão separada da
-- aprovação): o menu e a tela Notas fiscais, "Dados para emitir", o destinatário, os documentos, o WhatsApp da nota,
-- cancelar e corrigir o pedido, o registro do cancelamento e da carta de correção, a conciliação das notas, a pendência,
-- as filas da Saúde da operação e o aviso no celular de nota pedida. O gerente continua pedindo nota (nota.solicitar),
-- como o vendedor.
--
-- Nenhuma função muda: todas já perguntam a permissão. Os pedidos que o gerente já aprovou ficam como estão. A mudança
-- vale na hora para quem está logado (o molde da sessão é lido a cada tela). A auditoria grava a remoção com o motivo.
-- Reversão: supabase/reversao/<mesmo nome>.sql (o gerente volta a ter a permissão).
-- =============================================================================

do $$
begin
  perform set_config('ora.motivo', 'Regra do dono de 28/11: só o dono aprova nota (ORA-FISC-002)', true);
  delete from public.papel_permissoes where papel = 'gerente' and permissao = 'nota.aprovar';
end;
$$;
