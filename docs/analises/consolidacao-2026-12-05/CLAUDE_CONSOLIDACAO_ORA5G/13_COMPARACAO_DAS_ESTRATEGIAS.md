# 13 — Comparação das estratégias de consolidação

- **SHA:** `56a17da` · **Ambiente:** repositório + Supabase `ora5g-dev` · **Data:** 05/12/2026
- **Fontes:** `01`, `04`, `05`, `06`, `07`, `09` deste pacote.

## Fato que decide a comparação

De 362 versões distintas no Git (700 refs), **324 são ancestrais da main** e **2** têm o conteúdo igual ao dela. Nenhuma versão anterior tem funções que a main não tenha. As 235 versões publicadas são todas da linha da main. O trabalho útil fora da main é pequeno e localizado:

| Unidade | Tipo | Tamanho |
|---|---|---|
| `71a211b` busca do PDV a 360 px | tela | 2 arquivos |
| `057c8d5` + `bcaa2b0` nascimento no assistente | tela + teste | 3 arquivos |
| Patch PAY-015a do Codex (QR + copia-e-cola) | tela + teste | 1 página, aplica limpo |
| #138 prova da prévia CSV | teste | 1 arquivo |
| `75395fa` travas do varredor | ferramenta | 3 arquivos |
| Testes QA do Bob (2) | teste | 1 arquivo |
| Piso absoluto + Pendências de desconto (Bob) | banco + tela | 15 arquivos, 1 migration |
| Retenção Asaas por estorno/contestação (Bob) | banco + worker + tela | 15 arquivos, 1 migration |

## As três estratégias

| Critério | A — Evolução da main | B — Base histórica mais completa | C — Consolidação seletiva |
|---|---|---|---|
| Base | `56a17da` | uma versão anterior "mais consistente" | `56a17da` + unidades escolhidas de cada fonte |
| Existe base melhor que a main? | — | **Não.** Toda versão anterior é ancestral da main e tem menos funções | — |
| Funcionalidades reaproveitáveis | todas as da main + 5 unidades sem banco | as da versão escolhida; perderia tudo o que veio depois (no mínimo os lotes 3–5, V6, #148) | todas as da main + 8 unidades (5 sem banco, 1 de teste com adaptação, 2 com migration) |
| Alterações necessárias | aplicar 5 unidades | reaplicar dezenas de lotes posteriores | aplicar 5 unidades + adaptar 3 |
| Compatibilidade com o banco | total (as 5 não tocam o banco) | **ruim**: o banco já tem 172 migrations; voltar o código deixa funções e tabelas sem tela, e reaplicar depois repete o trabalho | total para 5; 2 migrations novas com autorização |
| Risco de regressão | baixo | **alto** | baixo nas 5; médio nas 2 com banco (triggers podem recusar operações) |
| Complexidade de integração | baixa | alta | baixa a média |
| Migrations | nenhuma | muitas (reconciliação) | 2 (piso, retenção) + as do que falta (saída da recarga, `cliente_id`) |
| Novos testes | os que vêm com as unidades | refazer a suíte | os das unidades + 2 testes de banco das migrations |
| Dependências externas | as mesmas | as mesmas | as mesmas |
| Esforço estimado | 1 lote (o do piloto, já montado em `9746a1e`) + 1 lote pequeno (QR, #138, varredor) | semanas de retrabalho | os dois lotes da A + 1 lote de banco (piso e retenção) depois das decisões |
| Reversão | reverter o merge do lote | difícil | reverter cada lote; as migrations têm reversão escrita |

## Recomendação

**Estratégia C, que na prática é a A mais duas adaptações.** Base `56a17da`. Motivos, todos com evidência:

1. Não existe versão anterior com funcionalidade que a main não tenha (`01`: 324 ancestrais, 0 versões alternativas mais completas).
2. A main está alinhada com o banco e com o servidor (172 = 172; servida = main).
3. O que falta em código é pequeno e está identificado com SHA ou arquivo (tabela acima).
4. A maior parte do que falta para o sistema funcionar **não é código**: 81 dos 179 requisitos pedem só homologação, 52 dependem de terceiros, 33 de decisão e 10 de configuração (`09`).

A estratégia B está descartada: escolheria uma base com menos funções e obrigaria a reaplicar o trabalho posterior contra um banco que já mudou.
