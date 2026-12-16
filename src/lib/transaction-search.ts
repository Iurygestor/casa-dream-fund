import type { Category, Transaction } from "./finance";

/**
 * Busca/filtro de lançamentos — só no cliente, sobre os dados já
 * carregados pelo provider. Não consulta o banco, não altera nada:
 * apenas recorta a lista que já está em memória.
 */
export type TransactionSearchFilters = {
  /** Texto livre: casa com descrição ou categoria, sem diferenciar acento/caixa. */
  query?: string;
  /** Categoria exata da despesa; null/undefined = todas. */
  category?: Category | null;
  /** Mês no formato "AAAA-MM"; vazio/undefined = todos os meses. */
  month?: string;
};

/** Minúsculas e sem acentos, para "alimentacao" achar "Alimentação". */
export const normalizeSearchText = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function filterTransactions(
  transactions: Transaction[],
  filters: TransactionSearchFilters,
): Transaction[] {
  const query = normalizeSearchText(filters.query ?? "");
  const category = filters.category ?? null;
  // Mês inválido é ignorado (não esconde tudo por um valor parcial).
  const month =
    filters.month && MONTH_PATTERN.test(filters.month) ? filters.month : null;

  return transactions
    .filter((transaction) => {
      if (month && !transaction.date.startsWith(month)) return false;
      if (category && transaction.category !== category) return false;
      if (query) {
        const haystack = normalizeSearchText(
          `${transaction.description} ${transaction.category ?? ""}`,
        );
        if (!haystack.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** True quando algum filtro está ativo (para mostrar "limpar" e o vazio certo). */
export function hasActiveSearch(filters: TransactionSearchFilters): boolean {
  return Boolean(
    normalizeSearchText(filters.query ?? "") ||
      filters.category ||
      (filters.month && MONTH_PATTERN.test(filters.month)),
  );
}
