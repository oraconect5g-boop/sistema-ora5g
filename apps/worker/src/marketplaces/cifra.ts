// Os tokens das contas dos marketplaces cifrados no banco (lote MKTPL-b; docs/integracoes/VARIAVEIS_DE_AMBIENTE.md,
// regra 4): AES-256-GCM com a APP_ENCRYPTION_KEY (32 bytes em base64, uma por ambiente), só no worker. O texto cifrado
// leva o contexto (o canal, a conta e qual token) como dado autenticado: o token de uma conta não serve copiado para
// outra. Formato: v1.<iv>.<etiqueta>.<cifrado>, em base64url. Chave errada ou texto mexido: nulo (nunca o texto parcial).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type Cifra = { cifrar(texto: string, contexto: string): string; decifrar(cifrado: string, contexto: string): string | null };

const FORMATO = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{1,4000})$/;

/** A chave da APP_ENCRYPTION_KEY (base64 de exatamente 32 bytes), ou nulo fora do formato. */
export function chaveDaCifra(valor: string): Buffer | null {
  const limpo = valor.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(limpo)) return null;
  const chave = Buffer.from(limpo, "base64");
  return chave.length === 32 ? chave : null;
}

export function criarCifra(chave: Buffer): Cifra {
  if (chave.length !== 32) throw new Error("a chave da cifra tem 32 bytes");
  return {
    cifrar(texto, contexto) {
      const iv = randomBytes(12);
      const cifrador = createCipheriv("aes-256-gcm", chave, iv);
      cifrador.setAAD(Buffer.from(contexto, "utf8"));
      const cifrado = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final()]);
      return `v1.${iv.toString("base64url")}.${cifrador.getAuthTag().toString("base64url")}.${cifrado.toString("base64url")}`;
    },
    decifrar(cifrado, contexto) {
      const m = FORMATO.exec(cifrado);
      if (!m) return null;
      try {
        const decifrador = createDecipheriv("aes-256-gcm", chave, Buffer.from(m[1] as string, "base64url"));
        decifrador.setAAD(Buffer.from(contexto, "utf8"));
        decifrador.setAuthTag(Buffer.from(m[2] as string, "base64url"));
        return Buffer.concat([decifrador.update(Buffer.from(m[3] as string, "base64url")), decifrador.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}

/** O contexto de cada token: o canal, a conta e qual dos dois. */
export const contextoDoToken = (canal: string, contaExterna: string, qual: "acesso" | "renovacao") => `ora5g:marketplaces:${canal}:${contaExterna}:${qual}`;
