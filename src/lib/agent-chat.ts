import {
  isoDate,
  money,
  monthName,
  monthlyTotals,
  reserveBalance,
  type Settings,
  type Transaction,
} from "@/lib/finance";
import { suggestQuickCategory } from "@/lib/quick-purchase";

/**
 * Perguntas ao agente, sem IA: só análise lógica sobre os dados do usuário.
 *
 * Ex.: "como tá meu financeiro?", "quanto gastei esse mês?",
 * "quanto falta pagar?", "quanto tenho na reserva?",
 * "quanto gastei com mercado esse mês?"
 *
 * Retorna a resposta pronta ou null quando a frase não é uma pergunta
 * conhecida — aí o chat tenta entender como lançamento por texto.
 */

export type FinanceSnapshot = {
  settings: Settings;
  transactions: Transaction[];
  invoices: {
    reference_month: string;
    total_amount: number;
    paid_amount: number;
    status: string;
  }[];
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function openInvoices(snap: FinanceSnapshot) {
  return snap.invoices
    .map((inv) => ({ ...inv, remaining: Math.max(0, inv.total_amount - inv.paid_amount) }))
    .filter((inv) => inv.status !== "paid" && inv.remaining > 0);
}

export function answerFinanceQuestion(text: string, snap: FinanceSnapshot): string | null {
  const n = normalize(text);
  const month = isoDate().slice(0, 7);
  const totals = monthlyTotals(snap.transactions, month);
  const monthLabel = monthName(month);
  const open = openInvoices(snap);
  const openTotal = open.reduce((a, inv) => a + inv.remaining, 0);
  const reserve = reserveBalance(snap.settings, snap.transactions) ?? 0;

  // "quanto gastei com mercado esse mês?" — gasto por categoria.
  if (/\bquanto\b/.test(n) && /\bgast/.test(n)) {
    const category = suggestQuickCategory(text, [], snap.transactions);
    if (category) {
      const spent = snap.transactions
        .filter((t) => t.date.startsWith(month) && t.type === "despesa" && t.category === category)
        .reduce((a, t) => a + t.amount, 0);
      return `Com ${category} você gastou ${money(spent)} em ${monthLabel}.`;
    }
    return `Você gastou ${money(totals.expenses)} em ${monthLabel}.`;
  }

  if (/\bquanto\b/.test(n) && /\brecebi\b|\bganhei\b/.test(n)) {
    return `Você recebeu ${money(totals.income)} em ${monthLabel}.`;
  }

  if (
    /\bfalta pagar\b/.test(n) ||
    /\bo que (eu )?devo\b/.test(n) ||
    /\bcontas\b/.test(n) ||
    /\bdevo\b/.test(n)
  ) {
    if (open.length === 0) return "Nada a pagar por aqui: nenhuma fatura em aberto.";
    const lines = open.map(
      (inv) => `fatura de ${monthName(inv.reference_month)}: ${money(inv.remaining)}`,
    );
    return `Falta pagar ${money(openTotal)} no total — ${lines.join("; ")}.`;
  }

  if (/\bfatura\b/.test(n)) {
    if (open.length === 0) return "Nenhuma fatura em aberto no momento.";
    const lines = open.map(
      (inv) => `fatura de ${monthName(inv.reference_month)}: ${money(inv.remaining)}`,
    );
    return lines.join("; ") + ".";
  }

  if (/\breserva\b/.test(n)) {
    return `Sua reserva está em ${money(reserve)}.`;
  }

  if (/\bmeta\b/.test(n) || /\bfalta quanto\b/.test(n) || /\bpara (a )?casa\b/.test(n)) {
    const goal = snap.settings.goal;
    if (!goal) return "Você ainda não definiu o valor da meta da casa em Ajustes.";
    const missing = Math.max(0, goal - reserve);
    return missing === 0
      ? `Meta batida! Você já tem ${money(reserve)} para a casa.`
      : `Faltam ${money(missing)} para a meta de ${money(goal)} — sua reserva está em ${money(reserve)}.`;
  }

  if (
    /\bcomo (ta|esta)\b/.test(n) ||
    /\bcomo estou\b/.test(n) ||
    /\bmeu financeiro\b/.test(n) ||
    /\bresumo\b/.test(n)
  ) {
    const remaining = totals.income - totals.expenses;
    const bills =
      openTotal > 0 ? ` Falta pagar ${money(openTotal)} em faturas.` : " Nenhuma fatura em aberto.";
    return (
      `Em ${monthLabel} você recebeu ${money(totals.income)} e gastou ${money(totals.expenses)}` +
      ` — sobraram ${money(remaining)}.` +
      bills +
      ` Reserva em ${money(reserve)}.`
    );
  }

  return null;
}
