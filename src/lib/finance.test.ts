import { describe, expect, it } from "vitest";
import {
  defaults,
  budget,
  monthlyTotals,
  reserveBalance,
  bonusEntries,
  projection,
  parseDecimal,
  transactionSchema,
  paymentInsertFields,
  isValidInstallments,
  closingDateFor,
  invoiceMonthFor,
  invoiceDueDate,
  bestPurchaseDate,
  cardInvoiceForMonth,
  cardInvoiceTransactions,
  normalizeInvoiceKey,
  referenceMonthForDueMonth,
  buildMonthBills,
  cardInvoicePurchaseDetails,
  invoiceDetailForBill,
  invoiceDetailCsv,
  invoiceDetailWhatsAppText,
  groupReceivablesBySource,
  receivablesWhatsAppText,
  receivablesBySourceWhatsAppText,
  money,
} from "./finance";
import type { Transaction } from "./finance";
// Despesa compartilhada: import separado — a lista acima é do #31/#32.
import {
  findLinkedReceivables,
  normalizeTransaction,
  receivableDetails,
  sharedReceivableDate,
  sharedReceivableDescription,
  buildSharedReceivableInstallments,
  splitExpense,
  splitExpenseAmong,
  addMonthsClamped,
  buildReceivableInstallments,
  findFutureReceivableInstallments,
} from "./finance";
const s = {
  initial_balance: 9808.96,
  initial_date: "2026-12-01",
  daily_rate: 0.0568,
  monthly_deposit: 800,
  deposit_start: "2027-01",
  fgts: 6565.52,
  goal: null,
};
const row = (type: Transaction["type"], amount: number, date = "2026-12-01"): Transaction => ({
  id: "00000000-0000-4000-8000-000000000001",
  date,
  type,
  amount,
  category: type === "despesa" ? "Outros" : null,
  description: "",
});
describe("Regras do Plano Casa", () => {
  it("novas contas começam com parâmetros financeiros neutros", () => {
    const fresh = defaults("2026-12-01");
    expect(fresh.initial_balance).toBe(0);
    expect(fresh.daily_rate).toBe(0);
    expect(fresh.monthly_deposit).toBe(0);
    expect(fresh.deposit_start).toBe("2026-12");
    expect(fresh.fgts).toBe(0);
    expect(fresh.goal).toBeNull();
  });
  it("calcula o orçamento usando somente valores recebidos do usuário", () => {
    const b = budget("2027-01", s, 4000, 2714.21);
    expect(b.income).toBe(4000);
    expect(b.expenses).toBe(2714.21);
    expect(b.remaining).toBeCloseTo(485.79);
    expect(b.deposit).toBe(800);
  });
  it("retirada não diminui sobra e bônus conta como receita", () => {
    const t = monthlyTotals(
      [
        row("recebimento", 4000),
        row("bonus", 200),
        row("despesa", 2205.92),
        row("aporte", 800),
        row("retirada", 300),
      ],
      "2026-12",
    );
    expect(t.remaining).toBeCloseTo(1194.08);
    expect(t.withdrawals).toBe(300);
  });
  it("aplica rendimento composto e movimentos nas datas corretas", () => {
    const r = reserveBalance(
      { ...s, initial_balance: 1000, daily_rate: 1 },
      [row("aporte", 100, "2026-12-02"), row("retirada", 50, "2026-12-03")],
      "2026-12-04",
    );
    expect(r).toBeCloseTo(((1000 * 1.01 + 100) * 1.01 - 50) * 1.01);
  });
  it("não projeta dados anteriores ao saldo inicial", () =>
    expect(reserveBalance(s, [], "2026-11-30")).toBeNull());
  it("bônus marcado cria um aporte de valor igual", () => {
    const entries = bonusEntries(row("bonus", 350), true);
    expect(entries).toHaveLength(2);
    expect(entries[1]?.type).toBe("aporte");
    expect(entries[1]?.amount).toBe(350);
  });
  it("bônus desmarcado não cria aporte", () =>
    expect(bonusEntries(row("bonus", 350), false)).toHaveLength(1));
  it("gráfico tem 61 pontos de dezembro 2026 a dezembro 2031", () => {
    const p = projection(s, [], 800, "2026-12-01");
    expect(p.points).toHaveLength(61);
    expect(p.points[0]?.month).toBe("2026-12");
    expect(p.points[60]?.month).toBe("2031-12");
  });
  it("plano usa 30 dias compostos e depósito no fim do mês", () =>
    expect(projection(s, [], 800, "2026-12-01").points[1]?.plan).toBeCloseTo(
      9808.96 * Math.pow(1.000568, 30) + 800,
    ));
  it("o primeiro ponto é o mês atual, com rendimento até o fim do mês", () => {
    const p = projection({ ...s, initial_date: "2026-11-27" }, [], 800, "2026-11-27");
    expect(p.points[0]?.month).toBe("2026-11");
    expect(p.points[0]?.future).toBeCloseTo(9808.96 * Math.pow(1.000568, 3));
  });
  it("projeção começa no mês atual e tem 61 pontos", () => {
    const p = projection(s, [], 800, "2027-03-15");
    expect(p.points).toHaveLength(61);
    expect(p.points[0]?.month).toBe("2027-03");
    expect(p.points[60]?.month).toBe("2032-03");
  });
  it("mês da meta parte do mês atual quando a meta já foi atingida", () => {
    const p = projection({ ...s, goal: 10000 }, [], 800, "2027-03-15");
    expect(p.goalMonth).toBe("2027-03");
  });
  it("marcos 12/24/60 partem do mês atual", () => {
    const p = projection({ ...s, daily_rate: 0, deposit_start: "2027-03" }, [], 800, "2027-03-15");
    expect(p.milestones.map((m) => m.months)).toEqual([12, 24, 60]);
    expect(p.milestones[0]?.plan).toBe(9808.96 + 12 * 800);
    expect(p.milestones[0]?.estimate).toBe(9808.96 + 12 * 800);
    expect(p.milestones[1]?.plan).toBe(9808.96 + 24 * 800);
    expect(p.milestones[2]?.plan).toBe(9808.96 + 60 * 800);
  });
  it("FGTS não muda a linha da reserva", () =>
    expect(projection({ ...s, fgts: 99999 }, [], 800, "2026-12-01").points).toEqual(
      projection(s, [], 800, "2026-12-01").points,
    ));
  it("projeção corrente adiciona somente o aporte que falta", () => {
    const p = projection(
      { ...s, initial_date: "2027-01-01", daily_rate: 0 },
      [row("aporte", 300, "2027-01-10")],
      900,
      "2027-01-15",
    );
    expect(p.points[0]?.month).toBe("2027-01");
    expect(p.points[0]?.future).toBe(9808.96 + 800);
    expect(p.points[1]?.future).toBe(9808.96 + 800 + 900);
  });
  it("aceita vírgula e ponto decimal", () => {
    expect(parseDecimal("1.234,56")).toBe(1234.56);
    expect(parseDecimal("1234.56")).toBe(1234.56);
    expect(parseDecimal("0,0568")).toBe(0.0568);
  });
  it("divide o valor total do recebimento pela quantidade de meses, sem alterar o modo parcela", () => {
    const common = {
      date: "2027-01-10",
      source: "Mariane",
      description: "Compra",
      count: 3,
      groupId: "22222222-2222-4222-8222-222222222222",
    };
    const total = buildReceivableInstallments({ ...common, amount: 300, amountMode: "total" });
    expect(total.map((entry) => entry.amount)).toEqual([100, 100, 100]);
    const monthly = buildReceivableInstallments({ ...common, amount: 100, amountMode: "installment" });
    expect(monthly.map((entry) => entry.amount)).toEqual([100, 100, 100]);
  });
  it("rejeita lançamentos de valor zero ou negativo", () => {
    expect(transactionSchema.safeParse(row("aporte", 0)).success).toBe(false);
    expect(transactionSchema.safeParse(row("aporte", -1)).success).toBe(false);
  });
});

// A posição é de propósito: os describes do #31/#32 são anexados no
// fim do arquivo — inserir aqui evita sobrepor essa anexação no merge.
describe("Despesa compartilhada", () => {
  it("divide 50/50 e deixa o resto com o usuário", () => {
    expect(splitExpense(100)).toEqual({ mine: 50, other: 50 });
    expect(splitExpense(99.99)).toEqual({ mine: 49.99, other: 50 });
  });
  it("divide igualmente entre qualquer quantidade de participantes e fecha os centavos", () => {
    expect(splitExpenseAmong(600, 4)).toEqual([150, 150, 150, 150]);
    expect(splitExpenseAmong(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitExpenseAmong(10, 6)).toEqual([1.67, 1.67, 1.67, 1.67, 1.66, 1.66]);
    expect(splitExpenseAmong(10, 6).reduce((sum, value) => sum + value, 0)).toBe(10);
  });

  it("gera recebimentos compartilhados em meses separados e preserva os vínculos", () => {
    const expenseId = "11111111-1111-4111-8111-111111111111";
    const entries = buildSharedReceivableInstallments({
      date: "2027-01-10", amount: 150, source: "Mariane", description: "Mercado",
      count: 3, groupId: "22222222-2222-4222-8222-222222222222", expenseId,
    });
    expect(entries.map((entry) => [entry.date, entry.amount])).toEqual([
      ["2027-01-10", 50], ["2027-02-10", 50], ["2027-03-10", 50],
    ]);
    const first = normalizeTransaction({ ...entries[0]!, id: "33333333-3333-4333-8333-333333333333" });
    expect(first.linkedExpenseId).toBe(expenseId);
    expect(first.installment).toEqual({
      groupId: "22222222-2222-4222-8222-222222222222",
      index: 1,
      total: 3,
    });
  });

  it("o a receber de Pix vai para o mês atual e o de cartão para o vencimento", () => {
    const c6 = { id: "card-c6", name: "Cartão c6 crédito", closing_day: 31, due_day: 11 };
    expect(sharedReceivableDate("2026-12-09", { method: "pix" }, c6)).toBe("2026-12-09");
    expect(sharedReceivableDate("2026-12-09", undefined, c6)).toBe("2026-12-09");
    expect(
      sharedReceivableDate(
        "2026-12-09",
        { method: "credit_card", cardId: "card-c6", installments: 1 },
        c6,
      ),
    ).toBe("2027-01-11");
  });

  it("vincula o a receber à despesa e o encontra para a exclusão em cascata", () => {
    const expenseId = "11111111-1111-4111-8111-111111111111";
    const expense: Transaction = {
      id: expenseId,
      date: "2026-12-09",
      type: "despesa",
      amount: 50,
      category: "Outros",
      description: "Mercado",
    };
    const receivable: Transaction = {
      id: "22222222-2222-4222-8222-222222222222",
      date: "2026-12-09",
      type: "recebimento",
      amount: 50,
      category: null,
      description: sharedReceivableDescription("Mari", "Mercado", expenseId),
    };
    expect(receivable.description).toBe(
      "[A RECEBER] Fonte: Mari | Mercado [despesa:11111111-1111-4111-8111-111111111111]",
    );
    expect(receivableDetails(receivable.description).linkedExpenseId).toBe(expenseId);
    expect(receivableDetails(receivable.description).description).toBe("Mercado");
    expect(normalizeTransaction(receivable).linkedExpenseId).toBe(expenseId);
    expect(normalizeTransaction(receivable).cleanDescription).toBe("Mercado");
    expect(findLinkedReceivables([expense, receivable], expenseId)).toEqual([receivable]);
    expect(
      findLinkedReceivables([expense, receivable], "33333333-3333-4333-8333-333333333333"),
    ).toEqual([]);
  });
});

describe("Formas de pagamento e parcelas", () => {
  it("cartão grava forma, cartão e total de parcelas", () => {
    expect(
      paymentInsertFields({ method: "credit_card", cardId: "card-1", installments: 6 }),
    ).toEqual({
      payment_method: "credit_card",
      credit_card_id: "card-1",
      installments_total: 6,
    });
  });

  it("pix, débito e dinheiro gravam só a forma de pagamento", () => {
    expect(paymentInsertFields({ method: "pix" })).toEqual({ payment_method: "pix" });
    expect(paymentInsertFields({ method: "debito" })).toEqual({ payment_method: "debito" });
    expect(paymentInsertFields({ method: "dinheiro" })).toEqual({
      payment_method: "dinheiro",
    });
  });

  it("parcelas válidas vão de 1 a 48", () => {
    expect(isValidInstallments(1)).toBe(true);
    expect(isValidInstallments(48)).toBe(true);
    expect(isValidInstallments(0)).toBe(false);
    expect(isValidInstallments(49)).toBe(false);
    expect(isValidInstallments(2.5)).toBe(false);
    expect(isValidInstallments("6")).toBe(false);
    expect(isValidInstallments(null)).toBe(false);
  });
});

describe("Fatura do cartão: fechamento, vencimento e melhor dia", () => {
  it("fechamento dia 31 em fevereiro vira o último dia do mês", () => {
    expect(closingDateFor("2027-02", 31)).toBe("2027-02-28");
    expect(closingDateFor("2026-12", 31)).toBe("2026-12-31");
    expect(closingDateFor("2026-12", 10)).toBe("2026-12-10");
  });

  it("compra até o fechamento cai na fatura do mês; depois, na do mês seguinte", () => {
    // Caso do usuário: fecha dia 31, compra dia 06/12 → fatura de dezembro.
    expect(invoiceMonthFor("2026-12-06", 31)).toBe("2026-12");
    // No próprio dia do fechamento ainda entra na fatura do mês.
    expect(invoiceMonthFor("2026-12-31", 31)).toBe("2026-12");
    // Um dia depois do fechamento já é fatura do mês seguinte.
    expect(invoiceMonthFor("2027-01-01", 31)).toBe("2027-01");
    expect(invoiceMonthFor("2026-12-11", 10)).toBe("2027-01");
    expect(invoiceMonthFor("2026-12-10", 10)).toBe("2026-12");
  });

  it("vencimento é o primeiro dia de vencimento depois do fechamento", () => {
    // Fecha 31 e vence 30 → vence dia 30 do mês seguinte.
    expect(invoiceDueDate("2026-12", 31, 30)).toBe("2027-01-30");
    // Fecha 10 e vence 20 → vence dia 20 do mesmo mês.
    expect(invoiceDueDate("2026-12", 10, 20)).toBe("2026-12-20");
    // Vence dia 31 em fevereiro vira o último dia do mês.
    expect(invoiceDueDate("2027-01", 10, 31)).toBe("2027-01-31");
    expect(invoiceDueDate("2027-02", 10, 31)).toBe("2027-02-28");
  });

  it("melhor dia para comprar é o dia seguinte ao fechamento", () => {
    expect(bestPurchaseDate("2026-12", 31)).toBe("2027-01-01");
    expect(bestPurchaseDate("2026-12", 10)).toBe("2026-12-11");
    expect(bestPurchaseDate("2027-02", 28)).toBe("2027-03-01");
  });

  it("fatura do mês soma as compras do cartão com as parcelas no mês certo", () => {
    const card = { id: "card-c6", closing_day: 31, due_day: 30 };
    const purchase = (over: Partial<Transaction>): Transaction => ({
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-06",
      type: "despesa",
      amount: 300,
      category: "Outros",
      description: "Compra no cartão",
      payment_method: "credit_card",
      credit_card_id: "card-c6",
      installments_total: 3,
      ...over,
    });
    const transactions = [
      purchase({}),
      // À vista no mesmo cartão e mês: entra inteira em dezembro.
      purchase({
        id: "00000000-0000-4000-8000-000000000002",
        date: "2026-12-20",
        amount: 45,
        installments_total: 1,
      }),
      // Compra depois do fechamento: primeira parcela só em janeiro.
      purchase({
        id: "00000000-0000-4000-8000-000000000003",
        date: "2027-01-02",
        amount: 120,
        installments_total: 2,
      }),
      // Outro cartão, pix e recebimento não entram na fatura do C6.
      purchase({
        id: "00000000-0000-4000-8000-000000000004",
        credit_card_id: "card-nubank",
      }),
      purchase({
        id: "00000000-0000-4000-8000-000000000005",
        payment_method: "pix",
        credit_card_id: null,
        installments_total: null,
      }),
    ];
    // Dezembro: 100 (1ª de 300/3) + 45 à vista = 145; vence 30/01.
    expect(cardInvoiceForMonth(transactions, card, "2026-12")).toEqual({
      total: 145,
      dueDate: "2027-01-30",
    });
    // Janeiro: 100 (2ª) + 60 (1ª de 120/2) = 160.
    expect(cardInvoiceForMonth(transactions, card, "2027-01").total).toBe(160);
    // Fevereiro: 100 (3ª) + 60 (2ª) = 160.
    expect(cardInvoiceForMonth(transactions, card, "2027-02").total).toBe(160);
    // Março: nada.
    expect(cardInvoiceForMonth(transactions, card, "2027-03").total).toBe(0);
  });

  it("lista as compras que compõem a fatura do mês (só as somadas no derivado)", () => {
    const card = { id: "card-c6", closing_day: 31, due_day: 30 };
    const purchase = (over: Partial<Transaction>): Transaction => ({
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-06",
      type: "despesa",
      amount: 300,
      category: "Outros",
      description: "Compra no cartão",
      payment_method: "credit_card",
      credit_card_id: "card-c6",
      installments_total: 3,
      ...over,
    });
    const transactions = [
      purchase({}),
      purchase({
        id: "00000000-0000-4000-8000-000000000002",
        date: "2026-12-20",
        amount: 45,
        installments_total: 1,
      }),
      purchase({
        id: "00000000-0000-4000-8000-000000000003",
        date: "2027-01-02",
        amount: 120,
        installments_total: 2,
      }),
      purchase({
        id: "00000000-0000-4000-8000-000000000004",
        credit_card_id: "card-nubank",
      }),
      purchase({
        id: "00000000-0000-4000-8000-000000000005",
        payment_method: "pix",
        credit_card_id: null,
        installments_total: null,
      }),
    ];
    const ids = (month: string) =>
      cardInvoiceTransactions(transactions, card, month).map((t) => t.id);
    // Dezembro: a parcelada de 300/3 (1ª) e a à vista de 45.
    expect(ids("2026-12")).toEqual([
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
    ]);
    // Janeiro: a parcelada de 300/3 (2ª) e a de 120/2 (1ª).
    expect(ids("2027-01")).toEqual([
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000003",
    ]);
    // Fevereiro: a parcelada de 300/3 (3ª) e a de 120/2 (2ª).
    expect(ids("2027-02")).toEqual([
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000003",
    ]);
    // Março: nenhuma parcela cai aqui.
    expect(ids("2027-03")).toEqual([]);
  });

  it("excluir as compras listadas zera o derivado — a linha some de Contas do mês", () => {
    const card = { id: "card-nubank", closing_day: 10, due_day: 20 };
    const purchase = (over: Partial<Transaction>): Transaction => ({
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-06",
      type: "despesa",
      amount: 100,
      category: "Outros",
      description: "Compra no Nubank",
      payment_method: "credit_card",
      credit_card_id: "card-nubank",
      installments_total: 1,
      ...over,
    });
    const transactions = [
      purchase({}),
      // Parcelada: cai em dezembro, janeiro e fevereiro.
      purchase({
        id: "00000000-0000-4000-8000-000000000002",
        date: "2026-12-08",
        amount: 90,
        installments_total: 3,
      }),
      // Outro cartão não entra.
      purchase({
        id: "00000000-0000-4000-8000-000000000003",
        credit_card_id: "card-c6",
      }),
    ];
    // Caso do bug: sem fatura registrada, só derivado (R$ 130 em dezembro).
    expect(cardInvoiceForMonth(transactions, card, "2026-12").total).toBe(130);
    const composing = cardInvoiceTransactions(transactions, card, "2026-12");
    const remaining = transactions.filter((t) => !composing.some((item) => item.id === t.id));
    // A linha some: o derivado vai a zero.
    expect(cardInvoiceForMonth(remaining, card, "2026-12").total).toBe(0);
    // A parcelada sai por inteiro: janeiro e fevereiro também zeram.
    expect(cardInvoiceForMonth(remaining, card, "2027-01").total).toBe(0);
    expect(cardInvoiceForMonth(remaining, card, "2027-02").total).toBe(0);
  });
});

describe("Fatura no mês do vencimento e fusão com a prevista", () => {
  it("mapeia o mês do vencimento para o mês de referência da fatura", () => {
    // C6: fecha 31, vence 11 → a fatura que vence em janeiro é a de dezembro.
    expect(referenceMonthForDueMonth("2027-01", { closing_day: 31, due_day: 11 })).toBe("2026-12");
    expect(referenceMonthForDueMonth("2026-12", { closing_day: 31, due_day: 11 })).toBe("2026-11");
    // Nubank: fecha 30, vence 10 → idem.
    expect(referenceMonthForDueMonth("2027-01", { closing_day: 30, due_day: 10 })).toBe("2026-12");
    // Fecha 10, vence 20 → vence no mesmo mês da referência.
    expect(referenceMonthForDueMonth("2026-12", { closing_day: 10, due_day: 20 })).toBe("2026-12");
  });

  it("normaliza nomes de fatura para o matching", () => {
    expect(normalizeInvoiceKey("Fatura C6")).toBe("c6");
    expect(normalizeInvoiceKey("Fatura Cartão c6 crédito")).toBe("c6");
    expect(normalizeInvoiceKey("Fatura Nubank crédito")).toBe("nubank");
    expect(normalizeInvoiceKey("FATURA C6")).toBe("c6");
  });

  it("funde a prevista com a fatura do cartão no mês do vencimento (caso ao vivo)", () => {
    const card = { id: "card-c6", name: "Cartão c6 crédito", closing_day: 31, due_day: 11 };
    const purchase: Transaction = {
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-09",
      type: "despesa",
      amount: 100,
      category: "Outros",
      description: "Mercado",
      payment_method: "credit_card",
      credit_card_id: "card-c6",
      installments_total: 1,
    };
    const invoices = [
      { card_id: "card-c6", due_date: "2027-01-11", total_amount: 100, paid_amount: 0 },
    ];
    const january = buildMonthBills({
      month: "2027-01",
      planned: [{ category: "Fatura C6", amount: 698.16 }],
      cards: [card],
      invoices,
      transactions: [purchase],
    });
    expect(january).toHaveLength(1);
    const line = january[0];
    expect(line).toBeDefined();
    expect(line?.category).toBe("Fatura C6");
    expect(line?.amount).toBeCloseTo(798.16);
    expect(line?.cardId).toBe("card-c6");
    expect(line?.plannedAmount).toBe(698.16);
    expect(line?.cardAmount).toBe(100);
    expect(line?.plannedCategory).toBe("Fatura C6");
    expect(line?.dueDate).toBe("2027-01-11");
    // Dezembro não tem mais a fatura: ela pertence a janeiro.
    const december = buildMonthBills({
      month: "2026-12",
      planned: [],
      cards: [card],
      invoices,
      transactions: [purchase],
    });
    expect(december).toHaveLength(0);
  });

  it("não funde a prevista com outro cartão", () => {
    const c6 = { id: "card-c6", name: "Cartão c6 crédito", closing_day: 31, due_day: 11 };
    const nubank = { id: "card-nu", name: "Nubank crédito", closing_day: 30, due_day: 10 };
    const purchase: Transaction = {
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-09",
      type: "despesa",
      amount: 100,
      category: "Outros",
      description: "Mercado",
      payment_method: "credit_card",
      credit_card_id: "card-nu",
      installments_total: 1,
    };
    const bills = buildMonthBills({
      month: "2027-01",
      planned: [{ category: "Fatura C6", amount: 698.16 }],
      cards: [c6, nubank],
      invoices: [],
      transactions: [purchase],
    });
    expect(bills).toHaveLength(2);
    expect(bills[0]?.category).toBe("Fatura C6");
    expect(bills[0]?.amount).toBe(698.16);
    expect(bills[0]?.cardId).toBeUndefined();
    expect(bills[1]?.label).toBe("Fatura Nubank crédito");
    expect(bills[1]?.amount).toBe(100);
  });
});

describe("Detalhe da fatura, CSV e WhatsApp", () => {
  const card = { id: "card-c6", name: "Cartão c6 crédito", closing_day: 31, due_day: 11 };
  const purchase = (over: Partial<Transaction>): Transaction => ({
    id: "00000000-0000-4000-8000-000000000001",
    date: "2026-12-09",
    type: "despesa",
    amount: 100,
    category: "Outros",
    description: "Mercado",
    payment_method: "credit_card",
    credit_card_id: "card-c6",
    installments_total: 1,
    ...over,
  });
  const liveInvoices = [
    { card_id: "card-c6", due_date: "2027-01-11", total_amount: 100, paid_amount: 0 },
  ];
  const liveDetail = () => {
    const bills = buildMonthBills({
      month: "2027-01",
      planned: [{ category: "Fatura C6", amount: 698.16 }],
      cards: [card],
      invoices: liveInvoices,
      transactions: [purchase({})],
    });
    const bill = bills[0];
    if (!bill) throw new Error("linha fundida não montada");
    const detail = invoiceDetailForBill({
      bill,
      month: "2027-01",
      cards: [card],
      invoices: liveInvoices,
      transactions: [purchase({})],
    });
    if (!detail) throw new Error("detalhe não montado");
    return detail;
  };

  it("lista as compras com o número da parcela do mês", () => {
    const parcelada = purchase({
      id: "00000000-0000-4000-8000-000000000002",
      date: "2026-12-06",
      amount: 300,
      description: "Geladeira",
      installments_total: 3,
    });
    const details = cardInvoicePurchaseDetails([parcelada], card, "2027-01");
    expect(details).toHaveLength(1);
    expect(details[0]?.installmentNumber).toBe(2);
    expect(details[0]?.installmentsTotal).toBe(3);
    expect(details[0]?.installmentAmount).toBe(100);
  });

  it("monta o detalhe da linha fundida (caso ao vivo)", () => {
    const detail = liveDetail();
    expect(detail.label).toBe("Fatura C6");
    expect(detail.total).toBeCloseTo(798.16);
    expect(detail.dueDate).toBe("2027-01-11");
    expect(detail.planned).toEqual({ category: "Fatura C6", amount: 698.16 });
    expect(detail.purchasesTotal).toBe(100);
    expect(detail.registeredTotal).toBe(100);
    expect(detail.purchases).toHaveLength(1);
    expect(detail.purchases[0]?.transaction.description).toBe("Mercado");
    expect(detail.purchases[0]?.installmentNumber).toBe(1);
  });

  it("exporta o detalhe em CSV com as linhas somando o total", () => {
    expect(invoiceDetailCsv(liveDetail())).toBe(
      "\uFEFFtipo;descricao;data;valor\r\n" +
        "prevista;Prevista no orçamento (Fatura C6);;698.16\r\n" +
        "compra;Mercado;2026-12-09;100\r\n" +
        "total;Fatura C6;;798.16",
    );
  });

  it("monta o texto da fatura para o WhatsApp", () => {
    expect(invoiceDetailWhatsAppText(liveDetail())).toBe(
      [
        "Fatura C6 — janeiro de 2027",
        `Total: ${money(798.16)} · Vencimento 11/01/2027`,
        "",
        `Prevista no orçamento: ${money(698.16)}`,
        `Compras no cartão (${money(100)}):`,
        `• Mercado — 09/12/2026 — ${money(100)}`,
      ].join("\n"),
    );
  });

  it("agrupa os a receber por pessoa e monta a mensagem de cobrança", () => {
    const receivable = (over: Partial<Transaction>): Transaction => ({
      id: "00000000-0000-4000-8000-000000000001",
      date: "2026-12-09",
      type: "recebimento",
      amount: 33.3,
      category: null,
      description: "[A RECEBER] Fonte: Mari | SIM dezembro",
      ...over,
    });
    const rows = [
      receivable({}),
      receivable({
        id: "00000000-0000-4000-8000-000000000002",
        description: "[A RECEBER] Fonte: Mãe | SIM dezembro",
      }),
    ];
    const groups = groupReceivablesBySource(rows);
    expect(groups.map((g) => g.source)).toEqual(["Mari", "Mãe"]);
    expect(groups[0]?.total).toBe(33.3);
    expect(receivablesWhatsAppText({ month: "2026-12", receivables: rows })).toBe(
      [
        "A receber — dezembro de 2026",
        `Mari — ${money(33.3)}`,
        `• SIM dezembro — ${money(33.3)} (previsto para 09/12/2026)`,
        `Mãe — ${money(33.3)}`,
        `• SIM dezembro — ${money(33.3)} (previsto para 09/12/2026)`,
        `Total a receber: ${money(66.6)}`,
      ].join("\n"),
    );
  });

  it("monta a cobrança de uma pessoa só, com parcelas e vencimentos", () => {
    const groupId = "55555555-5555-4555-8555-555555555555";
    const entries = buildReceivableInstallments({
      date: "2026-12-15",
      amount: 59,
      source: "Mariane",
      description: "Valor combinado",
      count: 3,
      groupId,
    });
    const rows: Transaction[] = entries.map((e, i) => ({
      ...e,
      id: `00000000-0000-4000-8000-00000000001${i}`,
    }));
    const group = groupReceivablesBySource(rows)[0];
    expect(group?.source).toBe("Mariane");
    expect(receivablesBySourceWhatsAppText(group!)).toBe(
      [
        "A receber — Mariane",
        `Total: ${money(177)}`,
        `• Valor combinado (parcela 1/3) — ${money(59)} (previsto para 15/12/2026)`,
        `• Valor combinado (parcela 2/3) — ${money(59)} (previsto para 15/01/2027)`,
        `• Valor combinado (parcela 3/3) — ${money(59)} (previsto para 15/02/2027)`,
      ].join("\n"),
    );
  });

  it("a receber parcelado gera uma parcela por mês, cada uma pendente", () => {
    const groupId = "44444444-4444-4444-8444-444444444444";
    const entries = buildReceivableInstallments({
      date: "2026-12-15",
      amount: 59,
      source: "Mariane",
      description: "Valor combinado",
      count: 3,
      groupId,
    });
    expect(entries.map((e) => e.date)).toEqual(["2026-12-15", "2027-01-15", "2027-02-15"]);
    expect(entries.map((e) => e.amount)).toEqual([59, 59, 59]);
    const rows: Transaction[] = entries.map((e, i) => ({
      ...e,
      id: `00000000-0000-4000-8000-00000000000${i + 1}`,
    }));
    const second = normalizeTransaction(rows[1]!);
    expect(second.status).toBe("receivable");
    expect(second.source).toBe("Mariane");
    expect(second.cleanDescription).toBe("Valor combinado");
    expect(second.installment).toEqual({ groupId, index: 2, total: 3 });
    // Excluir/editar da parcela 2 pra frente não toca na parcela 1.
    expect(findFutureReceivableInstallments(rows, rows[1]!.id).map((t) => t.id)).toEqual([
      rows[1]!.id,
      rows[2]!.id,
    ]);
    // 1 vez = a receber comum, sem marcador de parcela.
    const single = buildReceivableInstallments({
      date: "2026-12-15",
      amount: 59,
      source: "Mariane",
      description: "Valor combinado",
      count: 1,
      groupId,
    });
    expect(single).toHaveLength(1);
    expect(single[0]?.description).toBe("[A RECEBER] Fonte: Mariane | Valor combinado");
  });

  it("parcela mensal limita o dia ao fim do mês (31 jan -> 28 fev)", () => {
    expect(addMonthsClamped("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsClamped("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonthsClamped("2026-12-15", 12)).toBe("2027-12-15");
  });
});
