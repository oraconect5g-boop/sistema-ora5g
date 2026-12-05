# 16 — Bloqueios e decisões necessárias

- **SHA:** `56a17da` · **Data:** 05/12/2026
- **Fontes:** `docs/analises/fechamento-2026-12-04/BLOQUEIOS_E_DEPENDENCIAS.md` (04/12, conferido de novo no banco hoje), `docs/PENDENCIAS_DO_PROPRIETARIO.md`, `docs/10_DECISOES_PENDENTES.md`, `~/planos/fechamento-04dez/CHECKPOINT.md` (05/12 09:58), as memórias do projeto e as leituras deste pacote.

Cada linha diz **quem** decide e **o que destrava**. Nada aqui foi feito.

## A. Decisões do proprietário (sem custo de código)

| # | Decisão | Destrava | Estado em 05/12 |
|---:|---|---|---|
| A1 | Abrir os PRs das duas correções do piloto (`fix/pdv-busca-celular-05dez`, `fix/connect-nascimento-05dez`) — o formulário já foi mostrado | revisão do Codex → merge → publicação do lote `9746a1e` | branches no GitHub, sem PR; CI local em curso |
| A2 | Responder os roteiros por jornada ("J05 aceito" / "não aceito: passo e o quê") | os primeiros requisitos "homologados" | 1 de 103 lotes respondido |
| A3 | Pessoas da Santa Cândida (nome, e-mail, papel) | login da equipe; homologação real | 0 vínculos |
| A4 | O caixa aberto da SC comercial desde 02/12 11:33 (fundo de R$ 100, 0 vendas): fechar ou manter | o caixa limpo para o piloto | não tocado |
| A5 | As 6 recargas por link não pago (3 Água Verde 29/11; 2 SC comercial 02–03/12; 1 SC teste 04/12): encerrar e como | fim do "aguardando para sempre"; pede **migration** (nova saída de estado) | reconsultadas a cada 6 h |
| A6 | Estoque da SC: arquivo novo da Rein ou contagem | teste com produto de verdade | estoque de 10/11 |
| A7 | Maquininhas da SC (provedor e identificador) | cartão ligado à maquininha e conciliação | 0 terminais |
| A8 | Valores e faixas do bônus (D-014) e a fonte das comissões do Connect (D-016) | metas e bônus (J14) | sem regra cadastrada |
| A9 | Autorizar cada operação real do Connect na homologação | homologar ativação, recarga, portabilidade | só 1 transferência eSIM e 6 recargas reais até hoje |
| A10 | Telefone, endereço e horário das lojas | cadastro completo | 3 de 13 com endereço |
| A11 | Fechar os 14 PRs de documentação do Codex (#33–#109) e os rascunhos superados (#140) | uma fila só; menos reconciliação | abertos |
| A12 | Ligar a proteção contra senha vazada no Supabase Auth | segurança das contas | desligada |
| A13 | Escopo da próxima etapa: piloto SC antes de novas frentes (crédito, MDM, marketplaces) | foco | — |
| A14 | Separar um banco/projeto para produção antes de vender de verdade | testes sem risco à operação | um banco só |

## B. Dependem de terceiros

| # | Item | De quem | Destrava |
|---:|---|---|---|
| B1 | CNPJ real da empresa e das filiais; razão social | proprietário + contador | nota fiscal; MDM (D-U-N-S); crédito |
| B2 | Chaves da Asaas | Asaas/proprietário | Pix e cartão no caixa, pagamento do site, assinatura |
| B3 | Contrato e chave da PicPay | PicPay | PAY-013 (maquininha integrada) |
| B4 | Linha/chip de teste, `/consultaPagamento`, prazo do link de pagamento | Nogle | homologar Connect; encerrar recargas com regra |
| B5 | Integração com o emissor fiscal (Base ERP decidido em 03/12) | fornecedor | nota sem digitação manual |
| B6 | Conta da Meta (WhatsApp Cloud, medição) | Meta/proprietário | WHATS-*, META-* |
| B7 | Contas dos marketplaces | ML, Shopee, TikTok | MKTPL-* |
| B8 | E-mail do sistema (SMTP próprio, Site URL do Supabase) | proprietário (cPanel/painel) | convite e recuperação de senha para a equipe |
| B9 | Parecer jurídico e contábil sobre crédito próprio | advogado/contador | arquivo 13 |
| B10 | Conta Apple Business Manager, D-U-N-S, fornecedor de MDM | proprietário/Apple | arquivo 14 |

## C. Dependem de código (pequenos, com autorização)

| # | Item | Tipo | Observação |
|---:|---|---|---|
| C1 | Saída de estado para o link Connect não pago (expirada/encerrada pela gerência, com motivo) | migration + tela | depende de A5 e B4 |
| C2 | Prazo e alerta para `estorno_pendente` e caixa aberto de outro dia na fila da operação | migration pequena ou só tela | — |
| C3 | Mudar a quantidade no carrinho num passo | migration | PDV |
| C4 | `cliente_id` em `connect_operacoes` e `loja_reservas` + backfill | migration de dados | cliente único (15 §4) |
| C5 | Limpeza: tirar `/entregas` do menu operacional; remover o build de `/demo` da homologação | tela | — |
| C6 | Atualizar `status-requisitos.json` e `execucao-integral-status.json` com os lotes 3–5 | documento | uma fonte única de estado |
| C7 | Limpar o servidor: versões antigas em `~/homologacao/versoes` e cópias do CI (disco a 90%) | operação | com o sim do dono; nunca a versão servida nem as 3 anteriores |
