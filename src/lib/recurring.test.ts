import { describe, expect, it, beforeEach } from "vitest";
import {
  createRecurringRule,
  findGeneratedTransaction,
  generatedTransactionFor,
  recurringDue,
  generateRecurringTransactions,
  loadRecurringRules,
  saveRecurringRules,
  type RecurringRule,
} from "./recurring";

const rule = (overrides: Partial<RecurringRule> = {}): RecurringRule => ({
  id: "00000000-0000-4000-8000-000000000001",
  description: "Aluguel",
  amount: 850,
  category: "Aluguel",
  type: "despesa",
  dayOfMonth: 10,
  active: true,
  lastGeneratedMonth: null,
  ...overrides,
});

describe("Lançamentos recorrentes", () => {
  it("lista como devidas só as ativas sem lançamento no mês", () => {
    const rules = [
      rule(),
      rule({ id: "2", description: "Internet", lastGeneratedMonth: "2026-12" }),
      rule({ id: "3", description: "Inativa", active: false }),
    ];
    expect(recurringDue(rules, "2026-12")).toHaveLength(1);
    expect(recurringDue(rules, "2026-12")[0]?.description).toBe("Aluguel");
  });

  it("gera a transação no dia da regra e marca o mês gerado", () => {
    const { transactions, rules } = generateRecurringTransactions([rule()], "2026-12");
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toEqual({
      date: "2026-12-10",
      type: "despesa",
      amount: 850,
      category: "Aluguel",
      description: "Aluguel",
    });
    expect(rules[0]?.lastGeneratedMonth).toBe("2026-12");
    // Não gera de novo no mesmo mês.
    expect(generateRecurringTransactions(rules, "2026-12").transactions).toHaveLength(0);
  });

  it("não ultrapassa o fim do mês (dia 31 em fevereiro vira dia 28)", () => {
    const { transactions } = generateRecurringTransactions([rule({ dayOfMonth: 31 })], "2027-02");
    expect(transactions[0]?.date).toBe("2027-02-28");
  });

  it("acha o lançamento gerado pela regra no mês", () => {
    const generated = { ...generatedTransactionFor(rule(), "2026-12"), id: "tx-1" };
    const other = { ...generated, id: "tx-2", description: "Outra coisa" };
    expect(findGeneratedTransaction(rule(), [other, generated], "2026-12")?.id).toBe("tx-1");
    // Valor ou mês diferente não é o lançamento da regra.
    expect(
      findGeneratedTransaction(rule({ amount: 900 }), [generated], "2026-12"),
    ).toBeUndefined();
    expect(findGeneratedTransaction(rule(), [generated], "2027-01")).toBeUndefined();
  });

  it("gera recebimento sem categoria", () => {
    const { transactions } = generateRecurringTransactions(
      [rule({ type: "recebimento", category: null, description: "Salário", amount: 3500 })],
      "2026-12",
    );
    expect(transactions[0]?.type).toBe("recebimento");
    expect(transactions[0]?.category).toBeNull();
  });

  it("valida a criação da regra", () => {
    expect(() =>
      createRecurringRule({
        description: "",
        amount: 10,
        category: "Aluguel",
        type: "despesa",
        dayOfMonth: 5,
      }),
    ).toThrow();
    expect(() =>
      createRecurringRule({
        description: "X",
        amount: 0,
        category: "Aluguel",
        type: "despesa",
        dayOfMonth: 5,
      }),
    ).toThrow();
    expect(() =>
      createRecurringRule({
        description: "X",
        amount: 10,
        category: "Aluguel",
        type: "despesa",
        dayOfMonth: 32,
      }),
    ).toThrow();
    expect(() =>
      createRecurringRule({
        description: "X",
        amount: 10,
        category: null,
        type: "despesa",
        dayOfMonth: 5,
      }),
    ).toThrow();
    const created = createRecurringRule({
      description: " Aluguel ",
      amount: 850,
      category: "Aluguel",
      type: "despesa",
      dayOfMonth: 10,
    });
    expect(created.description).toBe("Aluguel");
    expect(created.active).toBe(true);
    expect(created.lastGeneratedMonth).toBeNull();
  });

  describe("persistência local por usuário", () => {
    beforeEach(() => localStorage.clear());

    it("salva e carrega as regras do usuário", () => {
      saveRecurringRules("user-1", [rule()]);
      expect(loadRecurringRules("user-1")).toHaveLength(1);
      expect(loadRecurringRules("user-2")).toEqual([]);
    });

    it("ignora conteúdo corrompido", () => {
      localStorage.setItem("grana:recurring:user-1", "não é json");
      expect(loadRecurringRules("user-1")).toEqual([]);
      localStorage.setItem("grana:recurring:user-1", JSON.stringify([{ description: "sem tipo" }]));
      expect(loadRecurringRules("user-1")).toEqual([]);
    });
  });
});
