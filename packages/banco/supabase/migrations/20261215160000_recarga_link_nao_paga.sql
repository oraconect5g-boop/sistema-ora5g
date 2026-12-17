-- =============================================================================
-- T4c (15/12/2026; ORA-CONNECT-003, perto do ORA-CONNECT-010 e do ORA-PAY-014): encerrar a recarga pelo Pix da Nogle (o
-- LINK) que o cliente não pagou. Até aqui, a recarga que a Nogle aceitou ficava em "aguardando_operadora" para sempre quando
-- o link não era pago: o worker reconsultava sem fim e a fila mostrava operações que não acabam (havia 6 assim em 07/12).
--
-- DECISÃO DO DONO (15/12/2026, respondida no chat; decidida, registrada em docs/PENDENCIAS_DO_PROPRIETARIO.md). O prazo de
-- validade do link da Nogle não está documentado, e nenhum prazo é inventado:
--   * nada encerra sozinho (nem o worker nem um prazo automático);
--   * só o dono encerra, à mão, pela permissão que na Ora Connect já é só dele: connect.gerir na rede (a mesma da
--     transferência de chips e do saldo da carteira). O connect_resolver não serve de régua: ele é do dono e dos gerentes
--     (connect.gerir na loja). O dono encerra também a recarga que ele mesmo registrou (as 6 paradas de 07/12 são assim);
--   * só a recarga pelo LINK que a Nogle aceitou ("aguardando_operadora") e sem o pagamento confirmado; o cancelamento antes
--     do envio (o vendedor que registrou ou a gerência, com o motivo) não muda;
--   * com o motivo obrigatório (o que o dono conferiu na Nogle, de 10 a 300 letras), na operação, no evento e na auditoria;
--   * a recarga fica "cancelada" e sai da reconsulta do worker (ele só consulta "aguardando_operadora" e
--     "resultado_desconhecido"; a resposta que chegar depois não muda a operação encerrada). O serviço pago no caixa, quando
--     havia, volta a valer para outra operação: pela regra de 02/12, só o dono autoriza a nova tentativa, depois da evidência
--     de que não houve débito, e o encerramento com o que ele conferiu na Nogle é essa autorização. Nada é refeito sozinho.
-- As recargas que já estão paradas no banco não são mexidas aqui: o dono usa o botão da tela quando quiser.
-- A intenção é explícita. Uma tela antiga de cancelamento pré-envio
-- nunca pode encerrar por engano uma recarga já enviada.
create or replace function public.connect_encerrar_recarga_nao_paga(p_operacao uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  op public.connect_operacoes;
begin
  if p_motivo is null or length(trim(p_motivo)) < 3 then
    raise exception 'Informe o motivo' using errcode = '22023';
  end if;
  op := privado.connect_operacao_travada(p_operacao);
  if op.situacao = 'cancelada' then
    return false;
  end if;
  -- T4c: a recarga pelo Pix da Nogle (LINK) que a Nogle aceitou e o cliente não pagou. Só o dono encerra, à mão, com o que
  -- conferiu na Nogle; nada encerra sozinho.
  if op.situacao = 'aguardando_operadora' and op.tipo = 'recarga' and op.metodo_pagamento = 'LINK' then
    if not coalesce(op.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir')), false) then
      raise exception 'Só o dono encerra a recarga pelo Pix da Nogle que não foi paga' using errcode = '42501';
    end if;
    if length(trim(p_motivo)) not between 10 and 300 then
      raise exception 'Escreva o que conferiu na Nogle (de 10 a 300 letras)' using errcode = '22023';
    end if;
    if op.pagamento_confirmado_em is not null then
      raise exception 'A Nogle já confirmou o pagamento desta recarga: ela não se encerra como não paga' using errcode = '22023';
    end if;
    update public.connect_operacoes o
    set situacao = 'cancelada', concluida_em = now(), resolvida_por = (select auth.uid()), motivo_resolucao = trim(p_motivo),
        proxima_consulta_em = null, atualizado_em = now()
    where o.id = op.id;
    insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, antes, depois, motivo, origem)
    values ((select auth.uid()), op.unidade_id, op.organizacao_id, 'connect_operacoes.link_nao_pago_encerrada', 'connect_operacoes',
            op.id::text, jsonb_build_object('numero', op.numero, 'situacao', op.situacao),
            jsonb_build_object('numero', op.numero, 'situacao', 'cancelada'), trim(p_motivo), 'aplicacao');
    perform privado.connect_evento(op, 'cancelada', op.situacao, 'cancelada', null, trim(p_motivo));
    return true;
  end if;
  raise exception 'Esta operação não aguarda o Pix de recarga' using errcode = '22023';
end;
$$;
revoke all on function public.connect_encerrar_recarga_nao_paga(uuid, text) from public, anon;
grant execute on function public.connect_encerrar_recarga_nao_paga(uuid, text) to authenticated;
