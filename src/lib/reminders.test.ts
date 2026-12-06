import { describe, expect, it } from "vitest";
import { computeReminders } from "./reminders";
import { defaults, type Settings, type Transaction } from "./finance";

const settings: Settings = {
  ...defaults("2026-12-01"),
  initial_balance: 10000,
  monthly_deposit: 800,
  deposit_start: "2026-12",
  goal: 50000,
  fgts: 3000,
};

const transaction = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: "00000000-0000-4000-8000-000000000001",
  date: "2026-12-05",
  type: "despesa",
  amount: 100,
  category: "Aluguel",
  description: "Aluguel",
  ...overrides,
});

const base = {
  settings,
  budgets: [
    {
      month: "2026-12",
      planned_expenses: { Aluguel: 850, Internet: 120 },
    },
  ],
  transactions: [] as Transaction[],
  creditCardInvoices: [] as never[],
  today: "2026-12-10",
};

describe("Lembretes", () => {
  it("avisa fatura fechando em até 5 dias", () => {
    const reminders = computeReminders({
      ...base,
      budgets: [],
      creditCardInvoices: [
        {
          reference_month: "2026-12",
          closing_date: "2026-12-13",
          due_date: "2026-12-20",
          total_amount: 900,
          paid_amount: 0,
          status: "open",
        },
      ],
    });
    const invoice = reminders.find((r) => r.kind === "invoice_closing");
    expect(invoice).toBeDefined();
    expect(invoice?.severity).toBe("warning");
    expect(invoice?.action.to).toBe("/faturas");
  });

  it("ignora fatura paga, já fechada há mais de 5 dias ou sem saldo", () => {
    const reminders = computeReminders({
      ...base,
      budgets: [],
      creditCardInvoices: [
        {
          reference_month: "2026-12",
          closing_date: "2026-12-11",
          due_date: "2026-12-20",
          total_amount: 100,
          paid_amount: 100,
          status: "paid",
        },
        {
          reference_month: "2026-12",
          closing_date: "2026-12-25",
          due_date: "2027-01-05",
          total_amount: 100,
          paid_amount: 0,
          status: "open",
        },
      ],
    });
    expect(reminders.filter((r) => r.kind === "invoice_closing")).toHaveLength(0);
  });

  it("avisa contas do orçamento não pagas no mês", () => {
    const reminders = computeReminders({
      ...base,
      transactions: [
        transaction({
          description: "Baixa de conta: Aluguel | 2026-12",
          amount: 850,
        }),
      ],
    });
    const bill = reminders.find((r) => r.kind === "bill_due");
    expect(bill).toBeDefined();
    expect(bill?.detail).toContain("Internet");
    expect(bill?.action.to).toBe("/dashboard");
  });

  it("não avisa conta paga com o valor exato da baixa", () => {
    const reminders = computeReminders({
      ...base,
      transactions: [
        transaction({ description: "Baixa de conta: Aluguel | 2026-12", amount: 850 }),
        transaction({
          id: "00000000-0000-4000-8000-000000000002",
          description: "Baixa de conta: Internet | 2026-12",
          amount: 120,
          category: "Internet",
        }),
      ],
    });
    expect(reminders.filter((r) => r.kind === "bill_due")).toHaveLength(0);
  });

  it("avisa aporte do mês abaixo do planejado", () => {
    const reminders = computeReminders({
      ...base,
      budgets: [],
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 300,
          description: "Aporte parcial",
          date: "2026-12-05",
        }),
      ],
    });
    const deposit = reminders.find((r) => r.kind === "deposit_missing");
    expect(deposit).toBeDefined();
    expect(deposit?.detail).toContain("R$ 300,00");
    expect(deposit?.detail).toContain("R$ 800,00");
    expect(deposit?.action.to).toBe("/reserva");
  });

  it("avisa meta atrasada e adiantada pelo aporte acumulado", () => {
    const behind = computeReminders({ ...base, budgets: [] });
    const behindReminder = behind.find((r) => r.kind === "goal_progress");
    expect(behindReminder?.title).toContain("abaixo do plano");

    const ahead = computeReminders({
      ...base,
      budgets: [],
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 1000,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
    });
    const aheadReminder = ahead.find((r) => r.kind === "goal_progress");
    expect(aheadReminder?.title).toContain("adiantado");
    expect(aheadReminder?.severity).toBe("info");
  });

  it("não gera lembretes quando tudo está em dia", () => {
    const reminders = computeReminders({
      ...base,
      transactions: [
        transaction({ description: "Baixa de conta: Aluguel | 2026-12", amount: 850 }),
        transaction({
          id: "00000000-0000-4000-8000-000000000002",
          description: "Baixa de conta: Internet | 2026-12",
          amount: 120,
          category: "Internet",
        }),
        transaction({
          id: "00000000-0000-4000-8000-000000000003",
          type: "aporte",
          category: null,
          amount: 800,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
    });
    expect(reminders).toEqual([]);
  });
});
