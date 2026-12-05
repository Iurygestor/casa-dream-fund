import { describe, expect, it } from "vitest";
import {
  backfillTransactionFields,
  isBillSettlement,
  monthExpenses,
  isReceivable,
  normalizeTransaction,
  transactionSchema,
} from "./finance";
import type { Transaction } from "./finance";

const row = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: "00000000-0000-4000-8000-000000000001",
  date: "2026-12-10",
  type: "recebimento",
  amount: 500,
  category: null,
  description: "",
  ...overrides,
});

describe("backfillTransactionFields (espelho do SQL de docs/migration-transaction-status.md)", () => {
  it("extrai status e fonte de '[A RECEBER] Fonte: X | descrição'", () => {
    expect(
      backfillTransactionFields("[A RECEBER] Fonte: Cliente Y | Pagamento do projeto"),
    ).toEqual({
      status: "receivable",
      kind: null,
      source: "Cliente Y",
    });
  });
  it("fonte ausente vira null (não 'Fonte não informada', igual ao SQL)", () => {
    expect(backfillTransactionFields("[A RECEBER] Pagamento sem fonte")).toEqual({
      status: "receivable",
      kind: null,
      source: null,
    });
  });
  it("fonte sem separador ' | ' usa o resto da descrição como fonte", () => {
    expect(backfillTransactionFields("[A RECEBER] Fonte: Cliente Y")).toEqual({
      status: "receivable",
      kind: null,
      source: "Cliente Y",
    });
  });
  it("'Baixa de conta: ...' vira kind='bill_settlement'", () => {
    expect(backfillTransactionFields("Baixa de conta: Aluguel | 2026-12")).toEqual({
      status: null,
      kind: "bill_settlement",
      source: null,
    });
  });
  it("descrição comum não gera status, kind nem source", () => {
    expect(backfillTransactionFields("Salário de dezembro")).toEqual({
      status: null,
      kind: null,
      source: null,
    });
  });
});

describe("normalizeTransaction", () => {
  it("resolve 'a receber' legado pelo prefixo, com fonte e descrição limpa", () => {
    const n = normalizeTransaction(
      row({ description: "[A RECEBER] Fonte: Cliente Y | Pagamento do projeto" }),
    );
    expect(n.status).toBe("receivable");
    expect(n.source).toBe("Cliente Y");
    expect(n.cleanDescription).toBe("Pagamento do projeto");
    expect(n.kind).toBeNull();
    expect(
      isReceivable(row({ description: "[A RECEBER] Fonte: Cliente Y | Pagamento do projeto" })),
    ).toBe(true);
  });
  it("resolve 'a receber' legado sem fonte: source null e descrição original", () => {
    const n = normalizeTransaction(row({ description: "[A RECEBER] Pagamento sem fonte" }));
    expect(n.status).toBe("receivable");
    expect(n.source).toBeNull();
    expect(n.cleanDescription).toBe("Pagamento sem fonte");
  });
  it("prefere as colunas quando presentes: descrição já limpa não é re-parseada", () => {
    const n = normalizeTransaction(
      row({ status: "receivable", source: "Cliente Y", description: "Pagamento do projeto" }),
    );
    expect(n.status).toBe("receivable");
    expect(n.source).toBe("Cliente Y");
    expect(n.cleanDescription).toBe("Pagamento do projeto");
  });
  it("status='received' na coluna vence o prefixo legado na descrição", () => {
    const t = row({
      status: "received",
      source: "Cliente Y",
      description: "[A RECEBER] Fonte: Cliente Y | Pagamento do projeto",
    });
    expect(normalizeTransaction(t).status).toBe("received");
    expect(isReceivable(t)).toBe(false);
  });
  it("colunas NULL (linha antiga) caem para o parse por prefixo", () => {
    const n = normalizeTransaction(
      row({
        status: null,
        kind: null,
        source: null,
        description: "[A RECEBER] Fonte: Cliente Y | Pagamento do projeto",
      }),
    );
    expect(n.status).toBe("receivable");
    expect(n.source).toBe("Cliente Y");
  });
  it("resolve baixa de conta legada pelo prefixo", () => {
    const t = row({
      type: "despesa",
      category: "Aluguel",
      description: "Baixa de conta: Aluguel | 2026-12",
    });
    const n = normalizeTransaction(t);
    expect(n.kind).toBe("bill_settlement");
    expect(n.status).toBeNull();
    expect(isBillSettlement(t)).toBe(true);
    expect(isReceivable(t)).toBe(false);
  });
  it("prefere a coluna kind quando presente, mesmo com descrição comum", () => {
    const t = row({
      type: "despesa",
      category: "Aluguel",
      kind: "bill_settlement",
      description: "Aluguel dezembro",
    });
    expect(isBillSettlement(t)).toBe(true);
  });
  it("transação comum não é 'a receber' nem baixa de conta", () => {
    const t = row({ description: "Salário de dezembro" });
    const n = normalizeTransaction(t);
    expect(n.status).toBeNull();
    expect(n.kind).toBeNull();
    expect(n.source).toBeNull();
    expect(n.cleanDescription).toBe("Salário de dezembro");
    expect(isReceivable(t)).toBe(false);
    expect(isBillSettlement(t)).toBe(false);
  });
  it("normalizador e backfill concordam para descrições legadas", () => {
    const descriptions = [
      "[A RECEBER] Fonte: Cliente Y | Pagamento do projeto",
      "[A RECEBER] Pagamento sem fonte",
      "Baixa de conta: Aluguel | 2026-12",
      "Salário de dezembro",
    ];
    for (const description of descriptions) {
      const n = normalizeTransaction(row({ description }));
      const b = backfillTransactionFields(description);
      expect({ status: n.status, kind: n.kind, source: n.source }).toEqual(b);
    }
  });
});

describe("transactionSchema com as novas colunas", () => {
  it("aceita linha sem as novas colunas (select atual do provider)", () => {
    const parsed = transactionSchema.parse({
      date: "2026-12-10",
      type: "recebimento",
      amount: 500,
      category: null,
      description: "Salário",
    });
    expect(parsed.status).toBeUndefined();
    expect(parsed.kind).toBeUndefined();
    expect(parsed.source).toBeUndefined();
  });
  it("aceita linha com as novas colunas preenchidas e com NULL", () => {
    const filled = transactionSchema.parse({
      date: "2026-12-10",
      type: "recebimento",
      amount: 500,
      category: null,
      description: "Pagamento do projeto",
      status: "receivable",
      kind: null,
      source: "Cliente Y",
    });
    expect(filled.status).toBe("receivable");
    expect(filled.source).toBe("Cliente Y");
    const nulled = transactionSchema.parse({
      date: "2026-12-10",
      type: "recebimento",
      amount: 500,
      category: null,
      description: "Salário",
      status: null,
      kind: null,
      source: null,
    });
    expect(nulled.status).toBeNull();
  });
  it("rejeita valores fora do CHECK do banco", () => {
    expect(() =>
      transactionSchema.parse({
        date: "2026-12-10",
        type: "recebimento",
        amount: 500,
        category: null,
        description: "Salário",
        status: "pendente",
      }),
    ).toThrow();
    expect(() =>
      transactionSchema.parse({
        date: "2026-12-10",
        type: "despesa",
        amount: 100,
        category: "Aluguel",
        description: "Aluguel",
        kind: "outro",
      }),
    ).toThrow();
  });
});

describe("monthExpenses (o que a home mostra em Despesas do mês)", () => {
  it("inclui despesa comum do mês, não só baixa de conta", () => {
    const list = monthExpenses(
      [
        row({ id: "1", type: "despesa", date: "2026-12-05", amount: 100, category: "Gasolina", description: "Gasolina" }),
        row({ id: "2", type: "despesa", date: "2026-12-04", amount: 40, category: "Internet", description: "Baixa de conta: Internet | 2026-12" }),
        row({ id: "3", type: "despesa", date: "2026-11-30", amount: 50, category: "Gasolina", description: "Gasolina" }),
        row({ id: "4", type: "recebimento", date: "2026-12-01", amount: 200, description: "Salário" }),
      ],
      "2026-12",
    );
    expect(list.map((t) => t.id)).toEqual(["1", "2"]);
  });
});
