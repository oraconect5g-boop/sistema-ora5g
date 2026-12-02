// CONNECT-l: o QR do Pix da Nogle (a recarga e a ativação pagas pelo LINK) sem arredondamento. Com o rounded-botao (999px)
// o SVG virava um círculo e cortava os três quadrados dos cantos, que a câmera procura. A correção fica só nesta tela:
// o componente QrCode e os QRs da assinatura e do cartão (rounded-lg, com folga) continuam como estão.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("o QR do Pix da Nogle (CONNECT-l)", () => {
  it("na tela do Connect, o SVG do QR não leva classe rounded-*", () => {
    const qrs = readFileSync(new URL("./page.tsx", import.meta.url), "utf8").match(/<QrCode\b[^>]*\/>/g) ?? [];
    expect(qrs).toHaveLength(1);
    expect(qrs[0]).toContain('className="size-40 shrink-0 bg-white"');
    expect(qrs[0]).not.toMatch(/\brounded-/);
  });
});
