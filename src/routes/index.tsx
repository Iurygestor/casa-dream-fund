import { createFileRoute, Link } from "@tanstack/react-router";
import { ChartNoAxesCombined, ArrowUpRight } from "lucide-react";
import { usePlan } from "@/components/plan/provider";
import { PageHeading, CloudNotice } from "@/components/plan/shared";
import { monthSchema } from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import { QuickPurchase } from "@/components/plan/quick-purchase";
import { TextExpenseChat } from "@/components/plan/text-expense-chat";

/**
 * Início simples: só o lançamento rápido e o agente. Todo o resto
 * (contas do mês, despesas, orçamento, reserva) vive no dashboard.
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
  return (
    <>
      <PageHeading
        eyebrow={
          p.displayName
            ? `BEM-VINDO, ${p.displayName.trim().split(" ")[0].toUpperCase()}`
            : "BEM-VINDO AO GRANA"
        }
        title="O que vamos registrar hoje?"
        description="Lance uma compra ou pergunte ao agente — sem rolar por painéis e totais."
      />

      <div className="home-simple">
        <QuickPurchase />
        <TextExpenseChat />
      </div>

      <section className="quick-launch-actions" aria-label="Ver o dashboard">
        <Link to="/dashboard" className="quick-launch-card">
          <span className="quick-launch-icon">
            <ChartNoAxesCombined size={19} />
          </span>
          <span>
            <strong>Dashboard do mês</strong>
            <small>Contas, despesas, orçamento e reserva</small>
          </span>
          <ArrowUpRight size={17} className="quick-launch-arrow" />
        </Link>
      </section>
      <CloudNotice />
    </>
  );
}
