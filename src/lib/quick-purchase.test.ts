import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_PURCHASE_PREFS,
  loadQuickPurchasePrefs,
  saveQuickPurchasePrefs,
  suggestQuickCategory,
} from "@/lib/quick-purchase";
import type { Transaction } from "@/lib/finance";

const USER = "user-quick-1";

function transaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: "t1",
    date: "2026-12-01",
    type: "despesa",
    amount: 50,
    category: "Alimentação",
    description: "Mercado semanal",
    ...overrides,
  };
}

describe("loadQuickPurchasePrefs / saveQuickPurchasePrefs", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("devolve os padrões quando não há nada salvo", () => {
    expect(loadQuickPurchasePrefs(USER)).toEqual(DEFAULT_QUICK_PURCHASE_PREFS);
    expect(DEFAULT_QUICK_PURCHASE_PREFS).toEqual({
      category: "Outros",
      payment: "pix",
      cardId: null,
      installments: 1,
    });
  });

  it("grava e lê a última categoria e forma de pagamento", () => {
    saveQuickPurchasePrefs(USER, {
      category: "Gasolina",
      payment: "card",
      cardId: "card-9",
      installments: 6,
    });
    expect(loadQuickPurchasePrefs(USER)).toEqual({
      category: "Gasolina",
      payment: "card",
      cardId: "card-9",
      installments: 6,
    });
    // Outro usuário não herda a preferência.
    expect(loadQuickPurchasePrefs("outro-usuario")).toEqual(DEFAULT_QUICK_PURCHASE_PREFS);
  });

  it("grava e lê débito e dinheiro como forma de pagamento", () => {
    saveQuickPurchasePrefs(USER, {
      category: "Alimentação",
      payment: "debito",
      cardId: null,
      installments: 1,
    });
    expect(loadQuickPurchasePrefs(USER).payment).toBe("debito");
    saveQuickPurchasePrefs(USER, {
      category: "Alimentação",
      payment: "dinheiro",
      cardId: null,
      installments: 1,
    });
    expect(loadQuickPurchasePrefs(USER).payment).toBe("dinheiro");
  });

  it("ignora conteúdo corrompido ou inválido", () => {
    localStorage.setItem(`grana:quick-purchase:${USER}`, "{não é json");
    expect(loadQuickPurchasePrefs(USER)).toEqual(DEFAULT_QUICK_PURCHASE_PREFS);
    localStorage.setItem(
      `grana:quick-purchase:${USER}`,
      JSON.stringify({ category: "CategoriaInexistente", payment: "boleto", cardId: 42 }),
    );
    expect(loadQuickPurchasePrefs(USER)).toEqual(DEFAULT_QUICK_PURCHASE_PREFS);
    localStorage.setItem(
      `grana:quick-purchase:${USER}`,
      JSON.stringify({
        category: "Gasolina",
        payment: "card",
        cardId: "card-9",
        installments: 99,
      }),
    );
    expect(loadQuickPurchasePrefs(USER).installments).toBe(1);
  });
});

describe("suggestQuickCategory", () => {
  it("sugere Alimentação para compra de mercado sem histórico", () => {
    expect(suggestQuickCategory("mercado semanal")).toBe("Alimentação");
    expect(suggestQuickCategory("Supermercado do bairro")).toBe("Alimentação");
    expect(suggestQuickCategory("feira de sábado")).toBe("Alimentação");
  });

  it("sugere por palavra comum em outros casos", () => {
    expect(suggestQuickCategory("posto de gasolina")).toBe("Gasolina");
    expect(suggestQuickCategory("farmácia")).toBe("Saúde");
    expect(suggestQuickCategory("aluguel de dezembro")).toBe("Aluguel");
  });

  it("não sugere nada para descrição curta ou sem correspondência", () => {
    expect(suggestQuickCategory("ab")).toBeNull();
    expect(suggestQuickCategory("coisa aleatória xyz")).toBeNull();
  });

  it("a regra do usuário tem prioridade sobre a palavra comum", () => {
    const rules = [
      {
        id: "r1",
        pattern: "mercado",
        category: "Outros" as const,
        hits: 5,
        correct: 5,
        wrong: 0,
      },
    ];
    expect(suggestQuickCategory("mercado", rules, [])).toBe("Outros");
  });

  it("o histórico do usuário sugere antes das palavras comuns", () => {
    const history = [transaction({ description: "mercado do mês", category: "Lazer" })];
    expect(suggestQuickCategory("mercado do mês", [], history)).toBe("Lazer");
  });
});
