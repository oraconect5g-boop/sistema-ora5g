// Os scripts do banco (ORA-QUAL-005): deploy/homologacao/backup-banco.sh e a parte do banco do testar-restauracao.sh, com
// o pg_dump, o pg_restore e o psql SIMULADOS (postgres-simulado.sh) numa pasta temporária. Prova que, sem o pg_dump ou sem
// o endereço, nada é feito; que o endereço e a senha nunca aparecem na tela nem na linha de comando; que a cópia, o sha256,
// a contagem e a retenção de 14 dias saem certos; e que a restauração recusa o banco de origem e o projeto do site antes de
// se conectar, exige um banco de teste vazio e confere a contagem. Nada de rede nem de banco de verdade.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  it("recolhe a etapa interrompida só após uma cópia boa, preservando arquivos estranhos e links", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    const pasta = join(raiz, "backups", "banco");
    const dump = "banco-2026-12-15-033000000000000.dump";
    const etapa = join(pasta, ".etapa.a1234567");
    mkdirSync(etapa, { recursive: true });
    writeFileSync(join(etapa, dump), Buffer.alloc(1024));
    const alheia = join(pasta, ".etapa.b1234567");
    mkdirSync(alheia);
    writeFileSync(join(alheia, "guardar.txt"), "guardar");
    symlinkSync(alheia, join(pasta, ".etapa.c1234567"));
    symlinkSync(join(etapa, dump), join(alheia, dump));
    expect(rodar("backup-banco.sh", [], { SIMULA_FALHA: "1" }).status).toBe(1);
    expect(readFileSync(join(etapa, dump))).toHaveLength(1024);
    const r = rodar("backup-banco.sh", []);
    expect(r.status, r.saida).toBe(0);
    expect(existsSync(etapa)).toBe(false);
    expect(readFileSync(join(pasta, ".etapa.c1234567", "guardar.txt"), "utf8")).toBe("guardar");
    expect(readdirSync(alheia).sort()).toEqual([dump, "guardar.txt"]);
  }, 60_000);

  it("termina a publicação de uma etapa assinada interrompida após mover as contagens", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    expect(rodar("backup-banco.sh", []).status).toBe(0);
    const pasta = join(raiz, "backups", "banco");
    const nome = readdirSync(pasta).find((item) => item.endsWith(".dump"));
    if (!nome) throw new Error("dump ausente");
    const etapa = join(pasta, ".etapa.a1234567");
    mkdirSync(etapa);
    renameSync(join(pasta, nome), join(etapa, nome));
    renameSync(join(pasta, `${nome}.sha256`), join(etapa, `${nome}.sha256`));
    const r = rodar("backup-banco.sh", []);
    expect(r.status, r.saida).toBe(0);
    expect(existsSync(etapa)).toBe(false);
    expect(readdirSync(pasta).filter((item) => item.endsWith(".dump"))).toHaveLength(2);
    expect(spawnSync("sha256sum", ["--check", `${nome}.sha256`], { cwd: pasta }).status).toBe(0);
  }, 60_000);

  it("conserva uma etapa assinada divergente sem expor o dump danificado como cópia completa", () => {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`]);
    expect(rodar("backup-banco.sh", []).status).toBe(0);
    const pasta = join(raiz, "backups", "banco");
    const nome = readdirSync(pasta).find((item) => item.endsWith(".dump"));
    if (!nome) throw new Error("dump ausente");
    const etapa = join(pasta, ".etapa.a1234567");
    mkdirSync(etapa);
    renameSync(join(pasta, nome), join(etapa, nome));
    appendFileSync(join(etapa, nome), "interrompido");
    const r = rodar("backup-banco.sh", []);
    expect(r.status, r.saida).toBe(0);
    expect(r.saida).toContain("etapa com assinatura divergente preservada");
    expect(existsSync(join(pasta, nome))).toBe(false);
    expect(existsSync(join(etapa, nome))).toBe(true);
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

// O executor de Storage é substituído por uma cópia de disco com os mesmos nomes de saída.
// A gravação do vínculo, a seleção do par e a conciliação passam pelos scripts de operação.
describe("testar-restauracao.sh tudo", () => {
  function prepararConjunto() {
    preparar([`ORA_BACKUP_DB_URL=${ORIGEM}`, `ORA_RESTAURO_DB_URL=${TESTE}`]);
    const simula = join(raiz, "simula");
    const objetos: [string, string][] = [["produtos", "azul/foto.png"], ["os", "peça.png"]];
    const registrarObjetos = (itens: [string, string][], tamanho = 1) =>
      writeFileSync(join(simula, "objetos.jsonl"), itens.map(([bucket, nome]) => JSON.stringify([bucket, nome, tamanho, null])).join("\n") + "\n");
    registrarObjetos(objetos);
    writeFileSync(join(simula, "copia.sql"), copiaSql.replace("COPY storage.objects (id, nome) FROM stdin;\n",
      "COPY storage.objects (id, nome) FROM stdin;\n1\tum\n2\tdois\n"));
    writeFileSync(join(simula, "no-alvo.tsv"), noAlvo({ "storage.objects": objetos.length }));
    const banco = rodar("backup-banco.sh", []);
    expect(banco.status, banco.saida).toBe(0);

    const dia = diaDe(new Date());
    const pasta = join(raiz, "backups", "fotos", dia);
    const origem = join(simula, "fotos");
    const linhas = [
      `# Cópia das fotos e documentos do Storage (ORA-QUAL-005), feita em ${dia}T12:00:00Z: 2 arquivos, 0 falhas.`,
      "caminho\ttamanho\tsha256\tdata",
    ];
    for (const [bucket, nome] of objetos) {
      const arquivo = join(origem, bucket, nome);
      mkdirSync(dirname(arquivo), { recursive: true });
      writeFileSync(arquivo, "x");
      linhas.push(`${bucket}/${nome}\t1\t${createHash("sha256").update("x").digest("hex")}\t-`);
    }
    writeFileSync(join(origem, "manifesto.tsv"), linhas.join("\n") + "\n");
    const worker = join(raiz, "homologacao", "plataforma", "apps", "worker", "src");
    mkdirSync(worker, { recursive: true });
    writeFileSync(join(worker, "executar-backup-fotos.ts"),
      `if (!require("node:fs").fstatSync(9).isFile()) throw Error("trava não herdada"); require("node:fs").cpSync(${JSON.stringify(origem)}, ${JSON.stringify(pasta)}, { recursive: true });`);
    const fotos = rodar("backup-fotos.sh", []);
    expect(fotos.status, fotos.saida).toBe(0);
    return { pasta, registrarObjetos };
  }

  it("confere o par gravado e reprova um caminho trocado mesmo com a mesma contagem", () => {
    const { registrarObjetos } = prepararConjunto();
    const aprovado = rodar("testar-restauracao.sh", []);
    expect(aprovado.status, aprovado.saida).toBe(0);
    expect(aprovado.saida).toContain("2 objetos no banco, 2 arquivos no manifesto; 0 sem arquivo e 0 sem objeto no banco.");
    expect(aprovado.saida).toContain("conjunto: CONFERE");
    registrarObjetos([["produtos", "azul/foto.png"], ["os", "peça.png"]], 2);
    const alterado = rodar("testar-restauracao.sh", ["tudo"]);
    expect(alterado.status).toBe(1);
    expect(alterado.saida).toContain("2 objetos com tamanho ou data diferentes");
    registrarObjetos([["outro", "azul/foto.png"], ["os", "peça.png"]]);
    const trocado = rodar("testar-restauracao.sh", ["tudo"]);
    expect(trocado.status).toBe(1);
    expect(trocado.saida).toContain("1 sem arquivo e 1 sem objeto no banco");
  }, 60_000);

  it("confere o par local mais recente íntegro sem abrir banco e aponta geração posterior incompleta", () => {
    const { pasta } = prepararConjunto();
    const base = join(raiz, "backups", "banco");
    writeFileSync(join(base, "banco-2999-01-01-101000000000000.dump"), "incompleto");
    const antes = comandos();
    const resultado = rodar("testar-restauracao.sh", ["conferir-ultimo-par"]);
    expect(resultado.status, resultado.saida).toBe(0);
    expect(resultado.saida).toContain("Gerações mais recentes descartadas: 1");
    expect(comandos()).toBe(antes);
    appendFileSync(join(pasta, "os", "peça.png"), "x");
    const falha = rodar("testar-restauracao.sh", ["conferir-ultimo-par"]);
    expect(falha.status).toBe(1);
    expect(falha.saida).toContain("Nenhum par local íntegro");
    expect(comandos()).toBe(antes);
  }, 60_000);

  it("reprova fotos de outro dia, uma tentativa parcial e geração sem vínculo antes de restaurar o banco", () => {
    const { pasta } = prepararConjunto();
    renameSync(pasta, join(dirname(pasta), "2000-01-01"));
    mkdirSync(`${pasta}.parcial`);
    const parcial = rodar("testar-restauracao.sh", ["tudo"]);
    expect(parcial.status).toBe(1);
    expect(parcial.saida).toContain("falta o par completo");
    expect(rodar("testar-restauracao.sh", ["fotos"]).status).toBe(0);
    renameSync(join(dirname(pasta), "2000-01-01"), pasta);
    expect(rodar("testar-restauracao.sh", ["tudo"]).status).toBe(1);
    rmSync(`${pasta}.parcial`, { recursive: true });
    const banco = join(raiz, "backups", "banco");
    const [vinculo] = readdirSync(banco).filter((nome) => nome.endsWith(".conjunto.sha256"));
    if (!vinculo) throw new Error("vínculo da cópia não foi criado");
    rmSync(join(banco, vinculo));
    expect(rodar("testar-restauracao.sh", ["tudo"]).status).toBe(1);
    expect(comandos()).not.toContain("--dbname");
    expect(rodar("testar-restauracao.sh", ["banco"]).status).toBe(0);
  }, 60_000);

  it("recusa outro manifesto completo no mesmo dia e uma consulta de objetos que falha", () => {
    const { pasta } = prepararConjunto();
    rmSync(join(raiz, "simula", "objetos.jsonl"));
    const consulta = rodar("testar-restauracao.sh", ["tudo"]);
    expect(consulta.status).toBe(1);
    expect(consulta.saida).toContain("inventário do banco e das fotos divergente ou indisponível");
    const manifesto = join(pasta, "manifesto.tsv");
    writeFileSync(manifesto, readFileSync(manifesto, "utf8").replace("T12:00:00Z", "T13:00:00Z"));
    const trocado = rodar("testar-restauracao.sh", ["tudo"]);
    expect(trocado.status).toBe(1);
    expect(trocado.saida).toContain("não pertencem ao par registrado");
  }, 60_000);
});
