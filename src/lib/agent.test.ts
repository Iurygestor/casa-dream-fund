import { describe, expect, it } from "vitest";
import { buildRecommendations, dailySummary, filterDismissed } from "./agent";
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
  budgets: [] as { month: string; planned_expenses: Record<string, number> }[],
  transactions: [] as Transaction[],
  invoices: [] as never[],
  today: "2026-12-10",
};

describe("dailySummary", () => {
  it("soma gastos do dia e do mês, aporte faltante e data da meta", () => {
    const summary = dailySummary({
      ...base,
      transactions: [
        transaction({
          date: "2026-12-10",
          amount: 120,
          category: "Alimentação",
          description: "Mercado",
        }),
        transaction({ date: "2026-12-03", amount: 850, category: "Aluguel" }),
        transaction({
          id: "00000000-0000-4000-8000-000000000002",
          date: "2026-12-05",
          type: "aporte",
          category: null,
          amount: 300,
          description: "Aporte",
        }),
      ],
    });
    expect(summary.spentToday).toBe(120);
    expect(summary.spentMonth).toBe(970);
    expect(summary.depositMissing).toBe(500);
    expect(summary.goalMonth).not.toBeNull();
    expect(summary.headline).toContain("R$ 500,00");
    expect(summary.highlights.join(" ")).toContain("R$ 120,00");
  });

  it("não tem aporte faltante quando o depósito do mês está completo", () => {
    const summary = dailySummary({
      ...base,
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 800,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
    });
    expect(summary.depositMissing).toBe(0);
    expect(summary.headline).not.toContain("Faltam");
  });
});

describe("buildRecommendations", () => {
  it("recomenda completar o aporte, com números e ação reversível", () => {
    const recs = buildRecommendations({
      ...base,
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 300,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
    });
    const rec = recs.find((r) => r.id.startsWith("deposit-missing"));
    expect(rec).toBeDefined();
    expect(rec?.reason).toContain("R$ 300,00");
    expect(rec?.reason).toContain("R$ 800,00");
    expect(rec?.reversible).toBe(true);
    expect(rec?.action.kind).toBe("set_deposit");
    if (rec?.action.kind === "set_deposit") {
      expect(rec.action.monthly_deposit).toBe(1300);
    }
  });

  it("recomenda revisar a categoria acima da média, com valores e impacto em meses", () => {
    const txs: Transaction[] = [];
    let n = 0;
    for (const [month, amount] of [
      ["2026-09", 200],
      ["2026-10", 200],
      ["2026-11", 200],
      ["2026-12", 600],
    ] as const) {
      n += 1;
      txs.push(
        transaction({
          id: `00000000-0000-4000-8000-0000000000${n.toString().padStart(2, "0")}`,
          date: `${month}-05`,
          amount,
          category: "Lazer",
          description: "Cinema",
        }),
      );
    }
    const recs = buildRecommendations({ ...base, transactions: txs });
    const rec = recs.find((r) => r.id.startsWith("overspend-lazer"));
    expect(rec).toBeDefined();
    expect(rec?.reason).toContain("R$ 600,00");
    expect(rec?.reason).toContain("R$ 200,00");
    expect(rec?.impact).toMatch(/mes(es)? antes|meta/);
    expect(rec?.action.kind).toBe("open_route");
    expect(rec?.reversible).toBe(true);
  });

  it("recomenda revisar importações pendentes sem tocar em dinheiro", () => {
    const recs = buildRecommendations({
      ...base,
      pendingImported: [
        {
          external_id: "evt-1",
          provider: "pluggy",
          account_label: "Conta •••• 1234",
          date: "2026-12-09",
          amount: -50,
          description: "Mercado",
          suggested_category: "Alimentação",
          status: "pending",
        },
      ],
    });
    const rec = recs.find((r) => r.id.startsWith("categorize-pending"));
    expect(rec?.action.kind).toBe("categorize_pending");
    expect(rec?.reversible).toBe(true);
  });

  it("recomenda criar regra para padrão repetido sem regra", () => {
    const txs = [1, 2, 3].map((i) =>
      transaction({
        id: `00000000-0000-4000-8000-0000000000${i.toString().padStart(2, "0")}`,
        date: `2026-12-0${i}`,
        amount: 45,
        category: "Alimentação",
        description: "Padaria do bairro",
      }),
    );
    const recs = buildRecommendations({ ...base, transactions: txs, rules: [] });
    const rec = recs.find((r) => r.action.kind === "apply_rule");
    expect(rec).toBeDefined();
    expect(rec?.reason).toContain("3 lançamentos");
    if (rec?.action.kind === "apply_rule") {
      expect(rec.action.category).toBe("Alimentação");
    }
  });

  it("nunca recomenda mover dinheiro, pagar conta ou alterar limite", () => {
    const recs = buildRecommendations({
      ...base,
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 100,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
      pendingImported: [
        {
          external_id: "evt-1",
          provider: "pluggy",
          account_label: "Conta •••• 1234",
          date: "2026-12-09",
          amount: -50,
          description: "Mercado",
          suggested_category: "Alimentação",
          status: "pending",
        },
      ],
    });
    expect(recs.length).toBeGreaterThan(0);
    for (const rec of recs) {
      expect(["open_route", "apply_rule", "set_deposit", "categorize_pending"]).toContain(
        rec.action.kind,
      );
      expect(rec.reversible).toBe(true);
    }
  });

  it("descartadas não voltam", () => {
    const recs = buildRecommendations({
      ...base,
      transactions: [
        transaction({
          type: "aporte",
          category: null,
          amount: 100,
          description: "Aporte",
          date: "2026-12-05",
        }),
      ],
    });
    const kept = filterDismissed(recs, [`deposit-missing-2026-12`]);
    expect(kept.find((r) => r.id === "deposit-missing-2026-12")).toBeUndefined();
  });
});
