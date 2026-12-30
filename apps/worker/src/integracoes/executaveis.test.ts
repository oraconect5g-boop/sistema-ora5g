// Os executáveis que leem o cofre da central (INTEG-CENTRAL; ADR-026): sem credencial, cada um diz o que falta e termina
// sem erro, sem chamar nada (o leitor fica só com o ambiente vazio). O da conferência não está agendado. Com o cofre fora
// do ar (um endereço local que recusa a conexão), os workers em uso seguem com as chaves do ambiente: avisam no log, sem
// segredo, e não param (pedido da sessão principal, 03/12 21:05).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function rodar(executavel: string, ambiente: Record<string, string> = {}, opcoes: { argumentos?: string[]; antes?: string } = {}) {
  const pastaVazia = mkdtempSync(join(tmpdir(), "ora5g-integracoes-"));
  try {
    const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const carregar = opcoes.antes ? ["--import", "data:text/javascript," + encodeURIComponent(opcoes.antes)] : [];
    return spawnSync(process.execPath, [...carregar, executavel, ...(opcoes.argumentos ?? [])], {
      cwd: raiz, encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ORA_PASTA_AMBIENTE: pastaVazia, ...ambiente },
    });
  } finally {
    rmSync(pastaVazia, { recursive: true, force: true });
  }
}

describe("sem credencial, os executáveis que leem o cofre dizem o que falta e terminam sem erro", () => {
  it("a conferência das integrações", () => {
    const r = rodar("src/executar-integracoes.ts");
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(/conferência das integrações desligada: falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, ORA_ORGANIZACAO_ID\n$/);
  });

  it("a Ora Connect (lê as chaves da Nogle pelo cofre)", () => {
    const r = rodar("src/executar-connect.ts");
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(/worker da Ora Connect desligado: falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, ORA_ORGANIZACAO_ID, NOGLE_API_BASE_URL/);
  });

  it("os pagamentos (leem as chaves da Asaas pelo cofre)", () => {
    const r = rodar("src/executar-pagamentos.ts");
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toMatch(/worker dos pagamentos desligado: falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, NEXT_PUBLIC_APP_URL, ASAAS_API_KEY, ASAAS_EMAIL_DOS_AVISOS\n$/);
  });

  it("a Ora Connect com o tipo da chave fora da lista (15/12): diz \"fora da lista\", sem o valor, e só franquia ou pdv pedem a secundária", () => {
    const antes = "worker da Ora Connect desligado: falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, ORA_ORGANIZACAO_ID, NOGLE_API_BASE_URL";
    for (const tipo of ["Marca", "chave-colada-no-campo-errado-0123456789"]) {
      const r = rodar("src/executar-connect.ts", { NOGLE_AUTH_KEY_TYPE: tipo });
      expect([r.status, r.stderr], tipo).toEqual([0, ""]);
      expect(r.stdout.endsWith(`${antes}, NOGLE_ACCESS_KEY, NOGLE_OPERACOES_HABILITADAS; NOGLE_AUTH_KEY_TYPE fora da lista (marca, franquia, pdv)\n`), r.stdout).toBe(true);
      expect(r.stdout, tipo).not.toContain(tipo);
    }
    const semTipo = rodar("src/executar-connect.ts");
    expect(semTipo.stdout.endsWith(`${antes}, NOGLE_AUTH_KEY_TYPE, NOGLE_ACCESS_KEY, NOGLE_OPERACOES_HABILITADAS\n`), semTipo.stdout).toBe(true);
    const franquia = rodar("src/executar-connect.ts", { NOGLE_AUTH_KEY_TYPE: "franquia" });
    expect([franquia.status, franquia.stderr]).toEqual([0, ""]);
    expect(franquia.stdout.endsWith(`${antes}, NOGLE_ACCESS_KEY, NOGLE_SECONDARY_KEY, NOGLE_OPERACOES_HABILITADAS\n`), franquia.stdout).toBe(true);
  });
});

// O banco do cofre num endereço local que recusa a conexão; a chave secreta e a organização FICTÍCIAS.
const CHAVE_FICTICIA = "chave-secreta-ficticia-do-teste-0123456789";
const COFRE_FORA_DO_AR = { NEXT_PUBLIC_SUPABASE_URL: "https://127.0.0.1:9", SUPABASE_SECRET_KEY: CHAVE_FICTICIA, ORA_ORGANIZACAO_ID: "00000000-0000-4000-8000-000000000001" };
const AVISO_DO_COFRE = /aviso: o cofre das integrações não abriu \(.+\); seguindo com as chaves do ambiente/;

describe("com o cofre fora do ar, Ora Connect e pagamentos usam o ambiente com aviso", () => {
  it("a Ora Connect: avisa e lê do ambiente (o endereço e o tipo da chave da Nogle vêm de lá)", () => {
    const r = rodar("src/executar-connect.ts", { ...COFRE_FORA_DO_AR, NOGLE_API_BASE_URL: "https://nogle.exemplo.invalid", NOGLE_AUTH_KEY_TYPE: "marca" });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(new RegExp(`worker da Ora Connect: ${AVISO_DO_COFRE.source}`));
    expect(r.stdout).toMatch(/worker da Ora Connect desligado: falta NOGLE_ACCESS_KEY, NOGLE_OPERACOES_HABILITADAS\n$/);
    expect(r.stdout + r.stderr).not.toContain(CHAVE_FICTICIA);
  });

  it("os pagamentos: avisam e leem do ambiente (o endereço do site vem de lá; o ambiente da Asaas sai da chave)", () => {
    const r = rodar("src/executar-pagamentos.ts", { ...COFRE_FORA_DO_AR, NEXT_PUBLIC_APP_URL: "https://site.exemplo.invalid" });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(new RegExp(`worker dos pagamentos: ${AVISO_DO_COFRE.source}`));
    expect(r.stdout).toMatch(/worker dos pagamentos desligado: falta ASAAS_API_KEY, ASAAS_EMAIL_DOS_AVISOS\n$/);
    expect(r.stdout + r.stderr).not.toContain(CHAVE_FICTICIA);
  });
});

describe("as novas filas consultam somente as chaves do próprio canal", () => {
  it.each(["medicao", "whatsapp", "marketplaces"])("%s interrompe a rodada em falha do cofre", arquivo => {
    const antes = `globalThis.fetch = async () => new Response("", {status: 503})`;
    const r = rodar("src/executar-" + arquivo + ".ts", COFRE_FORA_DO_AR, { antes });
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe("Cofre das integrações indisponível. A fila não foi processada.");
    expect(r.stderr).not.toContain(CHAVE_FICTICIA);
  });

  it.each([
    { arquivo: "medicao", nome: "GA4_MEASUREMENT_ID", faltante: "GA4_API_SECRET" },
    { arquivo: "whatsapp", nome: "WHATSAPP_GRAPH_API_VERSION", faltante: "WHATSAPP_ACCESS_TOKEN" },
    { arquivo: "marketplaces", nome: "MERCADOLIVRE_APP_ID", faltante: "MERCADOLIVRE_CLIENT_SECRET" },
  ])("$arquivo consulta o cofre e conserva uma configuração parcial parada", ({ arquivo, nome, faltante }) => {
    const antes = `globalThis.fetch = async (url, opcoes) => {
      if (new URL(url).pathname !== "/rest/v1/rpc/integracoes_cofre_ler") {
        console.error("Operação inesperada na conferência");
        return new Response("", {status: 503});
      }
      const { p_nomes } = JSON.parse(opcoes.body);
      console.log("Nomes consultados:", p_nomes.join(","));
      return Response.json({[${JSON.stringify(nome)}]: "fora do formato!"});
    }`;
    const r = rodar("src/executar-" + arquivo + ".ts", COFRE_FORA_DO_AR, { argumentos: ["--conferir"], antes });
    expect([r.status, r.stderr]).toEqual([0, ""]);
    const [consultados] = r.stdout.split("\n");
    expect(consultados).toContain(nome);
    expect(consultados).not.toContain("ASAAS_API_KEY");
    expect(r.stdout).toContain(faltante);
    expect(r.stdout).not.toContain("fora do formato!");
  });

  it.each([
    { arquivo: "medicao", canal: "google", texto: "Google Analytics", valores: { GA4_MEASUREMENT_ID: "G-TEST1", GA4_API_SECRET: "apenas-fixture" } },
    { arquivo: "whatsapp", canal: "whatsapp", texto: "WhatsApp", valores: {
      WHATSAPP_GRAPH_API_VERSION: "v23.0", WHATSAPP_BUSINESS_ACCOUNT_ID: "12345", WHATSAPP_PHONE_NUMBER_ID: "123456",
      WHATSAPP_ACCESS_TOKEN: "token-ficticio-conferencia", WHATSAPP_APP_SECRET: "segredo-ficticio-conferencia", WHATSAPP_WEBHOOK_VERIFY_TOKEN: "verificacao-ficticia-sem-uso",
    } },
    { arquivo: "marketplaces", canal: "mercado_livre", texto: "mercado_livre", valores: {
      MERCADOLIVRE_APP_ID: "12345", MERCADOLIVRE_CLIENT_SECRET: "apenas-fixture", MERCADOLIVRE_REDIRECT_URI: "https://exemplo.invalid/api/marketplaces/mercadolivre/retorno",
    } },
  ])("$arquivo com configuração completa do cofre mantém a fila parada por padrão", ({ arquivo, canal, texto, valores }) => {
    const antes = `globalThis.fetch = async (url) => {
      if (new URL(url).pathname !== "/rest/v1/rpc/integracoes_cofre_ler") {
        console.error("Fila ou provedor alcançado sem autorização");
        return new Response("", {status: 503});
      }
      return Response.json(${JSON.stringify(valores)});
    }`;
    const env = { ...COFRE_FORA_DO_AR, APP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64") };
    const r = rodar("src/executar-" + arquivo + ".ts", env, { antes });
    expect(r.status).toBe(0);
    expect(r.stderr.trim()).toBe(`FILA_PAUSADA_CENTRAL canal=${canal} motivo=processamento_sem_liberacao`);
    expect(r.stdout).toContain(texto + ": configuração conferida, fila parada.");
    const previa = rodar("src/executar-" + arquivo + ".ts", env, { antes, argumentos: ["--conferir"] });
    expect([previa.status, previa.stderr]).toEqual([0, ""]);
    expect(previa.stdout).toContain(texto + ": configuração conferida, fila parada.");
  });
});

describe("reconsulta restrita falha fechada antes da reserva",()=>{
  it.each(["erro","sem_chave","tipo_errado"])("%s: cofre é obrigatório mesmo se ambiente contém credenciais",caso=>{
    const chave = "chave-ficticia-ambiente";
    const antes = `globalThis.fetch = async (url) => {
      if(new URL(url).pathname!=="/rest/v1/rpc/integracoes_cofre_ler"){console.error("CHAMADA_EXTRA");throw new Error("proibido")}
      const caso=${JSON.stringify(caso)};
      return caso==="erro"?new Response("",{status:503}):new Response(JSON.stringify(caso==="sem_chave"?{NOGLE_AUTH_KEY_TYPE:"marca"}:{NOGLE_AUTH_KEY_TYPE:"pdv",NOGLE_ACCESS_KEY:"chave-ficticia-cofre"}),{status:200,headers:{"Content-Type":"application/json"}});
    }`;
    const r=rodar("src/executar-connect.ts",{...COFRE_FORA_DO_AR,NOGLE_ACCESS_KEY:chave,NOGLE_AUTH_KEY_TYPE:"marca",
      NOGLE_API_BASE_URL:"https://nogle.exemplo.invalid",NOGLE_OPERACOES_HABILITADAS:"recarga",
      NOGLE_GET_COM_CORPO:"documentado",NOGLE_CONSULTA_PAGAMENTO:"habilitada"},
      {antes,argumentos:["--reconsultar-recargas","1","a".repeat(64)]});
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("configuração do cofre não comprovada. Nenhuma reserva ou chamada à Nogle.");
    expect(r.stdout+r.stderr).not.toContain("CHAMADA_EXTRA");
    expect(r.stdout+r.stderr).not.toContain(chave);
    expect(r.stdout+r.stderr).not.toContain("chave-ficticia-cofre");
  });
});
