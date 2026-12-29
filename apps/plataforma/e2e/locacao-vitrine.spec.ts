import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test.skip(Boolean(process.env.ORA_E2E_URL), "Somente build local com fixture descartável");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const app = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
let filho: ChildProcess | undefined;
let origem = "", logs = "";

test.beforeAll(async () => {
  // Next pode carregar .env de disco mesmo com env sanitizado: recusar se alguma configuração local existir.
  for (const nome of [".env",".env.local",".env.production",".env.production.local"]) {
    expect(existsSync(app+nome), "A fixture não pode ler configuração local").toBe(false);
  }
  const reserva = createServer();
  await new Promise<void>((ok, falha) => reserva.listen(0,"127.0.0.1",ok).on("error",falha));
  const endereco = reserva.address();
  if (!endereco || typeof endereco==="string") throw new Error("Porta loopback indisponível");
  const porta = endereco.port;
  await new Promise<void>((ok, falha) => reserva.close(e=>e?falha(e):ok()));
  origem = `http://127.0.0.1:${porta}`;
  filho = spawn(process.execPath, [require.resolve("next/dist/bin/next"),"start","-H","127.0.0.1","-p",String(porta)], {
    cwd: app,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8",
      NODE_OPTIONS: `--import=${fileURLToPath(new URL("./locacao-vitrine.fixture.mjs",import.meta.url))}`,
      APP_ENV: "development", NEXT_PUBLIC_APP_URL: origem,
      NEXT_PUBLIC_SUPABASE_URL: "https://ora-fixture.invalid",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture-ficticia",
      LOJA_ONLINE_ORGANIZACAO: uuid(1), NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
    stdio: ["ignore","pipe","pipe"],
  });
  filho.stdout?.on("data", d=>{ logs+=String(d); });
  filho.stderr?.on("data", d=>{ logs+=String(d); });
  await expect.poll(()=>logs.includes("Ready in"),{timeout:15000}).toBe(true);
  expect(filho.exitCode).toBeNull();
});
test.afterAll(async () => {
  if (filho && filho.exitCode===null) {
    const f=filho;
    await new Promise<void>(ok=>{ f.once("exit",()=>ok()); f.kill("SIGTERM"); });
  }
  expect(logs).not.toContain("FIXTURE-LOCACAO: leitura não prevista bloqueada");
});

test("iPhone e Android: oferta exata, entrada editável, acessório separado; nada enviado", async ({ page }) => {
  const bloqueados: string[]=[];
  await page.route("**/*", async rota=>{
    const pedido=rota.request();
    if(new URL(pedido.url()).origin!==origem || !["GET","HEAD"].includes(pedido.method())){
      bloqueados.push(pedido.method()); return rota.abort();
    }
    return rota.continue();
  });
  const ir = async (caminho: string) => {
    const r = await page.goto(origem+caminho);
    expect(r?.status()).toBe(200);
  };
  const semEnvio = async () => {
    await expect(page.locator("main form")).toHaveCount(0);
    await expect(page.locator("main input[name=cpf], main input[type=file]")).toHaveCount(0);
    await expect(page.getByText("Não há aprovação, solicitação registrada ou reserva de estoque nesta tela.",{exact:false})).toBeVisible();
    const comercial=page.getByRole("link",{name:"Abrir atendimento comercial no WhatsApp"});
    await expect(comercial).toBeVisible();
    expect(await comercial.getAttribute("href")).toMatch(/^https:\/\/api\.whatsapp\.com\/message\//);
    // Só inspeciona href, nunca segue o link externo.
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(()=>document.documentElement.clientWidth));
  };
  await ir("/loja?busca=fictício");
  const catalogo=page.getByRole("list",{name:"Produtos"});
  await expect(catalogo.getByRole("link",{name:/Solicitar análise/})).toHaveCount(2);
  await expect(catalogo.getByRole("link",{name:"Solicitar análise de Capa fictícia"})).toHaveCount(0);
  for(const [n,nome,entrada] of [[101,"iPhone fictício","479,70"],[102,"Galaxy fictício","329,70"]] as const){
    await catalogo.getByRole("link",{name:`Solicitar análise de ${nome}`}).click();
    await expect(page.getByRole("heading",{name:nome})).toBeVisible();
    const variante=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Versão A"})});
    const oferta=variante.getByRole("listitem").filter({hasText:"Loja fictícia B"});
    const cta=oferta.getByRole("link",{name:"Solicitar análise"});
    await expect(cta).toHaveAttribute("href",`/loja/${uuid(n)}/analise?variante=${uuid(n*10+1)}&loja=${uuid(12)}`);
    await expect(oferta.getByRole("button",{name:"Pôr no carrinho"})).toBeVisible();
    await cta.click();
    await expect(page).toHaveURL(new RegExp(`/loja/${uuid(n)}/analise\\?variante=${uuid(n*10+1)}&loja=${uuid(12)}$`));
    await expect(page.getByText("Versão escolhida: Versão A")).toBeVisible();
    await expect(page.getByText("Loja escolhida: Loja fictícia B")).toBeVisible();
    const campo=page.getByLabel(/Entrada sugerida/);
    await expect(campo).toHaveValue(entrada);
    await campo.fill("300,50");
    await expect(page.getByText(/Entrada informada: R\$\s*300,50/)).toBeVisible();
    await semEnvio();
    await campo.fill("-1");
    await expect(campo).toHaveAttribute("aria-invalid","true");
    await expect(page.getByRole("link",{name:"Abrir atendimento comercial no WhatsApp"})).toHaveCount(0);
    await campo.fill("0");
    await semEnvio();
    await ir("/loja?busca=fictício");
  }
  await ir(`/loja/${uuid(101)}`);
  const planoSemEstoque=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Versão A"})})
    .getByRole("listitem").filter({hasText:"Loja fictícia A"});
  await expect(planoSemEstoque.getByText("Sem estoque agora")).toBeVisible();
  await expect(planoSemEstoque.getByRole("button",{name:"Pôr no carrinho"})).toHaveCount(0);
  await planoSemEstoque.getByRole("link",{name:"Solicitar análise"}).click();
  await expect(page.getByText("Sem estoque nesta loja no momento.")).toBeVisible();
  await expect(page.getByText(/Há um plano cadastrado/)).toBeVisible();
  await semEnvio();
  await ir(`/loja/${uuid(101)}`);
  const estoqueSemPlano=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Versão B"})})
    .getByRole("listitem").filter({hasText:"Loja fictícia A"});
  await expect(estoqueSemPlano.getByRole("button",{name:"Pôr no carrinho"})).toBeVisible();
  await estoqueSemPlano.getByRole("link",{name:"Solicitar análise"}).click();
  await expect(page.getByText(/Não há plano ativo cadastrado/)).toBeVisible();
  await expect(page.getByText("Sem estoque nesta loja no momento.")).toHaveCount(0);
  await semEnvio();
  await ir(`/loja/${uuid(101)}`);
  const semEstoque=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Versão B"})})
    .getByRole("listitem").filter({hasText:"Loja fictícia B"});
  await expect(semEstoque.getByText("Sem estoque agora")).toBeVisible();
  await expect(semEstoque.getByRole("button",{name:"Pôr no carrinho"})).toHaveCount(0);
  await semEstoque.getByRole("link",{name:"Solicitar análise"}).click();
  await expect(page.getByText("Sem estoque nesta loja no momento.")).toBeVisible();
  await expect(page.getByText(/Não há plano ativo cadastrado/)).toBeVisible();
  await semEnvio();
  await ir(`/loja/${uuid(103)}`);
  await expect(page.getByRole("link",{name:"Solicitar análise"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Pôr no carrinho"}).first()).toBeVisible();
  await ir("/loja");
  const boleto=page.locator("#credito").getByRole("link",{name:"Pedir análise de crédito",exact:true});
  await expect(boleto).toBeVisible();
  expect(await boleto.getAttribute("href")).toMatch(/^https:\/\/api\.whatsapp\.com\/message\//);
  expect(bloqueados).toEqual([]);
});
