import {
  categories,
  isoDate,
  money,
  monthName,
  monthlyTotals,
  plannedDeposit,
  projection,
  shiftMonth,
  type Settings,
  type Transaction,
} from "@/lib/finance";
import { computeReminders, type Reminder } from "@/lib/reminders";
import {
  normalizeText,
  patternFromDescription,
  type CategorizationRule,
} from "@/lib/categorization";
import type { ImportedTransaction } from "@/lib/bank-ingestion";

/**
 * Agente financeiro (passo 13 do PLANO-INICIAL.md).
 *
 * O agente percebe (resumo do dia), sugere (recomendações com números e
 * motivo) e só age com aprovação explícita — e só em ações reversíveis.
 * Ele NUNCA recomenda mover dinheiro, pagar conta ou alterar limite: as
 * únicas ações possíveis são abrir uma tela, criar uma regra de
 * categorização, ajustar o depósito planejado (via saveSettings, com
 * confirmação) ou levar o usuário às importações pendentes.
 */

export type AgentAction =
  | { kind: "open_route"; to: string; label: string }
  | { kind: "apply_rule"; pattern: string; category: (typeof categories)[number] }
  | { kind: "set_deposit"; monthly_deposit: number }
  | { kind: "categorize_pending"; to: "/banco" };

export type Recommendation = {
  id: string;
  title: string;
  /** Motivo com números — ex.: "você gastou R$ X em Alimentação, média R$ Y". */
  reason: string;
  /** Impacto estimado — ex.: meses até a meta se aplicar a recomendação. */
  impact: string;
  action: AgentAction;
  reversible: true;
};

export type DailySummary = {
  headline: string;
  spentToday: number;
  spentMonth: number;
  billsDue: number;
  depositMissing: number;
  goalMonth: string | null;
  highlights: string[];
};

export type AgentInput = {
  settings: Settings;
  transactions: Transaction[];
  budgets: { month: string; planned_expenses: Record<string, number> }[];
  invoices: {
    card_id?: string;
    reference_month: string;
    closing_date: string;
    due_date: string;
    total_amount: number;
    paid_amount: number;
    status: string;
  }[];
  /** Cartões para o `computeReminders` identificar a fatura na cobertura. */
  creditCards?: { id: string; name: string }[];
  reminders?: Reminder[];
  pendingImported?: ImportedTransaction[];
  rules?: CategorizationRule[];
  today?: string;
};

function monthsToGoal(
  settings: Settings,
  transactions: Transaction[],
  simulatedDeposit: number,
  today: string,
): string | null {
  return projection(settings, transactions, simulatedDeposit, today).goalMonth;
}

function monthsBetween(fromMonth: string, toMonth: string): number {
  return (
    (Number(toMonth.slice(0, 4)) - Number(fromMonth.slice(0, 4))) * 12 +
    (Number(toMonth.slice(5, 7)) - Number(fromMonth.slice(5, 7)))
  );
}

export function dailySummary(input: AgentInput): DailySummary {
  const today = input.today ?? isoDate();
  const month = today.slice(0, 7);
  const reminders =
    input.reminders ??
    computeReminders({
      settings: input.settings,
      budgets: input.budgets,
      transactions: input.transactions,
      creditCardInvoices: input.invoices,
      // `exactOptionalPropertyTypes`: só passa quando definido.
      ...(input.creditCards ? { creditCards: input.creditCards } : {}),
    });
  const spentToday = input.transactions
    .filter((t) => t.type === "despesa" && t.date === today)
    .reduce((sum, t) => sum + t.amount, 0);
  const spentMonth = monthlyTotals(input.transactions, month).expenses;
  const billsDue = reminders.filter(
    (r) => r.kind === "bill_due" || r.kind === "invoice_closing",
  ).length;
  const depositMissing = Math.max(
    0,
    plannedDeposit(month, input.settings) - monthlyTotals(input.transactions, month).deposit,
  );
  const goalMonth = monthsToGoal(
    input.settings,
    input.transactions,
    input.settings.monthly_deposit,
    today,
  );
  const highlights: string[] = [];
  highlights.push(
    spentToday > 0 ? `Você gastou ${money(spentToday)} hoje.` : "Nenhuma despesa registrada hoje.",
  );
  highlights.push(`No mês, as despesas somam ${money(spentMonth)}.`);
  if (depositMissing > 0) {
    highlights.push(
      `Faltam ${money(depositMissing)} do aporte planejado deste mês (${money(plannedDeposit(month, input.settings))}).`,
    );
  } else if (plannedDeposit(month, input.settings) > 0) {
    highlights.push("Aporte do mês completo.");
  }
  if (goalMonth) {
    const months = monthsBetween(month, goalMonth);
    highlights.push(
      `No ritmo atual, a meta chega em ${monthName(goalMonth)} — daqui a ${months} ${months === 1 ? "mês" : "meses"}.`,
    );
  } else if (input.settings.goal !== null) {
    highlights.push("Com o ritmo atual, a meta ainda não tem data prevista.");
  }
  if (billsDue > 0) {
    highlights.push(
      `${billsDue} ${billsDue === 1 ? "conta ou fatura precisa" : "contas ou faturas precisam"} da sua atenção.`,
    );
  }
  const headline =
    depositMissing > 0
      ? `Faltam ${money(depositMissing)} do aporte de ${monthName(month)}.`
      : spentToday > 0
        ? `Você gastou ${money(spentToday)} hoje; no mês, ${money(spentMonth)}.`
        : `Dia sem despesas até aqui; no mês, ${money(spentMonth)}.`;
  return { headline, spentToday, spentMonth, billsDue, depositMissing, goalMonth, highlights };
}

function categoryMonthlyTotals(
  transactions: Transaction[],
  month: string,
): Map<(typeof categories)[number], number> {
  const totals = new Map<(typeof categories)[number], number>();
  for (const t of transactions) {
    if (t.type !== "despesa" || !t.category || !t.date.startsWith(month)) continue;
    totals.set(t.category, (totals.get(t.category) ?? 0) + t.amount);
  }
  return totals;
}

export function buildRecommendations(input: AgentInput): Recommendation[] {
  const today = input.today ?? isoDate();
  const month = today.slice(0, 7);
  const summary = dailySummary(input);
  const recommendations: Recommendation[] = [];

  // 1. Aporte do mês incompleto.
  if (summary.depositMissing > 0) {
    const currentGoal = summary.goalMonth;
    const boosted = monthsToGoal(
      input.settings,
      input.transactions,
      input.settings.monthly_deposit + summary.depositMissing,
      today,
    );
    const monthsSaved = currentGoal && boosted ? monthsBetween(boosted, currentGoal) : 0;
    recommendations.push({
      id: `deposit-missing-${month}`,
      title: "Completar o aporte do mês",
      reason: `Você depositou ${money(monthlyTotals(input.transactions, month).deposit)} de ${money(plannedDeposit(month, input.settings))} planejados — faltam ${money(summary.depositMissing)}.`,
      impact:
        monthsSaved > 0 && boosted
          ? `Se mantiver esse valor a mais todo mês, a meta chegaria ${monthsSaved} ${monthsSaved === 1 ? "mês" : "meses"} antes, em ${monthName(boosted)}.`
          : currentGoal
            ? `Completando agora, a meta segue prevista para ${monthName(currentGoal)}.`
            : "Completando agora, sua reserva fica mais perto da meta.",
      action: {
        kind: "set_deposit",
        monthly_deposit: input.settings.monthly_deposit + summary.depositMissing,
      },
      reversible: true,
    });
  }

  // 2. Categoria acima da média dos últimos 3 meses.
  const current = categoryMonthlyTotals(input.transactions, month);
  for (const [category, spent] of [...current.entries()].sort((a, b) => b[1] - a[1])) {
    const previous = [1, 2, 3].map(
      (n) => categoryMonthlyTotals(input.transactions, shiftMonth(month, -n)).get(category) ?? 0,
    );
    const average = previous.reduce((a, b) => a + b, 0) / 3;
    if (average <= 0 || spent <= average * 1.2 || spent - average < 50) continue;
    const boosted = monthsToGoal(
      input.settings,
      input.transactions,
      input.settings.monthly_deposit + (spent - average),
      today,
    );
    const currentGoal = summary.goalMonth;
    const monthsSaved = currentGoal && boosted ? monthsBetween(boosted, currentGoal) : 0;
    recommendations.push({
      id: `overspend-${normalizeText(category)}-${month}`,
      title: `Revisar gastos com ${category}`,
      reason: `Você gastou ${money(spent)} em ${category} neste mês; sua média dos últimos 3 meses é ${money(average)}.`,
      impact:
        monthsSaved > 0 && boosted
          ? `Se voltar à média todo mês, a meta chegaria ${monthsSaved} ${monthsSaved === 1 ? "mês" : "meses"} antes, em ${monthName(boosted)}.`
          : "Voltar à média libera valor para o aporte sem mudar sua meta.",
      action: { kind: "open_route", to: "/orcamento", label: "Revisar orçamento" },
      reversible: true,
    });
    break; // Uma recomendação de gasto por vez: a maior diferença primeiro.
  }

  // 3. Importações pendentes de revisão.
  const pending = (input.pendingImported ?? []).filter((r) => r.status === "pending");
  if (pending.length > 0) {
    const total = pending.reduce((sum, r) => sum + Math.abs(r.amount), 0);
    recommendations.push({
      id: `categorize-pending-${month}`,
      title: "Revisar transações importadas",
      reason: `${pending.length} ${pending.length === 1 ? "transação importada aguarda" : "transações importadas aguardam"} sua confirmação, somando ${money(total)}.`,
      impact: "Confirmar mantém suas projeções atualizadas; nada entra no plano sem sua revisão.",
      action: { kind: "categorize_pending", to: "/banco" },
      reversible: true,
    });
  }

  // 4. Regra de categorização para um padrão repetido sem regra.
  const rules = input.rules ?? [];
  const byPattern = new Map<
    string,
    { category: (typeof categories)[number]; count: number; example: string }
  >();
  for (const t of input.transactions) {
    if (t.type !== "despesa" || !t.category) continue;
    const pattern = patternFromDescription(t.description);
    if (!pattern) continue;
    const covered = rules.some((rule) => normalizeText(t.description).includes(rule.pattern));
    if (covered) continue;
    const entry = byPattern.get(pattern) ?? {
      category: t.category,
      count: 0,
      example: t.description,
    };
    if (entry.category === t.category) {
      entry.count += 1;
      byPattern.set(pattern, entry);
    }
  }
  const repeated = [...byPattern.entries()]
    .filter(([, entry]) => entry.count >= 3)
    .sort((a, b) => b[1].count - a[1].count)[0];
  if (repeated) {
    const [pattern, entry] = repeated;
    recommendations.push({
      id: `rule-${pattern}`,
      title: `Criar regra para "${entry.example}"`,
      reason: `Você já categorizou ${entry.count} lançamentos parecidos como ${entry.category}. Uma regra faria isso sozinha da próxima vez.`,
      impact:
        "Menos revisões manuais nas próximas importações; a regra pode ser apagada quando quiser.",
      action: { kind: "apply_rule", pattern, category: entry.category },
      reversible: true,
    });
  }

  return recommendations;
}

const dismissedKey = (userId: string) => `grana:agent-dismissed:${userId}`;

/** IDs de recomendações que o usuário descartou (não repetir a mesma). */
export function loadDismissedRecommendationIds(userId: string): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(dismissedKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function dismissRecommendation(userId: string, id: string): string[] {
  const dismissed = loadDismissedRecommendationIds(userId);
  if (dismissed.includes(id)) return dismissed;
  const next = [...dismissed, id];
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(dismissedKey(userId), JSON.stringify(next));
    }
  } catch {
    // Armazenamento indisponível: o descarte vale só para a sessão.
  }
  return next;
}

export function filterDismissed(
  recommendations: Recommendation[],
  dismissedIds: string[],
): Recommendation[] {
  const dismissed = new Set(dismissedIds);
  return recommendations.filter((r) => !dismissed.has(r.id));
}
