// J09: o globo baixa um só par de texturas (2048 no aparelho leve, 4096 no resto) e fica pronto só com as duas texturas
// E os shaders compilados; se uma das três coisas falhar, avisa a falha (uma vez, nunca dentro de criarGlobo) e não fica
// pronto. Sem navegador nem rede: o WebGLRenderer e o TextureLoader do Three são de mentira; o resto é o de verdade.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Pedido = { url: string; ok: () => void; erro: () => void };
const pedidos: Pedido[] = [];
const descartadas: string[] = [];
const compilacao = { khr: true, async: 0, sync: 0, lancar: false, resolver: (): void => undefined, rejeitar: (): void => undefined };
vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class WebGLRenderer {
    capabilities = { getMaxAnisotropy: () => 16 };
    extensions = { has: (nome: string) => nome === "KHR_parallel_shader_compile" && compilacao.khr };
    compileAsync() {
      compilacao.async += 1;
      return new Promise<void>((ok, erro) => { compilacao.resolver = () => ok(); compilacao.rejeitar = () => erro(new Error("shader")); });
    }
    compile() {
      compilacao.sync += 1;
      if (compilacao.lancar) throw new Error("shader");
    }
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
  class TextureLoader {
    load(url: string, ok: () => void, _p: unknown, erro: () => void) {
      pedidos.push({ url, ok, erro });
      const t = new three.Texture();
      t.dispose = () => { descartadas.push(url); };
      return t;
    }
  }
  return { ...three, WebGLRenderer, TextureLoader };
});

import { criarGlobo, texturasDoGlobo } from "./globo";

const REGIOES = [{ lat: -25.4, lon: -49.3 }, { lat: -23.5, lon: -46.6 }];
const microtarefas = () => new Promise<void>((ok) => setTimeout(ok, 0));
function montar(leve: boolean) {
  const aoFicarPronto = vi.fn();
  const aoFalhar = vi.fn();
  const globo = criarGlobo({} as HTMLCanvasElement, { leve, regioes: REGIOES, acento: "#7597ff", aoFicarPronto, aoFalhar });
  return { globo, aoFicarPronto, aoFalhar };
}
const texturasChegam = () => { pedidos[0]?.ok(); pedidos[1]?.ok(); };

beforeEach(() => {
  pedidos.length = 0;
  descartadas.length = 0;
  Object.assign(compilacao, { khr: true, async: 0, sync: 0, lancar: false });
  vi.stubGlobal("window", { devicePixelRatio: 2 });
});
afterEach(() => vi.unstubAllGlobals());

describe("J09: as texturas do globo original", () => {
  it("um só par: 2048 no leve, 4096 no resto; nunca os dois", () => {
    montar(true);
    expect(pedidos.map((p) => p.url)).toEqual(["/vitrine/texturas/terra-cor-2048.webp", "/vitrine/texturas/terra-relevo-2048.webp"]);
    pedidos.length = 0;
    montar(false);
    expect(pedidos.map((p) => p.url)).toEqual(["/vitrine/texturas/terra-cor-4096.webp", "/vitrine/texturas/terra-relevo-4096.webp"]);
  });

  it("os quatro arquivos no public são os do Norte, pelo SHA-256 (iguais aos de 9f87cf41)", () => {
    const publico = fileURLToPath(new URL("../../../../public", import.meta.url));
    const sha = (url: string) => createHash("sha256").update(readFileSync(`${publico}${url}`)).digest("hex");
    expect([true, false].flatMap((leve) => Object.values(texturasDoGlobo(leve))).map((url) => [url, sha(url)])).toEqual([
      ["/vitrine/texturas/terra-cor-2048.webp", "58fc56db9ea49fb5936ba6f73e6d87f0d53e5b4d2d27bd0aebbdb2ae5fd767f5"],
      ["/vitrine/texturas/terra-relevo-2048.webp", "0c84d70dc05d3d2417efd79cc9f51256f658fb146b3904c41b8542d42130caf8"],
      ["/vitrine/texturas/terra-cor-4096.webp", "203f318b534197e3d076ba2a4e4754367180786ce133879c678848cd9cbb3719"],
      ["/vitrine/texturas/terra-relevo-4096.webp", "4232221e0301b88157c4c25fd23a022a6693b6059e9a4458a602b57ec2f336b5"],
    ]);
  });

  it("texturas prontas e a compilação pendente: não fica pronto; compilou: pronto, uma vez", async () => {
    const { aoFicarPronto, aoFalhar } = montar(true);
    texturasChegam();
    await microtarefas();
    expect(compilacao.async).toBe(1);
    expect(aoFicarPronto).not.toHaveBeenCalled();
    compilacao.resolver();
    await microtarefas();
    expect(aoFicarPronto).toHaveBeenCalledTimes(1);
    expect(aoFalhar).not.toHaveBeenCalled();
  });

  it("compilou antes das texturas: espera as duas", async () => {
    const { aoFicarPronto } = montar(false);
    await microtarefas();
    compilacao.resolver();
    await microtarefas();
    pedidos[0]?.ok();
    expect(aoFicarPronto).not.toHaveBeenCalled();
    pedidos[1]?.ok();
    expect(aoFicarPronto).toHaveBeenCalledTimes(1);
  });

  it("a compilação rejeita: falha uma vez e nunca pronto, mesmo com as texturas", async () => {
    const { aoFicarPronto, aoFalhar } = montar(true);
    texturasChegam();
    await microtarefas();
    compilacao.rejeitar();
    await microtarefas();
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(aoFicarPronto).not.toHaveBeenCalled();
  });

  it("sem KHR compila direto (sem compileAsync), sempre depois de criarGlobo voltar; o erro síncrono vira falha", async () => {
    compilacao.khr = false;
    let r = montar(true);
    expect(compilacao.sync).toBe(0);
    texturasChegam();
    await microtarefas();
    expect([compilacao.sync, compilacao.async]).toEqual([1, 0]);
    expect(r.aoFicarPronto).toHaveBeenCalledTimes(1);
    pedidos.length = 0;
    compilacao.lancar = true;
    r = montar(true);
    expect(r.aoFalhar).not.toHaveBeenCalled();
    texturasChegam();
    await microtarefas();
    expect(r.aoFalhar).toHaveBeenCalledTimes(1);
    expect(r.aoFicarPronto).not.toHaveBeenCalled();
  });

  it("o relevo falha: avisa a falha uma vez e não fica pronto, mesmo com a cor e a compilação chegando", async () => {
    const { aoFicarPronto, aoFalhar } = montar(false);
    pedidos[1]?.erro();
    pedidos[0]?.ok();
    pedidos[0]?.erro();
    await microtarefas();
    compilacao.resolver();
    await microtarefas();
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(aoFicarPronto).not.toHaveBeenCalled();
  });

  it("descartado antes de chegar: nem pronto nem falha; as duas texturas são liberadas", async () => {
    const { globo, aoFicarPronto, aoFalhar } = montar(true);
    globo.descartar();
    pedidos[0]?.ok();
    pedidos[1]?.erro();
    await microtarefas();
    compilacao.resolver();
    await microtarefas();
    expect(aoFicarPronto).not.toHaveBeenCalled();
    expect(aoFalhar).not.toHaveBeenCalled();
    expect(compilacao.async + compilacao.sync).toBe(0);
    expect(descartadas.sort()).toEqual(["/vitrine/texturas/terra-cor-2048.webp", "/vitrine/texturas/terra-relevo-2048.webp"]);
  });
});
