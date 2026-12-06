import {
  BILL_SETTLEMENT_PREFIX,
  dayDifference,
  isoDate,
  isBillSettlement,
  money,
  monthName,
  monthlyTotals,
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
    reference_month: string;
    closing_date: string;
    due_date: string;
    total_amount: number;
    paid_amount: number;
    status: string;
  }[];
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
  }

  const budget = input.budgets.find((item) => item.month === month);
  if (budget) {
    const planned = Object.entries(budget.planned_expenses).filter(([, amount]) => amount > 0);
    const pending = planned.filter(([category, amount]) => {
      const settlement = input.transactions.find(
        (t) =>
          t.type === "despesa" &&
          isBillSettlement(t) &&
          t.description === `${BILL_SETTLEMENT_PREFIX}${category} | ${month}` &&
          t.amount === amount,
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
