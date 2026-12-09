import { describe, expect, it } from "vitest";
import {
  describeParsedExpense,
  parseExpenseText,
  type ExpenseCard,
} from "./text-expense";

const C6: ExpenseCard = { id: "card-c6", name: "C6", institution: "C6 Bank" };
const NUBANK: ExpenseCard = { id: "card-nu", name: "Nubank", institution: "Nu Pagamentos" };
const CARDS = [C6, NUBANK];

describe("parseExpenseText", () => {
  it("entende compra no cartão com valor em reais", () => {
    const parsed = parseExpenseText(
      "Acabei de comprar no cartão c6 crédito o valor de 45 reais",
      CARDS,
    );
    expect(parsed.amount).toBe(45);
    expect(parsed.type).toBe("despesa");
    expect(parsed.payment).toEqual({ method: "credit_card", cardId: "card-c6", installments: 1 });
    expect(parsed.installments).toBe(1);
    expect(parsed.missingAmount).toBe(false);
  });

  it("entende pix, débito e dinheiro", () => {
    expect(parseExpenseText("paguei 120 no pix", CARDS).payment).toEqual({ method: "pix" });
    expect(parseExpenseText("gastei 300 no débito", CARDS).payment).toEqual({
      method: "debito",
    });
    expect(parseExpenseText("paguei 60 em dinheiro", CARDS).payment).toEqual({
      method: "dinheiro",
    });
  });

  it("entende parcelas em 12x e em N vezes", () => {
    const a = parseExpenseText("comprei geladeira 1200 no cartão nubank em 12x", CARDS);
    expect(a.amount).toBe(1200);
    expect(a.payment).toEqual({ method: "credit_card", cardId: "card-nu", installments: 12 });
    const b = parseExpenseText("parcelei 900 em 3 vezes no cartão c6", CARDS);
    expect(b.amount).toBe(900);
    expect(b.installments).toBe(3);
    expect(b.payment).toEqual({ method: "credit_card", cardId: "card-c6", installments: 3 });
    const c = parseExpenseText("tv 2500 no cartão c6 dividido em 10x", CARDS);
    expect(c.installments).toBe(10);
  });

  it("não confunde o número das parcelas com o valor", () => {
    const parsed = parseExpenseText("comprei 1200 no cartão em 12x", [C6]);
    expect(parsed.amount).toBe(1200);
    expect(parsed.installments).toBe(12);
  });

  it("lê R$ com centavos e milhares", () => {
    expect(parseExpenseText("gastei R$ 1.250,50 no cartão", [C6]).amount).toBe(1250.5);
    expect(parseExpenseText("comprei R$ 45,00 no pix", CARDS).amount).toBe(45);
  });

  it("usa o único cartão quando a frase só diz cartão", () => {
    const parsed = parseExpenseText("comprei 80 no cartão de crédito", [C6]);
    expect(parsed.payment).toEqual({ method: "credit_card", cardId: "card-c6", installments: 1 });
  });

  it("marca ambíguo quando há mais de um cartão e nenhum nome", () => {
    const parsed = parseExpenseText("comprei 80 no cartão", CARDS);
    expect(parsed.payment).toBeNull();
    expect(parsed.cardAmbiguous).toBe(true);
  });

  it("marca cartão não encontrado quando não há cartão cadastrado", () => {
    const parsed = parseExpenseText("comprei 80 no cartão c6", []);
    expect(parsed.payment).toBeNull();
    expect(parsed.cardNotFound).toBe("");
  });

  it("marca que falta o valor quando a frase não tem número", () => {
    const parsed = parseExpenseText("comprei no cartão c6", CARDS);
    expect(parsed.amount).toBeNull();
    expect(parsed.missingAmount).toBe(true);
  });

  it("marca que faltam as parcelas quando diz parcelado sem o número", () => {
    const parsed = parseExpenseText("comprei 600 no cartão c6 parcelado", CARDS);
    expect(parsed.needsInstallments).toBe(true);
    expect(parsed.installments).toBe(1);
  });

  it("entende recebimento", () => {
    const parsed = parseExpenseText("recebi 500 do cliente no pix", CARDS);
    expect(parsed.type).toBe("recebimento");
    expect(parsed.amount).toBe(500);
    expect(parsed.payment).toBeNull();
  });

  it("aceita à vista como uma parcela", () => {
    const parsed = parseExpenseText("comprei 200 no cartão c6 à vista", CARDS);
    expect(parsed.installments).toBe(1);
    expect(parsed.needsInstallments).toBe(false);
  });
});

describe("describeParsedExpense", () => {
  it("resume à vista e parcelado", () => {
    const vista = parseExpenseText("comprei 45 no cartão c6", CARDS);
    expect(describeParsedExpense(vista, CARDS)).toBe("R$\u00A045,00 · Cartão C6 (crédito) · à vista");
    const parcelado = parseExpenseText("comprei 90 no cartão c6 em 3x", CARDS);
    expect(describeParsedExpense(parcelado, CARDS)).toBe(
      "R$\u00A090,00 · Cartão C6 (crédito) · 3x de R$\u00A030,00",
    );
    const pix = parseExpenseText("paguei 120 no pix", CARDS);
    expect(describeParsedExpense(pix, CARDS)).toBe("R$\u00A0120,00 · Pix");
  });
});

describe("despesa dividida", () => {
  it("extrai 'dividido com <nome>' e não pergunta parcelas", () => {
    const parsed = parseExpenseText("mercado 100 dividido com mari no pix", CARDS);
    expect(parsed.amount).toBe(100);
    expect(parsed.shareWith).toBe("Mari");
    expect(parsed.needsInstallments).toBe(false);
    expect(parsed.description).toBe("mercado 100 no pix");
    expect(describeParsedExpense(parsed, CARDS)).toBe("R$\u00A0100,00 · Pix · dividido com Mari");
  });

  it("divide também no cartão", () => {
    const parsed = parseExpenseText("comprei 200 no cartão c6 dividido com a mãe", CARDS);
    expect(parsed.amount).toBe(200);
    expect(parsed.shareWith).toBe("Mãe");
    expect(parsed.payment).toEqual({ method: "credit_card", cardId: "card-c6", installments: 1 });
    expect(parsed.needsInstallments).toBe(false);
  });

  it("continua perguntando parcelas quando é parcelamento de verdade", () => {
    const parsed = parseExpenseText("comprei geladeira dividido em 3x no cartão c6", CARDS);
    expect(parsed.shareWith).toBeUndefined();
    expect(parsed.installments).toBe(3);
    expect(parsed.needsInstallments).toBe(false);
  });
});
