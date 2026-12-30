# J01 — seleção de loja do vendedor na sessão

Regra vigente: a alocação do vendedor é decidida pelo Dono; o vendedor não alterna unilateralmente a loja da sessão. Este recorte restringe a seleção existente (não muda o cadastro de vínculos, a escala física 12×36, o login ou as alçadas).

## Contrato
- Primeira escolha somente entre unidades que o controle de acesso existente libera. Uma escolha de unidade em que a pessoa atua exclusivamente como vendedor fixa o marcador derivado dessa sessão.
- Vínculos legítimos de gestão em outras unidades continuam selecionáveis, mas não apagam a escolha de vendedor. Ex.: vendedor em A e B, gestor em C: A→C é permitido; C→B é recusado enquanto o vínculo vendedor A estiver vigente.
- Vínculos históricos continuam preservados. Se a alocação A deixar de vigorar (por exemplo, Dono usa o fluxo existente de mover vendedor), a próxima seleção ainda precisa ser autorizada pelos vínculos atuais. Se outras alocações permanecerem ativas, esse recorte não modela uma designação única adicional.
- O servidor serializa escolhas concorrentes e registra a recusa sem mudar unidade/horário do contexto. O seletor desabilita opções incompatíveis para vendedor puro; contas mistas são decididas no banco. Nenhuma nova permissão.
- Nova sessão pode iniciar sua própria escolha. Não é ponto eletrônico, alocação global entre dispositivos, nem garantia de 12×36. Sem backfill: sessão legada com unidade atual comprovadamente seller-only inicializa o marcador na próxima escolha; seleção anterior a uma ida à gestão que não esteja representada não é inferida.

## Evidência local
PGlite: acesso (38), mover vendedor (18), regressões de acesso/equipe/molde/PDV/metas/resultados (94, incluindo cenário VEL-a atualizado para recusa preservando a venda), auditoria Connect (14). PostgreSQL 17 descartável: sessão/molde/PDV concorrência (5), incluindo duas primeiras escolhas simultâneas e espera observada. Renderização/ação/auditoria plataforma (14). Nenhum dado real, credencial, fornecedor, DDL ativo ou aceite hospedado.

## Publicação e reversão
Migração/reversão pareadas 20261230085000. A reversão verifica a definição exata da função e exige ausência de marcador preenchido (SQLSTATE 55000 após uso), preservando auditoria e contexto. Após uso, preferir correção evolutiva revisada, não apagar marcações. Publicação depende de revisão, CI, conferência da migração no banco alvo e autorização. Aceite operacional por perfil/loja permanece separado.
