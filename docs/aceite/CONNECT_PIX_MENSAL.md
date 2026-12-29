# Ora Connect — Pix Automático mensal, etapa local

Decisão de 29/12: prazo indeterminado, sem fidelidade, valor mensal contratado e cancelamento da recorrência. A primeira cobrança e o consentimento bancário são independentes. Nunca disparar recarga Nogle automaticamente nesta etapa.

- O preço é a condição mensal vigente da loja ou, na ausência dela, o preço do serviço REC do catálogo. Sem novos preços, campanhas ou overrides. Não altera os anuais.
- A aba Recarga, após consultar a modalidade mensal, apresenta Pix Automático Asaas, o preço e o estado de disponibilidade. Sem `ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO=1` **e** conta homologada no banco, a ação de pedir fica indisponível; nenhuma cobrança. O pedido habilitado é apenas a solicitação para o cliente autorizar no banco, não o consentimento final.
- Migração `20261229140000_connect_pix_mensal.sql` cria estruturas privadas, vazias, sem DML comercial: conta por loja, vínculo cliente/conta, adesão, ciclos. A reserva é durável antes do POST, conferindo documento, conta autenticada, ambiente e loja. Resultado desconhecido não reenvia; confirmação financeira e autorização são estados diferentes. Estado terminal não volta por aviso atrasado. Cancelamento solicitado não é cancelamento confirmado. A reversão recusa apagar estruturas com histórico.
- O cliente Asaas usa o mesmo adaptador, mas a referência O+UUID é exclusiva do Connect, sem `finishDate`, frequência MONTHLY e valor inicial igual. A rodada/fila/adaptador de banco isolados podem ser ensaiados com mocks. **Não estão acoplados à rotina agendada normal nem ao consumidor de avisos de produção.**

## Gate restante (não ativar ainda)

1. Confirmar conta recebedora da loja, ambiente Sandbox, elegibilidade Pix Automático, credencial, vínculo correto do cliente e documentação/consentimento do pagador; não usar cadastro de crédito ou locação como atalho. O vínculo e a conta devem ser provisionados por fluxo administrativo aprovado; não gravar por SQL avulso no ativo.
2. Conectar o despacho autenticado de webhooks da mesma conta (`PIX_AUTOMATIC_RECURRING_AUTHORIZATION_*` e instruções/cobranças) à conferência Connect isolada. Só então ensaiar a rodada; não ativar flag ou conta antes dessa cobertura. Persistir resultado desconhecido, obter estado por GET autenticado, sem POST repetido. Homologar falha/rejeição/cancelamento e primeiro pagamento sem consentimento; manter recebimento em revisão, sem recarga automática. Validar periodicidade real inclusive vencimento no fim do mês.
3. Confirmar ausência de duplicidade (mesma adesão/linha, pagamento/ciclo, chaves repetidas, ordem de eventos), cancelamento pela autorização do provedor e tratamento de instruções já agendadas. Validar no Sandbox com dados sintéticos autorizados e evidências. Pagamento real, recarga/ativação Nogle, baixa e aceite operacional ficam separados.

Referências oficiais: https://docs.asaas.com/reference/criar-uma-autorizacao-pix-automatico ; https://docs.asaas.com/docs/pix-automatico ; https://docs.asaas.com/reference/cancelar-uma-autorizacao-pix-automatico .
