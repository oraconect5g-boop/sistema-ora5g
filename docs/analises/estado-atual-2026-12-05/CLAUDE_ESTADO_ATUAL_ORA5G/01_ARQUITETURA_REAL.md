# 01 — Arquitetura real do sistema

- **SHA:** `56a17da` (main = servida) · **Ambiente:** homologação `ora5g.com.br` + Supabase `ora5g-dev` · **Data:** 05/12/2026
- **Fontes:** a árvore de 56a17da (`apps/`, `packages/`, `deploy/`), `docs/adr/ADR-001` a `ADR-032`, o banco (só leitura), o crontab, `02_INVENTARIO_TECNICO.csv` e `04_MAPA_DE_APIS_RPC_WORKERS.csv` deste pacote.

## 1. Visão em uma frase

Um **monólito modular** em Next.js (App Router, Server Components e Server Actions) que **não guarda regra de negócio crítica no servidor Node**: cada ação chama **uma função do Postgres** (`supabase.rpc`) como o usuário logado; a função confere a permissão, a loja do turno e a chave de idempotência e faz tudo numa transação. O que fala com o mundo de fora (Nogle, Asaas, PicPay, Meta, marketplaces, IA) é um **worker separado**, chamado pelo cron do servidor, que lê filas no banco com a chave secreta. Nenhum serviço externo é chamado pelo navegador nem pela tela.

## 2. Componentes

```mermaid
flowchart LR
  subgraph Navegador
    PWA[PWA Ora 5G<br/>telas internas 118 páginas]
    LOJA[Loja online /loja<br/>pública, sem login]
  end
  subgraph "Servidor Ora Dev (cPanel/Apache → 127.0.0.1:3100)"
    PROXY[proxy.ts<br/>renova sessão / cookie de origem]
    NEXT[Next 16 · React 19<br/>Server Components + 50 arquivos de Server Actions<br/>33 rotas HTTP]
    CRON[crontab do dev<br/>garantir-no-ar + 8 linhas de worker]
    W[apps/worker<br/>11 executores<br/>SUPABASE_SECRET_KEY]
  end
  subgraph "Supabase ora5g-dev"
    AUTH[Auth<br/>senha + 2FA TOTP]
    PG[(Postgres 17<br/>public 122 tabelas · privado 54<br/>429 funções · RLS em todas)]
    PGC[pg_cron<br/>3 rotinas]
    ST[Storage<br/>5 buckets]
  end
  subgraph Externos
    NOG[Nogle ERP<br/>Ora Connect]
    ASA[Asaas]
    PP[PicPay]
    WA[WhatsApp Cloud]
    MK[ML / Shopee / TikTok]
    MG[Meta / Google]
    IA[Claude API]
  end
  PWA -->|HTTPS| PROXY --> NEXT
  LOJA -->|HTTPS| PROXY
  NEXT -->|rpc() com o JWT do usuário<br/>publishable key| PG
  NEXT --> AUTH
  NEXT -->|URL assinada| ST
  LOJA -.->|rpc anon: loja_vitrine, loja_reservar, loja_pedir| PG
  CRON --> W
  W -->|rpc service_role: *_worker_*, *_a_enviar| PG
  W -->|HTTP| NOG
  W -.desligado.-> ASA & PP & WA & MK & MG & IA
  ASA & PP & WA & MK -.webhook → rota /api/* → rpc *_aviso_receber com token.-> NEXT
  PGC --> PG
```

## 3. Módulos de domínio (como estão no código)

| Módulo | Telas (`apps/plataforma/src/app/…`) | Regras de tela (`lib/…`) | Funções do banco (prefixo) | Tabelas principais |
|---|---|---|---|---|
| Acesso e lojas | `entrar`, `escolher-loja`, `conta`, `equipe`, `lojas` | `lib/acesso`, `lib/equipe`, `lib/lojas` | `unidade_atual`, `tem_permissao`, `trocar_loja`, `convidar_*`, `loja_*` (cadastro) | `organizacoes`, `empresas`, `unidades`, `vinculos`, `papeis`, `permissoes`, `papel_permissoes`, `contexto_sessao`, `convites` |
| Catálogo | `produtos`, `catalogo`, `produtos/importar`, `produtos/precos` | `lib/catalogo`, `lib/importacao` | `catalogo_*`, `importacao_*`, `precos_*` | `produtos`, `variantes`, `precos`, `fotos_produto`, `custos`, `importacoes` |
| Estoque | `estoque/*`, `transferencias/*` | `lib/estoque`, `lib/transferencias` | `estoque_*`, `inventario_*`, `transferencia_*`, `entrada_*` | `estoque_movimentos` (livro imutável), `estoque_saldos`, `estoque_reservas`, `itens_serializados`, `transferencias` |
| PDV e vendas | `vender`, `vendas/[id]`, `aprovacoes` | `lib/vendas` | `criar_venda`, `adicionar_item`, `aplicar_desconto`, `concluir_venda`, `cancelar_venda`, `devolver_itens`, `conferir_retorno` | `vendas`, `venda_itens`, `venda_pagamentos`, `aprovacoes_desconto`, `venda_devolucoes`, `vales_troca` |
| Caixa | `caixa` | `lib/caixa` | `abrir_caixa`, `fechar_caixa`, `conferir_caixa`, `caixa_pedir_saida`, `caixa_pix_*`, `caixa_cartao_*` | `caixas`, `caixa_movimentos` (só inserção), `caixa_saidas`, `caixa_pix`, `caixa_cartao` |
| Financeiro | `financeiro`, `pagamentos/*`, `contas-a-pagar`, `resultado`, `previsao` | `lib/financeiro`, `lib/pagamentos`, `lib/extratos`… | `financeiro_*`, `recebiveis_*`, `extratos_*`, `contas_pagar_*` | `contas_a_receber`, `contas_a_pagar`, `extratos`, `extrato_linhas`, `maquininha_depositos`, `estornos_externos` |
| Clientes e CRM | `clientes/*`, `crm/*`, `atendimento/*` | `lib/clientes`, `lib/crm`, `lib/atendimento` | `cliente_*`, `crm_*`, `atendimento_*` | `clientes` (máscaras) + `privado.cliente_dados` (dado completo), `oportunidades`, `atividades` |
| Fiscal | `notas/*` | `lib/notas` | `notas_*`, `nota_*` | `notas_pedidos`, `notas_eventos`, `notas_documentos`, `privado.notas_destinatarios` |
| Ora Connect | `connect/*` (11 telas) | `lib/connect`, `integracoes/nogle` | `connect_*` (35), `connect_worker_*` (17) | `connect_operacoes`, `connect_eventos`, `connect_consultas`, `connect_acoes`, `connect_chips_nogle`, `connect_pdvs` |
| Loja online | `loja/*`, `reservas-do-site/*` | `lib/loja` | `loja_*` (anon) e `loja_*` (gestão) | `loja_reservas`, `loja_pedidos`, `loja_pagamentos`, `loja_devolucoes` |
| Assistência | `assistencia/*` | `lib/assistencia` | `os_*` | `ordens_servico`, `os_orcamentos`, `os_pecas`, `os_eventos` |
| Metas e bônus | `metas/*` | `lib/metas`, `lib/bonus` | `metas_*`, `bonus_*` | `metas`, `bonus_regras`, `bonus_fechamentos` |
| Canais, marketplaces, anúncios | `relatorios/*`, `integracoes`, `entregas` | `lib/canais`, `lib/marketplaces`, `lib/anuncios` | `marketplace_*`, `anuncios_*`, `integracoes_*` | `marketplace_*`, `anuncios_*`, `privado.marketplace_*` |
| IA, WhatsApp | `ia`, `atendimento` | `lib/ia`, `lib/whatsapp` | `ia_*`, `whatsapp_*` | `privado.ia_*`, `privado.whatsapp_*` |
| Operação e auditoria | `operacao`, `auditoria`, `saude` | `lib/operacao`, `lib/saude`, `lib/auditoria` | `saude_do_banco`, `operacao_*`, `auditoria_*` | `auditoria` (13,5 mil linhas), `privado.erros_do_servidor`, `privado.rotinas` |
| Demonstração | `demo/*` (19 páginas) | `src/demo` | nenhuma | nenhuma (dados fictícios no código; **desligada** por `ORA_DEMO_DESLIGADA`) |

## 4. Autenticação e autorização

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant N as Next (proxy + página)
  participant A as Supabase Auth
  participant DB as Postgres
  U->>N: /entrar (e-mail + senha)
  N->>A: signInWithPassword
  A-->>N: sessão (cookie sb-…), AAL1
  N->>U: /entrar/codigo se o papel exige 2FA (politica_segundo_fator_ora)
  U->>N: código TOTP → AAL2
  N->>DB: rpc vínculos ativos do usuário
  U->>N: /escolher-loja (loja do turno)
  N->>DB: rpc trocar_loja → contexto_sessao(sessao_id, unidade_atual_id)
  Note over N,DB: Cada página chama obterSessao({exigirLoja}) e cada RPC<br/>confere tem_permissao(código, unidade_atual()) dentro do banco
  U->>N: ação (Server Action)
  N->>DB: rpc(…) com o JWT do usuário
  DB-->>N: ok / 42501 sem permissão / OR0xx regra
```

- **Papéis no banco:** 5 (`papeis`), 57 permissões, 119 pares papel×permissão; o vínculo (`vinculos`) tem escopo (organização ou loja) e vigência.
- **Loja do turno:** `contexto_sessao` por `sessao_id` do JWT; `unidade_atual()` é a fonte de verdade da loja em toda função.
- **RLS:** ligada nas 122 tabelas de `public`; as leituras diretas da tela (`.from(...)` em 90 tabelas) passam pelas políticas; as escritas, pelas funções SECURITY DEFINER.
- **Segredos:** a chave secreta do Supabase só existe nos 10 executores do worker; as chaves de integração ficam cifradas em `privado.integracoes_chaves`.

## 5. Fluxos transacionais (padrão comum)

Toda operação que mexe em dinheiro ou estoque segue o mesmo molde (ADR-004):

1. a tela gera uma **chave UUID** quando monta o formulário (`chave` no `FormData`);
2. a Server Action valida a forma (UUID, inteiro, valor) e chama **uma** função;
3. a função trava a chave (`pg_advisory_xact_lock(privado.trava_da_chave(...))`), devolve o resultado anterior se a mesma chave chegar com o mesmo conteúdo, e recusa com **OR004** se vier com outro;
4. trava as linhas envolvidas (`for update`, em ordem de id), confere permissão e regra, grava o **livro** (`estoque_movimentos`, `caixa_movimentos`: só inserção, sem update, sem truncate) e os resumos;
5. o trigger `auditar_mudanca` grava a trilha em `auditoria`.

## 6. Processamento assíncrono

```mermaid
flowchart TB
  subgraph Banco
    Q1[connect_operacoes<br/>situacao=pendente/enviando/aguardando_operadora]
    Q2[caixa_pix / caixa_cartao / loja_pagamentos<br/>criando/aguardando]
    Q3[privado.avisos · whatsapp_envios · marketplace_eventos · ia_pedidos]
    R[privado.rotinas<br/>reservas_vencidas · alertas_das_filas · limpeza]
  end
  CRON1[cron do servidor<br/>a cada minuto] --> WC[worker connect] -->|reivindica com reservado_ate| Q1
  WC -->|POST/GET| NOG[Nogle]
  WC -->|connect_worker_registrar_*| Q1
  CRON1 --> WA[worker avisos] --> Q3
  CRON1 --> WI[worker identidade]
  PGCRON[pg_cron] --> R
  WP[worker pagamentos<br/>FORA DO CRON] -.-> Q2
  WEBHOOK[/api/pagamentos/asaas<br/>/api/pagamentos/picpay/] -.->|aviso com token| Q2
```

A fila é sempre uma tabela com situação + `reservado_ate` + `tentativas` + `proxima_consulta_em`; o worker reivindica, chama o externo, e grava a resposta por uma função `*_worker_registrar_*`. Resultado desconhecido não é reenviado (vai para a gerência resolver).

## 7. Armazenamento

- **Postgres:** tudo o que é transação, livro, fila e trilha.
- **Storage (5 buckets):** fotos dos produtos, anexos da venda, documentos da nota e da conta a pagar, fotos da OS. Servidos por rota com permissão (`/loja/foto/[...]`, `/vendas/[id]/anexos`, `/notas/[id]/documentos`, `/contas-a-pagar/[id]/documentos`).
- **Servidor:** só o build e os logs (`~/homologacao/logs`). Nada de dado de cliente no disco do servidor, exceto os arquivos da Rein em `~/entrada/rein` (privados).

## 8. Publicação

```mermaid
flowchart LR
  B[branch + PR] --> CI1[13 passos locais<br/>na cópia do CI do servidor]
  CI1 --> SIM1{"Sim, liberar"<br/>do proprietário}
  SIM1 --> MAIN[main no GitHub<br/>avanço rápido]
  MAIN --> SP[Supabase Preview<br/>aplica a migration nova no ora5g-dev]
  MAIN --> VER[Verificações do GitHub]
  VER --> PUB[publicar-pacote.sh / publicar.sh<br/>nova pasta em versoes/ · symlink · restart]
  PUB --> CONF[conferir-publicacao.sh<br/>ronda 12 + pós-deploy 17 sem login]
  CONF --> SIM2{"Sim, registrar"}
  SIM2 --> REG[registrar-publicacao.sh<br/>branch registro/publicacoes]
```

Observação: a migration entra no banco **compartilhado** (`ora5g-dev`) no momento do merge na main (integração do Supabase), antes da publicação do código. Não há produção separada: a homologação é o único ambiente com dados de lojas comerciais.

## 9. Observabilidade

| O quê | Onde |
|---|---|
| Versão no ar | `/saude/versao` (commit, build, ambiente) e o rodapé |
| Saúde do banco e das filas | `/saude`, `/operacao`, `saude_do_banco()` (anon), `alertas_das_filas` (pg_cron) |
| Erros do servidor | `/saude/erros` → `privado.erros_do_servidor` (instrumentation.ts relata) |
| Tempos | `ORA_MEDIR_TEMPOS` (log de tempos por pedido) |
| Trilha | `auditoria` (todas as mudanças de caixa, venda, pagamento, aprovação…) |
| Logs do worker | `~/homologacao/logs/worker-*.log` |
| O que falta | alerta ativo para fora (e-mail/WhatsApp) quando o domínio cai ou o worker para; métrica de fila parada há N horas (as 6 recargas não acendem nada) |

## 10. Fonte de verdade de cada informação

| Informação | Fonte de verdade | Também guardada/calculada em | Risco |
|---|---|---|---|
| Loja do usuário no turno | `contexto_sessao` + `unidade_atual()` | cookie/estado da tela | baixo (o banco recusa) |
| Saldo de estoque | `estoque_movimentos` (livro) | `estoque_saldos` (trigger `estoque_movimentos_saldo`), `itens_serializados.unidade_id/situacao`, `connect_chips_nogle` (chips na Nogle) | **médio**: o chip existe em dois estoques (o da Ora e o da Nogle); 2 chips da SC não aparecem na Nogle |
| Preço da venda | `precos` vigente na hora do item (`venda_itens.preco_id`) | `venda_itens.preco_unitario_centavos` (cópia), `loja_reservas.preco_centavos` (preço do site) | baixo: `concluir_venda` recusa preço mudado (OR007) |
| Total, recebido, a receber da venda | `venda_pagamentos` | `vendas.total/recebido/a_receber/troco` (gravados na conclusão), `contas_a_receber` | baixo (mesma transação); médio após estorno parcial (`devolvido_centavos`) |
| Dinheiro na gaveta | `caixa_movimentos` | `caixas.esperado/contado/diferenca` (gravados no fechamento) | baixo |
| Recebível da maquininha | `venda_pagamentos` (NSU, terminal, parcelas) | `maquininha_depositos`, `extrato_linhas` (conciliação), `financeiro_*` (painéis) | **médio**: sem maquininha cadastrada, a conciliação fica sem par |
| Cliente | `clientes` (máscara) + `privado.cliente_dados` | cópias em `vendas.cliente_nome/email`, `connect_operacoes.cliente_nome/documento_mascarado`, `ordens_servico.cliente_nome/contato`, `loja_reservas.nome/whatsapp`, `notas_pedidos.destinatario_*` + `privado.notas_destinatarios` | **alto para correção de cadastro**: mudar o cliente não muda as cópias (é intencional como retrato da hora, mas não há vínculo `cliente_id` em todas: `loja_reservas` e `connect_operacoes` não têm) |
| Metas e produção | calculadas sob demanda pelas funções `metas_painel`, `connect_somas_por` sobre vendas e operações | `bonus_fechamento_linhas` (fechamento gravado), `connect_producao` | médio: o fechamento grava um retrato; estorno depois do fechamento não volta sozinho |
| Situação da operação Connect | `connect_operacoes.situacao` + `connect_eventos` | Nogle (fonte externa), `connect_conciliacao_*` | **alto**: a Ora não sabe quando o link expira |
| Pedido do site pago | `loja_pagamentos` (aviso da Asaas) | `venda_pagamentos` (linha `link_pagamento` na conclusão) | baixo (desligado) |
| Nota fiscal | `notas_pedidos` (pedido interno) | emissor externo (Base ERP, decidido em 03/12) — sem integração | **alto**: a emissão é registrada à mão (`notas_registrar_emissao`) |
| Elegibilidade comercial da loja | `unidades.unidade_emissora_id` / `unidade_referencia_comercial_id` + `lojas_cadastro_comercial()` | `loja_vitrine` (decide o que aparece no site) | médio: as lojas de teste com CNPJ seguram a vitrine |
