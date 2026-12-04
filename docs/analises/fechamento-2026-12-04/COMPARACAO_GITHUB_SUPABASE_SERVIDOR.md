# Setor 01: GitHub, Supabase e Ora Dev (04/12/2026)

Tudo nesta conferência foi só leitura. A única exceção é o `git fetch` que o próprio `conferir-publicacao.sh` faz no clone local. Nenhum serviço foi reiniciado, nenhuma versão publicada, nenhuma migration aplicada e nenhuma configuração mudou. Horários em Brasília; GitHub e `/saude/versao` dão UTC.

## Versão servida (INF-01)

| Fonte | Valor | Hora da coleta |
|---|---|---|
| `main` no GitHub antes do envio da rastreabilidade | `eefda4c` (Verificações e Supabase Preview com sucesso) | 13:40 |
| `main` no GitHub depois do envio | `6038c7f`: só documentos e os números da tela `/entregas` | 13:40:56 |
| Pasta ativa | `~/homologacao/versoes/eefda4c-e8652c6b364a` | 13:30:14 |
| Serviço local (`127.0.0.1:3100/saude/versao`) | `eefda4c`, build `2026-12-04T15:23:30Z` (12:23 em Brasília), ambiente `homologacao` | 13:32:43 |
| Domínio `ora5g.com.br/saude/versao` | `eefda4c`, ambiente `homologacao` | 13:30:14 |
| Processo | `next-server (v16.4.6)` desde 12:24:01, porta 3100 só em `127.0.0.1` | 13:32 |

Diferença entre a `main` (`6038c7f`) e o que está no ar (`eefda4c`): só a rastreabilidade e os números gerados da tela `/entregas` (`apps/plataforma/src/lib/entregas/dados.json`). Nenhuma regra, migration ou permissão muda. A tela `/entregas` do domínio mostra os números antigos até a próxima publicação autorizada.

## Supabase (`ora5g-dev`)

- No histórico do banco há 171 migrations. O repositório tem os mesmos 171 arquivos, com as mesmas versões e os mesmos nomes. O `aplicadas-dev.json` também registra 171.
- Conteúdo: o texto de cada uma das 171 bate com o que o banco gravou em `supabase_migrations.schema_migrations`. A comparação foi feita pelo md5, ignorando só espaços e pontos e vírgulas. Arquivos da prova: `~/relatorios/provas/S01-04DEZ/` no servidor.
- As cinco do lote 3 que o Bob pediu para conferir (`20261203203303`, `…331`, `…349`, `…620`, `…204217`) estão iguais e registradas (commit `fd9ebb9`). O "164 no `aplicadas-dev.json`" da referência do Bob é anterior a esse registro e ao das duas do lote 4 (`dfb9c9f`).
- Nada foi reaplicado.
- Log do Supabase (`edge_logs`), últimas 24 h até 13:50: cerca de 62 mil respostas e nenhum erro 5xx.

## Servidor

| Item | Situação |
|---|---|
| Node | `v22.23.4`, igual ao `.nvmrc`; `engines` pede `>=22.12.0 <23`. O processo roda com `~/.local/opt/node-v22.23.4-linux-x64` |
| npm | `10.9.9` |
| Memória | 15 GiB, 12 GiB disponíveis |
| Disco | 64 GB livres (uso 87%) |
| Versões guardadas para voltar | `df3efcc`, `b9f370e`, `4fd4446`, `0cbeb89` (além da ativa) |
| Variáveis | o processo recebe só 4 do ambiente (a publicação roda com `env -i`); os valores não foram lidos |
| Reinício automático | `garantir-no-ar.sh` no boot e a cada 5 minutos |

## Agendamentos (crontab do `dev`)

| Worker | No crontab | Última linha no log |
|---|---|---|
| `worker-avisos.sh` (avisos no celular) | sim, a cada minuto | 00:00 de 04/12 (só escreve quando há o que enviar) |
| `worker-identidade.sh` (convites e bloqueios) | sim, a cada minuto | 13:48 |
| `worker-connect.sh` (estoque de chips, transferências, listas, operações, consultas, ações) | sim | 13:46; leitura nº 297 do estoque de chips às 13:30, 18 PDVs, 0 falhas |
| `worker-pagamentos.sh`, `worker-picpay.sh`, `worker-whatsapp.sh` | não: esperam o sim do proprietário | — |
| IA, marketplaces, medição, central de integrações e devoluções (`apps/worker/src/executar-*.ts`) | não, e **não têm script** em `deploy/homologacao/`: ligar cada um pede o script e o sim do proprietário | — |

## Log da aplicação

`~/homologacao/logs/plataforma.log`: nenhum erro desde a publicação das 12:24. As linhas de erro mais antigas ("Invalid Server Actions request", "Server Reference ID … Received \"x\"") são chamadas forjadas de fora para ações de servidor, recusadas pelo Next.

## Não conferido nesta rodada

- O encaminhamento do Apache (o `include` do Bob de 03/12) só foi visto pela resposta do domínio, não pela configuração, que pede root.
- Filas travadas por worker: as dos workers desligados não foram contadas.
