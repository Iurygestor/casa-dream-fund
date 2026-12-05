import { describe, expect, it } from "vitest";
import { FREE_TIER, PRO_TIER, getPlanForUser, isPaymentProviderConnected } from "./plans";

describe("planos", () => {
  it("todo usuário é Free enquanto não houver provedor de pagamento", () => {
    expect(getPlanForUser()).toBe(FREE_TIER);
    expect(getPlanForUser().id).toBe("free");
    expect(isPaymentProviderConnected()).toBe(false);
  });

  it("Free não inclui importação, alertas ou agente; Pro inclui", () => {
    expect(FREE_TIER.limits.bankImport).toBe(false);
    expect(FREE_TIER.limits.alerts).toBe(false);
    expect(FREE_TIER.limits.agent).toBe(false);
    expect(PRO_TIER.limits.bankImport).toBe(true);
    expect(PRO_TIER.limits.alerts).toBe(true);
    expect(PRO_TIER.limits.agent).toBe(true);
  });

  it("o preço do Pro está marcado como a definir, sem valor inventado", () => {
    expect(PRO_TIER.priceMonthlyBrl).toBeNull();
    expect(PRO_TIER.priceLabel).toBe("A definir");
    expect(FREE_TIER.priceMonthlyBrl).toBe(0);
  });
});
