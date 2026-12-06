import { describe, expect, it } from "vitest";
import { answerFinanceQuestion, type FinanceSnapshot } from "./agent-chat";
import { defaults, type Transaction } from "./finance";

function row(overrides: Partial<Transaction> & { id: string }): Transaction {
  return {
    date: "2026-12-05",
    type: "despesa",
    amount: 100,
    category: "Outros",
    description: "",
    ...overrides,
  };
}

const snap: FinanceSnapshot = {
  settings: { ...defaults("2026-12-01"), goal: 50000, initial_balance: 10000 },
  transactions: [
    row({ id: "t1", amount: 100, category: "Alimentação", description: "Mercado semanal" }),
    row({ id: "t2", amount: 50, category: "Gasolina", description: "Posto" }),
    row({ id: "t3", type: "recebimento", amount: 3000, category: null, description: "Salário" }),
  ],
  invoices: [
    { reference_month: "2026-12", total_amount: 97, paid_amount: 0, status: "open" },
  ],
};

describe("answerFinanceQuestion", () => {
  it("responde quanto gastou no mês", () => {
    const answer = answerFinanceQuestion("quanto gastei esse mês?", snap);
    expect(answer).toContain("R$\u00A0150,00");
  });

  it("responde quanto gastou por categoria", () => {
    const answer = answerFinanceQuestion("quanto gastei com mercado esse mês?", snap);
    expect(answer).toContain("Alimentação");
    expect(answer).toContain("R$\u00A0100,00");
  });

  it("responde quanto recebeu", () => {
    const answer = answerFinanceQuestion("quanto eu recebi esse mês?", snap);
    expect(answer).toContain("R$\u00A03.000,00");
  });

  it("responde quanto falta pagar e a fatura", () => {
    expect(answerFinanceQuestion("quanto falta pagar?", snap)).toContain("R$\u00A097,00");
    expect(answerFinanceQuestion("qual o valor da fatura?", snap)).toContain("R$\u00A097,00");
  });

  it("responde a reserva e a meta", () => {
    expect(answerFinanceQuestion("quanto tenho na reserva?", snap)).toContain("reserva");
    const meta = answerFinanceQuestion("falta quanto pra casa?", snap);
    expect(meta).toContain("R$\u00A040.000,00");
  });

  it("resume como tá o financeiro", () => {
    const answer = answerFinanceQuestion("como tá meu financeiro?", snap);
    expect(answer).toContain("R$\u00A03.000,00");
    expect(answer).toContain("R$\u00A0150,00");
    expect(answer).toContain("sobraram");
  });

  it("diz que não há fatura quando não há nada em aberto", () => {
    const empty = { ...snap, invoices: [] };
    expect(answerFinanceQuestion("quanto falta pagar?", empty)).toContain("Nada a pagar");
  });

  it("retorna null para frases que não são perguntas conhecidas", () => {
    expect(answerFinanceQuestion("comprei 45 no cartão", snap)).toBeNull();
    expect(answerFinanceQuestion("oi, tudo bem?", snap)).toBeNull();
  });
});
