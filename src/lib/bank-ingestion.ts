import { z } from "zod";
import { categories, dateSchema, transactionSchema, type Transaction } from "@/lib/finance";
import {
  loadCategorizationRules,
  suggestCategory,
  type CategorizationRule,
} from "@/lib/categorization";

/**
 * Piloto de integração bancária (passo 12 do PLANO-INICIAL.md).
 *
 * Arquitetura, sem credenciais reais: nada aqui faz chamada de rede e nenhum
 * adaptador sabe falar com banco nenhum. Os adaptadores existem para fixar a
 * interface plugável (`BankAggregator`) e falham de forma explícita enquanto
 * não houver credenciais configuradas via fluxo seguro (ver
 * `docs/bank-pilot.md`). O que já funciona de verdade: normalização,
 * deduplicação idempotente e o fluxo pendente → confirmado/rejeitado, com
 * persistência local por usuário até existir a tabela
 * `imported_transactions` no banco.
 */

export type BankProvider = "pluggy" | "belvo";

export type ImportedStatus = "pending" | "confirmed" | "rejected";

export type ImportedTransaction = {
  external_id: string;
  provider: BankProvider;
  /** Só os últimos 4 dígitos — nunca o número completo da conta/cartão. */
  account_label: string;
  date: string;
  /** Valor assinado: negativo é saída (despesa), positivo é entrada. */
  amount: number;
  description: string;
  suggested_category: (typeof categories)[number] | null;
  status: ImportedStatus;
  /** Verdadeiro só para a transação de exemplo criada pelo botão de simulação. */
  // `| undefined` explícito: o projeto usa `exactOptionalPropertyTypes`, e
  // `confirmImported` espalha a linha original no objeto devolvido.
  simulated?: boolean | undefined;
};

export const importedTransactionSchema = z.object({
  external_id: z.string().min(1).max(200),
  provider: z.enum(["pluggy", "belvo"]),
  account_label: z.string().min(1).max(60),
  date: dateSchema,
  amount: z
    .number()
    .finite()
    .refine((v) => v !== 0, "Valor zero não pode ser importado."),
  description: z.string().min(1).max(500),
  suggested_category: z.enum(categories).nullable(),
  status: z.enum(["pending", "confirmed", "rejected"]),
  simulated: z.boolean().optional(),
});

/** Formato genérico de evento que um agregador entrega (webhook ou polling). */
export const rawBankEventSchema = z.object({
  external_id: z.string().min(1).max(200),
  date: dateSchema,
  amount: z
    .number()
    .finite()
    .refine((v) => v !== 0, "Valor zero não pode ser importado."),
  description: z.string().min(1).max(500),
  /** Últimos 4 dígitos da conta/cartão. Qualquer outra coisa é rejeitada. */
  account_last_four: z
    .string()
    .regex(/^\d{4}$/, "Informe só os últimos 4 dígitos.")
    .optional(),
  merchant: z.string().max(200).optional(),
});

export type RawBankEvent = z.infer<typeof rawBankEventSchema>;

export class BankNotConfiguredError extends Error {
  constructor(provider: string) {
    super(
      `Integração com ${provider} não configurada: faltam as credenciais do agregador, ` +
        `que só podem ser informadas pelo fluxo seguro (nunca em chat e nunca no ` +
        `código). Veja docs/bank-pilot.md para ligar o piloto.`,
    );
    this.name = "BankNotConfiguredError";
  }
}

export type BankAccount = {
  id: string;
  /** Rótulo com só os últimos 4 dígitos, ex.: "Conta •••• 1234". */
  label: string;
  institution: string;
};

export interface BankAggregator {
  name: BankProvider;
  listAccounts(): Promise<BankAccount[]>;
  syncTransactions(): Promise<RawBankEvent[]>;
}

/**
 * Adaptadores-stub. Eles existem para que o resto do app programe contra a
 * interface `BankAggregator`; qualquer tentativa real de uso lança
 * `BankNotConfiguredError` — não há URL, token ou chamada de rede aqui.
 */
export class PluggyAdapter implements BankAggregator {
  readonly name: BankProvider = "pluggy";
  async listAccounts(): Promise<BankAccount[]> {
    throw new BankNotConfiguredError("Pluggy");
  }
  async syncTransactions(): Promise<RawBankEvent[]> {
    throw new BankNotConfiguredError("Pluggy");
  }
}

export class BelvoAdapter implements BankAggregator {
  readonly name: BankProvider = "belvo";
  async listAccounts(): Promise<BankAccount[]> {
    throw new BankNotConfiguredError("Belvo");
  }
  async syncTransactions(): Promise<RawBankEvent[]> {
    throw new BankNotConfiguredError("Belvo");
  }
}

function accountLabel(lastFour?: string): string {
  return lastFour ? `Conta •••• ${lastFour}` : "Conta (dígitos não informados)";
}

/**
 * Normaliza um evento bruto do agregador para `ImportedTransaction`
 * (sempre `pending`: nada importado vira lançamento definitivo sem
 * confirmação do usuário). A categoria sugerida vem das regras e do
 * histórico do usuário, como na importação manual de extrato; sem
 * correspondência, fica `null` e o usuário corrige na tela do banco.
 */
export function normalizeBankEvent(
  provider: BankProvider,
  raw: unknown,
  rules: CategorizationRule[] = [],
  transactions: Transaction[] = [],
): ImportedTransaction {
  const event = rawBankEventSchema.parse(raw);
  const suggestion =
    event.amount < 0 ? suggestCategory(event.description, rules, transactions).category : null;
  return {
    external_id: event.external_id,
    provider,
    account_label: accountLabel(event.account_last_four),
    date: event.date,
    amount: event.amount,
    description: event.description.trim(),
    suggested_category: suggestion,
    status: "pending",
  };
}

/** Sugestão de categoria usando as regras salvas do usuário (atalho). */
export function normalizeBankEventForUser(
  provider: BankProvider,
  raw: unknown,
  userId: string,
  transactions: Transaction[] = [],
): ImportedTransaction {
  return normalizeBankEvent(provider, raw, loadCategorizationRules(userId), transactions);
}

/**
 * Deduplicação idempotente por `external_id` + usuário: o mesmo evento pode
 * chegar duas vezes (reenvio de webhook, nova sincronização) e só vira uma
 * linha. Linhas repetidas dentro do próprio lote também são descartadas.
 */
export function dedupeImported(
  rows: ImportedTransaction[],
  existing: ImportedTransaction[],
  userId = "",
): { unique: ImportedTransaction[]; duplicates: ImportedTransaction[] } {
  const seen = new Set(existing.map((row) => `${userId}|${row.external_id}`));
  const unique: ImportedTransaction[] = [];
  const duplicates: ImportedTransaction[] = [];
  for (const row of rows) {
    const key = `${userId}|${row.external_id}`;
    if (seen.has(key)) {
      duplicates.push(row);
      continue;
    }
    seen.add(key);
    unique.push(row);
  }
  return { unique, duplicates };
}

/** Converte uma importação confirmada em lançamento (despesa ou recebimento). */
export function importedToTransaction(
  row: ImportedTransaction,
  category: (typeof categories)[number] | null,
): Omit<Transaction, "id"> {
  if (row.amount === 0) throw new Error("Valor zero não pode virar lançamento.");
  const type = row.amount < 0 ? "despesa" : "recebimento";
  if (type === "despesa" && !category) {
    throw new Error("Escolha uma categoria para esta despesa antes de confirmar.");
  }
  const { id: _id, ...parsed } = transactionSchema.parse({
    date: row.date,
    type,
    amount: Math.abs(row.amount),
    category: type === "despesa" ? category : null,
    description: row.description.slice(0, 500),
  });
  return parsed;
}

/**
 * Confirma uma importação pendente e devolve o lançamento a ser salvo.
 * Só a confirmação cria um lançamento em `transactions` — a importação
 * sozinha nunca escreve no plano.
 */
export function confirmImported(
  row: ImportedTransaction,
  category: (typeof categories)[number] | null = row.suggested_category,
): { imported: ImportedTransaction; transaction: Omit<Transaction, "id"> } {
  if (row.status !== "pending") {
    throw new Error("Só uma importação pendente pode ser confirmada.");
  }
  const transaction = importedToTransaction(row, category);
  return {
    imported: {
      ...row,
      status: "confirmed",
      suggested_category: transaction.type === "despesa" ? category : null,
    },
    transaction,
  };
}

/** Rejeita uma importação pendente (não cria lançamento; fica registrada). */
export function rejectImported(row: ImportedTransaction): ImportedTransaction {
  if (row.status !== "pending") {
    throw new Error("Só uma importação pendente pode ser rejeitada.");
  }
  return { ...row, status: "rejected" };
}

const storageKey = (userId: string) => `grana:bank-imported:${userId}`;

function parseStoredRow(value: unknown): ImportedTransaction | null {
  const parsed = importedTransactionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Persistência local (por usuário) enquanto a tabela
 * `imported_transactions` não existe no banco — mesmo padrão do Bloco D
 * (`categorization.ts`, `recurring.ts`). Retorna [] quando não há nada
 * salvo ou o conteúdo está corrompido.
 */
export function loadImportedTransactions(userId: string): ImportedTransaction[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => parseStoredRow(item))
      .filter((row): row is ImportedTransaction => row !== null);
  } catch {
    return [];
  }
}

export function saveImportedTransactions(userId: string, rows: ImportedTransaction[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey(userId), JSON.stringify(rows));
  } catch {
    // Armazenamento indisponível/cheio: as importações ficam só na sessão.
  }
}
