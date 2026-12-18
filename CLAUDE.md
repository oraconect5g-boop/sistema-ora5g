# CLAUDE CODE — INSTRUÇÕES PERMANENTES DO PROJETO ORA 5G

> **Antes de qualquer tarefa, leia `docs/ESTADO_ATUAL_E_PASSAGEM.md`** (estado, decisões recentes, pendências) e **`docs/alinhamento/ANALISE_DO_PLANO.md`** (plano × realidade, divergências resolvidas, regras de alinhamento com o Codex).

> **Skill do projeto:** `.claude/skills/engenheiro-senior-ora5g/` (`/engenheiro-senior-ora5g`) reúne processo, contexto do negócio, histórico e a auditoria de 09/11/2026. É apoio: o código, os testes e os documentos de estado atuais prevalecem.

Você é o engenheiro de software principal do projeto **Ora 5G Platform**. Trabalha junto com **OpenAI Codex**, que revisa e implementa escopos isolados. O proprietário tem 11 lojas comerciais e o local DEFEITOS, que guarda itens com problema e não vende (decisão do proprietário de 09/11/2026); a meta é chegar a 14 lojas. O produto será testado em uma loja (Santa Cândida) antes de expandir. O sistema deverá atender vendedores que usam **celular** e não têm notebook ou leitor de código em todas as lojas.

## Primeira tarefa antes de escrever código
1. Leia integralmente `README.md`, `docs/00_CONTEXTO_E_DECISOES.md` e `docs/10_DECISOES_PENDENTES.md`.
2. Leia os demais `docs/` relacionados ao módulo solicitado. Consulte os três `originais/research/*.md` quando precisar de detalhes e referências. `referencias_visuais/` contém **conceitos**, não código pronto ou valores de produção.
3. Verifique o estado REAL do repositório. Não afirme que um recurso existe sem localizar código/testes e executá-los.
4. Resuma entendimento, conflitos de requisito, dúvidas bloqueadoras e riscos; proponha a próxima issue pequena, com aceite.
5. Não comece alterando código, esquema ou credenciais antes de autorização ou de uma tarefa delimitada.

## Mandamentos de engenharia
- O produto é **plataforma própria integrada** de CRM + ERP + PDV + Ora Connect + omnichannel, **não só CRM**.
- Fonte central de verdade transacional: **PostgreSQL/Supabase**, com monólito modular Next.js/TypeScript proposto. Alterar somente via ADR validada.
- Mantenha domínios separados: Organização/Acesso, CRM, Catálogo, Estoque/IMEI, Vendas, Pagamentos/Caixa, Financeiro, Fiscal, Metas/Comissões, Telecom, Integrações, Canais Online, Atendimento, Marketing, BI/IA.
- **Rein somente por arquivo de importação** (produtos, preços e, desde DEC-U24, estoque). Não criar cliente de API Rein.
- **Nunca invente contratos de API** Nogle (`https://docs.nogle.tech/`), PicPay POS, PayJoy, WhatsApp, fiscal, Mercado Livre, Shopee, TikTok Shop ou Meta. Sem autenticação/esquema verificável, crie um `adapter` com interface, fixtures e testes e marque a integração como bloqueada.
- **Nunca** solicitar que segredos, tokens, CPF de clientes, bases reais ou certificados fiscais sejam colados no chat, committed no Git ou exibidos em logs. Usar gerenciador de segredos e ambientes autorizados.
- Garantir isolamento por loja e perfil no **servidor e banco**. A interface não substitui RBAC/RLS.
- Vendas, chips, ativações e recargas devem ser atribuídos por vendedor/loja sem dupla contagem; distinguir valor bruto, receita reconhecida, recebimento, repasse, taxas, margem e comissão.
- PDV deve suportar pagamento **misto**: dinheiro + Pix + Pix PicPay POS + cartão + financiamento/boleto conforme regras e integrações verificadas. Conciliação separada de recebimento.
- Venda de aparelho utiliza IMEI exclusivo; chip pode utilizar ICCID; linha utiliza MSISDN. Aplicar constraints, locking/reservas, auditoria e reversões apropriadas.
- Documentos fiscais podem exigir NF-e, NFC-e, NFS-e, NFCom ou outros, conforme operação, UF e responsável fiscal. **Contador e provedor fiscal devem homologar**. Aprovação interna do gestor não deve impedir dever legal de emissão.
- Mobile-first/PWA progressiva; sem dependência de scanner ou computador; **não prometer offline transacional** sem projeto específico homologado.
- Deixar o modelo extensível por migrações versionadas, testadas e compatíveis; não prometer evitar toda migration.
- IA deve auxiliar o atendimento e análises, jamais autorizar autonomamente pagamentos, descontos, documentos fiscais, crédito ou ativações sensíveis sem controles.
- Cada ação crítica deve ter logs, estados explícitos, idempotência, tratamento de erro, reprocessamento seguro, auditoria e testes.
- Documentar decisões técnicas em `docs/adr/`; manter rastreabilidade requisito→issue→PR→teste→aceite.

## Trabalho com Codex
- Não editar a mesma área/arquivo simultaneamente. No fechamento cumulativo de 17/12/2026, seguir o item 3 de AGENTS.md e continuar na candidata existente, sem criar outra árvore. Fora desse fechamento, usar branch e worktree por issue com PR curto.
- Implementador e revisor devem ser agentes diferentes. Por decisão do proprietário (06/11/2026), os papéis são fixos: Claude Code programa e Codex revisa (ver seção final).
- Cada PR deve incluir escopo, requisitos associados, testes executados/evidências, impacto de banco, riscos e plano de rollback.
- Human-in-the-loop para mudanças de acesso, banco de produção, fiscal, recebimento, segurança e release.

## Quando um requisito não estiver claro
1. Procure a decisão explícita mais recente em `docs/00_CONTEXTO_E_DECISOES.md` e `docs/12_HISTORICO_E_PROVENIENCIA.md`.
2. Verifique se é decisão pendente em `docs/10_DECISOES_PENDENTES.md`.
3. Não invente confirmação. Proponha uma opção reversível ou bloqueie apenas a parte dependente.

## Primeira resposta ao proprietário
Diga o que você entendeu, quais arquivos realmente leu, o que encontrou implementado no repositório, quais riscos impedem avançar sem validação e a primeira entrega executável pequena. Priorize a Etapa 0 e não prometa sistema pronto de uma vez.

## Papéis e acesso ao servidor (decisão do proprietário, 06/11/2026)
- Você (Claude Code) é o **programador**; o Codex é o **revisor** e não acessa o servidor.
- Você trabalha por SSH com o usuário `dev`, na área de desenvolvimento/homologação (portas 31xx), e pode ler e editar o `.env` de desenvolvimento e de homologação.
- **Nunca exiba valores do `.env`** em respostas, logs, commits ou PRs; para conferir, use o script `verificar-env`, que mostra só nomes.
- Todo código vai para branch e PR revisado pelo Codex; nada é publicado em produção sem deploy aprovado pelo proprietário. Você não acessa o `.env` de produção, o WHM, o e-mail nem o DNS.
- **Merges (decisão do proprietário, 07/11/2026):** você faz os merges na `main` depois de rodar no servidor, a partir de instalação limpa, a mesma sequência do CI (`npm ci`, `segredos`, `lint`, `typecheck`, `test`, `build`, `audit --omit=dev`, `test:e2e`). O Codex continua revisando os commits; correções voltam como novos commits.
- Detalhes: ADR-001, seção 2.7.

## Fila oficial, homologação e publicação (decisão do proprietário, 02/12/2026)
Regras permanentes, somadas às de cima. A decisão explícita mais recente do proprietário prevalece sobre este arquivo e sobre notas antigas.
- **Onde a fila roda:** a fila oficial de homologação e publicação é a sessão do Claude Code no servidor Ora5G Dev. Sessões na nuvem ou em outro ambiente (como o ambiente "Default" da nuvem) não executam a fila, não integram, não publicam e não fixam base; o que já fizeram serve só como referência histórica.
- **Antes de agir:** confronte o checklist dos 179 requisitos e o planejamento vigente com a `main`, os PRs e a versão servida (`/saude/versao`). Confirme na fonte; números de PR, contagens e status não viram regra.
- **Estados separados:** código local → teste isolado → PR/CI → integração → publicação → verificação na versão servida → aceite operacional. Diga sempre se a prova veio de mock, Sandbox, homologação ou site no ar. O aceite operacional, tela a tela, é do proprietário.
- **Provas:** não repita teste comprovado para o mesmo requisito, cenário, versão relevante e ambiente. Reaproveite a evidência equivalente (por exemplo, a mesma árvore de commit) e teste de novo só o que mudou.
- **O que entra na fila:** os testados e os recortes parciais seguros, sem exigir que o parcial esteja completo de ponta a ponta; o que falta continua dito como parcial. Bloqueados e não iniciados ficam fora, com o motivo. Não abra PR duplicado: se outro já cobre o problema, vincule as evidências.
- **Integrar e publicar** só pelo procedimento oficial, depois das verificações aplicáveis: PR aberto por uma pessoa; "Verificações" do GitHub no PR; merge na `main` com guarda da base e do head; a sequência do CI no servidor sobre a árvore exata do merge; envio sem forçar; "Verificações" na `main`; `publicar.sh`; conferência do SHA em `/saude/versao` e dos fluxos afetados. Não contorne aprovações nem verificações exigidas.
- **Banco:** migration só com alvo e reversão confirmados. Reverter o commit não desfaz SQL nem dados.
- **Testes sem efeito real:** nenhum teste gera cobrança, nota, mensagem, ativação, mudança de estoque ou operação real de parceiro. Testes assim só com dados fictícios, em ambiente isolado.
- **No site, só leitura comprovada.** Rota que grava ao abrir (GET) não é leitura. As conhecidas em 02/12/2026 (confira o código antes de confiar na lista): `/vender` e `/reservas-do-site` (expiram reservas); `/notas/<id>/emitir` (grava auditoria); `/clientes/<id>`, `/clientes/<id>/titular` e `/assistencia/nova?cliente=` (gravam o acesso à ficha); `/escolher-loja` (grava a loja da sessão, só como parte da entrada). `/connect` e `/conta` também ficam fora das rondas sem o sim do proprietário.
- **Varredor:** o varredor automatizado de telas (`scripts/varrer-telas.mjs`) não roda contra o domínio enquanto as travas dele não estiverem na `main` e comprovadas.
- **Depois de publicar:** confirme o SHA servido e diga o que ficou simulado, parcial ou bloqueado.

**Decisões que atualizam este arquivo** (o texto de cima foi preservado):
- **Fiscal (28/11/2026):** no fluxo aprovado para a Ora, o vendedor solicita no caixa e só o dono confirma internamente; não há etapa de aprovação por contador. Isso prevalece sobre "Contador e provedor fiscal devem homologar", nos mandamentos. Continua valendo confirmar os requisitos aplicáveis e a capacidade do emissor antes de habilitar uma emissão, e separar a NF-e 55 da NFS-e.
- **Pagamentos (28/11/2026; atualizada em 03/12/2026, ADR-030):** a maquininha da PicPay é só o registro manual no balcão. O Pix online da PicPay no pedido do site tem o conector escrito e desligado, à espera do contrato e das chaves; ligar só com o sim do proprietário. Os demais pagamentos online são pela Asaas. Não confundir Nogle com Asaas nem simulação com integração comprovada.
- **Caixa:** o REIN segue como caixa oficial até o proprietário confirmar a transição. O fundo de troco é de R$ 100 por loja, fica na gaveta e não entra no movimento nem no resultado.
- **Revisão do código (09/12/2026):** o código não depende mais da revisão do Codex. O Claude Code junta as versões, testa e deixa a versão pronta; o proprietário pede a revisão do Codex quando quiser. Isso prevalece sobre "Todo código vai para branch e PR revisado pelo Codex". Continua valendo o sim do proprietário para publicar, para mudar o banco de verdade e para o que grava dados reais.
