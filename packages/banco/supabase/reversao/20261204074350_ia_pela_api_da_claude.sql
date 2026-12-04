-- Reversão da IA pela API da Claude (ADR-031). Apaga as funções, as tabelas (os pedidos, as chamadas, a base e os
-- rascunhos vão junto: os textos já eram mascarados e o custo fica na fatura da Anthropic) e as permissões ia.*. A
-- auditoria fica (só inserção). A chave da Anthropic, se colada na central, continua no cofre da central (ADR-026).
drop function public.ia_worker_limpar(uuid);
drop function public.ia_worker_concluir(uuid, text, jsonb, text);
drop function public.ia_worker_registrar(uuid, jsonb);
drop function public.ia_worker_reservar(uuid, bigint);
drop function public.ia_worker_pegar(uuid, int);
drop function public.ia_aprovar_rascunho(uuid, int);
drop function public.ia_pedido(uuid);
drop function public.ia_pedir_avaliacao(text);
drop function public.ia_pedir_analise(text, jsonb, text);
drop function public.ia_pedir_sugestao(text, text);
drop function public.ia_base_salvar(text, jsonb);
drop function public.ia_ajustar(int, int, jsonb);
drop function public.ia_orcamento_aviso();
drop function public.ia_painel();
drop function privado.ia_exigir_pronta(uuid, text);
drop function privado.ia_consumo(uuid);
drop function privado.ia_funcoes_padrao();
drop function privado.ia_mascarar(text);
drop table privado.ia_rascunhos;
-- As tabelas só de inserção recusam o truncate e o delete: o drop as leva com os gatilhos.
drop table privado.ia_chamadas;
drop table privado.ia_pedidos;
drop table privado.ia_base_versoes;
drop table privado.ia_ajustes;
do $$
begin
  perform set_config('ora.motivo', 'Reversão da IA pela API da Claude (ADR-031)', true);
  delete from public.papel_permissoes where permissao in ('ia.sugerir', 'ia.base', 'ia.analisar', 'ia.gerir');
  delete from public.permissoes where codigo in ('ia.sugerir', 'ia.base', 'ia.analisar', 'ia.gerir');
end;
$$;
