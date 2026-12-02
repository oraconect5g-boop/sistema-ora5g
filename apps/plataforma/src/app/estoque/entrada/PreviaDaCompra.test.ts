import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { PreviaDaCompra } from "./PreviaDaCompra";

vi.mock("./acoes", () => ({ registrarEntrada: vi.fn() }));
vi.mock("./consulta-da-compra", () => ({ consultarCompra: vi.fn() }));

const htmlAntesDaHidratacao = () => renderToStaticMarkup(createElement(PreviaDaCompra, {
  unidade: "00000000-0000-4000-8000-000000000001",
  chave: "form:compra-ficticia",
  loja: "Loja fictícia",
  fornecedores: [{ id: "00000000-0000-4000-8000-000000000002", nome: "Fornecedor fictício" }],
}));

describe("privacidade do CSV antes da hidratação", () => {
  it("mantém os campos de compra fora de um formulário nativo", () => {
    const html = htmlAntesDaHidratacao();
    for (const nome of ["fornecedor", "documento", "motivo", "arquivo"]) {
      expect(html).toContain(`name="${nome}"`);
    }
    expect(html).not.toMatch(/<form\b|\sform="/i);
  });

  it("renderiza a prévia como botão comum e reserva o envio para a confirmação", () => {
    const html = htmlAntesDaHidratacao();
    expect(html).toMatch(/<button\b[^>]*\btype="button"[^>]*>Conferir prévia<\/button>/);
    expect(html).not.toMatch(/\b(?:formaction|formmethod)=|\btype="submit"|Confirmar entrada|form:compra-ficticia/i);
  });
});
