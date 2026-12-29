// Artefato apenas do leitor local; o binário do pacote fixado nunca é buscado de CDN.
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const manifesto = JSON.parse(readFileSync(new URL("./camera-local.json", import.meta.url), "utf8"));
const reader = require.resolve("zxing-wasm/reader/zxing_reader.wasm");
const dados = readFileSync(reader);
if (dados.length !== manifesto.bytes || createHash("sha256").update(dados).digest("hex") !== manifesto.sha256) {
  throw new Error("Leitor local não corresponde ao hash fixado");
}
const destino = fileURLToPath(new URL("./public" + manifesto.caminho, import.meta.url));
mkdirSync(dirname(destino), { recursive: true });
writeFileSync(destino, dados);

// Distribui só as licenças dos componentes do leitor, não os relatórios de auditoria nem o writer de teste.
const documentacao = readFileSync(new URL("../../docs/LICENCAS_CAMERA_LOCAL.md", import.meta.url), "utf8");
const inicio = "## barcode-detector e zxing-wasm";
const fim = "## Zint (backend do writer";
const de = documentacao.indexOf(inicio);
const ate = documentacao.indexOf(fim);
if (de < 0 || ate <= de || documentacao.lastIndexOf(inicio) !== de || documentacao.lastIndexOf(fim) !== ate) {
  throw new Error("Seção de licenças do leitor não encontrada");
}
const licencas = documentacao.slice(de, ate).trimEnd() + "\n";
if (createHash("sha256").update(licencas).digest("hex") !== manifesto.licencas.sha256) {
  throw new Error("Licenças do leitor não correspondem ao hash fixado");
}
writeFileSync(fileURLToPath(new URL("./public" + manifesto.licencas.caminho, import.meta.url)), licencas);
