import { expect, it } from "vitest";
import { prioridades } from "./prioridades";
it("prioriza alertas e não cria tarefas com contagem zero ou sem regra", () => {
  const p = {rotulo:"OS", detalhe:"prazo", href:"/assistencia", quantidade:9, alerta:false, icone:"os_atrasada"} as const;
  const fila = prioridades([p, {...p, quantidade:0}, {...p, icone:"bonus"}, {...p, alerta:true, quantidade:1, icone:"operadora",href:"/connect"}]);
  expect(fila.map(i => i.href)).toEqual(["/connect","/assistencia"]);
  expect(fila[0]?.sugestao).toContain("protocolo");
  expect(prioridades([])).toEqual([]);
});
