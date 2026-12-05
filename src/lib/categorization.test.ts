import { describe, expect, it, beforeEach } from "vitest";
import {
  suggestCategory,
  learnFromCorrection,
  loadCategorizationRules,
  saveCategorizationRules,
  type CategorizationRule,
} from "./categorization";
import type { Transaction } from "./finance";

const rule = (overrides: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id: "00000000-0000-4000-8000-000000000001",
  pattern: "ifood",
  category: "Alimentação",
  hits: 5,
  correct: 4,
  wrong: 1,
  ...overrides,
});

const transaction = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: "00000000-0000-4000-8000-000000000001",
  date: "2026-12-03",
  type: "despesa",
  amount: 50,
  category: "Alimentação",
  description: "IFD*Ifood",
  ...overrides,
});

describe("Regras de categorização", () => {
  it("prioriza a regra com mais acertos quando o padrão aparece na descrição", () => {
    const rules = [
      rule({ pattern: "ifood", correct: 1 }),
      rule({ id: "2", pattern: "ifd", category: "Lazer", correct: 9, hits: 10 }),
    ];
    const suggestion = suggestCategory("IFD*Ifood pedido", rules, []);
    expect(suggestion.category).toBe("Lazer");
    expect(suggestion.confidence).toBe("high");
    expect(suggestion.reason).toContain("ifd");
  });

  it("usa o histórico quando não há regra (descrições parecidas)", () => {
    const suggestion = suggestCategory(
      "Netflix mensalidade",
      [],
      [
        transaction({ description: "Netflix assinatura" }),
        transaction({
          id: "00000000-0000-4000-8000-000000000002",
          description: "Netflix mensalidade anual",
          category: "Lazer",
        }),
      ],
    );
    expect(suggestion.category).toBe("Lazer");
    expect(suggestion.confidence).toBe("medium");
  });

  it("devolve null quando não há regra nem histórico", () => {
    const suggestion = suggestCategory("Compra desconhecida", [], []);
    expect(suggestion.category).toBeNull();
    expect(suggestion.confidence).toBe("low");
  });

  it("cria a regra ao aprender com uma correção", () => {
    const rules = learnFromCorrection("Netflix mensalidade", null, "Lazer", []);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.pattern).toBe("netflix mensalidade");
    expect(rules[0]?.category).toBe("Lazer");
    expect(rules[0]?.correct).toBe(1);
    const suggestion = suggestCategory("NETFLIX MENSALIDADE", rules, []);
    expect(suggestion.category).toBe("Lazer");
  });

  it("conta erro quando a regra sugeriu a categoria antiga e acerto quando confirmada", () => {
    const corrected = learnFromCorrection("ifood", "Alimentação", "Lazer", [rule()]);
    expect(corrected[0]?.category).toBe("Lazer");
    expect(corrected[0]?.wrong).toBe(2);
    expect(corrected[0]?.hits).toBe(6);

    const confirmed = learnFromCorrection("ifood", "Lazer", "Lazer", corrected);
    expect(confirmed[0]?.correct).toBe(5);
    expect(confirmed[0]?.wrong).toBe(2);
  });

  it("não muda nada com descrição vazia", () => {
    const rules = [rule()];
    expect(learnFromCorrection("   ", "Alimentação", "Lazer", rules)).toEqual(rules);
  });

  describe("persistência local por usuário", () => {
    beforeEach(() => localStorage.clear());

    it("salva e carrega as regras do usuário", () => {
      saveCategorizationRules("user-1", [rule()]);
      expect(loadCategorizationRules("user-1")).toHaveLength(1);
      expect(loadCategorizationRules("user-2")).toEqual([]);
    });

    it("ignora conteúdo corrompido", () => {
      localStorage.setItem("grana:categorization:user-1", "não é json");
      expect(loadCategorizationRules("user-1")).toEqual([]);
      localStorage.setItem(
        "grana:categorization:user-1",
        JSON.stringify([{ pattern: "x", category: "CategoriaInexistente" }]),
      );
      expect(loadCategorizationRules("user-1")).toEqual([]);
    });
  });
});
