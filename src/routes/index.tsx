import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { ArrowUpRight } from "lucide-react";
import { usePlan } from "@/components/plan/provider";
import { PageHeading, CloudNotice } from "@/components/plan/shared";
import { isoDate, money, monthName, monthSchema, monthlyTotals } from "@/lib/finance";
import { dailySummary } from "@/lib/agent";
import { pageHead } from "@/lib/metadata";
import { QuickPurchase } from "@/components/plan/quick-purchase";
import { TextExpenseChat } from "@/components/plan/text-expense-chat";

/**
 * Início simples: só o lançamento rápido e o agente, com uma faixa-resumo
 * do mês (gasto, recebido, contas a vencer) que leva ao dashboard. Todo o
 * resto (contas do mês, despesas, orçamento, reserva) vive no dashboard.
 * Uma coluna no celular, duas no computador.
 */
export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { month?: string } => {
    const p = monthSchema.safeParse(search["month"]);
    return p.success ? { month: p.data } : {};
  },
  head: () =>
    pageHead(
      "Início",
      "Registre uma compra ou fale com o agente — o resto do plano está no dashboard.",
    ),
  component: Index,
});

function Index() {
  const p = usePlan();
  const month = isoDate().slice(0, 7);
  const totals = useMemo(() => monthlyTotals(p.transactions, month), [p.transactions, month]);
  const summary = useMemo(
    () =>
      dailySummary({
        settings: p.settings,
        transactions: p.transactions,
        budgets: p.budgets,
        invoices: p.creditCardInvoices,
        creditCards: p.creditCards,
      }),
    [p.settings, p.transactions, p.budgets, p.creditCardInvoices, p.creditCards],
  );
  return (
    <>
      <PageHeading
        eyebrow={
          p.displayName
            ? `BEM-VINDO, ${(p.displayName.trim().split(" ")[0] ?? "").toUpperCase()}`
            : "BEM-VINDO AO GRANA"
        }
        title="O que vamos registrar hoje?"
        description="Lance uma compra ou pergunte ao agente — sem rolar por painéis e totais."
      />

      <div className="home-simple">
        <QuickPurchase />
        <TextExpenseChat />
      </div>

      <section className="month-strip" aria-label={`Resumo de ${monthName(month)}`}>
        <Link to="/dashboard" className="month-strip-card">
          <span className="month-strip-title">Este mês · {monthName(month)}</span>
          <span className="month-strip-stats">
            <span>
              <small>Gasto no mês</small>
              <strong>{money(totals.expenses)}</strong>
            </span>
            <span>
              <small>Recebido no mês</small>
              <strong>{money(totals.income)}</strong>
            </span>
            <span>
              <small>Contas a vencer</small>
              <strong>{summary.billsDue}</strong>
            </span>
          </span>
          <span className="month-strip-link">
            Ver dashboard <ArrowUpRight size={15} />
          </span>
        </Link>
      </section>
      <CloudNotice />
    </>
  );
}
