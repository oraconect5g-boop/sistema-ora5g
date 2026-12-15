# Desenhos da tarefa 6 (versão única de 15/12/2026)

**Situação de todos:** só desenho, nada implementado. Cada parte espera o sim do dono.

Cada documento diz:

1. o pedido;
2. o que já existe, com caminho e linha conferidos no commit `c51c758f`;
3. o que reaproveita;
4. as tabelas e funções novas, com quem pode usar;
5. as telas;
6. os testes;
7. os parceiros e as chaves;
8. os riscos (LGPD e custo);
9. as perguntas ao dono.

## Os documentos

| Parte | Documento | Requisito | Banco | Tamanho |
|---|---|---|---|---|
| a) Clientes: mensagem, verificar, desconto do recorrente, contatos, exportar e chamar no WhatsApp | [T6a-clientes.md](T6a-clientes.md) | ORA-CRM-007 (e CRM-010, FIN-009, WHATS-006) | mensagem e chamar, nada; lista e exportar, 2 funções novas; desconto, nada ou 1 migration | pequeno (mensagem, chamar) a médio (lista, exportar, desconto) |
| b) Encomendas no lugar da agenda, com aviso pelo WhatsApp | [T6b-encomendas.md](T6b-encomendas.md) | ORA-CRM-005 (e WHATS-006, INV-005) | 1 tabela e 5 funções novas | grande |
| c) WhatsApp por loja, com o dono vendo todas | [T6c-whatsapp-por-loja.md](T6c-whatsapp-por-loja.md) | ORA-WHATS-002 | opção A: 2 funções redefinidas, sem função nova; opção B: número por loja | médio (A) ou grande (B) |
| d) Assistência simples: a visão do técnico | [T6d-assistencia-simples.md](T6d-assistencia-simples.md) | ORA-OS-002 (e OS-005, P5) | as abas, nada; a fila das lojas, 1 função opcional | pequeno |
| e) Reserva no site pela loja mais perto, ou entrega | [T6e-reserva-no-site.md](T6e-reserva-no-site.md) | ORA-ONLINE-004 (e ONLINE-006, ONLINE-008, P10, D-025) | fase 1, nada; fase 2, coordenadas; fase 3, a entrega | pequeno, médio e grande |
| f) Painel da IA com sugestões por área | [T6f-painel-da-ia.md](T6f-painel-da-ia.md) | ORA-AI-004 (e AI-001, AI-005, AI-006, D-030, D-037) | nada, na primeira parte | médio |

## O que dá para fazer sem esperar parceiro

Todos esperam o sim do dono. Pela ordem do menor risco:

1. **d)** as quatro abas do técnico (sem banco);
2. **e)** a fase 1, a cidade do cliente na página do produto (sem banco);
3. **c)** a opção A, o filtro "Todas as lojas" (uma migration sem função nova); só aparece com o WhatsApp ligado;
4. **a)** o botão "Chamar no WhatsApp" na ficha (sem banco).

O resto depende de alguma coisa:

- **das chaves da Meta:** a mensagem pelo WhatsApp oficial em a), b) e c);
- **da chave da Anthropic:** f);
- **de decisão do dono:** "verificar", o desconto e a exportação em a); o prazo e o aviso automático em b); a opção B
  em c); o login do técnico (P5) em d); a entrega (P10) em e).

## As principais perguntas ao dono

Cada documento tem a lista completa na seção 9. As que mais decidem:

- **a)** "Verificar" é o quê? A exportação leva quais campos e só de quem consentiu em quê?
- **b)** A encomenda segura a unidade por quanto tempo? O aviso sai com um toque ou sozinho? A agenda só sai do menu?
- **c)** "Por loja" é um número para cada loja, ou um número só com as conversas separadas, como já é?
- **d)** O técnico terá login (P5)? "Na loja" inclui o que ainda não foi mandado para ele?
- **e)** "Mais perto" é pela cidade, pela região ou pelo mapa? Quem entrega, onde e por quanto?
- **f)** As sugestões são só pelo botão? Qual é o limite de gasto por mês? Quem vê cada área?
