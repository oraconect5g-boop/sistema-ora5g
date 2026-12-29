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
