import {
  BILL_SETTLEMENT_PREFIX,
  dayDifference,
  isoDate,
  isBillSettlement,
  money,
  monthName,
  monthlyTotals,
  normalizeInvoiceKey,
  plannedDeposit,
  reserveBalance,
  type Settings,
  type Transaction,
} from "@/lib/finance";

export type ReminderKind = "invoice_closing" | "bill_due" | "deposit_missing" | "goal_progress";
export type ReminderSeverity = "info" | "warning" | "urgent";

export type Reminder = {
  kind: ReminderKind;
  title: string;
  detail: string;
  severity: ReminderSeverity;
  action: { to: string; label: string };
};

export type ReminderInput = {
  settings: Settings;
  budgets: { month: string; planned_expenses: Record<string, number> }[];
  transactions: Transaction[];
  creditCardInvoices: {
    card_id?: string;
    reference_month: string;
    closing_date: string;
    due_date: string;
    total_amount: number;
    paid_amount: number;
    status: string;
  }[];
  /** Cartões para identificar a fatura (rótulo) na cobertura da prevista. */
  creditCards?: { id: string; name: string }[];
  today?: string;
};

/**
 * Lembretes calculados dentro do app (não há notificação push por decisão do
 * projeto — ver AGENTS.md: instalação por manifest, sem service worker).
 * - fatura fechando em até 5 dias;
 * - contas do orçamento do mês ainda não pagas;
 * - aporte do mês abaixo do planejado;
 * - meta adiantada/atrasada (aporte acumulado vs. plano, ou meta atingida).
 */
export function computeReminders(input: ReminderInput): Reminder[] {
  const today = input.today ?? isoDate();
  const month = today.slice(0, 7);
  const dayOfMonth = Number(today.slice(8, 10));
  const reminders: Reminder[] = [];
  // Faturas cujo fechamento já gerou `invoice_closing`: o bloco de
  // vencimento abaixo não as conta de novo.
  const closingCovered = new Set<(typeof input.creditCardInvoices)[number]>();

  for (const invoice of input.creditCardInvoices) {
    if (invoice.status === "paid") continue;
    const remaining = Math.max(0, invoice.total_amount - invoice.paid_amount);
    if (remaining <= 0) continue;
    const days = dayDifference(today, invoice.closing_date);
    if (days < 0 || days > 5) continue;
    reminders.push({
      kind: "invoice_closing",
      title: "Fatura fechando em breve",
      detail: `A fatura de ${monthName(invoice.reference_month)} fecha em ${days === 0 ? "hoje" : `${days} dia(s)`} — ${money(remaining)} em aberto.`,
      severity: days <= 1 ? "urgent" : days <= 3 ? "warning" : "info",
      action: { to: "/faturas", label: "Ver faturas" },
    });
    closingCovered.add(invoice);
  }

  const budget = input.budgets.find((item) => item.month === month);
  if (budget) {
    const planned = Object.entries(budget.planned_expenses).filter(([, amount]) => amount > 0);
    const pending = planned.filter(([category, amount]) => {
      // A baixa pode ter a descrição da categoria ("Fatura C6") ou a do
      // rótulo do cartão ("Fatura Cartão c6 crédito"): a linha fundida
      // paga com o rótulo, e o valor é o total fundido (>= prevista).
      const descriptions = [`${BILL_SETTLEMENT_PREFIX}${category} | ${month}`];
      for (const card of input.creditCards ?? []) {
        if (normalizeInvoiceKey(category) === normalizeInvoiceKey(`Fatura ${card.name}`)) {
          descriptions.push(`${BILL_SETTLEMENT_PREFIX}Fatura ${card.name} | ${month}`);
        }
      }
      const settlement = input.transactions.find(
        (t) =>
          t.type === "despesa" &&
          isBillSettlement(t) &&
          descriptions.includes(t.description) &&
          t.amount >= amount,
      );
      return !settlement;
    });
    if (pending.length > 0) {
      const total = pending.reduce((sum, [, amount]) => sum + amount, 0);
      reminders.push({
        kind: "bill_due",
        title: "Contas do mês a pagar",
        detail:
          pending.length === 1
            ? `Falta pagar ${pending[0]?.[0]} (${money(total)}).`
            : `${pending.length} contas pendentes somando ${money(total)}.`,
        severity: dayOfMonth >= 25 ? "urgent" : "warning",
        // "Contas do mês" é seção do dashboard — antes o link caía na home.
        action: { to: "/dashboard", label: "Ver contas do mês" },
      });
    }
  }

  // Faturas registradas vencendo neste mês e ainda não cobertas por outro
  // lembrete: a fatura do cartão não é categoria do orçamento, então o
  // bloco `bill_due` acima nunca a via — e "Contas a vencer" ficava em 0
  // mesmo com fatura a pagar. Cada fatura conta uma única vez: se o
  // fechamento já gerou `invoice_closing`, se a prevista fundida já gerou
  // `bill_due`, ou se a baixa já quitou o restante, ela não entra aqui.
  // Ressalva: quem pagou só a prevista (R$ 698,16) antes da fatura chegar
  // fica sem este lembrete, mas o dashboard ainda mostra a linha fundida
  // como não paga — o dashboard é a fonte da verdade para pagar.
  const uncoveredInvoices = input.creditCardInvoices.filter((invoice) => {
    if (invoice.status === "paid") return false;
    const remaining = Math.max(0, invoice.total_amount - invoice.paid_amount);
    if (remaining <= 0) return false;
    if (!invoice.due_date.startsWith(month)) return false;
    if (closingCovered.has(invoice)) return false;
    const card = invoice.card_id
      ? (input.creditCards ?? []).find((item) => item.id === invoice.card_id)
      : undefined;
    const label = card ? `Fatura ${card.name}` : null;
    // Baixa da linha do cartão (avulsa ou fundida) quita o restante.
    if (label) {
      const paidByLabel = input.transactions.some(
        (t) =>
          t.type === "despesa" &&
          isBillSettlement(t) &&
          t.description === `${BILL_SETTLEMENT_PREFIX}${label} | ${month}` &&
          t.amount >= remaining,
      );
      if (paidByLabel) return false;
    }
    // Prevista fundida com este cartão: o `bill_due` da prevista já conta
    // a linha uma vez — não contar a fatura de novo.
    if (label && budget) {
      const merged = Object.keys(budget.planned_expenses).some(
        (category) => normalizeInvoiceKey(category) === normalizeInvoiceKey(label),
      );
      if (merged) return false;
    }
    return true;
  });
  if (uncoveredInvoices.length > 0) {
    const total = uncoveredInvoices.reduce(
      (sum, invoice) => sum + Math.max(0, invoice.total_amount - invoice.paid_amount),
      0,
    );
    reminders.push({
      kind: "bill_due",
      title: "Fatura(s) vencendo neste mês",
      detail:
        uncoveredInvoices.length === 1
          ? `Fatura de ${money(total)} vencendo neste mês.`
          : `${uncoveredInvoices.length} faturas vencendo neste mês somando ${money(total)}.`,
      severity: dayOfMonth >= 25 ? "urgent" : "warning",
      action: { to: "/dashboard", label: "Ver contas do mês" },
    });
  }

  const planned = plannedDeposit(month, input.settings);
  if (planned > 0) {
    const deposited = monthlyTotals(input.transactions, month).deposit;
    if (deposited < planned) {
      reminders.push({
        kind: "deposit_missing",
        title: "Aporte do mês incompleto",
        detail: `Você depositou ${money(deposited)} de ${money(planned)} planejados para este mês.`,
        severity: dayOfMonth >= 25 ? "urgent" : "warning",
        action: { to: "/reserva", label: "Ver reserva" },
      });
    }
  }

  if (input.settings.goal !== null) {
    const balance = reserveBalance(input.settings, input.transactions, today);
    const total = (balance ?? input.settings.initial_balance) + input.settings.fgts;
    if (total >= input.settings.goal) {
      reminders.push({
        kind: "goal_progress",
        title: "Meta da casa atingida!",
        detail: `Reserva + FGTS somam ${money(total)} — sua meta era ${money(input.settings.goal)}.`,
        severity: "info",
        action: { to: "/projecao", label: "Ver projeção" },
      });
    } else if (input.settings.monthly_deposit > 0 && month >= input.settings.deposit_start) {
      const monthsElapsed =
        (Number(month.slice(0, 4)) - Number(input.settings.deposit_start.slice(0, 4))) * 12 +
        (Number(month.slice(5, 7)) - Number(input.settings.deposit_start.slice(5, 7))) +
        1;
      const plannedTotal = input.settings.monthly_deposit * Math.max(0, monthsElapsed);
      const actualTotal = input.transactions
        .filter(
          (t) =>
            t.type === "aporte" &&
            t.date >= `${input.settings.deposit_start}-01` &&
            t.date <= today,
        )
        .reduce((sum, t) => sum + t.amount, 0);
      const diff = actualTotal - plannedTotal;
      if (diff < -0.01) {
        reminders.push({
          kind: "goal_progress",
          title: "Aporte acumulado abaixo do plano",
          detail: `Você depositou ${money(actualTotal)} de ${money(plannedTotal)} planejados até aqui — a meta pode demorar mais.`,
          severity: "warning",
          action: { to: "/projecao", label: "Ver projeção" },
        });
      } else if (diff > 0.01) {
        reminders.push({
          kind: "goal_progress",
          title: "Você está adiantado nos aportes",
          detail: `Você já depositou ${money(diff)} a mais do que o plano previa até este mês.`,
          severity: "info",
          action: { to: "/projecao", label: "Ver projeção" },
        });
      }
    }
  }

  return reminders;
}
