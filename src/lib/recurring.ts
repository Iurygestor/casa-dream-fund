import {
  categories,
  monthEnd,
  transactionSchema,
  type Transaction,
  type TransactionType,
} from "@/lib/finance";

export type Category = (typeof categories)[number];

export type RecurringRule = {
  id: string;
  description: string;
  amount: number;
  category: Category | null;
  type: TransactionType;
  dayOfMonth: number;
  active: boolean;
  lastGeneratedMonth: string | null;
};

export type RecurringRuleInput = Pick<
  RecurringRule,
  "description" | "amount" | "category" | "type" | "dayOfMonth"
>;

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `rec-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

function validateRuleValues(values: RecurringRuleInput): string | null {
  if (!values.description.trim() || values.description.trim().length > 120)
    return "Informe uma descrição de até 120 caracteres.";
  if (!Number.isFinite(values.amount) || values.amount <= 0)
    return "O valor deve ser maior que zero.";
  if (!Number.isInteger(values.dayOfMonth) || values.dayOfMonth < 1 || values.dayOfMonth > 31)
    return "O dia do mês deve ser entre 1 e 31.";
  if (values.type === "despesa" && !values.category) return "Despesa exige categoria.";
  if (values.type !== "despesa" && values.category) return "Só despesa tem categoria.";
  return null;
}

/** Cria uma regra validada (lança erro quando os valores são inválidos). */
export function createRecurringRule(values: RecurringRuleInput): RecurringRule {
  const error = validateRuleValues(values);
  if (error) throw new Error(error);
  return {
    id: newId(),
    description: values.description.trim(),
    amount: values.amount,
    category: values.type === "despesa" ? values.category : null,
    type: values.type,
    dayOfMonth: values.dayOfMonth,
    active: true,
    lastGeneratedMonth: null,
  };
}

/** Regras ativas que ainda não geraram lançamento no mês (AAAA-MM). */
export function recurringDue(rules: RecurringRule[], month: string): RecurringRule[] {
  return rules.filter((rule) => rule.active && rule.lastGeneratedMonth !== month);
}

/**
 * O lançamento que uma regra gera no mês. A data usa o dia da regra, sem
 * ultrapassar o fim do mês (ex.: dia 31 em fevereiro vira dia 28).
 */
export function generatedTransactionFor(
  rule: RecurringRule,
  month: string,
): Omit<Transaction, "id"> {
  const lastDay = Number(monthEnd(month).slice(8, 10));
  const day = Math.min(rule.dayOfMonth, lastDay);
  const { id: _id, ...parsed } = transactionSchema.parse({
    date: `${month}-${String(day).padStart(2, "0")}`,
    type: rule.type,
    amount: rule.amount,
    category: rule.type === "despesa" ? rule.category : null,
    description: rule.description,
  });
  return parsed;
}

/**
 * Acha o lançamento gerado por uma regra no mês: a geração usa exatamente
 * descrição, valor, categoria e data (a mesma chave da deduplicação do
 * extrato), então um lançamento editado à mão deixa de ser reconhecido.
 */
export function findGeneratedTransaction(
  rule: RecurringRule,
  transactions: Transaction[],
  month: string,
): Transaction | undefined {
  const expected = generatedTransactionFor(rule, month);
  return transactions.find(
    (t) =>
      t.type === expected.type &&
      t.date === expected.date &&
      t.amount === expected.amount &&
      (t.category ?? null) === (expected.category ?? null) &&
      t.description === expected.description,
  );
}

/**
 * Gera as transações do mês para as regras devidas. Devolve as transações
 * e as regras com `lastGeneratedMonth` atualizado.
 */
export function generateRecurringTransactions(
  rules: RecurringRule[],
  month: string,
): { transactions: Omit<Transaction, "id">[]; rules: RecurringRule[] } {
  const due = recurringDue(rules, month);
  const transactions = due.map((rule) => generatedTransactionFor(rule, month));
  const generatedIds = new Set(due.map((rule) => rule.id));
  return {
    transactions,
    rules: rules.map((rule) =>
      generatedIds.has(rule.id) ? { ...rule, lastGeneratedMonth: month } : rule,
    ),
  };
}

const storageKey = (userId: string) => `grana:recurring:${userId}`;

function parseStoredRule(value: unknown): RecurringRule | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const type = raw["type"];
  if (!["despesa", "recebimento", "bonus", "aporte", "retirada"].includes(String(type)))
    return null;
  const category =
    typeof raw["category"] === "string" && (categories as readonly string[]).includes(raw["category"])
      ? (raw["category"] as Category)
      : null;
  const rule: RecurringRule = {
    id: typeof raw["id"] === "string" ? raw["id"] : newId(),
    description: typeof raw["description"] === "string" ? raw["description"] : "",
    amount: typeof raw["amount"] === "number" ? raw["amount"] : 0,
    category: type === "despesa" ? category : null,
    type: type as TransactionType,
    dayOfMonth: typeof raw["dayOfMonth"] === "number" ? raw["dayOfMonth"] : 1,
    active: raw["active"] !== false,
    lastGeneratedMonth: typeof raw["lastGeneratedMonth"] === "string" ? raw["lastGeneratedMonth"] : null,
  };
  return validateRuleValues(rule) ? null : rule;
}

/**
 * Persistência local (por usuário) enquanto as tabelas de automação não
 * existem no banco — ver `docs/automation-tables.md`. Retorna [] quando não
 * há nada salvo ou o conteúdo está corrompido.
 */
export function loadRecurringRules(userId: string): RecurringRule[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => parseStoredRule(item))
      .filter((rule): rule is RecurringRule => rule !== null);
  } catch {
    return [];
  }
}

export function saveRecurringRules(userId: string, rules: RecurringRule[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey(userId), JSON.stringify(rules));
  } catch {
    // Armazenamento indisponível/cheio: as regras ficam só na sessão.
  }
}
