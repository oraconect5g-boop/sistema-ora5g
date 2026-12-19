// Os scripts do banco (ORA-QUAL-005): deploy/homologacao/backup-banco.sh e a parte do banco do testar-restauracao.sh, com
// o pg_dump, o pg_restore e o psql SIMULADOS (postgres-simulado.sh) numa pasta temporária. Prova que, sem o pg_dump ou sem
// o endereço, nada é feito; que o endereço e a senha nunca aparecem na tela nem na linha de comando; que a cópia, o sha256,
// a contagem e a retenção de 14 dias saem certos; e que a restauração recusa o banco de origem e o projeto do site antes de
// se conectar, exige um banco de teste vazio e confere a contagem. Nada de rede nem de banco de verdade.
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { diaDe } from "./fotos.ts";

const SCRIPTS = fileURLToPath(new URL("../../../../deploy/homologacao/", import.meta.url));
const SIMULADORES = fileURLToPath(new URL("./postgres-simulado.sh", import.meta.url));
const SENHA = "senha@de-mentira-42";
// O endereço montado pelas partes: escrito por inteiro, com a senha, o detector de segredos o acusaria.
function endereco(usuario: string, host: string, porta: number, senha = "") {
  const u = new URL(`postgresql://${host}:${porta}/postgres`);
  u.username = usuario;
  u.password = senha;
  return u.toString();
}
const ORIGEM = endereco("postgres.abcdefghijklmnopqrst", "aws-0-sa-east-1.pooler.supabase.com", 5432, SENHA);
const TESTE = endereco("teste", "127.0.0.1", 5433).replace(/\/postgres$/, "/restauro");
// As tabelas principais são as do próprio script; a cópia simulada traz todas, e mais uma que não entra na conta.
const PRINCIPAIS = (/^PRINCIPAIS=\(([^)]*)\)/m.exec(readFileSync(join(SCRIPTS, "backup-tabelas.sh"), "utf8"))?.[1] ?? "").split(/\s+/).filter(Boolean);
const NA_COPIA: Record<string, number> = { "public.vendas": 3, "auth.users": 1, "public.outra": 2 };
const copiaSql = [...PRINCIPAIS, "public.outra"]
  .map((t) => `COPY ${t} (id, nome) FROM stdin;\n${Array.from({ length: NA_COPIA[t] ?? 0 }, (_, i) => `${i + 1}\tlinha ${i + 1}\n`).join("")}\\.\n`)
  .join("\nSET search_path = '';\n");
const noAlvo = (trocas: Record<string, number> = {}) => PRINCIPAIS.map((t) => `${t}\t${trocas[t] ?? NA_COPIA[t] ?? 0}\n`).join("");

let raiz = "";
afterEach(() => {
  if (raiz) rmSync(raiz, { recursive: true, force: true });
  raiz = "";
});
function preparar(linhasDoAmbiente: string[] | null, modo = 0o600) {
  raiz = mkdtempSync(join(tmpdir(), "ora-backup-banco-"));
  mkdirSync(join(raiz, "simula"));
  writeFileSync(join(raiz, "simula", "copia.sql"), copiaSql);
  writeFileSync(join(raiz, "simula", "no-alvo.tsv"), noAlvo());
  if (linhasDoAmbiente) {
    writeFileSync(join(raiz, "backup.env"), `${linhasDoAmbiente.join("\n")}\n`);
    chmodSync(join(raiz, "backup.env"), modo);
  }
}
function rodar(script: string, args: string[], variaveis: Record<string, string> = {}, comSimuladores = true) {
  const env = {
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}), // o mesmo dia no teste e no `date` do script
    PATH: process.env.PATH ?? "", HOME: raiz, ORA_BACKUP_ENV: join(raiz, "backup.env"), ORA_BACKUP_DIR: join(raiz, "backups"),
    SIMULA_PASTA: join(raiz, "simula"), SIMULA_VERSAO: "17.6", SIMULA_FALHA: "", SIMULA_TABELAS_NO_ALVO: "0", ...variaveis,
  };
  const comando = comSimuladores ? ["-c", 'source "$1"; exec bash "$2" "${@:3}"', "_", SIMULADORES, join(SCRIPTS, script), ...args] : [join(SCRIPTS, script), ...args];
  const r = spawnSync("bash", comando, { env, encoding: "utf8", timeout: 60_000 });
  return { status: r.status, saida: `${r.stdout}${r.stderr}` };
}
const comandos = () => (existsSync(join(raiz, "simula", "comandos")) ? readFileSync(join(raiz, "simula", "comandos"), "utf8") : "");

describe("backup-banco.sh", () => {
  it("sem o pg_dump e sem o backup.env: diz o que falta, sai com 2 e não cria nada", () => {
    preparar(null);
    const r = rodar("backup-banco.sh", [], { ORA_PG_DUMP: join(raiz, "nao-existe", "pg_dump") }, false);
    expect(r.status).toBe(2);
    expect(r.saida).toContain("backup do banco: nada foi feito. Falta:");
    expect(r.saida).toContain("backup.env, só seu e com permissão 600, com a linha ORA_BACKUP_DB_URL=");
    expect(r.saida).toContain("não há pg_dump nem psql, o Docker não está rodando e o usuário dev não tem sudo");
    expect(r.saida).toContain("o pg_restore 17");
    expect(existsSync(join(raiz, "backups"))).toBe(false);
  }, 60_000);

  it("o backup.env aberto a outros (644) é recusado sem ser lido; um pg_dump mais velho que o banco também para tudo", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`], 0o644);
    const aberto = rodar("backup-banco.sh", []);
    expect(aberto.status).toBe(2);
    expect(aberto.saida).toContain("tem de ser um arquivo só seu, com permissão 600");
    chmodSync(join(raiz, "backup.env"), 0o600);
    const velho = rodar("backup-banco.sh", [], { SIMULA_VERSAO: "16.4" });
    expect(velho.status).toBe(2);
    expect(velho.saida).toContain("o que achei é da versão 16");
    for (const r of [aberto, velho]) expect(r.saida).not.toContain("de-mentira");
    expect(comandos()).toBe("");
    expect(existsSync(join(raiz, "backups"))).toBe(false);
  }, 60_000);

  it("com tudo: a cópia custom, o sha256 que confere, a contagem lida na cópia, a retenção de 14 dias e a senha nunca na linha de comando", () => {
    preparar([`ORA_BACKUP_DB_URL='${ORIGEM}'`]);
    const pasta = join(raiz, "backups", "banco");
    mkdirSync(pasta, { recursive: true });
    const agora = new Date();
    const dia = (n: number) => diaDe(new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - n));
    const antigos = [`banco-${dia(15)}-0330.dump`, `banco-${dia(15)}-0330.dump.sha256`, `banco-${dia(15)}-0330.contagens.tsv`];
    const guardados = [`banco-${dia(14)}-0330.dump`, "outra-coisa.txt"];
    for (const nome of [...antigos, ...guardados]) writeFileSync(join(pasta, nome), "antigo");

    const r = rodar("backup-banco.sh", []);
    expect(r.status, r.saida).toBe(0);
    const nome = readdirSync(pasta).find((n) => n.startsWith(`banco-${dia(0)}-`) && n.endsWith(".dump"));
    expect(nome).toBeDefined();
    const base = (nome ?? "").replace(/\.dump$/, "");
    expect(spawnSync("sha256sum", ["--check", `${base}.dump.sha256`], { cwd: pasta }).status).toBe(0);
    const contagens = readFileSync(join(pasta, `${base}.contagens.tsv`), "utf8");
    expect(contagens).toBe(PRINCIPAIS.map((t) => `${t}\t${NA_COPIA[t] ?? 0}\n`).join(""));
    expect(PRINCIPAIS).toContain("public.vendas");
    expect(PRINCIPAIS).toHaveLength(25);
    for (const n of antigos) expect(existsSync(join(pasta, n))).toBe(false);
    for (const n of guardados) expect(existsSync(join(pasta, n))).toBe(true);
    expect(readdirSync(pasta).filter((n) => n.includes("parcial"))).toEqual([]);
    expect(r.saida).toContain("com o sha256 e a contagem de 25 tabelas principais; 3 arquivos com mais de 14 dias apagados.");

    expect(comandos()).toContain("pg_dump --format=custom --no-password --file=");
    expect(comandos()).toContain("pg_restore --data-only --file=- ");
    expect(readFileSync(join(raiz, "simula", "ambiente-do-pg_dump"), "utf8")).toBe(
      `PGPASSWORD=${SENHA} PGHOST=aws-0-sa-east-1.pooler.supabase.com PGPORT=5432 PGUSER=postgres.abcdefghijklmnopqrst PGDATABASE=postgres PGSSLMODE=require\n`);
    for (const texto of [comandos(), r.saida]) {
      expect(texto).not.toContain("de-mentira");
      expect(texto).not.toContain("postgresql://");
    }
  }, 60_000);

  it("o pg_dump que falha não deixa cópia, nem pela metade, e as antigas ficam", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    const pasta = join(raiz, "backups", "banco");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "banco-2020-01-01-0330.dump"), "antigo");
    const r = rodar("backup-banco.sh", [], { SIMULA_FALHA: "1" });
    expect(r.status).toBe(1);
    expect(r.saida).toContain("o pg_dump falhou");
    expect(readdirSync(pasta).sort()).toEqual([".trava", "banco-2020-01-01-0330.dump"]);
  }, 60_000);
});

describe("testar-restauracao.sh banco", () => {
  it.each([
    ["o mesmo endereço do backup", () => ORIGEM, "de onde a cópia saiu"],
    ["o mesmo banco com outra opção no endereço", () => `${ORIGEM}?sslmode=verify-full`, "de onde a cópia saiu"],
    ["outra porta do projeto de onde a cópia saiu", () => endereco("postgres.abcdefghijklmnopqrst", "aws-0-sa-east-1.pooler.supabase.com", 6543, "x"), "de onde a cópia saiu"],
    ["o projeto do site pelo pooler", () => endereco("postgres.qgnbeuugklzzcevdzrvg", "aws-0-sa-east-1.pooler.supabase.com", 5432, "outra-de-mentira"), "projeto do Supabase do site"],
    ["o projeto do site pela conexão direta", () => endereco("postgres", "db.qgnbeuugklzzcevdzrvg.supabase.co", 5432, "outra-de-mentira"), "projeto do Supabase do site"],
  ])("recusa %s antes de se conectar", (_caso, alvo, motivo) => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    const r = rodar("testar-restauracao.sh", ["banco"], { ORA_RESTAURO_DB_URL: alvo() });
    expect(r.status).toBe(2);
    expect(r.saida).toContain("banco: RECUSADO");
    expect(r.saida).toContain(motivo);
    expect(r.saida).not.toContain("de-mentira");
    expect(comandos()).toBe("");
  }, 60_000);

  it("sem o Postgres de teste: diz o que falta e para", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    expect(rodar("backup-banco.sh", []).status).toBe(0);
    const r = rodar("testar-restauracao.sh", ["banco"]);
    expect(r.status).toBe(2);
    expect(r.saida).toContain("banco: nada foi feito. Falta:");
    expect(r.saida).toContain("um Postgres de teste, vazio, em ORA_RESTAURO_DB_URL");
    expect(comandos()).not.toContain("--dbname");
  }, 60_000);

  it("restaura a cópia mais recente num banco de teste vazio, sem apagar nada, e confere a contagem; reprova a que não confere", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`, `ORA_RESTAURO_DB_URL=${TESTE}`]);
    expect(rodar("backup-banco.sh", []).status).toBe(0);
    const certo = rodar("testar-restauracao.sh", ["banco"]);
    expect(certo.status, certo.saida).toBe(0);
    expect(certo.saida).toContain("banco: sha256 da cópia confere.");
    const falho = rodar("testar-restauracao.sh", ["banco"], { SIMULA_ERRO_RESTAURO: "1" });
    expect(falho.status).toBe(1);
    expect(falho.saida).toContain("pg_restore falhou");
    expect(falho.saida).not.toContain("banco: CONFERE");
    expect(certo.saida).toContain("banco:   public.vendas: 3 na cópia, 3 restauradas: confere");
    expect(certo.saida).toContain("banco: CONFERE");
    expect(comandos()).toMatch(/pg_restore --single-transaction --exit-on-error --no-password --dbname=restauro -- \S+banco-[\d-]+\.dump/);
    expect(comandos()).not.toContain("--clean");

    writeFileSync(join(raiz, "simula", "no-alvo.tsv"), noAlvo({ "public.vendas": 2 }));
    const diferente = rodar("testar-restauracao.sh", ["banco"]);
    expect(diferente.status).toBe(1);
    expect(diferente.saida).toContain("banco:   public.vendas: 3 na cópia, 2 restauradas: NÃO CONFERE");
    expect(diferente.saida).toContain("banco: NÃO CONFERE: 1 tabelas principais");
    for (const r of [certo, diferente]) expect(r.saida).not.toContain("de-mentira");
  }, 60_000);

  it("não restaura num banco de teste que já tem tabelas, nem uma cópia alterada depois do backup", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`, `ORA_RESTAURO_DB_URL=${TESTE}`]);
    expect(rodar("backup-banco.sh", []).status).toBe(0);
    const cheio = rodar("testar-restauracao.sh", ["banco"], { SIMULA_TABELAS_NO_ALVO: "12" });
    expect(cheio.status).toBe(2);
    expect(cheio.saida).toContain("o banco de teste já tem 12 objetos ou esquemas de usuário");
    const pasta = join(raiz, "backups", "banco");
    const dump = readdirSync(pasta).find((n) => n.endsWith(".dump")) ?? "";
    appendFileSync(join(pasta, dump), "mexido");
    const mexido = rodar("testar-restauracao.sh", ["banco"]);
    expect(mexido.status).toBe(1);
    expect(mexido.saida).toContain("cópia corrompida");
    expect(comandos()).not.toContain("--dbname");
  }, 60_000);
});
