import { describe, expect, it } from "vitest";
import {
  sumRecordValues,
  incomeSourcesMatchIncome,
  budgetSummary,
  validateTransactionUpdate,
} from "./budget";
import { defaults, type Transaction } from "./finance";

const settings = {
  ...defaults("2026-12-01"),
  monthly_deposit: 800,
  deposit_start: "2027-01",
};

const expense = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: "00000000-0000-4000-8000-000000000001",
  date: "2026-12-05",
  type: "despesa",
  amount: 100,
  category: "Aluguel",
  description: "Aluguel",
  ...overrides,
});

describe("Orçamento mensal", () => {
  it("soma origens de receita e despesas previstas", () => {
    expect(sumRecordValues({ Salário: 3000, Extra: 500 })).toBe(3500);
    expect(sumRecordValues({ Aluguel: 840, Alimentação: 500 })).toBe(1340);
    expect(sumRecordValues({})).toBe(0);
  });

  it("exige que a soma das origens bata com a receita prevista (em centavos)", () => {
    expect(incomeSourcesMatchIncome(4000, { Salário: 3500, Extra: 500 })).toBe(true);
    expect(incomeSourcesMatchIncome(4000, { Salário: 3500 })).toBe(false);
    // 0,1 + 0,2 em ponto flutuante não pode reprovar uma soma que bate em centavos.
    expect(incomeSourcesMatchIncome(0.3, { A: 0.1, B: 0.2 })).toBe(true);
  });

  it("calcula total previsto e sobra com o depósito planejado", () => {
    const summary = budgetSummary("2027-01", settings, 4000, {
      Aluguel: 840,
      Alimentação: 500,
    });
    expect(summary.income).toBe(4000);
    expect(summary.expenses).toBe(1340);
    expect(summary.deposit).toBe(800);
    expect(summary.remaining).toBe(1860);
  });

  it("aceita mudar a categoria de uma despesa", () => {
    const result = validateTransactionUpdate(expense(), {
      date: "2026-12-05",
      amount: 100,
      description: "Aluguel",
      type: "despesa",
      category: "Alimentação",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe("Alimentação");
  });

  it("rejeita despesa sem categoria e recebimento com categoria", () => {
    expect(
      validateTransactionUpdate(expense(), {
        date: "2026-12-05",
        amount: 100,
        description: "Aluguel",
        type: "despesa",
        category: null,
      }).success,
    ).toBe(false);
    expect(
      validateTransactionUpdate(expense({ type: "recebimento", category: null }), {
        date: "2026-12-05",
        amount: 100,
        description: "Salário",
        type: "recebimento",
        category: "Aluguel",
      }).success,
    ).toBe(false);
  });

  it("aceita mudar o tipo de despesa para recebimento zerando a categoria", () => {
    const result = validateTransactionUpdate(expense(), {
      date: "2026-12-05",
      amount: 100,
      description: "Estorno",
      type: "recebimento",
      category: null,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.type).toBe("recebimento");
  });
});
