// O executável da IA (ADR-031) sem chave e com o cofre fora do ar: diz o que falta e termina sem chamar nada; o cofre
// que não abre PARA a rodada (a IA é nova: não há chave do ambiente "de antes" para seguir), sem segredo no log. A limpeza
// dos textos não depende da chave da Anthropic. Chaves e organização FICTÍCIAS; nada sai para a rede além do endereço
// local que recusa a conexão.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function rodar(argumentos: string[] = [], ambiente: Record<string, string> = {}) {
  const pastaVazia = mkdtempSync(join(tmpdir(), "ora5g-ia-"));
  try {
    const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    return spawnSync(process.execPath, ["src/executar-ia.ts", ...argumentos], {
      cwd: raiz, encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ORA_PASTA_AMBIENTE: pastaVazia, ...ambiente },
    });
  } finally {
    rmSync(pastaVazia, { recursive: true, force: true });
  }
}

const INFRA = "NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, ORA_ORGANIZACAO_ID";
const CHAVE_DA_ANTHROPIC = `chave-ficticia-da-anthropic-${"0".repeat(24)}`;
const CHAVE_SECRETA = "chave-secreta-ficticia-do-teste-0123456789";
const COFRE_FORA_DO_AR = { NEXT_PUBLIC_SUPABASE_URL: "https://127.0.0.1:9", SUPABASE_SECRET_KEY: CHAVE_SECRETA, ORA_ORGANIZACAO_ID: "00000000-0000-4000-8000-000000000001" };

describe("sem chave, o worker da IA fica desligado e não chama nada", () => {
  it("nada no ambiente: aguardando chave, com o que falta pelo nome", () => {
    const r = rodar();
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(new RegExp(`worker da IA desligado: aguardando chave; falta ${INFRA}, ANTHROPIC_API_KEY\\n$`));
  });

  it("a chave sem a infraestrutura: diz o que falta, sem a chave no log", () => {
    const r = rodar([], { ANTHROPIC_API_KEY: CHAVE_DA_ANTHROPIC });
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(new RegExp(`worker da IA desligado: falta ${INFRA}\\n$`));
    expect(r.stdout).not.toContain(CHAVE_DA_ANTHROPIC);
  });

  it("a chave fora do formato: desligado, pelo nome, sem o valor", () => {
    const torta = `chave"ficticia-com-aspas-${"1".repeat(20)}`;
    const r = rodar([], { ANTHROPIC_API_KEY: torta });
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(/worker da IA desligado: ANTHROPIC_API_KEY fora do formato \(confira em Integrações\)\n$/);
    expect(r.stdout).not.toContain(torta);
  });

  it("a limpeza dos textos só precisa do banco (não da chave da Anthropic)", () => {
    const r = rodar(["--limpar"]);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(new RegExp(`limpeza da IA desligada: falta ${INFRA}\\n$`));
  });
});

describe("com o cofre fora do ar, o worker da IA para (não segue com o ambiente) e não mostra segredo", () => {
  it("a rodada: erro, nada chamado, mesmo com a chave no ambiente", () => {
    const r = rodar([], { ...COFRE_FORA_DO_AR, ANTHROPIC_API_KEY: CHAVE_DA_ANTHROPIC });
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toMatch(/worker da IA: o cofre das integrações não abriu \(.+\); nada foi chamado\n$/);
    expect(r.stderr).not.toContain(CHAVE_SECRETA);
    expect(r.stderr).not.toContain(CHAVE_DA_ANTHROPIC);
  });

  it("a limpeza: erro com a mensagem segura", () => {
    const r = rodar(["--limpar"], COFRE_FORA_DO_AR);
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toMatch(/limpeza da IA falhou: .+\n$/);
    expect(r.stderr).not.toContain(CHAVE_SECRETA);
  });
});
