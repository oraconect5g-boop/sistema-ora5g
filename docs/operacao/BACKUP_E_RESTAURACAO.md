# Backup e restauração (proposta)

**Data:** 14/11/2026 · **Autor:** Claude Code · **Revisor:** Codex · **Decide:** proprietário
**Requisito:** ORA-QUAL-005 (backups e ensaio de restauração de banco e anexos; aceite: RPO/RTO definidos com responsável e evidência). **Liga com:** critério 11 do [go/no-go da piloto](GO_NO_GO_PILOTO_E_SAIDA_DA_REIN.md), a decisão D-027 (infraestrutura de produção e orçamento) e o cenário E2E-030 (restaurar banco e anexos e reprocessar a fila).

> **Situação:** a seção 4 registra a proposta por fase. A seção 5 registra os ensaios e a seção 7 descreve a rotina da candidata.
> **Atualização de 15/12/2026:** o proprietário decidiu em 14/12 (D-044 e D-027): perder no máximo um dia; o servidor guarda toda noite uma cópia do banco e das fotos por 14 dias. A rotina está escrita e **desligada** (seção 7).

## 1. Palavras usadas

- **RPO** (quanto dado se aceita perder): o tempo entre o último backup e o problema. Backup diário = até 1 dia de vendas perdidas.
- **RTO** (quanto tempo fora do ar se aceita): do problema até o sistema voltar a vender.

## 2. Como está hoje (conferido em 14/11/2026)

| Item | Situação |
|---|---|
| Banco de desenvolvimento e homologação (`ora5g-dev`, São Paulo, PostgreSQL 17) | Plano **gratuito** do Supabase: **sem backup automático**. Só dados de teste; nenhum dado real |
| Esquema do banco | Reconstruível do zero: as migrations versionadas no Git sobem num banco vazio em cada teste (a mesma sequência aplicada no `ora5g-dev`, conferida pelo md5) |
| Arquivos (fotos, notas, anexos, OS) | No Storage do Supabase, buckets privados. **O backup do banco não inclui os arquivos**, só o registro deles |
| Código e versões | No GitHub; a homologação guarda as versões anteriores e volta de versão defeituosa sozinha (REV-016) |
| Banco e arquivos de produção | Não existem ainda (D-027) |

## 3. O que o Supabase oferece (documentação oficial, conferida em 14/11/2026)

- **Plano Pro e acima:** backup diário automático; o Pro guarda os últimos **7 dias** (o Team, 14; o Enterprise, até 30). A restauração deixa o projeto **fora do ar enquanto restaura** (quanto maior o banco, mais demora).
- **Recuperação a um ponto no tempo (PITR):** adicional dos planos pagos, que pede no mínimo o computador "Small"; na pior hipótese perde **2 minutos** de dados. Preço publicado: cerca de **US$ 100 por mês** para voltar até 7 dias (US$ 200 para 14 e US$ 400 para 28), além do plano.
- **Exemplo de conta da própria documentação** (um projeto, mês inteiro): plano Pro US$ 25, computador "Small" US$ 15, PITR de 7 dias US$ 100, menos US$ 10 de crédito de computação: **US$ 130 por mês** (confirmar os preços na contratação).
- **Plano gratuito:** a recomendação do próprio Supabase é exportar os dados por conta própria (`supabase db dump`) e guardar a cópia fora dele.
- **Arquivos do Storage:** ficam fora do backup do banco; restaurar um backup antigo não traz de volta arquivo apagado depois dele.

## 4. Proposta

| Fase | RPO proposto | RTO proposto | Como |
|---|---|---|---|
| **Piloto, Fase 1** (Rein oficial, Ora em teste) | 1 dia | 1 dia útil | Backup diário do plano Pro no projeto de produção; cópia semanal dos arquivos dos buckets para um armazenamento fora do Supabase |
| **Piloto, Fase 2** (Ora oficial na loja) | 5 minutos | 4 horas no horário da loja | PITR de 7 dias; cópia diária dos arquivos; durante a restauração, a loja segue o plano de contingência (D-041) |
| **Rede** (mais lojas) | 5 minutos | 2 horas | O mesmo da Fase 2, com o ensaio repetido a cada trimestre |

**Ensaio de restauração (cenário J):** antes da Fase 2 e depois a cada trimestre, restaurar o backup num projeto novo (cópia do projeto), medir o tempo, conferir as contagens (vendas, itens, caixa, estoque, notas e arquivos) contra o original e reprocessar a fila (E2E-030). O resultado entra no registro abaixo.

**Responsáveis (proposta):** o proprietário contrata e guarda os acessos; o Claude Code prepara e executa o ensaio num ambiente autorizado e registra a evidência; o Codex confere.

## 5. Registro dos ensaios

| Data | O que foi restaurado | Tempo | Conferência | Resultado |
|---|---|---|---|---|
| 19/12/2026 | PostgreSQL 17.12 local, 213 migrações da candidata | 1,2 s para restaurar e conferir as 25 tabelas principais | Conteúdo das 202 tabelas, sequências, esquema, proprietários e permissões | Aprovado com dados sintéticos |
| 19/12/2026 | Fotos do Storage HTTPS simulado via SDK real | — | 3 PNGs em 2 buckets, SHA-256 e comparação byte a byte | Aprovado em diretório isolado |

## 6. Decisões pendentes do proprietário

- **D-044 — RPO e RTO da piloto:** o proprietário definiu o objetivo de perda máxima de um dia para esta rotina. O RTO operacional continua em aberto.
- **D-027 (já aberta) — infraestrutura de produção e orçamento:** o plano do Supabase (o backup diário pede o Pro; o PITR é um adicional) e onde guardar a cópia dos arquivos.
- **Acesso para o ensaio:** a senha do banco do ambiente de ensaio, guardada no servidor (nunca no chat), para o `pg_dump` e a conferência.

## 7. Backup manual do banco e das fotos (ORA-QUAL-005)

A decisão D-044/D-027 de 14/12 prevê uma cópia por noite e retenção local de 14 dias. As rotinas chegaram à candidata a partir de `vu15-j`. O agendamento está desligado. A contratação de backup gerenciado ou PITR é uma decisão separada.

| Entrada manual | Comportamento |
|---|---|
| `deploy/homologacao/backup-banco.sh` | Usa `pg_dump` 17+ no formato custom. Publica o dump local após concluir o SHA-256 e as contagens das 25 tabelas obrigatórias. Confere a retenção após concluir a cópia. |
| `deploy/homologacao/backup-fotos.sh` | Usa o SDK do Supabase para listar os buckets e baixar os objetos. Registra caminho, tamanho e SHA-256. Reutiliza por link físico os objetos conferidos da cópia anterior. Uma tentativa parcial fica fora das cópias restauráveis. |
| `deploy/homologacao/testar-restauracao.sh banco` | Exige destino vazio, checksum válido, todas as contagens e restauração transacional integral, inclusive proprietários e permissões. Recusa o endereço de origem e o projeto do site. |
| `deploy/homologacao/testar-restauracao.sh fotos` | Confere o manifesto e cada arquivo, restaura em diretório temporário e compara byte a byte. Retorna falha para item ausente, adicional ou alterado e para manifesto inválido. |
| `deploy/homologacao/testar-restauracao.sh tudo` (padrão) | Exige o par registrado para o dump mais recente. Confere os arquivos restaurados em disco e concilia cada par bucket/caminho com os objetos do PostgreSQL restaurado. Compara também os tamanhos e as datas quando presentes no inventário. |

**Geração conjunta.** Execute o backup do banco antes do backup das fotos, no mesmo dia do servidor. Ao completar, a rotina de fotos vincula seu manifesto ao checksum do dump que encontrou no início. O vínculo fica ao lado do dump em `*.conjunto.sha256`. Uma nova tentativa parcial, um dump posterior sem vínculo ou a substituição do manifesto reprovam o modo conjunto. Cópias antigas sem vínculo continuam disponíveis nos modos individuais.

**Configuração.** A raiz do backup é `~/backups`, substituível por `ORA_BACKUP_DIR`. O banco lê `ORA_BACKUP_DB_URL` de `~/homologacao/backup.env` (proprietário da execução e modo 600). `ORA_BACKUP_ENV` seleciona outro arquivo. `ORA_PG_DUMP` aponta para o executável, ao lado de `pg_restore` e `psql`. O destino do ensaio é indicado em `ORA_RESTAURO_DB_URL`. Prepare nele as dependências do ambiente de origem, inclusive papéis globais e extensões necessárias. Uma falha do PostgreSQL reverte a transação e reprova o ensaio.

**Fotos.** `ORA_HML_BASE` seleciona a base que contém `plataforma/apps/worker`. O executor lê a configuração de Storage do worker nessa cópia e aceita HTTPS. O ensaio requer Python 3 para conferir o manifesto. A restauração produz arquivos locais. O envio dos arquivos a um Storage externo e a autorização para ligar as rotinas são etapas posteriores.

**Repetição do ensaio.** Use as duas rotinas de backup na ordem indicada e depois o verificador com `tudo`. Aponte todas as origens e destinos para o ambiente isolado antes da execução. O pacote de evidências de 19/12 contém os dois ensaios reproduzíveis com dados fictícios.

## Localizar o último par íntegro

Use `bash deploy/homologacao/testar-restauracao.sh conferir-ultimo-par` na raiz da aplicação. O comando lê os arquivos locais em `ORA_BACKUP_DIR` ou, por padrão, em `$HOME/backups`. Confere os hashes do dump, das contagens e das fotos, o manifesto conjunto e a ausência de uma cópia de fotos em andamento. O resultado identifica a geração selecionada e quantas mais recentes falharam. Cópias antigas sem hash das contagens continuam disponíveis para análise manual.

O código de saída é 0 quando existe um par íntegro, 1 quando todos divergem e 2 quando falta uma geração. A restauração do banco e o confronto com os objetos do Storage continuam sendo etapas distintas do ensaio `tudo`. O comando de conferência não abre conexão com banco ou Storage e não aciona o agendamento.
