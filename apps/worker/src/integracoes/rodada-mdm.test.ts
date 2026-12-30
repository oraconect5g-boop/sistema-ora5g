import { expect, it, vi } from "vitest";
import { consultarInventarioManageEngine as android } from "./manageengine-inventario";
import { consultarInventarioApple as apple } from "./apple-inventario";
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const config = {
  habilitado: true,
  contaExclusivamenteCorporativaConfirmada: true,
  escopoInventarioReadConfirmado: true,
  privacidadeDaRespostaConfirmada: true,
  tokenDeAcesso: "ficticio",
  privilegioDeConsultaConfirmado: true,
};
const linha = (id: string) => ({
  device_id: id,
  owned_by: 1,
  platform_type: "android",
  platform_type_id: 2,
  is_removed: false,
});
function consultar(esperados: string[], encontrados: string[]) {
  const f = vi.fn(async () =>
    Response.json({
      devices: encontrados.map(linha),
      metadata: { total_record_count: encontrados.length },
    }),
  );
  return android(
    { ...config, referenciasCorporativasPermitidas: esperados },
    f,
  );
}
it.each([1, 25])(
  "concilia exatamente %i aparelhos independentemente da ordem",
  async (n) => {
    const r = await consultar(ids(n), ids(n).reverse());
    expect(r.estado).toBe("ok");
    if (r.estado === "ok")
      expect(new Set(r.ativos.map((a) => a.referenciaPrivada))).toEqual(
        new Set(ids(n)),
      );
  },
);
it.each([0, 1])(
  "aceite exige detectar ausente, com %i de dois encontrados",
  async (n) => {
    expect(await consultar(ids(2), ids(n))).toEqual({ estado: "falha", codigo: "inventario_incompleto" });
  },
);
it("item pertencente à outra loja impede lote misto", async () => {
  expect(await consultar(ids(2), ids(3))).toEqual({
    estado: "falha",
    codigo: "nao_autorizado",
  });
});
it("26 registros válidos: o limite da licença não é aplicado pelo adaptador", async () => {
  expect((await consultar(ids(26), ids(26))).estado).toBe("ok");
});
it("Apple: exige vínculo patrimonial antes de consultar o detalhe de item fora do piloto", async () => {
  const base = "https://api-business.apple.com/v1/mdmDevices";
  const f = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            id: "EXTERNO-FICTICIO",
            type: "mdmDevices",
            attributes: {
              productFamily: "PRODUCT_FAMILY_IPHONE",
              model: "iPhone",
            },
          },
        ],
        links: { self: base },
        meta: { paging: { total: 1 } },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: {
          id: "EXTERNO-FICTICIO",
          type: "mdmDeviceDetails",
          attributes: { platform: "PLATFORM_IOS" },
        },
        links: { self: base + "/EXTERNO-FICTICIO/details" },
      }),
    );
  const resultado = await apple({ ...config, referenciasCorporativasPermitidas: ["INTERNO-FICTICIO"] }, f);
  expect({
    estado: resultado.estado,
    solicitacoes: f.mock.calls.length,
  }).toEqual({ estado: "falha", solicitacoes: 1 });
});
it("51 itens: une duas páginas preservando a ordem, os filtros e o método", async () => {
  const origem = "https://mdm.manageengine.com/api/v1/mdm/devices";
  const referencias = ids(51);
  const envelope = (pagina: string[], next?: string) =>
    Response.json({
      devices: pagina.map(linha),
      metadata: { total_record_count: 51 },
      ...(next ? { paging: { next } } : {}),
    });
  const f = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      envelope(referencias.slice(0, 50), origem + "?offset=50"),
    )
    .mockResolvedValueOnce(envelope(referencias.slice(50)));
  const r = await android(
    { ...config, referenciasCorporativasPermitidas: referencias },
    f,
  );
  expect(r.estado).toBe("ok");
  if (r.estado === "ok")
    expect(r.ativos.map((a) => a.referenciaPrivada)).toEqual(referencias);
  expect(
    f.mock.calls.map(([u, op]) => [
      new URL(String(u)).searchParams.get("offset"),
      op?.method,
    ]),
  ).toEqual([
    ["0", "GET"],
    ["50", "GET"],
  ]);
});
it("Apple: versão de sistema operacional não deve devolver um e-mail sintético", async () => {
  const base = "https://api-business.apple.com/v1/mdmDevices";
  const id = "IPHONE-FICTICIO";
  const marcador = "fixture@example.invalid";
  const f = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            id,
            type: "mdmDevices",
            attributes: {
              productFamily: "PRODUCT_FAMILY_IPHONE",
              model: "iPhone",
            },
          },
        ],
        links: { self: base },
        meta: { paging: { total: 1 } },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: {
          id,
          type: "mdmDeviceDetails",
          attributes: { platform: "PLATFORM_IOS", osVersion: marcador },
        },
        links: { self: base + "/" + id + "/details" },
      }),
    );
  const r = await apple({ ...config, referenciasCorporativasPermitidas: [id] }, f);
  expect(f).toHaveBeenCalledTimes(2);
  expect(r).toEqual({ estado: "falha", codigo: "resposta_invalida" });
});
