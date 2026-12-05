import { describe, expect, it } from "vitest";
import {
  BankNotConfiguredError,
  BelvoAdapter,
  PluggyAdapter,
  confirmImported,
  dedupeImported,
  normalizeBankEvent,
  rejectImported,
  type ImportedTransaction,
} from "./bank-ingestion";

const rawEvent = {
  external_id: "pluggy-evt-1",
  date: "2026-12-04",
  amount: -89.9,
  description: "IFD*Mercado Central",
  account_last_four: "1234",
};

const imported = (overrides: Partial<ImportedTransaction> = {}): ImportedTransaction => ({
  external_id: "evt-1",
  provider: "pluggy",
  account_label: "Conta •••• 1234",
  date: "2026-12-04",
  amount: -89.9,
  description: "Mercado Central",
  suggested_category: "Alimentação",
  status: "pending",
  ...overrides,
});

describe("normalizeBankEvent", () => {
  it("normaliza um evento válido como pendente, com só os últimos 4 dígitos", () => {
    const row = normalizeBankEvent("pluggy", rawEvent);
    expect(row.status).toBe("pending");
    expect(row.provider).toBe("pluggy");
    expect(row.account_label).toBe("Conta •••• 1234");
    expect(row.account_label).not.toContain("0000");
    expect(row.amount).toBe(-89.9);
  });

  it("não sugere categoria para entrada positiva", () => {
    const row = normalizeBankEvent("belvo", { ...rawEvent, amount: 1500 });
    expect(row.suggested_category).toBeNull();
  });

  it("usa a regra do usuário para sugerir a categoria da despesa", () => {
    const row = normalizeBankEvent(
      "pluggy",
      rawEvent,
      [{ id: "r1", pattern: "mercado", category: "Alimentação", hits: 3, correct: 3, wrong: 0 }],
      [],
    );
    expect(row.suggested_category).toBe("Alimentação");
  });

  it("rejeita evento sem external_id, com data inválida, valor zero ou mais de 4 dígitos", () => {
    expect(() => normalizeBankEvent("pluggy", { ...rawEvent, external_id: "" })).toThrow();
    expect(() => normalizeBankEvent("pluggy", { ...rawEvent, date: "04/12/2026" })).toThrow();
    expect(() => normalizeBankEvent("pluggy", { ...rawEvent, amount: 0 })).toThrow();
    expect(() =>
      normalizeBankEvent("pluggy", { ...rawEvent, account_last_four: "12345678" }),
    ).toThrow();
  });
});

describe("adaptadores-stub", () => {
  it("Pluggy e Belvo sempre lançam BankNotConfiguredError, sem chamada de rede", async () => {
    await expect(new PluggyAdapter().listAccounts()).rejects.toBeInstanceOf(BankNotConfiguredError);
    await expect(new PluggyAdapter().syncTransactions()).rejects.toBeInstanceOf(
      BankNotConfiguredError,
    );
    await expect(new BelvoAdapter().listAccounts()).rejects.toBeInstanceOf(BankNotConfiguredError);
    await expect(new BelvoAdapter().syncTransactions()).rejects.toThrow(
      /não configurada|credenciais/i,
    );
  });
});

describe("dedupeImported", () => {
  it("descarta o mesmo external_id duas vezes (mesmo usuário) e repetidos no lote", () => {
    const { unique, duplicates } = dedupeImported(
      [imported(), imported({ description: "Duplicata" }), imported({ external_id: "evt-2" })],
      [imported({ external_id: "evt-2" })],
      "user-1",
    );
    expect(unique.map((r) => r.external_id)).toEqual(["evt-1"]);
    expect(duplicates.map((r) => r.external_id)).toEqual(["evt-1", "evt-2"]);
  });

  it("para um usuário sem importações anteriores, o mesmo external_id é novo", () => {
    const { unique } = dedupeImported([imported()], [], "user-2");
    expect(unique).toHaveLength(1);
  });
});

describe("confirmImported / rejectImported", () => {
  it("confirmar despesa cria o lançamento e marca como confirmada", () => {
    const { imported: confirmed, transaction } = confirmImported(imported());
    expect(confirmed.status).toBe("confirmed");
    expect(transaction).toMatchObject({
      type: "despesa",
      amount: 89.9,
      category: "Alimentação",
      date: "2026-12-04",
    });
  });

  it("confirmar entrada cria recebimento sem categoria", () => {
    const { transaction } = confirmImported(imported({ amount: 1500, suggested_category: null }));
    expect(transaction).toMatchObject({ type: "recebimento", amount: 1500, category: null });
  });

  it("confirmar despesa sem categoria lança erro — nada vira lançamento", () => {
    expect(() => confirmImported(imported({ suggested_category: null }))).toThrow(/categoria/i);
  });

  it("rejeitar marca como rejeitada e não cria lançamento", () => {
    const rejected = rejectImported(imported());
    expect(rejected.status).toBe("rejected");
  });

  it("só pendente muda de status", () => {
    expect(() => confirmImported(imported({ status: "confirmed" }))).toThrow(/pendente/i);
    expect(() => rejectImported(imported({ status: "rejected" }))).toThrow(/pendente/i);
  });
});
