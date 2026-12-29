# J11 B1 — canal informativo, fechado por padrão

Mantém o contrato/proposta, a decisão humana A1 e a entrega existentes. Não cria lead, coleta, documento, identidade, assinatura, aprovação, cobrança, MDM ou envio. A ciência do aviso é apenas ciência de finalidade informativa, jamais uma base legal presumida ou autorização para coletar documentos.

- Duplo gate: `ORA_LOCACAO_SOLICITACAO=1` e a configuração privada do banco, inicialmente falsa, sem RPC de habilitação. Não habilitar no ambiente ativo antes de revisão e autorização. `ORA_LOCACAO_SOLICITACAO_TTL` é validade técnica do link, não retenção: default 15 minutos; faixa 5–30 minutos. Cookie protegido, não estende o prazo do banco.
- Dono/gerente com alçada exata vigente, autenticação recente, proposta e loja do turno/etag. Reemissão revoga a anterior; cancelamento/proposta alterada ou perda da alçada invalida acesso. A revogação explícita funciona também com emissão desligada.
- Rota pública isolada `/solicitacao-locacao`, fragmento removido antes da primeira POST; GET apenas consulta capacidade, sem gravação. POST exige origem/host local, ciência versionada, token de 256 bits de uso único, hash do token e da sessão apenas. Não há identidade de cliente na resposta ou na URL. Sem rastreamento, arquivos, scripts externos ou nomes.
- As RPCs de capacidade anônimas retornam somente booleano, não dados do contrato (nem IDs). Tabelas privadas sem grant e RLS ligado.
- A revisão B2 precisa definir finalidade específica, minimização, categorias de documentos, responsáveis e permissões de acesso, política LGPD/retention e descarte, armazenamento privado e quarentena/antimalware. Não aproveitar esse link como permissão de upload ou prova de identidade. C: minuta permanece fictícia, assinatura e conferência de entrega não são simuladas.
- Reversão local só quando não houver histórico e gate estiver desligado; não apagar evidências. Não publicar junto ao candidato anterior nem alterar registro de migrações aplicado.
