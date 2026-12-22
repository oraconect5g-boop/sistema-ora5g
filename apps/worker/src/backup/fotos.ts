// A cópia das fotos e documentos do Storage (ORA-QUAL-005; D-044 e D-027 do proprietário, 14/12/2026: perder no máximo
// um dia; o servidor guarda toda noite uma cópia por 14 dias). Só LÊ o Storage: lista os buckets e as pastas e baixa cada
// arquivo pela biblioteca do Supabase (o tipo StorageSoLeitura só tem listar e baixar; nada que grave ou apague lá).
// Grava em <raiz>/AAAA-MM-DD/<bucket>/<caminho>. O arquivo que não mudou desde a cópia anterior (o mesmo tamanho e a mesma
// data no Storage) vira link físico para ela, sem baixar de novo: o disco guarda uma vez só o que se repete nos 14 dias.
// O manifesto.tsv de cada cópia tem o caminho, o tamanho, o sha256 e a data de cada arquivo; o
// deploy/homologacao/testar-restauracao.sh confere a cópia contra ele. Depois de uma cópia SEM falhas, apaga só as cópias
// LOCAIS com mais de 14 dias. Os arquivos copiados ficam só para leitura (os links ligam os dias entre si).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { mensagemSegura } from "../identidade.ts";

export const DIAS_GUARDADOS = 14;
export const MANIFESTO = "manifesto.tsv";
const POR_PAGINA = 100;
const PRAZO_MS = 120_000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

type Resposta<T> = { data: T | null; error: unknown };
type Prazo = { signal: AbortSignal };
export type ItemDaLista = { name: string; id: string | null; updated_at: string | null; metadata: { size?: number } | null };
/** O que a cópia usa do Storage da biblioteca do Supabase: listar e baixar. O cliente de verdade cabe aqui; nada que grave. */
export interface StorageSoLeitura {
  listBuckets(): Promise<Resposta<{ id: string }[]>>;
  from(bucket: string): {
    list(pasta: string, opcoes: { limit: number; offset: number; sortBy: { column: string; order: string } }, parametros: Prazo): Promise<Resposta<ItemDaLista[]>>;
    download(caminho: string, opcoes: undefined, parametros: Prazo): PromiseLike<Resposta<{ arrayBuffer(): Promise<ArrayBuffer> }>>;
  };
}

export type ArquivoDaCopia = { caminho: string; tamanho: number; sha256: string; data: string };
export type FalhaDaCopia = { caminho: string; motivo: string };
export type ResumoDaCopia = {
  pasta: string; buckets: number; arquivos: number; baixados: number; ligados: number; bytesBaixados: number;
  falhas: FalhaDaCopia[]; apagadas: string[];
};
type Achado = { bucket: string; caminho: string; tamanho: number | null; data: string | null };

/** A data do dia no relógio do servidor (AAAA-MM-DD), que dá o nome da pasta da cópia. */
export function diaDe(data: Date): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${dois(data.getMonth() + 1)}-${dois(data.getDate())}`;
}

// Nome que pode virar pasta ou arquivo sem sair da cópia nem quebrar o manifesto: nada de "." e "..", barra, barra
// invertida ou caractere de controle.
const nomeSeguro = (nome: string) => nome.length > 0 && nome.length <= 255 && nome !== "." && nome !== ".."
  && ![...nome].some((c) => c === "/" || c === "\\" || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

function lerManifesto(pasta: string): Map<string, ArquivoDaCopia> {
  const lidos = new Map<string, ArquivoDaCopia>();
  let texto = "";
  try {
    texto = readFileSync(join(pasta, MANIFESTO), "utf8");
  } catch {
    return lidos;
  }
  for (const linha of texto.split("\n")) {
    if (linha.startsWith("#")) continue;
    const [caminho, tamanho, sha256, data] = linha.split("\t");
    // O cabeçalho e o que vier fora da forma ficam de fora: o arquivo é baixado de novo.
    if (!caminho || !tamanho || !sha256 || !data || !/^\d+$/.test(tamanho) || !/^[0-9a-f]{64}$/.test(sha256)) continue;
    lidos.set(caminho, { caminho, tamanho: Number(tamanho), sha256, data });
  }
  return lidos;
}

async function listarBucket(storage: StorageSoLeitura, bucket: string, porPagina: number, falhas: FalhaDaCopia[]): Promise<Achado[]> {
  const achados: Achado[] = [];
  const pastas = [""];
  for (let pasta = pastas.shift(); pasta !== undefined; pasta = pastas.shift()) {
    for (let offset = 0; ; offset += porPagina) {
      let pagina: ItemDaLista[];
      try {
        const r = await storage.from(bucket).list(pasta, { limit: porPagina, offset, sortBy: { column: "name", order: "asc" } }, { signal: AbortSignal.timeout(PRAZO_MS) });
        if (r.error || !r.data) throw r.error ?? new Error("o Storage não devolveu a lista");
        pagina = r.data;
      } catch (erro) {
        falhas.push({ caminho: `${bucket}/${pasta}`, motivo: `não listou a pasta: ${mensagemSegura(erro)}` });
        break;
      }
      for (const item of pagina) {
        if (!nomeSeguro(item.name)) {
          falhas.push({ caminho: `${bucket}/${pasta}`, motivo: "um nome fora do padrão ficou de fora" });
          continue;
        }
        const caminho = pasta ? `${pasta}/${item.name}` : item.name;
        // Na lista do Storage, a pasta vem sem id; o arquivo vem com id, data e tamanho.
        if (item.id === null) pastas.push(caminho);
        else achados.push({ bucket, caminho, tamanho: typeof item.metadata?.size === "number" ? item.metadata.size : null, data: item.updated_at });
      }
      if (pagina.length < porPagina) break;
    }
  }
  return achados;
}

// O que não mudou vira link físico para a cópia anterior (o mesmo arquivo no disco), desde que o arquivo de lá ainda tenha
// o tamanho do manifesto. Sem o link, o arquivo é baixado de novo.
function ligar(origem: string, destino: string, antes: ArquivoDaCopia): boolean {
  try {
    const info = lstatSync(origem);
    if (!info.isFile() || info.size !== antes.tamanho || realpathSync(origem) !== origem) return false;
    if (createHash("sha256").update(readFileSync(origem)).digest("hex") !== antes.sha256) return false;
    linkSync(origem, destino);
    return true;
  } catch {
    return false;
  }
}

function temManifesto(pasta: string): boolean {
  return lstatSync(join(pasta, MANIFESTO), { throwIfNoEntry: false })?.isFile() ?? false;
}

// Uma interrupção durante a remoção recursiva deixa apenas uma .parcial descartável.
function descartarReserva(final: string) {
  const parcial = `${final}.parcial`;
  if (lstatSync(parcial, { throwIfNoEntry: false })) throw new Error("etapa ocupada; reserva preservada");
  renameSync(`${final}.anterior`, parcial);
  rmSync(parcial, { recursive: true });
}

// Há duas janelas entre as renomeações: só a reserva existe ou a nova cópia já está no nome final.
// O verificador da restauração confere todos os bytes sem seguir links. Só roda na recuperação.
function recuperarReservas(raiz: string) {
  const info = lstatSync(raiz, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory()) throw new Error("a raiz da cópia das fotos não é um diretório");

  const verificador = fileURLToPath(new URL("../../../../deploy/homologacao/conferir-manifesto-fotos.py", import.meta.url));
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const dia = entrada.name.replace(/\.anterior$/, "");
    if (dia === entrada.name || !DIA.test(dia) || !entrada.isDirectory()) continue;
    const reserva = join(raiz, entrada.name);
    if (!temManifesto(reserva)) continue;
    const final = join(raiz, dia);
    const destino = lstatSync(final, { throwIfNoEntry: false });
    if (destino && !destino.isDirectory()) throw new Error(`destino irregular da cópia de ${dia}; reserva preservada`);
    for (const pasta of destino ? [reserva, final] : [reserva]) {
      if (!temManifesto(pasta) || spawnSync("python3", [verificador, pasta], { stdio: "ignore" }).status !== 0) {
        throw new Error(`a recuperação da cópia de ${dia} requer conferência; reserva preservada`);
      }
    }
    if (destino) descartarReserva(final);
    else renameSync(reserva, final);
  }
}

/** Recupera promoções interrompidas e copia o Storage para <raiz>/AAAA-MM-DD. Uma listagem falha impede a nova cópia. */
export async function copiarFotos(storage: StorageSoLeitura, raiz: string, opcoes: { hoje?: Date; porPagina?: number } = {}): Promise<ResumoDaCopia> {
  const hoje = opcoes.hoje ?? new Date();
  const dia = diaDe(hoje);
  recuperarReservas(raiz);
  const lista = await storage.listBuckets();
  if (lista.error || !lista.data) throw new Error(`o Storage não listou os buckets (${mensagemSegura(lista.error)}); nada foi copiado`);
  const falhas: FalhaDaCopia[] = [];
  const buckets: string[] = [];
  for (const { id } of lista.data) {
    if (nomeSeguro(id)) buckets.push(id);
    else falhas.push({ caminho: "(bucket)", motivo: "um bucket com nome fora do padrão ficou de fora" });
  }
  buckets.sort();
  // Nenhum bucket é sinal de chave ou projeto errado: sem cópia, as antigas não se apagam.
  if (buckets.length === 0) throw new Error("o Storage não devolveu nenhum bucket; nada foi copiado");

  const achados: Achado[] = [];
  for (const bucket of buckets) for (const achado of await listarBucket(storage, bucket, opcoes.porPagina ?? POR_PAGINA, falhas)) achados.push(achado);

  mkdirSync(raiz, { recursive: true, mode: 0o700 });
  const final = join(raiz, dia);
  const reserva = `${final}.anterior`;
  const atual = lstatSync(final, { throwIfNoEntry: false });
  if ((atual && (!atual.isDirectory() || !temManifesto(final))) || lstatSync(reserva, { throwIfNoEntry: false })) {
    throw new Error(`nome ocupado na cópia de ${dia}; arquivos preservados`);
  }
  const anteriores = readdirSync(raiz, { withFileTypes: true })
    .filter((entrada) => entrada.isDirectory() && DIA.test(entrada.name) && temManifesto(join(raiz, entrada.name)))
    .map((entrada) => entrada.name).sort();
  const nomeAnterior = anteriores.at(-1);
  const anterior = nomeAnterior ? { pasta: realpathSync(join(raiz, nomeAnterior)), arquivos: lerManifesto(join(raiz, nomeAnterior)) } : null;
  const parcial = join(raiz, `${dia}.parcial`);
  const tentativa = lstatSync(parcial, { throwIfNoEntry: false });
  if (tentativa && !tentativa.isDirectory()) throw new Error(`etapa irregular da cópia de ${dia}; arquivo preservado`);
  if (tentativa) rmSync(parcial, { recursive: true });
  mkdirSync(parcial, { mode: 0o700 });

  const copiados: ArquivoDaCopia[] = [];
  let baixados = 0;
  let ligados = 0;
  let bytesBaixados = 0;
  for (const achado of achados) {
    const caminho = `${achado.bucket}/${achado.caminho}`;
    const destino = join(parcial, caminho);
    try {
      mkdirSync(dirname(destino), { recursive: true, mode: 0o700 });
      const antes = anterior?.arquivos.get(caminho);
      if (anterior && antes && achado.data !== null && antes.data === achado.data && antes.tamanho === achado.tamanho
        && ligar(join(anterior.pasta, caminho), destino, antes)) {
        copiados.push(antes);
        ligados += 1;
        continue;
      }
      const r = await storage.from(achado.bucket).download(achado.caminho, undefined, { signal: AbortSignal.timeout(PRAZO_MS) });
      if (r.error || !r.data) throw r.error ?? new Error("o Storage não devolveu o arquivo");
      const bytes = Buffer.from(await r.data.arrayBuffer());
      if (achado.tamanho !== null && bytes.length !== achado.tamanho) throw new Error("tamanho diferente do listado no Storage");
      writeFileSync(destino, bytes, { mode: 0o400, flag: "wx" });
      copiados.push({ caminho, tamanho: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), data: achado.data ?? "-" });
      baixados += 1;
      bytesBaixados += bytes.length;
    } catch (erro) {
      falhas.push({ caminho, motivo: mensagemSegura(erro) });
    }
  }

  copiados.sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));
  const linhas = [
    `# Cópia das fotos e documentos do Storage (ORA-QUAL-005), feita em ${hoje.toISOString()}: ${copiados.length} arquivos, ${falhas.length} falhas.`,
    ...falhas.map((f) => `# falhou: ${f.caminho}: ${f.motivo.replace(/\s+/g, " ")}`),
    "caminho\ttamanho\tsha256\tdata",
    ...copiados.map((a) => `${a.caminho}\t${a.tamanho}\t${a.sha256}\t${a.data}`),
  ];
  writeFileSync(join(parcial, MANIFESTO), `${linhas.join("\n")}\n`, { mode: 0o600 });
  if (falhas.length > 0) {
    return { pasta: parcial, buckets: buckets.length, arquivos: copiados.length, baixados, ligados, bytesBaixados, falhas, apagadas: [] };
  }
  // Uma tentativa incompleta nunca substitui uma cópia boa do mesmo dia.
  if (atual) renameSync(final, reserva);
  try {
    renameSync(parcial, final);
  } catch (erro) {
    if (atual) renameSync(reserva, final);
    throw erro;
  }
  if (atual) descartarReserva(final);

  const apagadas: string[] = [];
  const limite = diaDe(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - DIAS_GUARDADOS));
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const [, diaDaPasta, sobra] = /^(\d{4}-\d{2}-\d{2})(\.parcial)?$/.exec(entrada.name) ?? [];
    if (!entrada.isDirectory() || !diaDaPasta) continue;
    if (diaDaPasta < limite || (sobra && diaDaPasta < dia)) {
      rmSync(join(raiz, entrada.name), { recursive: true, force: true });
      apagadas.push(entrada.name);
    }
  }
  return { pasta: final, buckets: buckets.length, arquivos: copiados.length, baixados, ligados, bytesBaixados, falhas, apagadas: apagadas.sort() };
}
