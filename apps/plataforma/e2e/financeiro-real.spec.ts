// Lote J3-f (21/11/2026; ORA-FIN-003, ORA-FIN-004, ORA-FIN-005, ORA-PAY-002 e ORA-PAY-007; o sim do proprietário de 21/11
// às provas "Contas a pagar", "Conciliação de pagamento" e "A receber das financeiras"): o financeiro da loja de teste, no
// site no ar, num celular de 360 px, com duas pessoas.
//
// GRAVA de verdade, só na Santa Cândida (teste):
// - as contas a pagar: o Gerente (teste) lança uma conta fictícia de luz (R$ 100,00) e registra o pagamento, com uma
//   referência de teste; lança outra (R$ 50,00) e cancela, com o motivo;
// - a conciliação: o Vendedor (teste) vende uma capa no cartão da maquininha PicPay (R$ 79,00, comprovante de teste) e o
//   gerente concilia esse pagamento com um extrato fictício (líquido R$ 76,71: R$ 2,29 de taxa);
// - PayJoy e Aiva: as duas opções foram retiradas; o grupo do PDV não as oferece, nem se cria contrato novo.
// O repasse histórico permanece em financeiras-encerradas.test.ts (PayJoy e Aiva); aceite E2E de repasse legado permanece pendente.
// O caixa do vendedor fica aberto.
//
// O fechamento do bônus (a quarta prova aprovada) fica de fora: não há regra de bônus (ela vale para a rede inteira e é
// decisão do proprietário), e o fechamento só abre depois que o mês termina.
//
// Rode sozinho, sem as outras provas que gravam. Só no servidor: ORA_E2E_URL e ORA_E2E_CONTAS (e2e/contas-de-teste.ts);
// no CI, fica pulado.
import { expect, test, type Page } from "@playwright/test";

import { arquivoDasContas, noAr } from "./contas-de-teste";
import { cancelarVendaAberta, CAPA, cartao, concluir, horaDeBrasilia, novaVenda, pdvComCaixaAberto, porNoCarrinho } from "./pdv-real";
import { comPessoas, disponivelNaLista, GERENTE_A, LOJA_A, VENDEDOR } from "./telas-reais";

const MARCA = "teste automático do financeiro";

/** A data de hoje em Brasília, como o campo de data pede ("2026-11-21"). */
const hoje = () => new Date().toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 10);

/** Lança uma conta a pagar na loja de teste; devolve o item dela na lista das abertas. */
async function lancarConta(g: Page, descricao: string, valor: string, categoria: string) {
  await g.goto("/contas-a-pagar");
  const lancar = cartao(g, "Lançar conta");
  const nova = lancar.locator("details").filter({ has: g.locator("summary", { hasText: "Nova conta a pagar" }) });
  if ((await nova.getAttribute("open")) === null) await nova.locator("summary").click();
  await nova.getByLabel("Onde fica a conta").selectOption({ label: LOJA_A });
  await nova.getByLabel("Categoria").selectOption({ label: categoria });
  await nova.getByLabel("Descrição").fill(descricao);
  await nova.getByLabel("Valor (R$)").fill(valor);
  await nova.getByLabel("Vencimento (o primeiro)").fill(hoje());
  await nova.getByRole("button", { name: "Lançar", exact: true }).click();
  await expect(g.getByText("Conta lançada.")).toBeVisible();
  const item = g.getByRole("listitem").filter({ hasText: descricao });
  await expect(item).toHaveCount(1);
  return item;
}

test.describe("o financeiro da loja de teste (J3-f)", () => {
  test.skip(!arquivoDasContas || !noAr, "só no servidor, contra o site no ar (ORA_E2E_URL e ORA_E2E_CONTAS)");

  test("contas a pagar, conciliação do cartão com o extrato e ausência de novas PayJoy/Aiva", async ({ browser }) => {
    test.skip(test.info().project.name !== "celular-360", "basta uma vez, no celular");
    test.setTimeout(360_000);
    const vez = horaDeBrasilia();
    const numero = vez.replace(/\D/g, "");
    await comPessoas(browser, [[VENDEDOR], [GERENTE_A]], async (pessoas) => {
      const v = pessoas[VENDEDOR] as Page;
      const g = pessoas[GERENTE_A] as Page;

      await test.step("o gerente lança uma conta de luz fictícia e registra o pagamento", async () => {
        const conta = await lancarConta(g, `${MARCA}: conta de luz fictícia (${vez})`, "100,00", "Água, luz e internet");
        const marcarPaga = conta.locator("details").filter({ has: g.locator("summary", { hasText: "Marcar paga" }) });
        await marcarPaga.locator("summary").click();
        await marcarPaga.getByLabel("Pago em").fill(hoje());
        await marcarPaga.getByLabel("Valor pago (R$)").fill("100,00");
        await marcarPaga.getByLabel("Referência").fill(`COMPROVANTE-TESTE-${numero}`);
        await marcarPaga.getByRole("button", { name: "Registrar" }).click();
        await expect(g.getByText("Pagamento registrado.")).toBeVisible();
      });

      await test.step("lança outra conta e cancela, com o motivo", async () => {
        const conta = await lancarConta(g, `${MARCA}: conta lançada em dobro (${vez})`, "50,00", "Outras");
        const cancelar = conta.locator("details").filter({ has: g.locator("summary", { hasText: /^Cancelar$/ }) });
        await cancelar.locator("summary").click();
        await cancelar.getByLabel("Motivo").fill(`${MARCA}: lançada em dobro`);
        await cancelar.getByRole("button", { name: "Cancelar conta" }).click();
        await expect(g.getByText("Conta cancelada; o motivo ficou na auditoria.")).toBeVisible();
      });

      const noCartao = await test.step("o vendedor vende uma capa no cartão da maquininha PicPay", async () => {
        expect(await disponivelNaLista(v, CAPA.sku), "a loja de teste precisa de uma capa livre").toBeGreaterThanOrEqual(1);
        await pdvComCaixaAberto(v);
        await cancelarVendaAberta(v, "teste automático: a venda anterior ficou incompleta");
        await novaVenda(v);
        await porNoCarrinho(v, CAPA);
        await v.getByRole("button", { name: "Adicionar forma de pagamento" }).click();
        const meios = v.getByRole("group", { name: "Escolha a forma de pagamento" });
        await expect(meios).toBeVisible();
        await expect(meios.getByRole("button", { name: /PayJoy|Aiva/i })).toHaveCount(0);
        await meios.getByRole("button", { name: "Crédito na maquininha", exact: true }).click();
        const pagamento = v.locator("fieldset").filter({ has: v.locator("legend", { hasText: "Pagamento 1 · " }) });
        await expect(pagamento).toBeVisible();
        await expect(v.locator('input[name="pagamento_1_meio"]')).toHaveValue("cartao_picpay");
        await pagamento.getByLabel(/^Valor/).fill("79,00");
        await concluir(v);
        const titulo = await v.getByRole("heading", { level: 1, name: /^Venda nº \d+$/ }).innerText();
        return (/\d+/.exec(titulo) as RegExpExecArray)[0];
      });

      await test.step("o gerente concilia o pagamento do cartão com o extrato fictício", async () => {
        await g.goto("/pagamentos/conciliacao");
        const pagamento = () => cartao(g, "Cartão e Pix do período").getByRole("listitem").filter({ has: g.getByRole("link", { name: `Venda nº ${noCartao}`, exact: true }) });
        await expect(pagamento()).toContainText("R$ 79,00");
        await pagamento().getByLabel("Referência do extrato").fill(`EXTRATO-TESTE-${numero}`);
        await pagamento().getByLabel("Valor líquido (R$)").fill("76,71");
        await pagamento().getByLabel("Caiu em").fill(hoje());
        await pagamento().getByRole("button", { name: "Conciliar" }).click();
        await expect(g.getByText("Pagamento conciliado com o extrato.")).toBeVisible();
        await expect(pagamento()).toContainText("líquido R$ 76,71");
        await expect(pagamento()).toContainText("taxa R$ 2,29");
      });

    });
  });
});
