import { describe, expect, it } from "vitest";
import { canDuplicateTransaction, duplicateDraft, duplicatePayment } from "./duplicate-transaction";
import type { Transaction } from "./finance";

const tx = (partial: Partial<Transaction> & Pick<Transaction, "id">): Transaction => ({
  date: "2026-11-10",
  type: "despesa",
  amount: 100,
  category: "Outros",
  description: "",
  ...partial,
});

const TODAY = "2026-12-18";

describe("canDuplicateTransaction", () => {
  it("permite despesa, recebimento e a receber", () => {
    expect(canDuplicateTransaction(tx({ id: "1" }))).toBe(true);
    expect(
      canDuplicateTransaction(
        tx({ id: "2", type: "recebimento", category: null, description: "Salário" }),
      ),
    ).toBe(true);
    expect(
      canDuplicateTransaction(
        tx({
          id: "3",
          type: "recebimento",
          category: null,
          description: "[A RECEBER] Fonte: Mari | Conta SIM",
        }),
      ),
    ).toBe(true);
  });

  it("não duplica baixa de conta do orçamento", () => {
    expect(
      canDuplicateTransaction(tx({ id: "4", description: "Baixa de conta: Energia | 2026-11" })),
    ).toBe(false);
  });
});

describe("duplicateDraft", () => {
  it("copia descrição, valor, tipo e categoria com a data de hoje", () => {
    const draft = duplicateDraft(
      tx({ id: "1", amount: 249.9, category: "Alimentação", description: "Mercado" }),
      TODAY,
    );
    expect(draft).toEqual({
      description: "Mercado",
      amount: 249.9,
      date: TODAY,
      type: "despesa",
      category: "Alimentação",
      source: "",
      receivable: false,
    });
  });

  it("a receber entra com descrição limpa e fonte, sem parcela nem vínculo", () => {
    const draft = duplicateDraft(
      tx({
        id: "2",
        type: "recebimento",
        category: null,
        amount: 33.3,
        description:
          "[A RECEBER] Fonte: Mari | Conta SIM [despesa:550e8400-e29b-41d4-a716-446655440000]",
      }),
      TODAY,
    );
    expect(draft.receivable).toBe(true);
    expect(draft.description).toBe("Conta SIM");
    expect(draft.source).toBe("Mari");
    expect(draft.date).toBe(TODAY);
    expect(draft.amount).toBe(33.3);
  });

  it("não altera o lançamento original", () => {
    const original = tx({ id: "3", description: "Posto BR", category: "Gasolina" });
    duplicateDraft(original, TODAY);
    expect(original.date).toBe("2026-11-10");
    expect(original.description).toBe("Posto BR");
  });
});

describe("duplicatePayment", () => {
  it("compra no cartão duplica no mesmo cartão e parcelas", () => {
    expect(
      duplicatePayment(
        tx({
          id: "1",
          payment_method: "credit_card",
          credit_card_id: "550e8400-e29b-41d4-a716-446655440000",
          installments_total: 3,
        }),
      ),
    ).toEqual({
      method: "credit_card",
      cardId: "550e8400-e29b-41d4-a716-446655440000",
      installments: 3,
    });
  });

  it("repete Pix/débito/dinheiro e ignora forma ausente ou de não-despesa", () => {
    expect(duplicatePayment(tx({ id: "2", payment_method: "pix" }))).toEqual({
      method: "pix",
    });
    expect(duplicatePayment(tx({ id: "3" }))).toBeUndefined();
    expect(
      duplicatePayment(tx({ id: "4", type: "recebimento", category: null, payment_method: "pix" })),
    ).toBeUndefined();
    // Cartão sem id registrado não vira compra no cartão na cópia.
    expect(
      duplicatePayment(tx({ id: "5", payment_method: "credit_card", credit_card_id: null })),
    ).toBeUndefined();
  });
});
