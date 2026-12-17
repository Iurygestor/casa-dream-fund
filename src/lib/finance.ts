import { z } from "zod";

export const categories = [
  "Aluguel",
  "Internet",
  "Faculdade",
  "Manutenção",
  "Gasolina",
  "Fatura C6",
  "Academia",
  "Alimentação",
  "DAS",
  "Água/Luz",
  "Saúde",
  "Lazer",
  "Outros",
] as const;
export type Category = (typeof categories)[number];
export const types = ["despesa", "recebimento", "bonus", "aporte", "retirada"] as const;
export type TransactionType = (typeof types)[number];
export const RECEIVABLE_PREFIX = "[A RECEBER] ";
export const BILL_SETTLEMENT_PREFIX = "Baixa de conta: ";
/**
 * Marcador no fim da descrição do a receber que vincula à despesa
 * original (despesa compartilhada): `" [despesa:<uuid>]"`. É removido
 * antes de exibir — só serve para a exclusão em cascata.
 */
const SHARED_EXPENSE_MARKER = /\s\[despesa:([0-9a-fA-F-]{36})\]\s*$/;
/**
 * Marcador de parcela do a receber parcelado, no fim da descrição:
 * `" [parcela:<grupo>:2/3]"`. Liga as parcelas do mesmo lançamento sem
 * precisar de coluna nova; é removido antes de exibir.
 */
const RECEIVABLE_INSTALLMENT_MARKER = /\s\[parcela:([0-9a-fA-F-]{36}):(\d{1,2})\/(\d{1,2})\]\s*$/;
export type ReceivableInstallment = { groupId: string; index: number; total: number };

export function receivableDetails(raw: string) {
  const installmentMarker = raw.match(RECEIVABLE_INSTALLMENT_MARKER);
  const installment: ReceivableInstallment | null = installmentMarker
    ? {
        groupId: installmentMarker[1] ?? "",
        index: Number(installmentMarker[2]),
        total: Number(installmentMarker[3]),
      }
    : null;
  const withoutInstallment = installmentMarker
    ? raw.slice(0, installmentMarker.index).trimEnd()
    : raw;
  const marker = withoutInstallment.match(SHARED_EXPENSE_MARKER);
  const linkedExpenseId = marker?.[1] ?? null;
  const withoutMarker = marker
    ? withoutInstallment.slice(0, marker.index).trimEnd()
    : withoutInstallment;
  const value = withoutMarker.startsWith(RECEIVABLE_PREFIX) ? withoutMarker.slice(RECEIVABLE_PREFIX.length).trim() : withoutMarker.trim();
  if (!value.startsWith("Fonte: ")) return { source: "Fonte não informada", description: value || "Valor a receber", linkedExpenseId, installment };
  const separator = value.indexOf(" | ");
  if (separator < 0) return { source: value.slice(7).trim() || "Fonte não informada", description: "Valor a receber", linkedExpenseId, installment };
  return {
    source: value.slice(7, separator).trim() || "Fonte não informada",
    description: value.slice(separator + 3).trim() || "Valor a receber",
    linkedExpenseId,
    installment,
  };
}

/**
 * Lógica do backfill de `docs/migration-transaction-status.md`, em forma pura
 * e testável — o SQL do documento implementa exatamente estas mesmas regras:
 * `"[A RECEBER] Fonte: X | ..."` vira `status='receivable', source=X`;
 * `"Baixa de conta: ..."` vira `kind='bill_settlement'`.
 * Diferente de `receivableDetails()`, aqui a fonte ausente vira `null`
 * (e não "Fonte não informada"), igual ao SQL.
 */
export function backfillTransactionFields(description: string): {
  status: "receivable" | null;
  kind: "bill_settlement" | null;
  source: string | null;
} {
  if (description.startsWith(RECEIVABLE_PREFIX)) {
    const rest = description.slice(RECEIVABLE_PREFIX.length);
    let source: string | null = null;
    if (rest.startsWith("Fonte: ")) {
      const after = rest.slice("Fonte: ".length);
      const separator = after.indexOf(" | ");
      source = (separator < 0 ? after : after.slice(0, separator)).trim() || null;
    }
    return { status: "receivable", kind: null, source };
  }
  if (description.startsWith(BILL_SETTLEMENT_PREFIX)) {
    return { status: null, kind: "bill_settlement", source: null };
  }
  return { status: null, kind: null, source: null };
}

export type NormalizedTransaction = Transaction & {
  status: "receivable" | "received" | null;
  kind: "bill_settlement" | null;
  source: string | null;
  /** Descrição sem o prefixo `"[A RECEBER] Fonte: X | "` (quando houver). */
  cleanDescription: string;
  /** Id da despesa original quando o a receber veio de uma despesa compartilhada. */
  linkedExpenseId: string | null;
  /** Parcela do a receber parcelado (ex.: 2 de 3), quando houver. */
  installment: ReceivableInstallment | null;
};

/**
 * Resolve `status` / `kind` / `source` de uma transação. Prefere as colunas
 * próprias quando presentes (não-nulas) e cai para o parse por prefixo da
 * descrição quando ausentes — ou seja, comporta-se de forma idêntica para
 * todos os dados atuais, que ainda não têm as colunas preenchidas.
 * Não muda `description`: o prefixo continua lá até a limpeza documentada em
 * `docs/migration-transaction-status.md` (passo "depois da migration").
 */
export function normalizeTransaction(t: Transaction): NormalizedTransaction {
  const legacy = backfillTransactionFields(t.description);
  const status = t.status ?? legacy.status;
  const kind = t.kind ?? legacy.kind;
  const source = t.source ?? legacy.source;
  const details =
    status === "receivable" && t.description.startsWith(RECEIVABLE_PREFIX)
      ? receivableDetails(t.description)
      : null;
  const cleanDescription = details ? details.description : t.description;
  return {
    ...t,
    status,
    kind,
    source,
    cleanDescription,
    linkedExpenseId: details?.linkedExpenseId ?? null,
    installment: details?.installment ?? null,
  };
}

/** Verdadeiro quando a transação é uma conta a receber pendente. */
export const isReceivable = (t: Transaction) => normalizeTransaction(t).status === "receivable";

/** Verdadeiro quando a transação é uma baixa de conta do orçamento do mês. */
export const isBillSettlement = (t: Transaction) =>
  normalizeTransaction(t).kind === "bill_settlement";

/**
 * Despesas que aparecem na home do mês: toda despesa do mês, não só a
 * baixa de conta do orçamento. Uma despesa comum (ex.: gasolina) tem a
 * data no mês; a baixa mantém o mês no sufixo da descrição.
 */
export const monthExpenses = (transactions: Transaction[], month: string) =>
  transactions
    .filter(
      (t) =>
        t.type === "despesa" &&
        (t.date.startsWith(month) ||
          (isBillSettlement(t) && t.description.endsWith(" | " + month))),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
export const typeLabels: Record<TransactionType, string> = {
  despesa: "Despesa",
  recebimento: "Recebimento",
  bonus: "Bônus",
  aporte: "Aporte",
  retirada: "Retirada",
};
export const isoDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dateValue = (s: string) => new Date(`${s}T12:00:00`);
export const dayDifference = (a: string, b: string) =>
  Math.round(
    (Date.UTC(dateValue(b).getFullYear(), dateValue(b).getMonth(), dateValue(b).getDate()) -
      Date.UTC(dateValue(a).getFullYear(), dateValue(a).getMonth(), dateValue(a).getDate())) /
      86400000,
  );
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) => !Number.isNaN(dateValue(s).getTime()) && isoDate(dateValue(s)) === s,
    "Data inválida",
  );
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const settingsSchema = z.object({
  initial_balance: z.number().finite().min(0),
  initial_date: dateSchema,
  daily_rate: z.number().finite().min(0).max(100),
  monthly_deposit: z.number().finite().min(0),
  deposit_start: monthSchema,
  fgts: z.number().finite().min(0),
  goal: z.number().finite().positive().nullable(),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaults = (today = isoDate()): Settings => ({
  initial_balance: 0,
  initial_date: today,
  daily_rate: 0,
  monthly_deposit: 0,
  deposit_start: today.slice(0, 7),
  fgts: 0,
  goal: null,
});
export const transactionSchema = z
  .object({
    id: z.string().uuid().optional(),
    date: dateSchema,
    type: z.enum(types),
    amount: z.number().finite().positive(),
    category: z.enum(categories).nullable(),
    description: z.string().max(500),
    // Colunas próprias (migration em `docs/migration-transaction-status.md`).
    // Opcionais E anuláveis de propósito: o `select` do provider ainda NÃO as
    // busca (elas podem não existir no banco ao vivo) e as linhas antigas
    // terão NULL até o backfill. Quando presentes, vencem o parse por prefixo.
    status: z.enum(["receivable", "received"]).nullable().optional(),
    kind: z.enum(["bill_settlement"]).nullable().optional(),
    source: z.string().max(120).nullable().optional(),
    // Colunas de pagamento (paymentInsertFields grava; o `select` do
    // provider as busca). Opcionais e anuláveis: linhas antigas têm NULL e
    // compras à vista não têm cartão nem parcelas.
    payment_method: z.enum(["credit_card", "pix", "debito", "dinheiro"]).nullable().optional(),
    credit_card_id: z.string().uuid().nullable().optional(),
    installments_total: z.number().int().min(1).max(48).nullable().optional(),
  })
  .refine(
    (t) => (t.type === "despesa" ? t.category !== null : t.category === null),
    "Categoria inválida",
  );
export type Transaction = z.infer<typeof transactionSchema> & { id: string };

/**
 * Formas de pagamento de uma despesa.
 * - Cartão de crédito: a compra cai na fatura e pode ser dividida — o
 *   servidor gera as parcelas nas faturas dos meses seguintes
 *   (RPC generate_credit_card_installments).
 * - Pix, débito e dinheiro: pagamento à vista, só registra a forma usada.
 */
export const simplePaymentMethods = ["pix", "debito", "dinheiro"] as const;
export type SimplePaymentMethod = (typeof simplePaymentMethods)[number];
export type TransactionPayment =
  | { method: "credit_card"; cardId: string; installments: number }
  | { method: SimplePaymentMethod };

export const paymentMethodLabels: Record<SimplePaymentMethod | "credit_card", string> = {
  pix: "Pix",
  debito: "Débito",
  dinheiro: "Dinheiro",
  credit_card: "Cartão de crédito",
};

export function isValidInstallments(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 48;
}

/** Colunas a gravar em transactions para o pagamento escolhido. */
export function paymentInsertFields(payment: TransactionPayment): {
  payment_method: string;
  credit_card_id?: string;
  installments_total?: number;
} {
  if (payment.method === "credit_card") {
    return {
      payment_method: "credit_card",
      credit_card_id: payment.cardId,
      installments_total: payment.installments,
    };
  }
  return { payment_method: payment.method };
}

/** Arredonda para centavos (evita 33.333333 ao dividir uma parcela). */
export const roundCents = (v: number) => Math.round(v * 100) / 100;

/** Último dia do mês (28–31). */
export function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

/**
 * Data de fechamento da fatura do mês: o dia de fechamento, limitado ao
 * último dia do mês (fechamento dia 31 em fevereiro vira dia 28/29).
 */
export function closingDateFor(month: string, closingDay: number): string {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const day = Math.min(Math.max(1, closingDay), daysInMonth(year, monthNumber));
  return `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Mês da fatura de uma compra no cartão (YYYY-MM).
 * Compra até o dia de fechamento cai na fatura do mês; depois do fechamento,
 * só na fatura do mês seguinte. Ex.: fecha dia 31, compra dia 06/12 →
 * fatura de dezembro; compra dia 01/01 → fatura de janeiro.
 */
export function invoiceMonthFor(purchaseDate: string, closingDay: number): string {
  const month = purchaseDate.slice(0, 7);
  return purchaseDate <= closingDateFor(month, closingDay) ? month : shiftMonth(month, 1);
}

/**
 * Vencimento da fatura do mês: o primeiro dia de vencimento depois do
 * fechamento. Ex.: fecha dia 31 e vence dia 30 → vence dia 30 do mês
 * seguinte; fecha dia 10 e vence dia 20 → vence dia 20 do mesmo mês.
 * Dia 31 em mês curto vira o último dia do mês (comportamento usual do banco).
 */
export function invoiceDueDate(referenceMonth: string, closingDay: number, dueDay: number): string {
  const target = dueDay > closingDay ? referenceMonth : shiftMonth(referenceMonth, 1);
  const year = Number(target.slice(0, 4));
  const monthNumber = Number(target.slice(5, 7));
  const day = Math.min(Math.max(1, dueDay), daysInMonth(year, monthNumber));
  return `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Melhor dia para comprar no cartão: o dia seguinte ao fechamento — a
 * compra feita a partir dele só cai na fatura do mês seguinte, então é o
 * dia que dá mais prazo até o pagamento. Devolve a data ISO (pode cair no
 * mês seguinte quando o fechamento é 30/31).
 */
export function bestPurchaseDate(month: string, closingDay: number): string {
  const closing = dateValue(closingDateFor(month, closingDay));
  closing.setDate(closing.getDate() + 1);
  return isoDate(closing);
}

export type CreditCardLike = { id: string; closing_day: number; due_day: number };

/**
 * Compras que compõem a fatura do cartão no mês: exatamente as transações
 * que `cardInvoiceForMonth` soma — despesa no cartão, com alguma parcela
 * caindo no mês. A exclusão da fatura em "Contas do mês" usa esta lista:
 * a fatura É a soma dessas compras, então apagar a soma sem apagar as
 * partes faria a linha voltar no refetch.
 */
export function cardInvoiceTransactions(
  transactions: Transaction[],
  card: CreditCardLike,
  month: string,
): Transaction[] {
  return transactions.filter((transaction) => {
    if (
      transaction.type !== "despesa" ||
      transaction.payment_method !== "credit_card" ||
      transaction.credit_card_id !== card.id
    ) {
      return false;
    }
    const installments = isValidInstallments(transaction.installments_total)
      ? transaction.installments_total
      : 1;
    const firstMonth = invoiceMonthFor(transaction.date, card.closing_day);
    for (let index = 0; index < installments; index++) {
      if (shiftMonth(firstMonth, index) === month) return true;
    }
    return false;
  });
}

/**
 * Fatura do cartão no mês, calculada a partir das compras lançadas no app:
 * cada compra entra na fatura do mês do fechamento (invoiceMonthFor) e cada
 * parcela cai na fatura do seu mês. Devolve o total (arredondado) e o
 * vencimento. Não depende da RPC nem da tabela de faturas: se a RPC não
 * manteve o total da fatura registrada, a conta aparece mesmo assim.
 */
export function cardInvoiceForMonth(
  transactions: Transaction[],
  card: CreditCardLike,
  month: string,
): { total: number; dueDate: string } {
  let total = 0;
  for (const transaction of cardInvoiceTransactions(transactions, card, month)) {
    const installments = isValidInstallments(transaction.installments_total)
      ? transaction.installments_total
      : 1;
    const portion = transaction.amount / installments;
    const firstMonth = invoiceMonthFor(transaction.date, card.closing_day);
    for (let index = 0; index < installments; index++) {
      if (shiftMonth(firstMonth, index) === month) total += portion;
    }
  }
  return {
    total: roundCents(total),
    dueDate: invoiceDueDate(month, card.closing_day, card.due_day),
  };
}

/**
 * Normaliza um nome de fatura/cartão para comparar prevista do orçamento
 * com linha de cartão: minúsculas, sem acento, sem os tokens "fatura",
 * "cartão" e "crédito" e sem espaços.
 * "Fatura C6" → "c6"; "Fatura Cartão c6 crédito" → "c6";
 * "Fatura Nubank crédito" → "nubank" (não casa com "c6").
 */
export function normalizeInvoiceKey(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bfatura\b/g, "")
    .replace(/\bcartao\b/g, "")
    .replace(/\bcredito\b/g, "")
    .replace(/\s+/g, "");
}

/**
 * Inverso do mapeamento de `invoiceDueDate`: dado o mês do vencimento M,
 * o mês de referência R cujas compras vencem em M.
 * Vence depois do fechamento → R = M; senão, R = M - 1.
 * Ex.: C6 (fecha 31, vence 11): a fatura que vence em janeiro é a de
 * dezembro. Não muda `invoiceMonthFor`/`cardInvoiceForMonth`/
 * `invoiceDueDate`: eles definem a qual fatura uma compra pertence.
 */
export function referenceMonthForDueMonth(
  dueMonth: string,
  card: { closing_day: number; due_day: number },
): string {
  return card.due_day > card.closing_day ? dueMonth : shiftMonth(dueMonth, -1);
}

export type MonthBill = {
  category: Category;
  amount: number;
  dueDate?: string;
  /** Nome exibido (descrição da regra); sem ele, mostra a categoria. */
  label?: string;
  /** Conta vinda de uma regra recorrente (não do orçamento). */
  ruleId?: string;
  /** Conta vinda da fatura de um cartão: uma linha por cartão. */
  cardId?: string;
  /** Valor da despesa prevista do orçamento fundida nesta linha. */
  plannedAmount?: number;
  /** Valor da fatura do cartão (registrada ou derivada) fundida nesta linha. */
  cardAmount?: number;
  /** Categoria planejada do orçamento fundida nesta linha (p/ exclusão). */
  plannedCategory?: Category;
};

export type RegisteredInvoiceLike = {
  card_id: string;
  due_date: string;
  total_amount: number;
  paid_amount: number;
};

/**
 * Monta as contas do mês (planejadas + cartões, já fundidas).
 *
 * A fatura do cartão pertence ao mês do VENCIMENTO (o mês em que se paga),
 * não ao mês do fechamento: para o mês exibido M, o derivado usa o mês de
 * referência R = `referenceMonthForDueMonth(M)` e as faturas registradas
 * entram pelo mês do `due_date`. Antes, cada fonte usava a sua própria
 * convenção e os mesmos R$ 100 apareciam em dezembro (derivado) e em
 * janeiro (registrada).
 *
 * Quando o orçamento já tem uma categoria prevista com o mesmo nome
 * normalizado da fatura ("Fatura C6" ≈ "Fatura Cartão c6 crédito"), as
 * duas somam numa linha só — decisão do usuário — e a linha guarda o
 * desdobramento (prevista + fatura) para exibir e para excluir junto.
 * Sem match, a linha do cartão fica avulsa como antes.
 * Não inclui recorrentes (ficam no dashboard) e não ordena (o dashboard
 * ordena após juntar tudo, como antes).
 */
export function buildMonthBills(args: {
  month: string;
  planned: { category: Category; amount: number }[];
  cards: { id: string; name: string; closing_day: number; due_day: number }[];
  invoices: RegisteredInvoiceLike[];
  transactions: Transaction[];
}): MonthBill[] {
  const bills: MonthBill[] = args.planned.map((item) => ({
    category: item.category,
    amount: item.amount,
  }));
  for (const card of args.cards) {
    const label = `Fatura ${card.name}`;
    const reference = referenceMonthForDueMonth(args.month, card);
    const dueInvoices = args.invoices.filter(
      (invoice) => invoice.card_id === card.id && invoice.due_date.startsWith(args.month),
    );
    const rowRemaining = dueInvoices.reduce(
      (sum, invoice) => sum + Math.max(0, invoice.total_amount - invoice.paid_amount),
      0,
    );
    const derived = cardInvoiceForMonth(args.transactions, card, reference);
    const cardAmount = Math.max(rowRemaining, derived.total);
    if (cardAmount <= 0) continue;
    const rowDue = dueInvoices.map((invoice) => invoice.due_date).sort()[0];
    const dueDate = rowDue ?? derived.dueDate;
    const plannedIndex = bills.findIndex(
      (item) =>
        !item.cardId &&
        normalizeInvoiceKey(item.label ?? item.category) === normalizeInvoiceKey(label),
    );
    if (plannedIndex >= 0) {
      const existing = bills[plannedIndex];
      if (existing) {
        bills[plannedIndex] = {
          ...existing,
          amount: roundCents(existing.amount + cardAmount),
          dueDate,
          cardId: card.id,
          plannedAmount: existing.amount,
          cardAmount,
          plannedCategory: existing.category,
        };
      }
    } else {
      bills.push({ category: "Fatura C6", amount: cardAmount, dueDate, label, cardId: card.id });
    }
  }
  return bills;
}

/** Faturas registradas vencendo no mês M (mesma regra usada no dashboard). */
export function dueMonthInvoices<T extends { due_date: string }>(invoices: T[], month: string): T[] {
  return invoices.filter((invoice) => invoice.due_date.startsWith(month));
}

export type InvoicePurchaseDetail = {
  transaction: Transaction;
  /** Número da parcela que cai neste mês (1 = primeira). */
  installmentNumber: number;
  installmentsTotal: number;
  /** Valor desta parcela no mês. */
  installmentAmount: number;
};

/**
 * Compras que compõem a fatura do cartão no mês, com o número da parcela
 * que cai no mês — para o detalhamento da fatura em Contas do mês.
 */
export function cardInvoicePurchaseDetails(
  transactions: Transaction[],
  card: CreditCardLike,
  month: string,
): InvoicePurchaseDetail[] {
  return cardInvoiceTransactions(transactions, card, month).map((transaction) => {
    const installments = isValidInstallments(transaction.installments_total)
      ? transaction.installments_total
      : 1;
    const firstMonth = invoiceMonthFor(transaction.date, card.closing_day);
    let installmentNumber = 1;
    for (let index = 0; index < installments; index++) {
      if (shiftMonth(firstMonth, index) === month) {
        installmentNumber = index + 1;
        break;
      }
    }
    return {
      transaction,
      installmentNumber,
      installmentsTotal: installments,
      installmentAmount: roundCents(transaction.amount / installments),
    };
  });
}

export type InvoiceDetail = {
  /** Rótulo exibido da linha ("Fatura C6"). */
  label: string;
  month: string;
  total: number;
  dueDate?: string;
  /** Despesa prevista do orçamento fundida nesta linha, quando houver. */
  planned?: { category: Category; amount: number };
  /** Compras que compõem o derivado da fatura no mês de referência. */
  purchases: InvoicePurchaseDetail[];
  /** Total do derivado (soma das parcelas das compras no mês). */
  purchasesTotal: number;
  /** Restante das faturas registradas vencendo neste mês. */
  registeredTotal: number;
};

/**
 * Composição da linha de fatura de Contas do mês: prevista + compras +
 * fatura registrada. É o mesmo conjunto que `buildMonthBills` usa para
 * montar o valor da linha — o detalhe só abre essa conta.
 * Devolve null quando a linha não é de fatura de cartão.
 */
export function invoiceDetailForBill(args: {
  bill: MonthBill;
  month: string;
  cards: { id: string; name: string; closing_day: number; due_day: number }[];
  invoices: RegisteredInvoiceLike[];
  transactions: Transaction[];
}): InvoiceDetail | null {
  const card = args.cards.find((item) => item.id === args.bill.cardId);
  if (!card) return null;
  const reference = referenceMonthForDueMonth(args.month, card);
  const purchases = cardInvoicePurchaseDetails(args.transactions, card, reference);
  const purchasesTotal = roundCents(
    purchases.reduce((sum, item) => sum + item.installmentAmount, 0),
  );
  const registeredTotal = roundCents(
    args.invoices
      .filter((invoice) => invoice.card_id === card.id && invoice.due_date.startsWith(args.month))
      .reduce((sum, invoice) => sum + Math.max(0, invoice.total_amount - invoice.paid_amount), 0),
  );
  // `exactOptionalPropertyTypes`: os opcionais só entram quando definidos.
  const detail: InvoiceDetail = {
    label: args.bill.label ?? args.bill.category,
    month: args.month,
    total: args.bill.amount,
    purchases,
    purchasesTotal,
    registeredTotal,
  };
  if (args.bill.dueDate) detail.dueDate = args.bill.dueDate;
  if (args.bill.plannedAmount !== undefined && args.bill.plannedCategory !== undefined) {
    detail.planned = { category: args.bill.plannedCategory, amount: args.bill.plannedAmount };
  }
  return detail;
}

export type InvoiceDetailRow = {
  kind: "prevista" | "compra" | "fatura";
  description: string;
  date: string;
  amount: number;
};

/**
 * Linhas da composição para exportação: prevista + cada compra + (quando a
 * fatura registrada passa do derivado) a diferença da fatura registrada.
 * As linhas somam o total da fatura.
 */
export function invoiceDetailRows(detail: InvoiceDetail): InvoiceDetailRow[] {
  const rows: InvoiceDetailRow[] = [];
  if (detail.planned) {
    rows.push({
      kind: "prevista",
      description: `Prevista no orçamento (${detail.planned.category})`,
      date: "",
      amount: detail.planned.amount,
    });
  }
  for (const item of detail.purchases) {
    const t = item.transaction;
    rows.push({
      kind: "compra",
      description:
        (t.description || t.category || "Compra") +
        (item.installmentsTotal > 1
          ? ` — parcela ${item.installmentNumber}/${item.installmentsTotal}`
          : ""),
      date: t.date,
      amount: item.installmentAmount,
    });
  }
  if (detail.registeredTotal > detail.purchasesTotal) {
    rows.push({
      kind: "fatura",
      description:
        detail.purchases.length === 0
          ? "Fatura registrada"
          : "Diferença da fatura registrada",
      date: detail.dueDate ?? "",
      amount: roundCents(detail.registeredTotal - detail.purchasesTotal),
    });
  }
  return rows;
}

const invoiceCsvCell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[;"\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};

/** CSV da composição da fatura (mesmo formato `;` do resto do app). */
export function invoiceDetailCsv(detail: InvoiceDetail): string {
  const rows: unknown[][] = [["tipo", "descricao", "data", "valor"]];
  for (const row of invoiceDetailRows(detail)) {
    rows.push([row.kind, row.description, row.date, row.amount]);
  }
  rows.push(["total", detail.label, "", detail.total]);
  return "\uFEFF" + rows.map((row) => row.map(invoiceCsvCell).join(";")).join("\r\n");
}

/** Texto pronto para compartilhar a fatura no WhatsApp. */
export function invoiceDetailWhatsAppText(detail: InvoiceDetail): string {
  const lines: string[] = [];
  lines.push(`${detail.label} — ${monthName(detail.month)}`);
  lines.push(
    `Total: ${money(detail.total)}${detail.dueDate ? ` · Vencimento ${dateValue(detail.dueDate).toLocaleDateString("pt-BR")}` : ""}`,
  );
  lines.push("");
  if (detail.planned) {
    lines.push(`Prevista no orçamento: ${money(detail.planned.amount)}`);
  }
  if (detail.purchases.length > 0) {
    lines.push(`Compras no cartão (${money(detail.purchasesTotal)}):`);
    for (const item of detail.purchases) {
      const t = item.transaction;
      const installment =
        item.installmentsTotal > 1 ? ` (${item.installmentNumber}/${item.installmentsTotal})` : "";
      lines.push(
        `• ${t.description || t.category || "Compra"} — ${dateValue(t.date).toLocaleDateString("pt-BR")} — ${money(item.installmentAmount)}${installment}`,
      );
    }
  }
  if (detail.registeredTotal > detail.purchasesTotal) {
    lines.push(`Fatura registrada: ${money(detail.registeredTotal)}`);
  }
  return lines.join("\n");
}

export type ReceivablesBySource = {
  source: string;
  total: number;
  items: Transaction[];
};

/** Contas a receber agrupadas por pessoa/fonte, maior valor primeiro. */
export function groupReceivablesBySource(receivables: Transaction[]): ReceivablesBySource[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of receivables) {
    const source = normalizeTransaction(t).source ?? "Fonte não informada";
    const items = groups.get(source) ?? [];
    items.push(t);
    groups.set(source, items);
  }
  return [...groups.entries()]
    .map(([source, items]) => ({
      source,
      total: roundCents(items.reduce((sum, item) => sum + item.amount, 0)),
      items: [...items].sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => b.total - a.total);
}

/** Texto pronto para cobrar os a receber no WhatsApp. */
export function receivablesWhatsAppText(args: {
  month: string;
  receivables: Transaction[];
}): string {
  const lines: string[] = [`A receber — ${monthName(args.month)}`];
  for (const group of groupReceivablesBySource(args.receivables)) {
    lines.push(`${group.source} — ${money(group.total)}`);
    for (const item of group.items) {
      const details = normalizeTransaction(item);
      lines.push(
        `• ${details.cleanDescription}${details.installment ? ` (parcela ${details.installment.index}/${details.installment.total})` : ""} — ${money(item.amount)} (previsto para ${dateValue(item.date).toLocaleDateString("pt-BR")})`,
      );
    }
  }
  const total = roundCents(args.receivables.reduce((sum, item) => sum + item.amount, 0));
  lines.push(`Total a receber: ${money(total)}`);
  return lines.join("\n");
}

/**
 * Cobrança de uma pessoa só: total dela, cada valor/parcela e o
 * vencimento — para mandar só os valores da Mariane, só os da Mãe etc.,
 * sem misturar com os dos outros.
 */
export function receivablesBySourceWhatsAppText(group: ReceivablesBySource): string {
  const lines: string[] = [`A receber — ${group.source}`, `Total: ${money(group.total)}`];
  for (const item of group.items) {
    const details = normalizeTransaction(item);
    lines.push(
      `• ${details.cleanDescription}${details.installment ? ` (parcela ${details.installment.index}/${details.installment.total})` : ""} — ${money(item.amount)} (previsto para ${dateValue(item.date).toLocaleDateString("pt-BR")})`,
    );
  }
  return lines.join("\n");
}

export const backupSchema = z.object({
  version: z.literal(1),
  settings: settingsSchema,
  transactions: z.array(transactionSchema).max(100000),
  profile: z.object({ display_name: z.string().max(100) }).optional(),
});
export const money = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
export const compactMoney = (v: number) =>
  v >= 1000
    ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil`
    : money(v);
export function parseDecimal(raw: string): number {
  const s = raw.trim().replace(/R\$/g, "").replace(/\s/g, "");
  if (!s || !/^[+-]?[\d.,]+$/.test(s)) return NaN;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  return Number(normalized);
}
export function shiftMonth(month: string, step: number) {
  const d = dateValue(`${month}-01`);
  d.setMonth(d.getMonth() + step);
  return isoDate(d).slice(0, 7);
}
export const monthName = (month: string, short = false) =>
  dateValue(`${month}-01`).toLocaleDateString("pt-BR", {
    month: short ? "short" : "long",
    year: "numeric",
  });
export const monthEnd = (month: string) => {
  const d = dateValue(`${month}-01`);
  d.setMonth(d.getMonth() + 1, 0);
  return isoDate(d);
};
export const plannedDeposit = (month: string, s: Settings) =>
  month >= s.deposit_start ? s.monthly_deposit : 0;
export function budget(
  month: string,
  s: Settings,
  income = 0,
  expenses = 0,
) {
  const deposit = plannedDeposit(month, s);
  return { income, expenses, deposit, remaining: income - expenses - deposit };
}
export function monthlyTotals(transactions: Transaction[], month: string) {
  const rows = transactions.filter((t) => t.date.startsWith(month));
  const total = (ts: TransactionType[]) =>
    rows.filter((t) => ts.includes(t.type)).reduce((a, t) => a + t.amount, 0);
  const income = total(["recebimento", "bonus"]),
    expenses = total(["despesa"]),
    deposit = total(["aporte"]),
    withdrawals = total(["retirada"]);
  return { income, expenses, deposit, withdrawals, remaining: income - expenses - deposit, rows };
}
export function bonusEntries(t: z.infer<typeof transactionSchema>, depositBonus: boolean) {
  return t.type === "bonus" && depositBonus
    ? [
        t,
        {
          ...t,
          type: "aporte" as const,
          category: null,
          description: t.description ? `Bônus: ${t.description}` : "Depósito do bônus",
        },
      ]
    : [t];
}
// Initial balance is an opening balance: movements on that day apply before the next day's interest.
export function reserveBalance(s: Settings, rows: Transaction[], until = isoDate()) {
  if (until < s.initial_date) return null;
  let balance = s.initial_balance;
  const movements = rows
    .filter(
      (t) =>
        (t.type === "aporte" || t.type === "retirada") &&
        t.date >= s.initial_date &&
        t.date <= until,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  let cursor = s.initial_date;
  for (const t of movements) {
    balance *= Math.pow(1 + s.daily_rate / 100, dayDifference(cursor, t.date));
    balance += t.type === "aporte" ? t.amount : -t.amount;
    cursor = t.date;
  }
  return balance * Math.pow(1 + s.daily_rate / 100, dayDifference(cursor, until));
}
export function projection(s: Settings, rows: Transaction[], simulated: number, today = isoDate()) {
  const currentMonth = today.slice(0, 7),
    realNow = reserveBalance(s, rows, today) ?? s.initial_balance;
  let original = s.initial_balance,
    future = realNow;
  const points = Array.from({ length: 61 }, (_, i) => {
    const month = shiftMonth(currentMonth, i),
      end = monthEnd(month);
    // The current month is the opening point; the next month is the first of 60 monthly compounding periods.
    if (i > 0)
      original = original * Math.pow(1 + s.daily_rate / 100, 30) + plannedDeposit(month, s);
    let estimated: number | null = null;
    if (month >= currentMonth) {
      if (month === currentMonth)
        future =
          realNow * Math.pow(1 + s.daily_rate / 100, dayDifference(today, end)) +
          Math.max(
            0,
            plannedDeposit(month, s) -
              monthlyTotals(
                rows.filter((t) => t.date <= today),
                month,
              ).deposit,
          );
      else
        future =
          future * Math.pow(1 + s.daily_rate / 100, dayDifference(`${month}-01`, end) + 1) +
          (month >= s.deposit_start ? simulated : 0);
      estimated = future;
    }
    return {
      month,
      label: monthName(month, true),
      plan: original,
      actual: end < today ? reserveBalance(s, rows, end) : month === currentMonth ? realNow : null,
      future: estimated,
    };
  });
  const milestones = [12, 24, 60].map((months) => {
    let plan = s.initial_balance,
      estimate = realNow;
    for (let i = 1; i <= months; i++) {
      const m = shiftMonth(currentMonth, i);
      plan = plan * Math.pow(1 + s.daily_rate / 100, 30) + plannedDeposit(m, s);
      const fm = shiftMonth(currentMonth, i);
      estimate =
        estimate * Math.pow(1 + s.daily_rate / 100, dayDifference(`${fm}-01`, monthEnd(fm)) + 1) +
        (fm >= s.deposit_start ? simulated : 0);
    }
    return { months, plan, estimate, difference: estimate - plan };
  });
  let goalMonth: string | null =
    s.goal !== null && realNow + s.fgts >= s.goal ? currentMonth : null;
  let goalBalance = realNow;
  if (s.goal && !goalMonth)
    for (let i = 0; i < 1200; i++) {
      const month = shiftMonth(currentMonth, i);
      const days =
        i === 0
          ? dayDifference(today, monthEnd(month))
          : dayDifference(`${month}-01`, monthEnd(month)) + 1;
      const deposit =
        i === 0
          ? Math.max(
              0,
              plannedDeposit(month, s) -
                monthlyTotals(
                  rows.filter((t) => t.date <= today),
                  month,
                ).deposit,
            )
          : month >= s.deposit_start
            ? simulated
            : 0;
      goalBalance = goalBalance * Math.pow(1 + s.daily_rate / 100, days) + deposit;
      if (goalBalance + s.fgts >= s.goal) {
        goalMonth = month;
        break;
      }
    }
  return { points, milestones, goalMonth, realNow };
}

/**
 * Divide uma despesa igualmente entre o usuário e outra pessoa.
 * A parte da outra pessoa é arredondada para centavos e o resto fica com
 * o usuário: 100,00 → 50,00/50,00; 99,99 → 49,99 (usuário) / 50,00.
 */
/** Divide igualmente entre o usuário e N outras pessoas, distribuindo centavos restantes. */
export function splitExpenseAmong(total: number, participantCount: number): number[] {
  if (!Number.isFinite(total) || total <= 0) throw new Error("Informe um valor válido.");
  if (!Number.isInteger(participantCount) || participantCount < 2) throw new Error("A divisão precisa ter pelo menos duas pessoas.");
  const totalCents = Math.round(total * 100);
  const base = Math.floor(totalCents / participantCount);
  const remainder = totalCents % participantCount;
  return Array.from({ length: participantCount }, (_, index) => (base + (index < remainder ? 1 : 0)) / 100);
}

/** Compatibilidade com os lançamentos compartilhados antigos (50/50). */
export function splitExpense(total: number): { mine: number; other: number } {
  const [mine = 0, other = 0] = splitExpenseAmong(total, 2);
  return { mine, other };
}

/** Descrição do a receber de uma despesa compartilhada, com o vínculo. */
export function sharedReceivableDescription(source: string, description: string, expenseId: string): string {
  const prefix = `${RECEIVABLE_PREFIX}Fonte: ${source} | `;
  const marker = ` [despesa:${expenseId}]`;
  // A descrição da despesa pode ter até 500 caracteres: corta o excesso
  // para o a receber continuar cabendo no mesmo limite.
  const maxDescription = Math.max(0, 500 - prefix.length - marker.length);
  return prefix + description.slice(0, maxDescription) + marker;
}

/**
 * Data do a receber de uma despesa compartilhada: à vista (Pix, débito,
 * dinheiro) cai no mês atual, na data da despesa; no cartão, segue a
 * regra do cartão — vence junto com a fatura (mês do vencimento).
 * O mês do vencimento é resolvido pela regra única do dashboard (#31):
 * `referenceMonthForDueMonth` mapeia o mês do vencimento para o mês de
 * referência da fatura que contém a compra.
 */
export function sharedReceivableDate(
  expenseDate: string,
  payment: TransactionPayment | undefined,
  card: CreditCardLike | undefined,
): string {
  if (payment?.method === "credit_card" && card) {
    const referenceMonth = invoiceMonthFor(expenseDate, card.closing_day);
    const dueMonth = card.due_day > card.closing_day ? referenceMonth : shiftMonth(referenceMonth, 1);
    return invoiceDueDate(referenceMonthForDueMonth(dueMonth, card), card.closing_day, card.due_day);
  }
  return expenseDate;
}

/** Parcelas mensais da parte de uma pessoa em uma despesa compartilhada. */
export function buildSharedReceivableInstallments(args: {
  date: string;
  amount: number;
  source: string;
  description: string;
  count: number;
  groupId: string;
  expenseId: string;
}): Omit<Transaction, "id">[] {
  if (!Number.isFinite(args.amount) || args.amount <= 0) {
    throw new Error("Informe um valor válido.");
  }
  if (!args.source.trim()) {
    throw new Error("Informe de quem ou de onde você vai receber esse valor.");
  }
  if (!Number.isInteger(args.count) || args.count < 1 || args.count > 48) {
    throw new Error("Informe entre 1 e 48 parcelas.");
  }
  const totalCents = Math.round(args.amount * 100);
  const baseCents = Math.floor(totalCents / args.count);
  const remainder = totalCents % args.count;
  const prefix = `${RECEIVABLE_PREFIX}Fonte: ${args.source.trim()} | `;
  const expenseMarker = ` [despesa:${args.expenseId}]`;
  return Array.from({ length: args.count }, (_, i) => {
    const installmentMarker = args.count > 1 ? ` [parcela:${args.groupId}:${i + 1}/${args.count}]` : "";
    const maxDescription = Math.max(0, 500 - prefix.length - expenseMarker.length - installmentMarker.length);
    const description = (args.description.trim() || "Despesa compartilhada").slice(0, maxDescription);
    return {
      date: addMonthsClamped(args.date, i),
      type: "recebimento" as const,
      amount: (baseCents + (i < remainder ? 1 : 0)) / 100,
      category: null,
      description: prefix + description + expenseMarker + installmentMarker,
    };
  });
}
/** Contas a receber vinculadas a uma despesa (despesa compartilhada). */
export function findLinkedReceivables(transactions: Transaction[], expenseId: string): Transaction[] {
  return transactions.filter(
    (t) => isReceivable(t) && normalizeTransaction(t).linkedExpenseId === expenseId,
  );
}

/** Soma meses a uma data ISO, limitando o dia ao último dia do mês alvo. */
export function addMonthsClamped(date: string, months: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth() + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

/** Descrição gravada de uma parcela do a receber parcelado. */
export function receivableInstallmentDescription(args: {
  source: string;
  description: string;
  groupId: string;
  index: number;
  total: number;
}): string {
  const prefix = `${RECEIVABLE_PREFIX}Fonte: ${args.source.trim()} | `;
  const marker = args.total > 1 ? ` [parcela:${args.groupId}:${args.index}/${args.total}]` : "";
  const base = args.description.trim() || "Valor a receber";
  const maxDescription = Math.max(0, 500 - prefix.length - marker.length);
  return prefix + base.slice(0, maxDescription) + marker;
}

/**
 * Lançamentos de um a receber parcelado: uma parcela por mês a partir da
 * data escolhida (ex.: 3 × R$ 59,00 = este mês, próximo e seguinte), cada
 * uma pendente e marcável como recebida separadamente. Com 1 vez, devolve
 * o a receber comum de hoje, sem marcador.
 */
export function buildReceivableInstallments(args: {
  date: string;
  amount: number;
  source: string;
  description: string;
  count: number;
  groupId: string;
  amountMode?: "total" | "installment";
}): Omit<Transaction, "id">[] {
  if (!Number.isFinite(args.amount) || args.amount <= 0) throw new Error("Informe um valor válido.");
  if (!args.source.trim()) throw new Error("Informe de quem ou de onde você vai receber esse valor.");
  if (!Number.isInteger(args.count) || args.count < 1 || args.count > 48) {
    throw new Error("Informe entre 1 e 48 vezes.");
  }
  const totalCents = Math.round(args.amount * 100);
  const baseCents = args.amountMode === "total" ? Math.floor(totalCents / args.count) : totalCents;
  const remainder = args.amountMode === "total" ? totalCents % args.count : 0;
  return Array.from({ length: args.count }, (_, i) => ({
    date: addMonthsClamped(args.date, i),
    type: "recebimento" as const,
    amount: (baseCents + (i < remainder ? 1 : 0)) / 100,
    category: null,
    description: receivableInstallmentDescription({
      source: args.source,
      description: args.description,
      groupId: args.groupId,
      index: i + 1,
      total: args.count,
    }),
  }));
}

/**
 * Parcelas pendentes do mesmo a receber a partir da parcela indicada
 * (ela incluída) — para excluir/editar só daqui pra frente sem tocar nas
 * já recebidas nem nas anteriores.
 */
export function findFutureReceivableInstallments(
  transactions: Transaction[],
  id: string,
): Transaction[] {
  const current = transactions.find((t) => t.id === id);
  const installment = current ? normalizeTransaction(current).installment : null;
  if (!current || !installment) return current ? [current] : [];
  return transactions
    .filter((t) => {
      if (!isReceivable(t)) return false;
      const other = normalizeTransaction(t).installment;
      return other?.groupId === installment.groupId && other.index >= installment.index;
    })
    .sort(
      (a, b) =>
        (normalizeTransaction(a).installment?.index ?? 0) -
        (normalizeTransaction(b).installment?.index ?? 0),
    );
}
