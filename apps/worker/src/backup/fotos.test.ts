// A cópia das fotos e documentos do Storage (ORA-QUAL-005), com o Storage SIMULADO e as cópias numa pasta temporária:
// lista os buckets e as pastas, página por página; copia cada arquivo com o manifesto; no dia seguinte liga com link físico
// o que não mudou e baixa só o novo e o mudado; segue depois da falha de um arquivo ou de uma pasta, que aparece no resumo;
// apaga só as cópias locais com mais de 14 dias, e só depois de uma cópia sem falhas; nunca chama nada que grave ou apague
// no Storage. Também o executor sem a chave e o ensaio da restauração das fotos (testar-restauracao.sh) sobre a cópia.
// Dados FICTÍCIOS; nada de rede.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { copiarFotos, MANIFESTO, type ItemDaLista, type StorageSoLeitura } from "./fotos.ts";

type ArquivoFalso = { bytes: string; data?: string; falhar?: boolean };
type Buckets = Record<string, Record<string, ArquivoFalso>>;
const LEITURA = new Set(["listBuckets", "list", "download"]);
const DIA1 = new Date(2026, 11, 15, 3, 45);
const DIA2 = new Date(2026, 11, 16, 3, 45);
const sha = (texto: string) => createHash("sha256").update(texto).digest("hex");

// O Storage simulado, com a forma da biblioteca do Supabase: list() devolve as pastas (sem id) e os arquivos de uma pasta,
// em páginas; download() devolve o conteúdo. Toda chamada fica registrada; as que gravam ou apagam também lançam erro.
function storageFalso(buckets: Buckets, pastaQueFalha = "") {
  const chamadas: string[] = [];
  const baixados: string[] = [];
  const proibida = (nome: string) => () => {
    chamadas.push(nome);
    throw new Error(`${nome} não pode ser chamado na cópia`);
  };
  const storage = {
    async listBuckets() {
      chamadas.push("listBuckets");
      return { data: Object.keys(buckets).map((id) => ({ id, name: id })), error: null };
    },
    from: (bucket: string) => ({
      async list(pasta: string, opcoes: { limit: number; offset: number }) {
        chamadas.push("list");
        if (`${bucket}/${pasta}` === pastaQueFalha) return { data: null, error: { status: 500, message: "falha simulada" } };
        const prefixo = pasta ? `${pasta}/` : "";
        const itens = new Map<string, ItemDaLista>();
        for (const [caminho, a] of Object.entries(buckets[bucket] ?? {})) {
          if (!caminho.startsWith(prefixo)) continue;
          const [nome = "", ...resto] = caminho.slice(prefixo.length).split("/");
          itens.set(nome, resto.length > 0
            ? { name: nome, id: null, updated_at: null, metadata: null }
            : { name: nome, id: `id-${caminho}`, updated_at: a.data ?? "2026-12-01T10:00:00.000Z", metadata: { size: Buffer.byteLength(a.bytes) } });
        }
        const pagina = [...itens.values()].sort((x, y) => (x.name < y.name ? -1 : 1)).slice(opcoes.offset, opcoes.offset + opcoes.limit);
        return { data: pagina, error: null };
      },
      async download(caminho: string) {
        chamadas.push("download");
        baixados.push(`${bucket}/${caminho}`);
        const a = buckets[bucket]?.[caminho];
        return !a || a.falhar ? { data: null, error: { status: 404, message: "Object not found" } } : { data: new Blob([a.bytes]), error: null };
      },
      upload: proibida("upload"), update: proibida("update"), remove: proibida("remove"), move: proibida("move"), copy: proibida("copy"),
      createSignedUploadUrl: proibida("createSignedUploadUrl"), uploadToSignedUrl: proibida("uploadToSignedUrl"),
    }),
    createBucket: proibida("createBucket"), updateBucket: proibida("updateBucket"), deleteBucket: proibida("deleteBucket"), emptyBucket: proibida("emptyBucket"),
  };
  return { storage: storage as StorageSoLeitura, chamadas, baixados };
}
const soLeitura = (chamadas: string[]) => expect(chamadas.filter((c) => !LEITURA.has(c))).toEqual([]);

function fotos(): Buckets & { produtos: Record<string, ArquivoFalso>; os: Record<string, ArquivoFalso> } {
  return {
    produtos: { "org-1/prod-1/a.webp": { bytes: "foto a" }, "org-1/prod-1/b.webp": { bytes: "foto b" }, "org-1/prod-2/c.webp": { bytes: "foto c" } },
    os: { "org-1/loja-1/os-1/d.jpg": { bytes: "foto d" } },
    notas: {},
  };
}

const pastas: string[] = [];
afterEach(() => {
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
});
const pastaTemporaria = () => {
  const p = mkdtempSync(join(tmpdir(), "ora-backup-fotos-"));
  pastas.push(p);
  return p;
};

describe("a cópia das fotos (ORA-QUAL-005)", () => {
  it("lista os buckets e as pastas, página por página, e copia cada arquivo com o manifesto (caminho, tamanho, sha256, data)", async () => {
    const raiz = pastaTemporaria();
    const s = storageFalso(fotos());
    const r = await copiarFotos(s.storage, raiz, { hoje: DIA1, porPagina: 1 });
    expect(r).toEqual({ pasta: join(raiz, "2026-12-15"), buckets: 3, arquivos: 4, baixados: 4, ligados: 0, bytesBaixados: 24, falhas: [], apagadas: [] });
    expect(readFileSync(join(raiz, "2026-12-15/produtos/org-1/prod-2/c.webp"), "utf8")).toBe("foto c");
    expect((statSync(join(raiz, "2026-12-15/os/org-1/loja-1/os-1/d.jpg")).mode & 0o777).toString(8)).toBe("400");
    const linhas = readFileSync(join(raiz, "2026-12-15", MANIFESTO), "utf8").trim().split("\n");
    expect(linhas[0]).toMatch(/^# Cópia das fotos e documentos do Storage \(ORA-QUAL-005\), feita em \S+: 4 arquivos, 0 falhas\.$/);
    expect(linhas.slice(1)).toEqual([
      "caminho\ttamanho\tsha256\tdata",
      `os/org-1/loja-1/os-1/d.jpg\t6\t${sha("foto d")}\t2026-12-01T10:00:00.000Z`,
      `produtos/org-1/prod-1/a.webp\t6\t${sha("foto a")}\t2026-12-01T10:00:00.000Z`,
      `produtos/org-1/prod-1/b.webp\t6\t${sha("foto b")}\t2026-12-01T10:00:00.000Z`,
      `produtos/org-1/prod-2/c.webp\t6\t${sha("foto c")}\t2026-12-01T10:00:00.000Z`,
    ]);
    // Uma página de um item por vez: 19 listas para as 9 pastas (a última página de cada uma vem incompleta).
    expect(s.chamadas.filter((c) => c === "list")).toHaveLength(19);
    soLeitura(s.chamadas);
  });

  it("no dia seguinte, o que não mudou vira link físico para a cópia anterior; só o novo e o que mudou são baixados", async () => {
    const raiz = pastaTemporaria();
    const dados = fotos();
    await copiarFotos(storageFalso(dados).storage, raiz, { hoje: DIA1 });
    dados.produtos["org-1/prod-1/b.webp"] = { bytes: "foto b trocada", data: "2026-12-15T15:00:00.000Z" };
    dados.produtos["org-1/prod-3/e.webp"] = { bytes: "foto e" };
    const s = storageFalso(dados);
    const r = await copiarFotos(s.storage, raiz, { hoje: DIA2 });
    expect(r).toMatchObject({ pasta: join(raiz, "2026-12-16"), arquivos: 5, baixados: 2, ligados: 3, falhas: [] });
    expect(s.baixados.sort()).toEqual(["produtos/org-1/prod-1/b.webp", "produtos/org-1/prod-3/e.webp"]);
    const no = (dia: string, caminho: string) => statSync(join(raiz, dia, caminho));
    expect(no("2026-12-16", "produtos/org-1/prod-1/a.webp").ino).toBe(no("2026-12-15", "produtos/org-1/prod-1/a.webp").ino);
    expect(no("2026-12-16", "os/org-1/loja-1/os-1/d.jpg").nlink).toBe(2);
    expect(no("2026-12-16", "produtos/org-1/prod-1/b.webp").ino).not.toBe(no("2026-12-15", "produtos/org-1/prod-1/b.webp").ino);
    expect(readFileSync(join(raiz, "2026-12-15/produtos/org-1/prod-1/b.webp"), "utf8")).toBe("foto b");
    expect(readFileSync(join(raiz, "2026-12-16/produtos/org-1/prod-1/b.webp"), "utf8")).toBe("foto b trocada");
    expect(readFileSync(join(raiz, "2026-12-16", MANIFESTO), "utf8")).toContain(`produtos/org-1/prod-1/a.webp\t6\t${sha("foto a")}\t2026-12-01T10:00:00.000Z\n`);
    soLeitura(s.chamadas);
  });

  it("de novo no mesmo dia: a cópia nova toma o lugar da de hoje, sem baixar o que não mudou", async () => {
    const raiz = pastaTemporaria();
    await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA1 });
    const s = storageFalso(fotos());
    const r = await copiarFotos(s.storage, raiz, { hoje: new Date(2026, 11, 15, 14, 0) });
    expect(r).toMatchObject({ arquivos: 4, baixados: 0, ligados: 4, falhas: [] });
    expect(readdirSync(raiz)).toEqual(["2026-12-15"]);
    expect(statSync(join(raiz, "2026-12-15/produtos/org-1/prod-1/a.webp")).nlink).toBe(1);
    expect(readFileSync(join(raiz, "2026-12-15/produtos/org-1/prod-1/a.webp"), "utf8")).toBe("foto a");
  });

  it("recupera a cópia do dia anterior mesmo com o Storage indisponível e reaproveita seus arquivos", async () => {
    const raiz = pastaTemporaria();
    const boa = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA1 });
    const manifesto = readFileSync(join(boa.pasta, MANIFESTO));
    renameSync(boa.pasta, `${boa.pasta}.anterior`);
    mkdirSync(`${boa.pasta}.parcial`);
    await expect(copiarFotos(storageFalso({}).storage, raiz, { hoje: DIA2 })).rejects.toThrow("nenhum bucket");
    expect(readFileSync(join(boa.pasta, MANIFESTO))).toEqual(manifesto);
    const seguinte = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA2 });
    expect(seguinte).toMatchObject({ ligados: 4, baixados: 0, falhas: [], apagadas: ["2026-12-15.parcial"] });
    expect(readdirSync(raiz).sort()).toEqual(["2026-12-15", "2026-12-16"]);
  });

  it("reconhece a promoção concluída e remove a reserva só depois de conferir o conteúdo", async () => {
    const raiz = pastaTemporaria();
    const boa = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA1 });
    cpSync(boa.pasta, `${boa.pasta}.anterior`, { recursive: true });
    await expect(copiarFotos(storageFalso({}).storage, raiz, { hoje: DIA2 })).rejects.toThrow("nenhum bucket");
    expect(readdirSync(raiz)).toEqual(["2026-12-15"]);
    expect(readFileSync(join(boa.pasta, "produtos/org-1/prod-2/c.webp"), "utf8")).toBe("foto c");
  });

  it("interrompe a retenção se uma reserva sem destino tiver um manifesto inválido", async () => {
    const raiz = pastaTemporaria();
    const antiga = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: new Date(2026, 10, 25) });
    const reserva = join(raiz, "2026-11-26.anterior");
    mkdirSync(reserva);
    writeFileSync(join(reserva, MANIFESTO), "incompleto");
    await expect(copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA2 })).rejects.toThrow("reserva preservada");
    expect(readFileSync(join(antiga.pasta, "produtos/org-1/prod-2/c.webp"), "utf8")).toBe("foto c");
    expect(readdirSync(raiz).sort()).toEqual(["2026-11-25", "2026-11-26.anterior"]);
  });

  it("conserva a reserva se a cópia promovida estiver danificada e ignora um link com nome de reserva", async () => {
    const raiz = pastaTemporaria();
    const boa = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA1 });
    renameSync(boa.pasta, `${boa.pasta}.anterior`);
    symlinkSync(`${boa.pasta}.anterior`, join(raiz, "2026-12-14.anterior"));
    mkdirSync(boa.pasta);
    writeFileSync(join(boa.pasta, MANIFESTO), readFileSync(join(`${boa.pasta}.anterior`, MANIFESTO)));
    await expect(copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA2 })).rejects.toThrow("reserva preservada");
    expect(readFileSync(join(`${boa.pasta}.anterior`, "produtos/org-1/prod-2/c.webp"), "utf8")).toBe("foto c");
    expect(readdirSync(raiz).sort()).toEqual(["2026-12-14.anterior", "2026-12-15", "2026-12-15.anterior"]);
  });

  it("a falha de um arquivo ou de uma pasta não para os outros e aparece no resumo e no manifesto", async () => {
    const raiz = pastaTemporaria();
    const dados = fotos();
    dados.produtos["org-1/prod-1/b.webp"] = { bytes: "foto b", falhar: true };
    const s = storageFalso(dados, "produtos/org-1/prod-2");
    const r = await copiarFotos(s.storage, raiz, { hoje: DIA1 });
    expect(r).toMatchObject({ arquivos: 2, baixados: 2, ligados: 0 });
    expect(r.falhas).toEqual([
      { caminho: "produtos/org-1/prod-2", motivo: "não listou a pasta: http_500: falha simulada" },
      { caminho: "produtos/org-1/prod-1/b.webp", motivo: "http_404: Object not found" },
    ]);
    const manifesto = readFileSync(join(r.pasta, MANIFESTO), "utf8");
    expect(manifesto).toContain(": 2 arquivos, 2 falhas.");
    expect(manifesto).toContain("# falhou: produtos/org-1/prod-1/b.webp: http_404: Object not found\n");
    expect(readFileSync(join(r.pasta, "os/org-1/loja-1/os-1/d.jpg"), "utf8")).toBe("foto d");
    soLeitura(s.chamadas);
  });

  it("uma repetição com falha conserva a cópia completa do dia", async () => {
    const raiz = pastaTemporaria();
    const boa = await copiarFotos(storageFalso(fotos()).storage, raiz, { hoje: DIA1 });
    const antes = readFileSync(join(boa.pasta, MANIFESTO));
    const dados = fotos();
    dados.produtos["org-1/novo.webp"] = { bytes: "novo", falhar: true };
    const tentativa = await copiarFotos(storageFalso(dados).storage, raiz, { hoje: DIA1 });
    expect(tentativa.falhas).toHaveLength(1);
    expect(tentativa.pasta).toBe(`${boa.pasta}.parcial`);
    expect(readFileSync(join(boa.pasta, MANIFESTO))).toEqual(antes);
  });

  it("apaga só as cópias LOCAIS com mais de 14 dias, e só depois de uma cópia sem falhas", async () => {
    const raiz = pastaTemporaria();
    for (const nome of ["2026-12-01", "2026-12-02", "2026-12-14.parcial", "guardar"]) mkdirSync(join(raiz, nome));
    writeFileSync(join(raiz, "2026-11-30"), "um arquivo, não uma cópia");
    const comFalha = fotos();
    comFalha.os["org-1/loja-1/os-1/d.jpg"] = { bytes: "foto d", falhar: true };
    const r1 = await copiarFotos(storageFalso(comFalha).storage, raiz, { hoje: DIA2 });
    expect(r1.apagadas).toEqual([]);
    expect(readdirSync(raiz).sort()).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-14.parcial", "2026-12-16.parcial", "guardar"]);
    const s = storageFalso(fotos());
    const r2 = await copiarFotos(s.storage, raiz, { hoje: DIA2 });
    // 16/12 menos 14 dias = 02/12: a de 01/12 (15 dias) sai; a de 02/12 (14 dias) fica; a sobra de uma cópia interrompida sai.
    expect(r2.apagadas).toEqual(["2026-12-01", "2026-12-14.parcial"]);
    expect(readdirSync(raiz).sort()).toEqual(["2026-11-30", "2026-12-02", "2026-12-16", "guardar"]);
    soLeitura(s.chamadas);
  });

  it("um nome fora do padrão (.. ou barra invertida) fica de fora e aparece nas falhas: nada sai da pasta da cópia", async () => {
    const raiz = pastaTemporaria();
    const s = storageFalso({ produtos: { "../fora.webp": { bytes: "x" }, "ok/a.webp": { bytes: "a" }, "ok/b\\c.webp": { bytes: "b" } } });
    const r = await copiarFotos(s.storage, join(raiz, "fotos"), { hoje: DIA1 });
    expect(r.arquivos).toBe(1);
    expect(r.falhas).toEqual([
      { caminho: "produtos/", motivo: "um nome fora do padrão ficou de fora" },
      { caminho: "produtos/ok", motivo: "um nome fora do padrão ficou de fora" },
    ]);
    expect(readdirSync(raiz, { recursive: true }).map(String).filter((p) => p.endsWith("fora.webp") || p.includes("\\"))).toEqual([]);
    soLeitura(s.chamadas);
  });

  it("sem a lista dos buckets, ou com ela vazia, nada é gravado", async () => {
    const raiz = join(pastaTemporaria(), "fotos");
    await expect(copiarFotos(storageFalso({}).storage, raiz, { hoje: DIA1 })).rejects.toThrow("nenhum bucket");
    const recusado = { listBuckets: async () => ({ data: null, error: { status: 401, message: "chave recusada" } }), from: () => { throw new Error("não lista"); } };
    await expect(copiarFotos(recusado as unknown as StorageSoLeitura, raiz, { hoje: DIA1 })).rejects.toThrow("http_401");
    expect(existsSync(raiz)).toBe(false);
  });
});

describe("o executor sem a chave", () => {
  it("diz o que falta, sai com 2 e não grava nada", () => {
    const pasta = pastaTemporaria();
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../executar-backup-fotos.ts", import.meta.url))], {
      env: { PATH: process.env.PATH ?? "", ORA_PASTA_AMBIENTE: pasta, ORA_BACKUP_DIR: join(pasta, "backups") }, encoding: "utf8", timeout: 60_000,
    });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("cópia das fotos: nada foi feito; falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY");
    expect(existsSync(join(pasta, "backups"))).toBe(false);
  }, 60_000);
});

describe("o ensaio da restauração das fotos (deploy/homologacao/testar-restauracao.sh fotos)", () => {
  const SCRIPT = fileURLToPath(new URL("../../../../deploy/homologacao/testar-restauracao.sh", import.meta.url));
  const ensaiar = (backups: string) =>
    spawnSync("bash", [SCRIPT, "fotos"], { env: { PATH: process.env.PATH ?? "", HOME: backups, ORA_BACKUP_DIR: backups }, encoding: "utf8", timeout: 60_000 });

  it("confere a cópia mais recente contra o manifesto, restaura numa pasta temporária e compara byte a byte; reprova o arquivo alterado", async () => {
    const backups = pastaTemporaria();
    await copiarFotos(storageFalso(fotos()).storage, join(backups, "fotos"), { hoje: DIA1 });
    await copiarFotos(storageFalso(fotos()).storage, join(backups, "fotos"), { hoje: DIA2 });
    const certo = ensaiar(backups);
    expect(certo.status, certo.stdout + certo.stderr).toBe(0);
    expect(certo.stdout).toContain("fotos: a cópia de 2026-12-16\n");
    expect(certo.stdout).toContain("fotos: 4 arquivos no manifesto; sha256: 4 conferem, 0 diferentes ou faltando; 0 arquivos fora do manifesto");
    expect(certo.stdout).toContain("comparados byte a byte: 0 diferenças");
    expect(certo.stdout).toContain("fotos: CONFERE.");
    expect(readdirSync(join(backups, "fotos")).sort()).toEqual(["2026-12-15", "2026-12-16"]);

    const alterado = join(backups, "fotos/2026-12-16/os/org-1/loja-1/os-1/d.jpg");
    chmodSync(alterado, 0o600);
    writeFileSync(alterado, "foto trocada");
    const errado = ensaiar(backups);
    expect(errado.status).toBe(1);
    expect(errado.stdout).toContain("sha256: 3 conferem, 1 diferentes ou faltando");
    expect(errado.stdout).toContain("fotos: NÃO CONFERE.");
    expect(readdirSync(join(backups, "fotos")).sort()).toEqual(["2026-12-15", "2026-12-16"]);
  }, 60_000);

  it("sem cópia nenhuma: diz o que falta e sai com 2", () => {
    const r = ensaiar(pastaTemporaria());
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("fotos: falta uma cópia");
  }, 60_000);
});
