// As peças comuns das provas que gravam no site no ar, só na loja de teste (lotes J3-a a J3-c): a hora de Brasília para marcar
// o que a prova grava, um cartão da tela pelo título, o caixa (abrir, o dinheiro da gaveta, fechar sem diferença e a
// conferência por outra pessoa), a tela do PDV pronta, a venda que ficou aberta numa vez que falhou, a venda nova, um produto
// no carrinho e as formas de pagamento.
import { expect, type Locator, type Page } from "@playwright/test";

export const CAPA = { sku: "ACE-0001", nome: "Capa de proteção", preco: "R$ 79,00" };

/** A data e a hora de agora em Brasília ("2026-11-21 09:15"), para marcar o que a prova grava (a observação, o motivo). */
export const horaDeBrasilia = () => new Date().toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16);

/** Um IMEI de teste válido (o último dígito confere os outros 14, como o banco exige), diferente a cada vez. */
export function imeiDeTeste(agora = Date.now()): string {
  const corpo = `3520997${String(Math.floor(agora / 1000) % 10_000_000).padStart(7, "0")}`;
  const soma = [...corpo].reverse().reduce((total, digito, i) => {
    const n = Number(digito) * (i % 2 === 0 ? 2 : 1);
    return total + (n > 9 ? n - 9 : n);
  }, 0);
  return `${corpo}${(10 - (soma % 10)) % 10}`;
}

/** Um cartão da tela pelo título. */
export const cartao = (p: Page, titulo: string | RegExp) =>
  p.getByRole("heading", { level: 2, name: titulo, exact: typeof titulo === "string" }).locator("xpath=ancestor::section[1]");

/** A tela do caixa chega em partes: espera o caixa aberto ou o cartão de abrir. */
export async function abrirTelaDoCaixa(p: Page) {
  await p.goto("/caixa");
  await expect(p.getByRole("heading", { level: 2, name: /^(Abrir caixa|Meu caixa aberto)$/ })).toBeVisible();
}

/**
 * O dinheiro que deve estar na gaveta, como o caixa aberto mostra, em reais com vírgula. O rótulo é "Dinheiro esperado na
 * gaveta" (lote B, #114); a versão anterior da tela dizia só "Dinheiro". Aceita somente esses dois rótulos exatos, visíveis,
 * e exige exatamente um: rótulo repetido ou ausente é falha da prova, não um valor escolhido ao acaso.
 */
export async function dinheiroNaGaveta(p: Page): Promise<string> {
  const linha = cartao(p, "Meu caixa aberto").locator("dt").filter({ hasText: /^(Dinheiro esperado na gaveta|Dinheiro)$/ }).filter({ visible: true });
  await expect(linha).toHaveCount(1);
  const valor = (await linha.locator("xpath=following-sibling::dd[1]").innerText()).trim();
  const achado = /R\$\s*([\d.]+,\d{2})/.exec(valor);
  if (!achado) throw new Error(`o caixa não mostrou o dinheiro da gaveta: "${valor}"`);
  return achado[1] as string;
}

/** Abre o caixa (na tela do Caixa, já aberta e fechada) com o fundo de troco dado. */
export async function abrirCaixaCom(p: Page, troco: string) {
  const abrir = cartao(p, "Abrir caixa");
  await abrir.getByLabel(/fundo de troco/i).fill(troco);
  await abrir.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(cartao(p, "Meu caixa aberto")).toBeVisible();
  expect(await dinheiroNaGaveta(p)).toBe(troco);
}

/** Fecha o caixa aberto contando o dinheiro esperado, com a observação dada; devolve o que foi contado. */
export async function fecharSemDiferenca(p: Page, observacao: string) {
  const contado = await dinheiroNaGaveta(p);
  const fechar = cartao(p, "Fechar caixa");
  await fechar.getByLabel("Dinheiro contado (R$)").fill(contado);
  await fechar.getByLabel("Observação").fill(observacao);
  await fechar.getByRole("button", { name: "Fechar caixa" }).click();
  await expect(p.getByText("Caixa fechado.")).toBeVisible();
  return contado;
}

/**
 * Outra pessoa confere, entre os caixas fechados, o que tem a observação dada (só os que a prova fechou: os de outras pessoas
 * ficam como estão) e confere que ficou sem diferença.
 */
export async function conferirCaixa(p: Page, observacao: string, nota: string) {
  await abrirTelaDoCaixa(p);
  const item = cartao(p, "Caixas fechados para conferir").getByRole("listitem").filter({ hasText: observacao });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("sem diferença");
  await item.getByLabel("Observação").fill(nota);
  await item.getByRole("button", { name: "Conferir" }).click();
  await expect(p.getByText("Caixa conferido.")).toBeVisible();
}

/** A tela do PDV chega em partes: espera o conteúdo (a venda aberta ou o botão de nova venda) antes de olhar o resto. */
export async function pdvPronto(p: Page) {
  await expect(p.getByRole("button", { name: "Nova venda" }).or(p.getByText(/Venda nº \d+/)).first()).toBeVisible();
}

/** Abre o PDV com o caixa aberto (abre com o fundo de R$ 100,00 da loja, S3, se estiver fechado). */
export async function pdvComCaixaAberto(p: Page) {
  await p.goto("/vender");
  await pdvPronto(p);
  const abrir = p.getByRole("button", { name: "Abrir caixa" });
  if (await abrir.isVisible()) {
    await p.getByLabel(/fundo de troco/i).fill("100,00");
    await abrir.click();
    await expect(abrir).toBeHidden();
    await pdvPronto(p);
  }
  await expect(p.getByText("Abra o seu caixa")).toHaveCount(0);
}

/** A venda que ficou aberta numa vez que falhou é cancelada, com o motivo (os itens voltam ao estoque). */
export async function cancelarVendaAberta(p: Page, motivo: string) {
  const cancelar = p.locator("details").filter({ hasText: "Cancelar esta venda" });
  if (await cancelar.isVisible()) {
    await cancelar.locator("summary").click();
    await cancelar.getByLabel("Motivo").fill(motivo);
    await cancelar.getByRole("button", { name: "Cancelar venda" }).click();
    await expect(p.getByText("Venda cancelada.")).toBeVisible();
    await pdvPronto(p);
  }
}

/** Uma venda nova, com o carrinho vazio. */
export async function novaVenda(p: Page): Promise<Locator> {
  await p.getByRole("button", { name: "Nova venda" }).click();
  await expect(p.getByText(/Venda nº \d+/)).toBeVisible();
  const carrinho = cartao(p, "Carrinho");
  await expect(carrinho).toContainText("Busque um produto para começar.");
  return carrinho;
}

/**
 * A caixa de busca do PDV: o único campo de texto visível do formulário de busca (role="search"). O rótulo mudou no lote B
 * (#114: "Produto, código ou IMEI/ICCID"; antes, "Produto, marca, SKU, código de barras ou IMEI/ICCID"): a prova não depende dele.
 */
export const buscaDoPdv = (p: Page) => p.getByRole("search").getByRole("textbox").filter({ visible: true });
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Acha o produto pelo SKU EXATO na busca do PDV e põe no carrinho a quantidade dada (um, se nada for dito). */
export async function porNoCarrinho(p: Page, produto: { sku: string; preco: string }, quantidade = 1) {
  const busca = buscaDoPdv(p);
  await expect(busca).toHaveCount(1);
  await busca.fill(produto.sku);
  await expect(busca).toHaveValue(produto.sku); // o SKU numérico da planilha guarda os zeros ("0042")
  await p.getByRole("search").getByRole("button", { name: "Buscar" }).click();
  // O SKU exato no começo da linha "SKU · preço" do resultado: "0042" não é "00420" nem "10042".
  const resultado = p.getByRole("listitem")
    .filter({ has: p.locator("p", { hasText: new RegExp(`^${escaparRegex(produto.sku)} · `) }) })
    .filter({ hasText: "livre(s) aqui" });
  await expect(resultado).toHaveCount(1);
  await expect(resultado).toContainText(produto.preco);
  if (quantidade !== 1) await resultado.getByLabel("Qtd.").fill(String(quantidade));
  await resultado.getByRole("button", { name: "Adicionar" }).click();
}

export type Forma = { nome: string; valor: string; comprovante?: string };

/** Acrescenta cada forma de pagamento e preenche o valor (e o comprovante, quando a forma pede). */
export async function pagar(p: Page, formas: readonly Forma[]) {
  for (const [i, forma] of formas.entries()) {
    await p.getByRole("button", { name: "Adicionar forma de pagamento" }).click();
    const maquininha = ({ "Cartão na maquininha PicPay": "picpay", "Cartão na maquininha PagSeguro": "pagbank", "Cartão na maquininha Mercado Pago": "mercado_pago" } as Record<string,string>)[forma.nome];
    await p.getByRole("group", { name: "Escolha a forma de pagamento" }).getByRole("button", { name: maquininha ? "Crédito na maquininha" : forma.nome, exact: true }).click();
    const linha = p.locator("fieldset").filter({ has: p.locator("legend", { hasText: `Pagamento ${i + 1} · ` }) });
    await expect(linha).toBeVisible();
    await linha.getByLabel(/^Valor/).fill(forma.valor);
    if (maquininha) await linha.getByLabel("Origem (se conhecida)", {exact:true}).selectOption(maquininha);
    if (forma.comprovante) await linha.getByLabel(/^(Comprovante|NSU)/).fill(forma.comprovante);
  }
}

/** Conclui a venda e espera o comprovante; devolve o endereço dele. */
export async function concluir(p: Page): Promise<string> {
  await p.getByRole("button", { name: "Concluir venda" }).click();
  await expect(p).toHaveURL(/\/vendas\/[0-9a-f-]{36}\?concluida=1/);
  await expect(p.getByText("Estoque baixado e pagamento registrado no seu caixa.")).toBeVisible();
  return new URL(p.url()).pathname;
}
