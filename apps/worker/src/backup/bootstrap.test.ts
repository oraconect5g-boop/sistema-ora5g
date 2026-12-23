// A restauração em bootstrap isolado do testar-restauracao.sh (Lote 1, 23/12/2026), com pg_restore e psql SIMULADOS
// (postgres-simulado.sh) numa pasta temporária. Prova as recusas antes de abrir sessão, a recusa de objetos grandes, o
// COMMIT só depois do arquivo inteiro e que a falha do produtor no meio reprova mesmo com o psql saindo 0.
// Não prova a guarda SQL nem Auth/Storage reais: isso exige um alvo privado autorizado. Nada de rede nem de banco.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const SCRIPTS = fileURLToPath(new URL("../../../../deploy/homologacao/", import.meta.url));
const SIMULADORES = fileURLToPath(new URL("./postgres-simulado.sh", import.meta.url));
function endereco(usuario: string, host: string, porta: number, banco: string, senha = "") {
  const u = new URL(`postgresql://${host}:${porta}/${banco}`);
  u.username = usuario;
  u.password = senha;
  return u.toString();
}
const ORIGEM = endereco("postgres.abcdefghijklmnopqrst", "aws-0-sa-east-1.pooler.supabase.com", 5432, "postgres", "de-mentira");
const TESTE = endereco("teste", "127.0.0.1", 5433, "restauro");
const IDENTIDADE = "7123456789012345678:16384";
const PRINCIPAIS = (/^PRINCIPAIS=\(([^)]*)\)/m.exec(readFileSync(join(SCRIPTS, "backup-tabelas.sh"), "utf8"))?.[1] ?? "").split(/\s+/).filter(Boolean);
const copiaSql = PRINCIPAIS.map((t) => `COPY ${t} (id) FROM stdin;\n${t === "public.vendas" ? "1\n2\n" : ""}\\.\n`).join("\n");
const DADOS = ["auth users", "auth identities", "storage buckets", "storage objects", "public vendas"];
const indice = (extra: string[] = [], dados = DADOS) =>
  [";", "; Archive created at 2026-12-22 03:30:00 -03", ...dados.map((d, i) => `${3000 + i}; 0 ${17000 + i} TABLE DATA ${d} postgres`), ...extra].join("\n") + "\n";

let raiz = "";
afterEach(() => {
  if (raiz) rmSync(raiz, { recursive: true, force: true });
  raiz = "";
});
function rodar(script: string, args: string[], variaveis: Record<string, string> = {}) {
  const env = {
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
    PATH: process.env.PATH ?? "", HOME: raiz, ORA_BACKUP_ENV: join(raiz, "backup.env"), ORA_BACKUP_DIR: join(raiz, "backups"),
    SIMULA_PASTA: join(raiz, "simula"), SIMULA_VERSAO: "17.6", SIMULA_FALHA: "", SIMULA_TABELAS_NO_ALVO: "0", ...variaveis,
  };
  const r = spawnSync("bash", ["-c", 'source "$1"; exec bash "$2" "${@:3}"', "_", SIMULADORES, join(SCRIPTS, script), ...args],
    { env, encoding: "utf8", timeout: 60_000 });
  return { status: r.status, saida: `${r.stdout}${r.stderr}` };
}
/** Cópia fictícia gravada pelo próprio backup-banco.sh simulado, socket fictício e índice com Auth/Storage. */
function preparar(indiceDoArquivo = indice()) {
  raiz = mkdtempSync(join(tmpdir(), "ora-bootstrap-"));
  mkdirSync(join(raiz, "simula"));
  mkdirSync(join(raiz, "socket"));
  writeFileSync(join(raiz, "simula", "copia.sql"), copiaSql);
  writeFileSync(join(raiz, "simula", "no-alvo.tsv"), PRINCIPAIS.map((t) => `${t}\t${t === "public.vendas" ? 2 : 0}\n`).join(""));
  writeFileSync(join(raiz, "simula", "indice"), indiceDoArquivo);
  writeFileSync(join(raiz, "backup.env"), `ORA_BACKUP_DB_URL=${ORIGEM}\nORA_RESTAURO_DB_URL=${TESTE}\n`, { mode: 0o600 });
  expect(rodar("backup-banco.sh", []).status).toBe(0);
}
const bootstrap = () => ({ ORA_RESTAURO_BOOTSTRAP_ID: IDENTIDADE, ORA_RESTAURO_SOCKET: join(raiz, "socket") });
const comandos = () => (existsSync(join(raiz, "simula", "comandos")) ? readFileSync(join(raiz, "simula", "comandos"), "utf8") : "");
const abriuSessao = () => /pg_restore --exit-on-error|psql -f/.test(comandos());

describe("testar-restauracao.sh banco em bootstrap isolado", () => {
  it.each([
    ["identidade sem o OID do banco", () => ({ ...bootstrap(), ORA_RESTAURO_BOOTSTRAP_ID: "7123456789012345678" })],
    ["socket sem a identidade", () => ({ ORA_RESTAURO_SOCKET: join(raiz, "socket") })],
    ["socket que não existe", () => ({ ...bootstrap(), ORA_RESTAURO_SOCKET: join(raiz, "nao-existe") })],
    ["alvo fora do loopback", () => ({ ...bootstrap(), ORA_RESTAURO_DB_URL: endereco("teste", "10.0.0.5", 5432, "restauro") })],
  ])("recusa %s sem abrir sessão", (_caso, variaveis) => {
    preparar();
    const r = rodar("testar-restauracao.sh", ["banco"], variaveis());
    expect(r.status, r.saida).toBe(2);
    expect(r.saida).toContain("banco: RECUSADO: bootstrap exige");
    expect(abriuSessao()).toBe(false);
  }, 60_000);

  it.each([
    ["sem storage.objects", indice([], DADOS.filter((d) => d !== "storage objects")), "faltam dados de Auth/Storage"],
    ["com objetos grandes", indice(["3100; 0 0 BLOB METADATA - 16500 postgres", "3101; 0 0 BLOBS - BLOBS"]), "objetos grandes"],
  ])("recusa o arquivo %s pelo índice, sem abrir sessão", (_caso, indiceDoArquivo, motivo) => {
    preparar(indiceDoArquivo);
    const r = rodar("testar-restauracao.sh", ["banco"], bootstrap());
    expect(r.status, r.saida).toBe(2);
    expect(r.saida).toContain(motivo);
    expect(abriuSessao()).toBe(false);
  }, 60_000);

  it("um comentário do índice que cita BLOB não é objeto grande", () => {
    preparar(indice(["; BLOB citado só no comentário"]));
    expect(rodar("testar-restauracao.sh", ["banco"], bootstrap()).status).toBe(0);
  }, 60_000);

  it("guarda e arquivo na mesma sessão pelo socket; COMMIT só depois do arquivo inteiro; confere a contagem", () => {
    preparar();
    const r = rodar("testar-restauracao.sh", ["banco"], bootstrap());
    expect(r.status, r.saida).toBe(0);
    expect(r.saida).toContain("banco: CONFERE");
    const sessao = comandos().split("\n").find((l) => l.startsWith("psql -f ")) ?? "";
    expect(sessao).toContain("ON_ERROR_STOP=1");
    expect(sessao).toContain(`identidade=${IDENTIDADE}`);
    for (const t of ["auth.users", "auth.identities", "storage.buckets", "storage.objects"]) expect(sessao).toContain(t);
    expect(sessao).toMatch(/restauro-bootstrap\.sql -f -$/);
    expect(comandos()).toMatch(/pg_restore --exit-on-error --file=- -- \S+\.dump/);
    expect(comandos()).not.toMatch(/--single-transaction|--clean/);
    const entrada = readFileSync(join(raiz, "simula", "entrada-do-psql"), "utf8");
    expect(entrada.startsWith(copiaSql)).toBe(true);
    expect(entrada.endsWith("\nCOMMIT;\n")).toBe(true);
    expect(readFileSync(join(SCRIPTS, "restauro-bootstrap.sql"), "utf8")).not.toMatch(/\bCOMMIT\b/i);
    expect(r.saida).not.toContain("de-mentira");
  }, 60_000);

  it("falha do pg_restore no meio: sem COMMIT e reprovado, mesmo com o psql saindo 0", () => {
    preparar();
    const r = rodar("testar-restauracao.sh", ["banco"], { ...bootstrap(), SIMULA_ERRO_RESTAURO: "1" });
    expect(r.status, r.saida).toBe(1);
    expect(r.saida).toContain("banco: NÃO CONFERE: identidade, bootstrap ou restauração reprovados");
    expect(readFileSync(join(raiz, "simula", "entrada-do-psql"), "utf8")).not.toContain("COMMIT");
    expect(r.saida).not.toContain("banco: CONFERE");
  }, 60_000);

  it("guarda reprovada (identidade divergente ou destino com dados): reprovado, sem contagem", () => {
    preparar();
    const r = rodar("testar-restauracao.sh", ["banco"], { ...bootstrap(), SIMULA_ERRO_GUARDA: "1" });
    expect(r.status, r.saida).toBe(1);
    expect(r.saida).not.toContain("restauradas: confere");
  }, 60_000);
});
