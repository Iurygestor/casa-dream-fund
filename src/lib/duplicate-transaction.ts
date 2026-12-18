import {
  isBillSettlement,
  isReceivable,
  normalizeTransaction,
  simplePaymentMethods,
  type Category,
  type Transaction,
  type TransactionPayment,
} from "./finance";

/**
 * Duplicar lançamento — lógica pura do rascunho da cópia.
 *
 * A cópia nasce como rascunho no diálogo de edição (data de hoje, mesmos
 * descrição/valor/tipo/categoria) e só é gravada quando o usuário
 * confirma. Nada aqui toca o banco nem o lançamento original.
 */

/** Campos do formulário já preenchidos para a cópia. */
export type DuplicateDraft = {
  description: string;
  amount: number;
  /** Data da cópia (hoje), no formato AAAA-MM-DD. */
  date: string;
  type: Transaction["type"];
  category: Category | null;
  /** Fonte do a receber (só quando o original é um a receber). */
  source: string;
  /** True quando a cópia deve nascer como nova conta a receber. */
  receivable: boolean;
};

/**
 * Baixa de conta do orçamento não duplica: ela é o registro de que uma
 * conta daquele mês foi paga, e uma cópia marcaria a mesma conta como
 * paga de novo. Todo o resto (despesa, recebimento, a receber, bônus,
 * aporte, retirada) pode duplicar.
 */
export function canDuplicateTransaction(transaction: Transaction): boolean {
  return !isBillSettlement(transaction);
}

/**
 * Monta o rascunho da cópia com data de hoje. A receber entra com a
 * descrição limpa e a fonte — sem o prefixo, sem o marcador de parcela
 * e sem o vínculo com a despesa compartilhada original: a cópia é um
 * a receber novo, único, e o prefixo é remontado ao salvar.
 */
export function duplicateDraft(transaction: Transaction, today: string): DuplicateDraft {
  const normalized = normalizeTransaction(transaction);
  const receivable = isReceivable(transaction);
  return {
    description: receivable ? normalized.cleanDescription : transaction.description,
    amount: transaction.amount,
    date: today,
    type: transaction.type,
    category: transaction.category,
    source: receivable ? (normalized.source ?? "") : "",
    receivable,
  };
}

/**
 * Forma de pagamento da cópia, herdada do original: compra no cartão
 * duplica no mesmo cartão e com o mesmo número de parcelas (o servidor
 * gera as parcelas da cópia a partir de hoje); Pix/débito/dinheiro
 * repetem a forma. Sem forma registrada, devolve undefined (lançamento
 * comum). Só vale para despesa.
 */
export function duplicatePayment(transaction: Transaction): TransactionPayment | undefined {
  if (transaction.type !== "despesa") return undefined;
  if (transaction.payment_method === "credit_card") {
    if (!transaction.credit_card_id) return undefined;
    return {
      method: "credit_card",
      cardId: transaction.credit_card_id,
      installments: transaction.installments_total ?? 1,
    };
  }
  if (
    transaction.payment_method &&
    (simplePaymentMethods as readonly string[]).includes(transaction.payment_method)
  ) {
    return { method: transaction.payment_method };
  }
  return undefined;
}
