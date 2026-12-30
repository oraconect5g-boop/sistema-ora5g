# J06 — escopo e vínculo dos documentos fiscais

Base f0cc97a717d3fb81780a24d9f22572635f1fe0db. Correção local, sem emissão, nota, documento ou cliente real, WhatsApp ou provedor.

- Migração/reversão 20261230080700: política de INSERT no bucket privado exige caminho canônico da organização, unidade ativa do turno e pedido emitido com chave, e permissão nota.aprovar. SELECT exige vínculo em notas_documentos com pedido acessível pela RLS, inclusive documento substituído/histórico, nunca objeto órfão. Sem novos grants, sem alteração de identidade, papéis, emissão ou retenção.
- A RPC existente trava contexto/unidade na mesma transação antes de conferir a nota e vincular. Caminho único, MIME explícito válido e tamanho inteiro 1..5MiB vindos do Storage; replay não altera o registro e não aceita hash, tipo, tamanho, escopo ou protocolo divergente (protocolo omitido não altera o vigente). O SHA-256 declarado não é atestação de autenticidade nem conferência criptográfica de bytes pelo banco. O servidor de aplicação continua validando a estrutura do XML e calculando o digest.
- Rota recusa papel/unidade divergentes antes de upload, evita caminho de outra nota e alocação de arquivo acima do limite. A troca de turno após upload recusa vínculo no banco; objeto sem vínculo fica inacessível ao usuário. Não excluir automaticamente: uma resposta de banco perdida pode ter confirmado o vínculo. Reconciliação de órfãos e retenção exigem rotina separada autorizada.
- Provas: rota simulada 7; fiscal/WhatsApp em PGlite, 46 cenários distintos (14 notas e 32 em seis arquivos), PostgreSQL17 2 mutação/troca de turno; ACL focal 3. Tipos e lint banco/plataforma. A reversão restaura políticas/função anteriores preservando registros; não deve ser usada para liberar upload sem controle.
- Não comprova Storage hospedado, contrato ou retorno de Base ERP (NF-e55), Asaas (NFS-e), ou WhatsApp. PDF com prefixo válido não prova DAV/DANFE/destinatário. Antes de liberar envio, propor conferência do Dono vinculada ao documento vigente (ID/digest/pedido/cliente), invalidar após substituição e exigir prova no worker, com auditoria; autorização separada. Nenhum provedor/flag ativado.


## 20261230082000 — chave esperada e tela do turno

O upload valida o XML/PDF conforme a chave lida pelo servidor. A RPC nova recebe essa chave e a compara após a trava do contexto e da nota, antes de qualquer vínculo/replay; correção concorrente da chave e vínculo XML não podem atravessar um ao outro. Snapshot nullable da chave no vínculo novo, sem backfill: comprova qual chave estava registrada, não a autenticidade do arquivo. Acesso ao snapshot pela mesma RLS da nota. Um PDF antigo sem snapshot, ou cuja chave foi corrigida, não é considerado replay comprovado; sua leitura autorizada permanece.

Compatibilidade: durante a janela banco primeiro → app novo, o cliente antigo **não guarda um documento novo**; a RPC antiga só permite replay comprovado, sem efeitos novos. Não autorizar nova publicação sem aceitar esta janela (avisar a operação) e verificar schema/cache, SHA servido, tela nova e teste isolado. Reabrir tela atualizada. Reversão SQL vazia restaura RPC e schema anteriores; com snapshot persistido recusa 55000 (não descartar prova). REIN segue oficial. Nenhum anexo real foi feito. A tela de venda de outra loja autorizada preserva leitura histórica e pede seleção da unidade em vez de oferecer o botão de guardar.

Provas isoladas: 52 cenários banco, incluindo PG17 4 (dois sentidos turno e chave); 19 interface/rota/regras e 4 ACL, total 75; tipos/lint. A prova de identidade exata do DANFE para WhatsApp e a real homologação do Storage/provedor permanecem pendentes.


## 20261230084000 — PDF da chave vigente antes do envio

A fila da nota conserva identidade do destinatário e consentimento existentes; agora exige também documento vigente, da organização/unidade/pedido/venda corretos e snapshot igual à chave atual. Documento sem snapshot ou de chave anterior permanece legível por quem tem acesso, identificado como histórico, sem botão de envio. Snapshot não autentica o DANFE; homologação e conferência de conteúdo continuam pendentes.

- Enfileirar trava a venda antes da nota; reivindicar trava a nota primeiro e o envio em seguida (SKIP LOCKED). Corrigir chave com envio em andamento ou desconhecido é recusado até resultado/conferência; não presume que mensagem não saiu. Correção anterior ao claim: o worker pula a nota travada e, depois, marca apenas a fila ainda não expedida como falhou, com motivo e zero nova tentativa. Não altera outros fluxos WhatsApp. Finalização, aviso e resolução existentes travam só envio e evento, sem voltar à nota.
- Reversão 082000 agora trava a tabela antes da conferência de fatos, na mesma transação. PG17 provou que vínculo não confirmado segura a reversão, que depois recusa 55000 com snapshot intacto. Reversão 084000 restaura os três corpos literais anteriores; não desfaz estados; só reverter com rotina pausada, sem liberar operação insegura.
- Provas focais 83 (58 banco incluindo 7 PG17, 21 UI/regras e 4 ACL), com precedência de identidade preservada e caso legado exigindo PDF novo. Nenhuma emissão, consulta a Storage/Meta real, ativação de worker ou publicação. Não liberar envio apenas com essa prova.
