-- Reversão de 20261204075007_devolucao_do_site (a devolução da venda pelo site pelo direito de arrependimento, ADR-032):
-- saem o gatilho do estorno feito, as funções, a fila do estorno pela Asaas, as unidades e as desistências; o reembolso da
-- devolução volta a recusar o meio link_pagamento. Só sem desistência registrada: a volta apagaria o protocolo, a
-- conferência e o reembolso dela, e o reembolso pelo site gravado na venda não caberia na regra de antes (exporte e confira
-- antes, com o sim do Dono). Executar em transação única para manter a trava até a remoção das tabelas.
lock table public.loja_devolucoes in access exclusive mode;
do $$
begin
  if exists (select 1 from public.loja_devolucoes) then
    raise exception 'Há desistências pelo site registradas. A reversão apagaria o protocolo, a conferência e o reembolso delas' using errcode = '55000';
  end if;
end;
$$;

drop trigger vendas_sem_desistencia_do_site on public.vendas;
drop function privado.venda_sem_desistencia_do_site();
drop trigger loja_pagamentos_devolucao_do_site on public.loja_pagamentos;
drop function privado.devolucao_do_site_estornada();

drop function public.loja_arrependimento_consultar(uuid, text, text);
drop function public.loja_arrependimento_pedir(uuid, text, text);
drop function public.loja_devolucoes_da_loja();
drop function public.loja_devolucao_conferir(uuid, uuid, text, text);
drop function public.loja_devolucao_recusar(uuid, text);
drop function public.loja_devolucao_aprovar(uuid);
drop function public.loja_devolucao_estorno_de_novo(uuid, text);
drop function public.devolucao_estornos_a_enviar(int);
drop function public.devolucao_estorno_enviando(uuid);
drop function public.devolucao_estorno_resultado(uuid, text, text);
drop function public.devolucao_estornos_a_conferir(int);
drop function public.devolucao_estorno_conferido(uuid, jsonb);
drop function privado.devolucao_do_site_para_a_loja(uuid, text);
drop function privado.arrependimento_em_json(public.loja_pedidos, boolean);
drop function privado.arrependimento_do_pedido(public.loja_pedidos);
drop function privado.retirada_do_pedido(public.loja_pedidos);
drop function privado.pedido_do_visitante(uuid, text, text);
drop function privado.comprovante_do_estorno_do_site(public.loja_pagamentos);
drop function privado.devolucao_estorno_sem_resposta();
drop function privado.arrependimento_prazo_ate(timestamptz);

drop table privado.devolucao_estornos_asaas;
drop table public.loja_devolucao_unidades;
drop table public.loja_devolucoes;
drop function privado.devolucao_do_site_fixa();

-- O texto de 20261109134507_devolucao_e_troca: o reembolso da devolução não aceita o meio link_pagamento.
alter table public.venda_devolucao_reembolsos drop constraint venda_devolucao_reembolsos_meio_check;
alter table public.venda_devolucao_reembolsos add constraint venda_devolucao_reembolsos_meio_check
  check (privado.meio_valido(meio) and not privado.meio_financeira(meio) and meio <> 'link_pagamento');
