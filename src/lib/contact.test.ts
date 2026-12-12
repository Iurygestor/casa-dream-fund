import { describe, expect, it } from "vitest";
import { WHATSAPP_MESSAGE, WHATSAPP_NUMBER, whatsappContactUrl } from "./contact";

describe("whatsappContactUrl", () => {
  it("monta o link wa.me com número e mensagem pré-preenchida", () => {
    expect(whatsappContactUrl()).toBe(
      "https://wa.me/5548996207844?text=Quero%20saber%20mais%20sobre%20o%20Grana",
    );
  });

  it("usa as constantes como padrão", () => {
    expect(WHATSAPP_NUMBER).toBe("5548996207844");
    expect(WHATSAPP_MESSAGE).toBe("Quero saber mais sobre o Grana");
  });

  it("codifica caracteres especiais da mensagem", () => {
    expect(whatsappContactUrl("5511999999999", "Olá, tudo bem?")).toBe(
      "https://wa.me/5511999999999?text=Ol%C3%A1%2C%20tudo%20bem%3F",
    );
  });
});
