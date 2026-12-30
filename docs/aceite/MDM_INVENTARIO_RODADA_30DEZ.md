# MDM corporativo — rodada 30/12

Pacote Work: SHA-256 db2d63ba8d65afefaf622996670e61b99159fb592294ed823b675671b77927a9. Base 49ffc059 (árvore equivalente fd215b9d); importação local sobre f6af289d. Os cinco deltas originais foram aplicados na ordem, preservando autoria e metadados dos commits sem criar outra árvore ou alterar refs remotas:

| Work | Acumulada |
| --- | --- |
| d6c186f | ec370635 |
| 8a5e78b | 7476697f |
| ff640e2 | 0903bb1a |
| bec2380 | cbcdc166 |
| 4fb18d5 | b59a29e9 |

Correção da compatibilidade posterior: migração e reversão 20261230160100 não redefinem a RPC legada mdm_listar_ativos (limite original 500). Tela nova usa páginas de 50, sentinela 51 e cursor UUID na unidade atual; lote inválido, duplicado, excessivo ou cursor fora da unidade não vira frota vazia. Consulta paginada precisa existir antes de publicar a tela.

A migração 20261230160000 recusa CPF/IMEI com checksum válido (inclusive hífen), referência só de separadores e preserva código numérico legítimo, lock e escopo. Tela mascara identificador antigo quando reconhecido; isso **não** anonimiza o banco, não prova ausência de PII fora desses formatos e não autoriza alterar registros antigos. Reversões das duas novas migrações preservam ativos; não reaplicar/reverter a criação histórica do cadastro.

Os adaptadores Android/Apple continuam desconectados, GET-only. Inventário de referências incompleto/excedente ou resposta inválida falha fechado. Apple aceita somente versão de iOS válida. Não se afirma inscrição/controle, completude absoluta do provedor nem propriedade: as referências corporativas precisam ser conferidas previamente. Conta Free, escopo e dispositivo físico continuam pendentes.

Evidência isolada: 108 worker (mocks), 58 plataforma (inclui teste extra fail-closed), 78 banco (PGlite + PG17 concorrência), gate focal autorização mdm_registrar_ativo e sete controles/reversões de migração; mais três provas de CPF/IMEI segmentados, cursor real de outra rede/loja e reversão preservando fatos. Nenhum segredo, provedor, DDL real ou aparelho físico.
