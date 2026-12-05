import { describe, expect, it } from "vitest";
import {
  parseStatementCsv,
  parseStatementOfx,
  dedupeStatementRows,
  statementRowToTransaction,
} from "./statement";
import type { Transaction } from "./finance";

const existing: Transaction[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    date: "2026-12-03",
    type: "despesa",
    amount: 120.5,
    category: "Alimentação",
    description: "IFD*Ifood",
  },
];

describe("Importação de extrato (CSV)", () => {
  it("detecta o cabeçalho e lê valores pt-BR com sinal", () => {
    const csv = "Data;Descrição;Valor\n03/12/2026;IFD*Ifood;-120,50\n04/12/2026;Salário;3500,00";
    const result = parseStatementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { date: "2026-12-03", description: "IFD*Ifood", amount: -120.5, category: null },
      { date: "2026-12-04", description: "Salário", amount: 3500, category: null },
    ]);
  });

  it("usa a coluna débito/crédito para definir o sinal", () => {
    const csv =
      "data;descricao;valor;tipo\n2026-12-03;Aluguel;850,00;Débito\n2026-12-04;Salário;3500,00;Crédito";
    const result = parseStatementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => r.amount)).toEqual([-850, 3500]);
  });

  it("aceita CSV sem cabeçalho na ordem data, descrição, valor", () => {
    const result = parseStatementCsv("2026-12-03;Padaria;-25,90");
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { date: "2026-12-03", description: "Padaria", amount: -25.9, category: null },
    ]);
  });

  it("relata linhas inválidas sem descartar as válidas", () => {
    const csv =
      "Data;Descrição;Valor\n03/12/2026;Válida;-10,00\n99/99/2026;Data ruim;-5,00\n04/12/2026;Sem valor;abc";
    const result = parseStatementCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]?.line).toBe(3);
    expect(result.errors[1]?.line).toBe(4);
  });
});

describe("Importação de extrato (OFX)", () => {
  it("extrai DTPOSTED, TRNAMT e MEMO de cada STMTTRN", () => {
    const ofx = [
      "<OFX><BANKTRANLIST>",
      "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-120.50<MEMO>IFD*Ifood</STMTTRN>",
      "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261204120000<TRNAMT>3500.00<NAME>Salario</STMTTRN>",
      "</BANKTRANLIST></OFX>",
    ].join("\n");
    const result = parseStatementOfx(ofx);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { date: "2026-12-03", description: "IFD*Ifood", amount: -120.5, category: null },
      { date: "2026-12-04", description: "Salario", amount: 3500, category: null },
    ]);
  });

  it("relata arquivo sem transações", () => {
    const result = parseStatementOfx("<OFX></OFX>");
    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });
});

describe("Conversão e deduplicação de extrato", () => {
  it("mapeia valor negativo para despesa e positivo para recebimento", () => {
    const expense = statementRowToTransaction({
      date: "2026-12-03",
      description: "Aluguel",
      amount: -850,
      category: "Aluguel",
    });
    expect(expense).toEqual({
      date: "2026-12-03",
      type: "despesa",
      amount: 850,
      category: "Aluguel",
      description: "Aluguel",
    });
    const income = statementRowToTransaction({
      date: "2026-12-04",
      description: "Salário",
      amount: 3500,
      category: "Aluguel",
    });
    expect(income.type).toBe("recebimento");
    expect(income.amount).toBe(3500);
    expect(income.category).toBeNull();
  });

  it("rejeita valor zero", () => {
    expect(() =>
      statementRowToTransaction({
        date: "2026-12-03",
        description: "Zero",
        amount: 0,
        category: null,
      }),
    ).toThrow(/zero/);
  });

  it("ignora duplicadas do banco e repetidas no próprio extrato", () => {
    const rows = [
      {
        date: "2026-12-03",
        description: "IFD*Ifood",
        amount: -120.5,
        category: "Alimentação" as const,
      },
      {
        date: "2026-12-03",
        description: "IFD*Ifood",
        amount: -120.5,
        category: "Alimentação" as const,
      },
      {
        date: "2026-12-05",
        description: "Padaria",
        amount: -25.9,
        category: "Alimentação" as const,
      },
    ];
    const result = dedupeStatementRows(rows, existing);
    expect(result.unique).toHaveLength(1);
    expect(result.unique[0]?.description).toBe("Padaria");
    expect(result.duplicates).toHaveLength(2);
  });
});
