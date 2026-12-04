// A leitura do aviso da Meta (WHATS-b): os corpos seguem os exemplos da documentação oficial do webhook (lida em
// 03/12/2026; as URLs no cabeçalho de meta.ts), com números, nomes e ids FICTÍCIOS.
import { describe, expect, it } from "vitest";

import { eventosDoAviso } from "./aviso.ts";

const metadata = { display_phone_number: "554130000000", phone_number_id: "109876543210" };
const aviso = (value: object, field = "messages") => ({
  object: "whatsapp_business_account",
  entry: [{ id: "100000000000001", changes: [{ value: { messaging_product: "whatsapp", metadata, ...value }, field }] }],
});

describe("o aviso de mensagem", () => {
  it("o texto, com o contato (wa_id, user_id e o nome do perfil) e a hora em segundos", () => {
    const r = eventosDoAviso(aviso({
      contacts: [{ profile: { name: "Carla (perfil)" }, wa_id: "5541987650001", user_id: "BR.ficticio1" }],
      messages: [{ from: "5541987650001", from_user_id: "BR.ficticio1", id: "wamid.FICTICIO.1", timestamp: "1764790000", type: "text", text: { body: "Oi, quero um carregador" } }],
    }));
    expect(r).toEqual({
      ignorados: 0,
      eventos: [{
        tipo: "mensagem", numero: "109876543210", numero_exibicao: "554130000000", id: "wamid.FICTICIO.1", usuario: "BR.ficticio1", wa_id: "5541987650001",
        nome: "Carla (perfil)", ocorrido_em: "1764790000", tipo_mensagem: "texto", texto: "Oi, quero um carregador", anuncio: null,
      }],
    });
  });

  it("sem o número (só o BSUID), a legenda da foto, o botão, a opção da lista e o tipo que o sistema não conhece", () => {
    const { eventos } = eventosDoAviso(aviso({
      contacts: [{ profile: { name: "Sem número" }, user_id: "BR.ficticio2" }, { profile: { name: "Outro" }, wa_id: "5541987650003" }],
      messages: [
        { from_user_id: "BR.ficticio2", id: "wamid.F.2", timestamp: "1764790001", type: "image", image: { caption: "Esta capa", id: "1", mime_type: "image/jpeg" } },
        { from: "5541987650003", id: "wamid.F.3", timestamp: "1764790002", type: "button", button: { text: "Quero", payload: "x" } },
        { from: "5541987650003", id: "wamid.F.4", timestamp: "1764790003", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "1", title: "Capinhas" } } },
        { from: "5541987650003", id: "wamid.F.5", timestamp: "agora", type: "unsupported" },
      ],
    }));
    expect(eventos.map((e) => e.tipo === "mensagem" && [e.usuario, e.wa_id, e.nome, e.tipo_mensagem, e.texto, e.ocorrido_em])).toEqual([
      ["BR.ficticio2", null, "Sem número", "imagem", "Esta capa", "1764790001"],
      [null, "5541987650003", "Outro", "botao", "Quero", "1764790002"],
      [null, "5541987650003", "Outro", "interativo", "Capinhas", "1764790003"],
      [null, "5541987650003", "Outro", "outro", null, null],
    ]);
  });

  it("o anúncio de onde o cliente veio (referral), com os utm_* do endereço (ORA-WHATS-003)", () => {
    const { eventos } = eventosDoAviso(aviso({
      contacts: [{ profile: { name: "Carla" }, wa_id: "5541987650001" }],
      messages: [{
        from: "5541987650001", id: "wamid.F.6", timestamp: "1764790004", type: "text", text: { body: "Vi o anúncio" },
        referral: {
          source_url: "https://fb.me/ficticio?utm_source=facebook&utm_campaign=natal", source_id: "120000000000001", source_type: "ad", body: "Capas em promoção",
          headline: "Natal", media_type: "image", image_url: "https://x.invalid/i.jpg", ctwa_clid: "ARficticio",
        },
      }],
    }));
    expect(eventos[0]).toMatchObject({
      anuncio: {
        source_url: "https://fb.me/ficticio?utm_source=facebook&utm_campaign=natal", source_id: "120000000000001", source_type: "ad", body: "Capas em promoção",
        headline: "Natal", ctwa_clid: "ARficticio", utm_source: "facebook", utm_campaign: "natal",
      },
    });
    expect(Object.keys((eventos[0] as { anuncio: object }).anuncio)).not.toContain("image_url");
  });
});

describe("o aviso de situação e o que não é aviso", () => {
  it("entregue, lida e falhou (com o motivo em português pelo código, sem o texto da Meta)", () => {
    const { eventos, ignorados } = eventosDoAviso(aviso({
      statuses: [
        { id: "wamid.S.1", status: "delivered", timestamp: "1764790010", recipient_id: "5541987650001" },
        { id: "wamid.S.2", status: "read", timestamp: "1764790011", recipient_id: "5541987650001" },
        { id: "wamid.S.3", status: "failed", timestamp: "1764790012", recipient_id: "5541987650001", errors: [{ code: 131026, title: "Message undeliverable" }] },
        { id: "wamid.S.4", status: "deleted", timestamp: "1764790013" },
      ],
    }));
    expect(eventos).toEqual([
      { tipo: "situacao", numero: "109876543210", id: "wamid.S.1", situacao: "delivered", erro: null },
      { tipo: "situacao", numero: "109876543210", id: "wamid.S.2", situacao: "read", erro: null },
      { tipo: "situacao", numero: "109876543210", id: "wamid.S.3", situacao: "failed", erro: "A Meta não consegue entregar a este número" },
    ]);
    expect(ignorados).toBe(1);
  });

  it("outro objeto, outro campo, o item sem id e o aviso sem o número da empresa são só contados", () => {
    expect(eventosDoAviso({ object: "page", entry: [] })).toEqual({ eventos: [], ignorados: 1 });
    expect(eventosDoAviso(null)).toEqual({ eventos: [], ignorados: 1 });
    expect(eventosDoAviso(aviso({ messages: [] }, "account_update"))).toEqual({ eventos: [], ignorados: 1 });
    expect(eventosDoAviso(aviso({ messages: [{ from: "5541987650001", type: "text", text: { body: "sem id" } }] }))).toEqual({ eventos: [], ignorados: 1 });
    const semNumero = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messages: [{ id: "wamid.X", type: "text" }] } }] }] };
    expect(eventosDoAviso(semNumero)).toEqual({ eventos: [], ignorados: 1 });
  });
});
