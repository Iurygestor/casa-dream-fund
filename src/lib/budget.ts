import { budget, transactionSchema, type Settings, type Transaction } from "@/lib/finance";

/** Soma os valores de um mapa nome → valor (origens de receita ou despesas). */
export function sumRecordValues(record: Record<string, number>): number {
  return Object.values(record).reduce((sum, value) => sum + value, 0);
}

/**
 * Mesma regra do CSV (`parseCsvImport`): quando há origens de receita, a soma
 * delas tem que bater com a receita prevista, comparada em centavos.
 */
export function incomeSourcesMatchIncome(
  plannedIncome: number,
  sources: Record<string, number>,
): boolean {
  const total = sumRecordValues(sources);
  return Math.round(total * 100) === Math.round(plannedIncome * 100);
}

export type BudgetSummary = ReturnType<typeof budget>;

/** Resumo do orçamento do mês reutilizando `budget()`/`plannedDeposit()`. */
export function budgetSummary(
  month: string,
  settings: Settings,
  plannedIncome: number,
  plannedExpenses: Record<string, number>,
): BudgetSummary {
  return budget(month, settings, plannedIncome, sumRecordValues(plannedExpenses));
}

export type TransactionUpdateValues = Pick<
  Transaction,
  "date" | "amount" | "description" | "type" | "category"
>;

/**
 * Valida uma edição de lançamento contra `transactionSchema` sem tocar no
 * Supabase: despesa exige categoria, demais tipos exigem categoria nula.
 * O provider usa esta mesma validação antes de gravar.
 */
export function validateTransactionUpdate(current: Transaction, values: TransactionUpdateValues) {
  return transactionSchema.safeParse({ ...current, ...values });
}
