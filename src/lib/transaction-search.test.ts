import { describe, expect, it } from "vitest";
import {
  filterTransactions,
  hasActiveSearch,
  normalizeSearchText,
} from "./transaction-search";
import type { Transaction } from "./finance";

const tx = (partial: Partial<Transaction> & Pick<Transaction, "id">): Transaction => ({
  date: "2026-12-10",
  type: "despesa",
  amount: 100,
  category: "Outros",
  description: "",
  ...partial,
});

const list: Transaction[] = [
  tx({ id: "1", date: "2026-12-05", category: "Alimentação", description: "Mercado da semana" }),
  tx({ id: "2", date: "2026-12-20", category: "Gasolina", description: "Posto BR" }),
  tx({ id: "3", date: "2026-11-15", category: "Alimentação", description: "Restaurante" }),
  tx({
    id: "4",
    date: "2026-12-01",
    type: "recebimento",
    category: null,
    description: "Salário Capital Card",
  }),
];

describe("normalizeSearchText", () => {
  it("remove acentos, baixa a caixa e apara espaços", () => {
    expect(normalizeSearchText("  Alimentação ")).toBe("alimentacao");
    expect(normalizeSearchText("SALÁRIO")).toBe("salario");
  });
});

describe("filterTransactions", () => {
  it("sem filtros devolve tudo, do mais recente para o mais antigo", () => {
    expect(filterTransactions(list, {}).map((t) => t.id)).toEqual(["2", "1", "4", "3"]);
  });

  it("busca por texto na descrição sem diferenciar acento/caixa", () => {
    expect(filterTransactions(list, { query: "salario" }).map((t) => t.id)).toEqual(["4"]);
    expect(filterTransactions(list, { query: "MERCADO" }).map((t) => t.id)).toEqual(["1"]);
  });

  it("busca por texto também casa com a categoria", () => {
    expect(filterTransactions(list, { query: "alimentacao" }).map((t) => t.id)).toEqual([
      "1",
      "3",
    ]);
  });

  it("filtra por categoria exata", () => {
    expect(
      filterTransactions(list, { category: "Alimentação" }).map((t) => t.id),
    ).toEqual(["1", "3"]);
    expect(filterTransactions(list, { category: null })).toHaveLength(4);
  });

  it("filtra por mês AAAA-MM e ignora mês inválido", () => {
    expect(filterTransactions(list, { month: "2026-11" }).map((t) => t.id)).toEqual(["3"]);
    expect(filterTransactions(list, { month: "2026-13" })).toHaveLength(4);
    expect(filterTransactions(list, { month: "" })).toHaveLength(4);
  });

  it("combina texto + categoria + mês", () => {
    expect(
      filterTransactions(list, {
        query: "mercado",
        category: "Alimentação",
        month: "2026-12",
      }).map((t) => t.id),
    ).toEqual(["1"]);
    expect(
      filterTransactions(list, {
        query: "mercado",
        category: "Alimentação",
        month: "2026-11",
      }),
    ).toEqual([]);
  });

  it("não altera a lista original", () => {
    const before = list.map((t) => t.id);
    filterTransactions(list, { query: "mercado" });
    expect(list.map((t) => t.id)).toEqual(before);
  });
});

describe("hasActiveSearch", () => {
  it("detecta filtro ativo e ignora vazio/mês inválido", () => {
    expect(hasActiveSearch({})).toBe(false);
    expect(hasActiveSearch({ query: "  ", month: "dez" })).toBe(false);
    expect(hasActiveSearch({ query: "posto" })).toBe(true);
    expect(hasActiveSearch({ category: "Gasolina" })).toBe(true);
    expect(hasActiveSearch({ month: "2026-12" })).toBe(true);
  });
});
